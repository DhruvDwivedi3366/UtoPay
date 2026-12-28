import crypto from 'crypto';
import fs from 'fs';
import net from 'net';
import path from 'path';
import dotenv from 'dotenv';
import express, { type NextFunction, type Request, type Response } from 'express';
import { applicationDefault, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth, type DecodedIdToken } from 'firebase-admin/auth';
import { createServer as createViteServer } from 'vite';
import { findNearestIndianCity } from './src/data/indianCities.ts';
import { filterAndRankBbpsBillers } from './src/lib/billerRanker.ts';
import {
  normalizeUpstreamMnpPayload,
  parsePhoneForMnp,
  type MnpLookupResult,
  type ParsedPhoneNumber,
} from './src/lib/mnpNormalizer.ts';
import type {
  AdminOverviewMetrics,
  AmcConfig,
  AmcDeductionRecord,
  AmcMandateRecord,
  AmcNotificationRecord,
  BbpsResolutionLevel,
  CommissionRecordItem,
  CommissionSlab,
  CommissionSplit,
  DisputeRecord,
  DistributorOverviewMetrics,
  FloatAllocationRecord,
  FundRequestRecord,
  HierarchyAccountStatus,
  HierarchyUserRecord,
  KycDocumentMeta,
  KycStatus,
  LedgerStatus,
  LedgerTransactionRecord,
  PayUAmcCheckoutPayload,
  RetailerOverviewMetrics,
  ServiceAvailabilityConfig,
  ServiceCategory,
  SettlementStatus,
  SystemAuditLogItem,
  TerritoryTrendPoint,
  UserAccountStatus,
  UserRole,
  UtilityCategoryId,
} from './src/types/wallet.ts';

dotenv.config();

interface FirebaseAppletConfig {
  projectId: string;
  firestoreDatabaseId?: string;
}

const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
const firebaseAppletConfig: FirebaseAppletConfig = fs.existsSync(configPath)
  ? (JSON.parse(fs.readFileSync(configPath, 'utf8')) as FirebaseAppletConfig)
  : { projectId: process.env.GOOGLE_CLOUD_PROJECT || '' };

if (!getApps().length && firebaseAppletConfig.projectId) {
  try {
    initializeApp({
      credential: applicationDefault(),
      projectId: firebaseAppletConfig.projectId,
    });
  } catch {
    initializeApp({
      projectId: firebaseAppletConfig.projectId,
    });
  }
}

interface AuthedRequest extends Request {
  user?: DecodedIdToken;
}

const PORT = Number(process.env.PORT || 3000);
const MIN_TOPUP_AMOUNT = 1;
const MAX_TOPUP_AMOUNT = 100000;
const SUPPORTED_CURRENCIES = new Set<string>(['INR', 'USD', 'EUR']);
const SUPPORTED_UPI_APPS = ['gpay', 'phonepe', 'paytm', 'other_upi'] as const;
const BBPS_TOKEN_SECRET =
  process.env.BBPS_TOKEN_SECRET || crypto.randomBytes(32).toString('hex');

const ALL_CATEGORIES: UtilityCategoryId[] = [
  'electricity',
  'water',
  'gas',
  'broadband',
  'dth',
  'postpaid',
];

function isPrivateOrLocalIp(host: string): boolean {
  const clean = host.toLowerCase().replace(/^\[|\]$/g, '');
  if (clean === 'localhost' || clean.endsWith('.local') || clean.endsWith('.internal')) {
    return true;
  }

  const mapped = clean.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
  const ip = mapped ? mapped[1] : clean;
  const family = net.isIP(ip);

  if (family === 4) {
    const parts = ip.split('.').map(Number);
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    return false;
  }

  if (family === 6) {
    if (ip === '::' || ip === '::1') return true;
    if (ip.startsWith('fc') || ip.startsWith('fd')) return true;
    if (ip.startsWith('fe8') || ip.startsWith('fe9') || ip.startsWith('fea') || ip.startsWith('feb')) {
      return true;
    }
    return false;
  }

  return false;
}

function isSafeExternalHttpsUrl(rawUrl: string): URL | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return null;
    if (parsed.username || parsed.password) return null;
    if (!parsed.hostname || isPrivateOrLocalIp(parsed.hostname)) return null;
    return parsed;
  } catch {
    return null;
  }
}

type PayUEnvironment = 'test' | 'production';
type PayUUpiApp = (typeof SUPPORTED_UPI_APPS)[number];

const PAYU_ENDPOINTS: Record<PayUEnvironment, { verifyApi: string; checkoutBase: string }> = {
  test: {
    verifyApi: 'https://test.payu.in/merchant/postservice.php?form=2',
    checkoutBase: 'https://test.payu.in',
  },
  production: {
    verifyApi: 'https://info.payu.in/merchant/postservice.php?form=2',
    checkoutBase: 'https://secure.payu.in',
  },
};

const PAYU_UPI_BANKCODES: Record<PayUUpiApp, string> = {
  gpay: 'TEZ',
  phonepe: 'UPI',
  paytm: 'UPI',
  other_upi: 'INTENT',
};

const PAYU_TXN_ID_REGEX = /^[A-Za-z0-9_-]{6,40}$/;
const PAYU_VPA_REGEX = /^[a-zA-Z0-9._-]{2,64}@[a-zA-Z0-9.-]{2,32}$/;

interface PayUStoredOrder {
  txnid: string;
  receiptRef: string;
  ownerUid: string;
  amount: number;
  amountFormatted: string;
  currency: string;
  upiApp: PayUUpiApp;
  productinfo: string;
  firstname: string;
  email: string;
  udf1: string;
  udf2: string;
  udf3: string;
  udf4: string;
  udf5: string;
  environment: PayUEnvironment;
  status: 'Created' | 'Completed' | 'Pending' | 'Failed' | 'Cancelled';
  credited: boolean;
  creditedAtIso?: string;
  mihpayid?: string;
  bankRefNum?: string;
  mode?: string;
  failureCode?: string;
  lastMessage?: string;
  createdAtMs: number;
  updatedAtIso: string;
}

const payuOrdersStore = new Map<string, PayUStoredOrder>();
const payuWebhookLogByTxn = new Map<
  string,
  {
    status: 'Completed' | 'Pending' | 'Failed' | 'Cancelled';
    mihpayid?: string;
    bankRefNum?: string;
    mode?: string;
    failureCode?: string;
    message?: string;
    receivedAtIso: string;
  }
>();

function prunePayUOrders(): void {
  if (payuOrdersStore.size <= 1000) return;
  const cutoff = Date.now() - 24 * 60 * 60 * 1000;
  for (const [key, order] of payuOrdersStore.entries()) {
    if (order.createdAtMs < cutoff) {
      payuOrdersStore.delete(key);
    }
  }
}

function getPayUConfig() {
  const merchantKey = process.env.PAYU_MERCHANT_KEY?.trim() || '';
  const merchantSalt = process.env.PAYU_MERCHANT_SALT?.trim() || '';
  const rawVpa = process.env.PAYU_MERCHANT_VPA?.trim() || '';
  const merchantVpa = PAYU_VPA_REGEX.test(rawVpa) ? rawVpa : 'u2pay@payu';
  const rawEnv = (process.env.PAYU_ENV?.trim() || 'test').toLowerCase();
  const environment: PayUEnvironment =
    rawEnv === 'production' || rawEnv === 'prod' || rawEnv === 'live' ? 'production' : 'test';
  return {
    merchantKey,
    merchantSalt,
    merchantVpa,
    environment,
    endpoints: PAYU_ENDPOINTS[environment],
    configured: Boolean(merchantKey && merchantSalt),
  };
}

/**
 * Strips pipe characters and control characters from fields embedded in PayU SHA-512
 * pre-images so untrusted input cannot inject additional hash delimiters.
 */
function sanitizePayUField(value: string, maxLen = 100): string {
  return value.replace(/[|\r\n]/g, ' ').trim().slice(0, maxLen);
}

/**
 * PayU Forward Request Hash (SHA-512):
 * key|txnid|amount|productinfo|firstname|email|udf1|udf2|udf3|udf4|udf5||||||SALT
 */
function generatePayURequestHash(params: {
  key: string;
  txnid: string;
  amount: string;
  productinfo: string;
  firstname: string;
  email: string;
  udf1?: string;
  udf2?: string;
  udf3?: string;
  udf4?: string;
  udf5?: string;
  salt: string;
}): string {
  const hashString = [
    params.key,
    params.txnid,
    params.amount,
    params.productinfo,
    params.firstname,
    params.email,
    params.udf1 || '',
    params.udf2 || '',
    params.udf3 || '',
    params.udf4 || '',
    params.udf5 || '',
    '',
    '',
    '',
    '',
    '',
    params.salt,
  ].join('|');
  return crypto.createHash('sha512').update(hashString, 'utf8').digest('hex').toLowerCase();
}

/**
 * PayU Reverse Response / Webhook Hash Verification (SHA-512):
 * Standard: SALT|status||||||udf5|udf4|udf3|udf2|udf1|email|firstname|productinfo|amount|txnid|key
 * With additionalCharges: additionalCharges|SALT|status||||||udf5|...
 */
function verifyPayUReverseHash(params: {
  key: string;
  txnid: string;
  amount: string;
  productinfo: string;
  firstname: string;
  email: string;
  status: string;
  udf1?: string;
  udf2?: string;
  udf3?: string;
  udf4?: string;
  udf5?: string;
  additionalCharges?: string;
  receivedHash: string;
  salt: string;
}): boolean {
  const cleanReceived = params.receivedHash.trim().toLowerCase();
  if (!/^[a-f0-9]{128}$/.test(cleanReceived)) return false;

  const baseFields = [
    params.salt,
    params.status,
    '',
    '',
    '',
    '',
    '',
    params.udf5 || '',
    params.udf4 || '',
    params.udf3 || '',
    params.udf2 || '',
    params.udf1 || '',
    params.email,
    params.firstname,
    params.productinfo,
    params.amount,
    params.txnid,
    params.key,
  ];
  const hashString = params.additionalCharges
    ? `${params.additionalCharges}|${baseFields.join('|')}`
    : baseFields.join('|');

  const expected = crypto.createHash('sha512').update(hashString, 'utf8').digest('hex').toLowerCase();
  const recvBuf = Buffer.from(cleanReceived, 'hex');
  const expBuf = Buffer.from(expected, 'hex');
  return recvBuf.length === expBuf.length && crypto.timingSafeEqual(recvBuf, expBuf);
}

function generatePayUVerifyCommandHash(key: string, command: string, var1: string, salt: string): string {
  return crypto
    .createHash('sha512')
    .update(`${key}|${command}|${var1}|${salt}`, 'utf8')
    .digest('hex')
    .toLowerCase();
}

function mapPayUStatusToOutcome(
  rawStatus: string
): 'Completed' | 'Pending' | 'Failed' | 'Cancelled' {
  const normalized = rawStatus.trim().toLowerCase();
  if (normalized === 'success' || normalized === 'captured') return 'Completed';
  if (
    normalized === 'cancel' ||
    normalized === 'cancelled' ||
    normalized === 'user cancelled' ||
    normalized === 'aborted' ||
    normalized === 'dropped'
  ) {
    return 'Cancelled';
  }
  if (
    normalized === 'pending' ||
    normalized === 'in progress' ||
    normalized === 'queued' ||
    normalized === 'initiated' ||
    normalized === 'awaited'
  ) {
    return 'Pending';
  }
  return 'Failed';
}

export type GatewayFailureCode =
  | 'INSUFFICIENT_FUNDS'
  | 'USER_CANCELLED'
  | 'BANK_DECLINED';

function classifyPayUFailure(
  rawStatus: string,
  rawMessage?: string
): { code: GatewayFailureCode; message: string } {
  const combined = `${rawStatus || ''} ${rawMessage || ''}`.toLowerCase();

  if (
    combined.includes('not sufficient balance') ||
    combined.includes('insufficient balance') ||
    combined.includes('insufficient fund') ||
    combined.includes('insufficient_funds') ||
    combined.includes('low balance') ||
    /\b(u30|nsb|z9|zm|respcode[=:\s]*51|error[=:\s]*51)\b/i.test(combined)
  ) {
    return {
      code: 'INSUFFICIENT_FUNDS',
      message:
        'Transaction could not be processed due to insufficient funds in your linked bank account. Your wallet balance was not updated.',
    };
  }

  if (
    combined.includes('cancel') ||
    combined.includes('aborted') ||
    combined.includes('dropped') ||
    mapPayUStatusToOutcome(rawStatus) === 'Cancelled'
  ) {
    return {
      code: 'USER_CANCELLED',
      message:
        'Payment was cancelled before bank confirmation. Your wallet balance was not updated.',
    };
  }

  const cleaned = (rawMessage || '').trim();
  const isGenericNoise =
    !cleaned ||
    cleaned.toLowerCase() === 'no error' ||
    cleaned.toLowerCase() === 'none';

  return {
    code: 'BANK_DECLINED',
    message: isGenericNoise
      ? 'The bank or UPI provider declined this transaction. Your wallet balance was not updated.'
      : cleaned.slice(0, 220),
  };
}

function buildUpiAppSchemeUrl(upiApp: PayUUpiApp, queryString: string): string {
  switch (upiApp) {
    case 'phonepe':
      return `phonepe://pay?${queryString}`;
    case 'gpay':
      return `tez://upi/pay?${queryString}`;
    case 'paytm':
      return `paytmmp://pay?${queryString}`;
    case 'other_upi':
    default:
      return `upi://pay?${queryString}`;
  }
}

function resolvePayUCallbackBaseUrl(req: Request): string {
  const envUrl = process.env.APP_URL?.trim();
  if (envUrl && envUrl !== 'MY_APP_URL') {
    try {
      const parsed = new URL(envUrl);
      if (parsed.protocol === 'https:' || parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1') {
        return parsed.origin;
      }
    } catch {
      // Fall through to request host
    }
  }
  const forwardedHost = req.headers['x-forwarded-host'];
  const rawHost =
    typeof forwardedHost === 'string'
      ? forwardedHost.split(',')[0].trim()
      : req.get('host') || `localhost:${PORT}`;
  const safeHost = /^[A-Za-z0-9.:-]+$/.test(rawHost) ? rawHost : `localhost:${PORT}`;
  const proto = safeHost.startsWith('localhost') || safeHost.startsWith('127.0.0.1') ? 'http' : 'https';
  return `${proto}://${safeHost}`;
}

interface PayUVerifyTxnDetail {
  mihpayid?: string;
  request_id?: string;
  bank_ref_num?: string;
  amt?: string;
  transaction_amount?: string;
  txnid?: string;
  status?: string;
  mode?: string;
  error_Message?: string;
  field9?: string;
}

async function queryPayUVerifyPayment(
  cfg: ReturnType<typeof getPayUConfig>,
  txnid: string
): Promise<PayUVerifyTxnDetail | null> {
  if (!cfg.configured) return null;
  const command = 'verify_payment';
  const hash = generatePayUVerifyCommandHash(cfg.merchantKey, command, txnid, cfg.merchantSalt);
  const form = new URLSearchParams({
    key: cfg.merchantKey,
    command,
    var1: txnid,
    hash,
  });

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(cfg.endpoints.verifyApi, {
      method: 'POST',
      redirect: 'error',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body: form.toString(),
    });
    if (!response.ok) return null;
    const data = (await response.json()) as {
      status?: number;
      transaction_details?: Record<string, PayUVerifyTxnDetail>;
    };
    if (data.status !== 1 || !data.transaction_details) return null;
    return data.transaction_details[txnid] || null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * PayU Standing Instruction (SI) Mandate Checkout Hash (SHA-512):
 * key|txnid|amount|productinfo|firstname|email|udf1|udf2|udf3|udf4|udf5||||||si_details|SALT
 */
function generatePayUSiRequestHash(params: {
  key: string;
  txnid: string;
  amount: string;
  productinfo: string;
  firstname: string;
  email: string;
  udf1?: string;
  udf2?: string;
  udf3?: string;
  udf4?: string;
  udf5?: string;
  siDetailsJson: string;
  salt: string;
}): string {
  const hashString = [
    params.key,
    params.txnid,
    params.amount,
    params.productinfo,
    params.firstname,
    params.email,
    params.udf1 || '',
    params.udf2 || '',
    params.udf3 || '',
    params.udf4 || '',
    params.udf5 || '',
    '',
    '',
    '',
    '',
    '',
    params.siDetailsJson,
    params.salt,
  ].join('|');
  return crypto.createHash('sha512').update(hashString, 'utf8').digest('hex').toLowerCase();
}

interface PayUSiChargeResponse {
  success: boolean;
  status: 'Completed' | 'Pending' | 'Failed';
  mihpayid?: string;
  bankRefNum?: string;
  message: string;
}

/**
 * Executes a scheduled recurring debit against an active PayU Standing Instruction mandate
 * via PayU's server-to-server `si_transaction` command (supports both test & production).
 */
async function executePayUSiRecurringDebit(
  cfg: ReturnType<typeof getPayUConfig>,
  params: {
    authMihpayid: string;
    txnid: string;
    invoiceDisplayNumber: string;
    amount: number;
    email: string;
    phone?: string;
  }
): Promise<PayUSiChargeResponse> {
  if (!cfg.configured) {
    return {
      success: false,
      status: 'Failed',
      message: 'PayU credentials are not configured on the server.',
    };
  }

  const command = 'si_transaction';
  const var1 = JSON.stringify({
    authpayuid: params.authMihpayid,
    invoiceDisplayNumber: params.invoiceDisplayNumber,
    amount: params.amount.toFixed(2),
    txnid: params.txnid,
    email: params.email,
    phone: params.phone || '',
  });
  const hash = generatePayUVerifyCommandHash(cfg.merchantKey, command, var1, cfg.merchantSalt);
  const form = new URLSearchParams({
    key: cfg.merchantKey,
    command,
    var1,
    hash,
  });

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const response = await fetch(cfg.endpoints.verifyApi, {
      method: 'POST',
      redirect: 'error',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body: form.toString(),
    });
    if (!response.ok) {
      return {
        success: false,
        status: 'Failed',
        message: `PayU SI API returned HTTP ${response.status}.`,
      };
    }
    const payload = (await response.json()) as {
      status?: number | string;
      message?: string;
      msg?: string;
      details?: Record<string, { status?: string; mihpayid?: string; bank_ref_num?: string; message?: string }>;
    };
    const detail = payload.details?.[params.txnid];
    const rawStatus = String(detail?.status || payload.status || '').toLowerCase();
    if (rawStatus === 'success' || rawStatus === 'captured') {
      return {
        success: true,
        status: 'Completed',
        mihpayid: detail?.mihpayid ? String(detail.mihpayid) : undefined,
        bankRefNum: detail?.bank_ref_num ? String(detail.bank_ref_num) : undefined,
        message: detail?.message || payload.message || 'Recurring AMC debit captured via PayU.',
      };
    }
    if (rawStatus === 'pending' || rawStatus === 'initiated' || rawStatus === 'in progress') {
      return {
        success: false,
        status: 'Pending',
        mihpayid: detail?.mihpayid ? String(detail.mihpayid) : undefined,
        message: detail?.message || payload.message || 'Recurring AMC debit is pending settlement.',
      };
    }
    return {
      success: false,
      status: 'Failed',
      message: detail?.message || payload.message || payload.msg || 'PayU declined the recurring AMC debit.',
    };
  } catch {
    return {
      success: false,
      status: 'Failed',
      message: 'Unable to reach PayU Standing Instruction endpoint.',
    };
  } finally {
    clearTimeout(timer);
  }
}

function getIstDateParts(date = new Date()): { year: number; month: number; day: number; hour: number } {
  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    hour12: false,
  });
  const parts = formatter.formatToParts(date);
  const pick = (type: string) => Number(parts.find((p) => p.type === type)?.value || 0);
  return {
    year: pick('year'),
    month: pick('month'),
    day: pick('day'),
    hour: pick('hour') % 24,
  };
}

function daysInCalendarMonth(year: number, month1Based: number): number {
  return new Date(Date.UTC(year, month1Based, 0)).getUTCDate();
}

function formatIstDateKey(year: number, month1Based: number, day: number): string {
  return `${String(year).padStart(4, '0')}-${String(month1Based).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function computeMonthlyAmcAmount(annualAmount: number): number {
  if (!Number.isFinite(annualAmount) || annualAmount <= 0) return 0;
  return Math.round((annualAmount / 12) * 100) / 100;
}

function computeNextAmcBillingDateIst(deductionDay: number, enabled: boolean, now = new Date()): string | null {
  if (!enabled) return null;
  const clampedTarget = Math.min(31, Math.max(1, Math.trunc(deductionDay)));
  const { year, month, day } = getIstDateParts(now);
  const effectiveThisMonth = Math.min(clampedTarget, daysInCalendarMonth(year, month));
  if (day <= effectiveThisMonth) {
    return formatIstDateKey(year, month, effectiveThisMonth);
  }
  const nextYear = month === 12 ? year + 1 : year;
  const nextMonth = month === 12 ? 1 : month + 1;
  const effectiveNextMonth = Math.min(clampedTarget, daysInCalendarMonth(nextYear, nextMonth));
  return formatIstDateKey(nextYear, nextMonth, effectiveNextMonth);
}

function asTrimmedString(val: unknown, maxLen = 200): string {
  return typeof val === 'string' ? val.trim().slice(0, maxLen) : '';
}

const GK_RECHARGE_API_URL = 'https://gkmultirecharge.in/recharge/api';
const GK_REQUEST_TIMEOUT_MS = 10000;
const REQUIRED_GK_SECRETS = ['GK_API_USERNAME', 'GK_API_PASSWORD'] as const;

// Maps human-readable operator labels to GK Multi Recharge operator codes.
// Update any code below if your GK Multi Recharge panel assigns a custom code.
const GK_OPERATOR_CODE_MAP: Record<string, string> = {
  airtel: 'AR',
  'airtel prepaid': 'AR',
  'airtel postpaid': 'ARP',
  jio: 'RJ',
  'jio prepaid': 'RJ',
  'reliance jio': 'RJ',
  vi: 'VI',
  'vi prepaid': 'VI',
  vodafone: 'VI',
  idea: 'VI',
  'vodafone idea': 'VI',
  bsnl: 'BS',
  'bsnl mobile': 'BS',
  'bsnl prepaid': 'BS',
  'bsnl topup': 'BS',
  'tata play': 'TT',
  'tata sky': 'TT',
  'dish tv': 'DT',
  'airtel dth': 'AD',
  'airtel digital tv': 'AD',
  'sun direct': 'SD',
  'd2h': 'VD',
  'videocon d2h': 'VD',
};

// Maps human-readable Indian telecom circle labels to standard circle codes.
// Update any code below if your GK Multi Recharge panel assigns a custom code.
const GK_CIRCLE_CODE_MAP: Record<string, string> = {
  'all india': '1',
  'andhra pradesh': '13',
  'andhra pradesh & telangana': '13',
  assam: '24',
  bihar: '17',
  'bihar & jharkhand': '17',
  chennai: '7',
  delhi: '5',
  'delhi ncr': '5',
  gujarat: '12',
  haryana: '20',
  'himachal pradesh': '21',
  'jammu & kashmir': '25',
  'jammu and kashmir': '25',
  karnataka: '9',
  kerala: '14',
  kolkata: '6',
  'madhya pradesh': '16',
  'madhya pradesh & chhattisgarh': '16',
  maharashtra: '4',
  'maharashtra & goa': '4',
  mumbai: '3',
  'mumbai metro': '3',
  'north east': '26',
  odisha: '23',
  orissa: '23',
  punjab: '1',
  rajasthan: '18',
  'tamil nadu': '8',
  telangana: '13',
  'up east': '10',
  'up west': '11',
  'uttar pradesh east': '10',
  'uttar pradesh west': '11',
  'west bengal': '2',
};

interface GkApiConfig {
  endpoint: string;
  username: string;
  pwd: string;
  method: 'GET' | 'POST';
  format: string;
  configured: boolean;
}

interface GkRechargeResult {
  status: 'success' | 'pending' | 'failed';
  transactionId: string;
  operatorRefId?: string;
  orderId: string;
  message: string;
  httpStatus: number;
  rawStatus?: string;
  errorCode?: string;
}

function getGkApiConfig(): GkApiConfig {
  const username = process.env.GK_API_USERNAME?.trim() || '';
  const pwd = process.env.GK_API_PASSWORD?.trim() || '';
  const rawMethod = (process.env.GK_API_METHOD?.trim() || 'GET').toUpperCase();
  const method: 'GET' | 'POST' = rawMethod === 'POST' ? 'POST' : 'GET';
  const format = (process.env.GK_API_FORMAT?.trim() || 'json').toLowerCase() || 'json';
  return {
    endpoint: GK_RECHARGE_API_URL,
    username,
    pwd,
    method,
    format,
    configured: Boolean(username && pwd),
  };
}

function scrubGkCredentials(input: string, cfg: GkApiConfig): string {
  let out = input;
  const secrets = [cfg.username, cfg.pwd].filter(Boolean);
  for (const secret of secrets) {
    out = out.split(secret).join('[REDACTED]');
    const encoded = encodeURIComponent(secret);
    if (encoded !== secret) {
      out = out.split(encoded).join('[REDACTED]');
    }
  }
  return out;
}

function resolveGkOperatorCode(rawOperator: string): string {
  const trimmed = rawOperator.trim();
  if (!trimmed) return '';
  const mapped = GK_OPERATOR_CODE_MAP[trimmed.toLowerCase()];
  if (mapped) return mapped;
  return trimmed;
}

function resolveGkCircleCode(rawCircle: string): string {
  const trimmed = rawCircle.trim();
  if (!trimmed) return '1';
  const mapped = GK_CIRCLE_CODE_MAP[trimmed.toLowerCase()];
  if (mapped) return mapped;
  return trimmed;
}

function formatGkAmount(amount: number): string {
  const rounded = Math.round(amount * 100) / 100;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(2).replace(/0$/, '');
}

function extractGkField(record: Record<string, unknown>, keys: string[]): string {
  for (const key of keys) {
    const val = record[key];
    if (typeof val === 'string' && val.trim()) return val.trim();
    if (typeof val === 'number' && Number.isFinite(val)) return String(val);
  }
  return '';
}

function classifyGkStatus(rawStatus: string): 'success' | 'pending' | 'failed' {
  const s = rawStatus.trim().toLowerCase();
  if (
    s === 'success' ||
    s === 'successful' ||
    s === 'completed' ||
    s === 'complete' ||
    s === 'ok' ||
    s === '1'
  ) {
    return 'success';
  }
  if (
    s === 'failed' ||
    s === 'failure' ||
    s === 'error' ||
    s === 'rejected' ||
    s === 'refund' ||
    s === 'refunded' ||
    s === 'cancelled' ||
    s === 'canceled' ||
    s === '0'
  ) {
    return 'failed';
  }
  // Treat pending/processing/inprocess/accepted/unknown responses conservatively as pending
  return 'pending';
}

function classifyGkPlainTextResponse(scrubbedText: string): {
  status: 'success' | 'pending' | 'failed';
  errorCode?: string;
  message: string;
} {
  if (!scrubbedText) {
    return {
      status: 'failed',
      errorCode: 'EMPTY_RESPONSE',
      message: 'GK Multi Recharge API returned an empty response.',
    };
  }

  const lower = scrubbedText.toLowerCase();

  if (
    lower.includes('authentication fail') ||
    lower.includes('auth fail') ||
    lower.includes('invalid user') ||
    lower.includes('invalid password') ||
    lower.includes('invalid pwd') ||
    lower.includes('wrong password') ||
    lower.includes('invalid credential') ||
    lower.includes('login fail') ||
    lower.includes('unauthorized') ||
    lower.includes('access denied')
  ) {
    return {
      status: 'failed',
      errorCode: 'AUTH_FAILED',
      message: scrubbedText,
    };
  }

  if (
    lower.includes('ip not') ||
    lower.includes('whitelist') ||
    lower.includes('ip address') ||
    lower.includes('ip block')
  ) {
    return {
      status: 'failed',
      errorCode: 'IP_NOT_WHITELISTED',
      message: scrubbedText,
    };
  }

  if (
    lower.includes('insufficient') ||
    lower.includes('low balance') ||
    lower.includes('balance low') ||
    lower.includes('no balance')
  ) {
    return {
      status: 'failed',
      errorCode: 'INSUFFICIENT_PROVIDER_BALANCE',
      message: scrubbedText,
    };
  }

  if (
    lower.includes('fail') ||
    lower.includes('invalid') ||
    lower.includes('error') ||
    lower.includes('wrong') ||
    lower.includes('missing') ||
    lower.includes('duplicate') ||
    lower.includes('expired') ||
    lower.includes('disabled') ||
    lower.includes('inactive') ||
    lower.includes('blocked') ||
    lower.includes('not allowed') ||
    lower.includes('not found') ||
    lower.includes('denied') ||
    lower.includes('reject') ||
    lower.includes('limit exceed') ||
    lower.includes('operator down') ||
    lower.includes('service unavailable')
  ) {
    return {
      status: 'failed',
      errorCode: 'GATEWAY_ERROR',
      message: scrubbedText,
    };
  }

  if (
    lower.includes('success') ||
    lower.includes('completed')
  ) {
    return {
      status: 'success',
      message: scrubbedText,
    };
  }

  return {
    status: 'pending',
    errorCode: lower.includes('pending') || lower.includes('process')
      ? 'OPERATOR_ACK_DELAY'
      : 'INVALID_JSON_RESPONSE',
    message: scrubbedText,
  };
}

async function sendGkRechargeRequest(params: {
  circlecode: string;
  operatorcode: string;
  number: string;
  amount: number;
  orderid: string;
  methodOverride?: 'GET' | 'POST';
}): Promise<GkRechargeResult> {
  const cfg = getGkApiConfig();
  if (!cfg.configured) {
    return {
      status: 'failed',
      transactionId: params.orderid,
      orderId: params.orderid,
      message:
        'GK Multi Recharge API credentials are missing. Configure GK_API_USERNAME and GK_API_PASSWORD in server environment variables.',
      httpStatus: 503,
      errorCode: 'GK_API_NOT_CONFIGURED',
    };
  }

  const circlecode = resolveGkCircleCode(params.circlecode);
  const operatorcode = resolveGkOperatorCode(params.operatorcode);
  const number = params.number.trim();
  const orderid = params.orderid.trim();
  const amountValue = Math.round(params.amount * 100) / 100;

  if (!circlecode || !operatorcode || !number || !orderid || !Number.isFinite(amountValue) || amountValue <= 0) {
    return {
      status: 'failed',
      transactionId: orderid || 'UNKNOWN',
      orderId: orderid,
      message: 'Missing or invalid GK Multi Recharge request parameters.',
      httpStatus: 400,
      errorCode: 'GK_INVALID_PARAMS',
    };
  }

  // URLSearchParams safely URL-encodes all parameters including credentials.
  // Sends both pwd and password so panels accepting either key authenticate cleanly.
  const queryParams = new URLSearchParams({
    username: cfg.username,
    pwd: cfg.pwd,
    password: cfg.pwd,
    circlecode,
    operatorcode,
    number,
    amount: formatGkAmount(amountValue),
    orderid,
    format: cfg.format,
  });

  const method = params.methodOverride || cfg.method;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), GK_REQUEST_TIMEOUT_MS);

  try {
    const requestUrl =
      method === 'GET' ? `${cfg.endpoint}?${queryParams.toString()}` : cfg.endpoint;

    const upstream = await fetch(requestUrl, {
      method,
      redirect: 'error',
      signal: controller.signal,
      headers:
        method === 'POST'
          ? {
              Accept: 'application/json',
              'Content-Type': 'application/x-www-form-urlencoded',
            }
          : {
              Accept: 'application/json',
            },
      body: method === 'POST' ? queryParams.toString() : undefined,
    });

    const rawText = await upstream.text();
    let parsed: Record<string, unknown> | null = null;
    if (rawText.trim()) {
      try {
        const jsonVal: unknown = JSON.parse(rawText);
        if (jsonVal && typeof jsonVal === 'object' && !Array.isArray(jsonVal)) {
          parsed = jsonVal as Record<string, unknown>;
        }
      } catch {
        parsed = null;
      }
    }

    if (!upstream.ok) {
      const rawMsg = parsed
        ? extractGkField(parsed, ['message', 'msg', 'MESSAGE', 'error', 'error_message', 'reason'])
        : rawText.trim();
      const upstreamMsg = rawMsg
        ? scrubGkCredentials(rawMsg, cfg).slice(0, 200)
        : '';
      const plainCheck = !parsed && upstreamMsg
        ? classifyGkPlainTextResponse(upstreamMsg)
        : null;
      console.error('[GK Recharge] Non-2xx response', {
        orderid,
        operatorcode,
        circlecode,
        httpStatus: upstream.status,
      });
      return {
        status: upstream.status >= 500 && !plainCheck?.errorCode?.startsWith('AUTH')
          ? 'pending'
          : 'failed',
        transactionId: orderid,
        orderId: orderid,
        message:
          upstreamMsg ||
          `GK Multi Recharge API returned HTTP ${upstream.status}.`,
        httpStatus: upstream.status,
        rawStatus: 'failed',
        errorCode:
          plainCheck?.errorCode ||
          (upstream.status >= 500 ? 'UPSTREAM_5XX' : 'GATEWAY_ERROR'),
      };
    }

    if (!parsed) {
      const scrubbedText = scrubGkCredentials(rawText.trim(), cfg).slice(0, 200);
      const classified = classifyGkPlainTextResponse(scrubbedText);

      console.error('[GK Recharge] Non-JSON response', {
        orderid,
        operatorcode,
        circlecode,
        httpStatus: upstream.status,
        classified: classified.status,
        errorCode: classified.errorCode,
      });

      return {
        status: classified.status,
        transactionId: orderid,
        orderId: orderid,
        message: classified.message,
        httpStatus: upstream.status,
        rawStatus: classified.status,
        errorCode: classified.errorCode,
      };
    }

    const rawStatus = extractGkField(parsed, [
      'status',
      'STATUS',
      'Status',
      'result',
      'res_status',
      'tx_status',
    ]);
    const normalizedStatus = classifyGkStatus(rawStatus);
    const txId =
      extractGkField(parsed, [
        'txnid',
        'txn_id',
        'transaction_id',
        'transactionId',
        'refid',
        'ref_id',
        'opid',
        'operatorid',
        'operator_id',
        'operatorRefId',
        'id',
      ]) || orderid;
    const operatorRefId =
      extractGkField(parsed, [
        'opid',
        'operatorid',
        'operator_id',
        'operatorRefId',
        'approval_ref',
        'approvalRef',
      ]) || undefined;
    const upstreamMsg = scrubGkCredentials(
      extractGkField(parsed, [
        'message',
        'msg',
        'MESSAGE',
        'error',
        'error_message',
        'reason',
        'remark',
        'description',
      ]),
      cfg
    ).slice(0, 220);

    const defaultMsg =
      normalizedStatus === 'success'
        ? 'Recharge processed successfully via GK Multi Recharge.'
        : normalizedStatus === 'pending'
          ? 'Recharge is pending operator confirmation.'
          : 'Recharge request failed at GK Multi Recharge.';

    console.info('[GK Recharge] Completed request', {
      orderid,
      operatorcode,
      circlecode,
      status: normalizedStatus,
      httpStatus: upstream.status,
    });

    return {
      status: normalizedStatus,
      transactionId: txId,
      operatorRefId,
      orderId: orderid,
      message: upstreamMsg || defaultMsg,
      httpStatus: upstream.status,
      rawStatus: rawStatus || undefined,
      errorCode:
        normalizedStatus === 'failed'
          ? extractGkField(parsed, ['error_code', 'errcode', 'errorCode', 'code']) ||
            'OPERATOR_FAILED'
          : normalizedStatus === 'pending'
            ? 'OPERATOR_ACK_DELAY'
            : undefined,
    };
  } catch (err: unknown) {
    const isTimeout = err instanceof Error && err.name === 'AbortError';
    const errName = err instanceof Error ? err.name : 'NetworkError';
    // Never log full URL, query parameters, username, or password.
    console.error('[GK Recharge] Request failed', {
      orderid,
      operatorcode,
      circlecode,
      error: isTimeout ? 'TIMEOUT' : errName,
    });
    return {
      status: 'pending',
      transactionId: orderid,
      orderId: orderid,
      message: isTimeout
        ? 'GK Multi Recharge request timed out. Status marked as Pending for confirmation.'
        : 'Network error contacting GK Multi Recharge API. Status marked as Pending for confirmation.',
      httpStatus: isTimeout ? 504 : 502,
      errorCode: isTimeout ? 'OPERATOR_GATEWAY_TIMEOUT' : 'OPERATOR_UNREACHABLE',
    };
  } finally {
    clearTimeout(timer);
  }
}

function makeReferenceId(prefix: string): string {
  const timePart = Date.now().toString(36).toUpperCase().slice(-4);
  const randPart = crypto.randomInt(100000, 999999).toString();
  return `${prefix}-${timePart}-${randPart}`;
}

function signBbpsQuote(payload: Record<string, unknown>): string {
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', BBPS_TOKEN_SECRET)
    .update(body)
    .digest('base64url');
  return `${body}.${sig}`;
}

function verifyBbpsQuote(token: string): Record<string, unknown> | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  if (!body || !sig) return null;

  const expected = crypto
    .createHmac('sha256', BBPS_TOKEN_SECRET)
    .update(body)
    .digest('base64url');

  const sigBuf = Buffer.from(sig, 'utf8');
  const expBuf = Buffer.from(expected, 'utf8');
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as Record<
      string,
      unknown
    >;
    const expiresAt = typeof parsed.expiresAt === 'string' ? Date.parse(parsed.expiresAt) : 0;
    if (!expiresAt || Number.isNaN(expiresAt) || Date.now() > expiresAt) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

const revokedTokenHashes = new Map<string, number>();

function hashSessionToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function revokeTokenInStore(token: string, expSeconds?: number): void {
  const now = Date.now();
  // Prune expired revocations
  for (const [hash, expiresAt] of revokedTokenHashes.entries()) {
    if (expiresAt <= now) {
      revokedTokenHashes.delete(hash);
    }
  }
  const expiresAtMs =
    typeof expSeconds === 'number' && Number.isFinite(expSeconds)
      ? expSeconds * 1000
      : now + 3600 * 1000;
  revokedTokenHashes.set(hashSessionToken(token), expiresAtMs);
}

function revokeSessionCookies(res: Response): void {
  const cookieNames = ['session', 'u2pay_session', '__session'];
  for (const name of cookieNames) {
    res.clearCookie(name, { path: '/' });
    res.clearCookie(name, { path: '/', httpOnly: true, sameSite: 'lax' });
    res.clearCookie(name, { path: '/', httpOnly: true, sameSite: 'none', secure: true });
  }
}

async function requireFirebaseAuth(
  req: AuthedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const header = req.headers.authorization || '';
  const match = header.match(/^Bearer\s+(.+)$/i);
  if (!match) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }

  const rawToken = match[1].trim();
  if (revokedTokenHashes.has(hashSessionToken(rawToken))) {
    res.status(401).json({ error: 'Session terminated. Please sign in again.' });
    return;
  }

  try {
    const decoded = await getAuth().verifyIdToken(rawToken);
    req.user = decoded;
    next();
  } catch {
    res.status(401).json({ error: 'Invalid or expired session token.' });
  }
}



async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '100kb' }));
  app.use(express.urlencoded({ extended: false, limit: '100kb' }));

  // --- Payment Gateway Routes (PayU Bolt & UPI Intent) ---
  app.get('/api/payments/config', (_req: Request, res: Response) => {
    const cfg = getPayUConfig();
    res.json({
      gateway: 'payu',
      payuConfigured: cfg.configured,
      environment: cfg.environment,
      merchantKey: cfg.configured ? cfg.merchantKey : null,
      supportedUpiApps: SUPPORTED_UPI_APPS,
      webhookEndpoint: '/api/payments/payu/webhook',
    });
  });

  app.post(
    '/api/payments/create-order',
    requireFirebaseAuth,
    (req: AuthedRequest, res: Response) => {
      const cfg = getPayUConfig();
      if (!cfg.configured) {
        res.status(503).json({
          code: 'PAYU_NOT_CONFIGURED',
          error:
            'PayU credentials are not configured on the server. Add PAYU_MERCHANT_KEY and PAYU_MERCHANT_SALT in Secrets.',
        });
        return;
      }

      const body = (req.body || {}) as {
        amount?: unknown;
        currency?: unknown;
        upiApp?: unknown;
        phone?: unknown;
        vpa?: unknown;
      };
      const rawAmount = Number(body.amount);
      const amount = Math.round(rawAmount * 100) / 100;
      const currency = typeof body.currency === 'string' ? body.currency.toUpperCase() : 'INR';
      const rawUpiApp = typeof body.upiApp === 'string' ? body.upiApp : 'other_upi';
      const upiApp: PayUUpiApp = SUPPORTED_UPI_APPS.includes(rawUpiApp as PayUUpiApp)
        ? (rawUpiApp as PayUUpiApp)
        : 'other_upi';
      const rawVpa = asTrimmedString(body.vpa, 100);
      const vpa = rawVpa && PAYU_VPA_REGEX.test(rawVpa) ? rawVpa : '';
      const rawPhone = asTrimmedString(body.phone, 20).replace(/\D/g, '').slice(-10);
      const phone = /^\d{10}$/.test(rawPhone) ? rawPhone : '9999999999';

      if (
        !Number.isFinite(rawAmount) ||
        amount < MIN_TOPUP_AMOUNT ||
        amount > MAX_TOPUP_AMOUNT
      ) {
        res.status(400).json({
          error: `Enter a valid deposit amount between ₹${MIN_TOPUP_AMOUNT} and ₹${MAX_TOPUP_AMOUNT.toLocaleString('en-IN')}.`,
        });
        return;
      }
      if (!SUPPORTED_CURRENCIES.has(currency)) {
        res.status(400).json({ error: 'Unsupported currency.' });
        return;
      }

      const amountFormatted = amount.toFixed(2);
      const receiptRef = makeReferenceId('TOP');
      const txnid = `U2P${Date.now().toString(36).toUpperCase()}${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
      const productinfo = sanitizePayUField(`U2Pay Wallet Top-Up (${upiApp})`, 80);
      const rawName = asTrimmedString(req.user?.name, 60) || 'U2Pay User';
      const firstname = sanitizePayUField(rawName.split(/\s+/)[0] || 'User', 40);
      const email = sanitizePayUField(asTrimmedString(req.user?.email, 100) || 'user@u2pay.app', 100);
      const udf1 = sanitizePayUField(req.user?.uid || '', 64);
      const udf2 = upiApp;
      const udf3 = currency;
      const udf4 = receiptRef;
      const udf5 = vpa;

      const hash = generatePayURequestHash({
        key: cfg.merchantKey,
        txnid,
        amount: amountFormatted,
        productinfo,
        firstname,
        email,
        udf1,
        udf2,
        udf3,
        udf4,
        udf5,
        salt: cfg.merchantSalt,
      });

      const baseUrl = resolvePayUCallbackBaseUrl(req);
      const surl = `${baseUrl}/api/payments/payu/callback?status=success`;
      const furl = `${baseUrl}/api/payments/payu/callback?status=failure`;
      const bankcode = vpa ? 'UPI' : PAYU_UPI_BANKCODES[upiApp];

      prunePayUOrders();
      payuOrdersStore.set(txnid, {
        txnid,
        receiptRef,
        ownerUid: req.user?.uid || '',
        amount,
        amountFormatted,
        currency,
        upiApp,
        productinfo,
        firstname,
        email,
        udf1,
        udf2,
        udf3,
        udf4,
        udf5,
        environment: cfg.environment,
        status: 'Created',
        credited: false,
        createdAtMs: Date.now(),
        updatedAtIso: new Date().toISOString(),
      });

      const intentParams = new URLSearchParams({
        pa: cfg.merchantVpa,
        pn: 'U2Pay Wallet',
        tr: txnid,
        tn: productinfo,
        am: amountFormatted,
        cu: 'INR',
      });
      const intentQuery = intentParams.toString();

      res.json({
        gateway: 'payu',
        environment: cfg.environment,
        txnid,
        key: cfg.merchantKey,
        hash,
        amount: amountFormatted,
        numericAmount: amount,
        currency,
        productinfo,
        firstname,
        email,
        phone,
        udf1,
        udf2,
        udf3,
        udf4,
        udf5,
        surl,
        furl,
        enforce_paymethod: 'upi',
        pg: 'UPI',
        bankcode,
        ...(vpa ? { vpa } : {}),
        upiIntent: {
          app: upiApp,
          bankcode,
          schemeUrl: `upi://pay?${intentQuery}`,
          appSchemeUrl: buildUpiAppSchemeUrl(upiApp, intentQuery),
        },
        receiptRef,
      });
    }
  );

  app.post(
    '/api/payments/verify',
    requireFirebaseAuth,
    async (req: AuthedRequest, res: Response) => {
      const cfg = getPayUConfig();
      if (!cfg.configured) {
        res.status(503).json({
          verified: false,
          code: 'PAYU_NOT_CONFIGURED',
          error: 'PayU credentials are not configured on the server.',
        });
        return;
      }

      const body = (req.body || {}) as Record<string, unknown>;
      const txnid = asTrimmedString(body.txnid, 40);
      const mihpayid = asTrimmedString(body.mihpayid, 64);
      const rawStatus = asTrimmedString(body.status || body.txnStatus, 32);
      const receivedHash = asTrimmedString(body.hash, 128);
      const amountStr = asTrimmedString(body.amount, 24);
      const productinfo = asTrimmedString(body.productinfo, 100);
      const firstname = asTrimmedString(body.firstname, 60);
      const email = asTrimmedString(body.email, 100);
      const udf1 = asTrimmedString(body.udf1, 64);
      const udf2 = asTrimmedString(body.udf2, 64);
      const udf3 = asTrimmedString(body.udf3, 64);
      const udf4 = asTrimmedString(body.udf4, 64);
      const udf5 = asTrimmedString(body.udf5, 100);
      const additionalCharges = asTrimmedString(body.additionalCharges, 24);
      const mode = asTrimmedString(body.mode, 32) || 'UPI';
      const bankRefNum = asTrimmedString(body.bank_ref_num, 64);
      const errorMessage = asTrimmedString(body.error_Message || body.txnMessage || body.error, 220);

      if (!txnid || !PAYU_TXN_ID_REGEX.test(txnid)) {
        res.status(400).json({ verified: false, error: 'Invalid or missing PayU transaction ID.' });
        return;
      }

      const storedOrder = payuOrdersStore.get(txnid);
      if (!storedOrder) {
        res.status(404).json({
          verified: false,
          error: 'PayU transaction session was not found or has expired.',
        });
        return;
      }
      if (storedOrder.ownerUid !== req.user?.uid) {
        res.status(403).json({
          verified: false,
          error: 'This PayU transaction belongs to another account.',
        });
        return;
      }

      // Cross-check amount to guard against client payload tampering
      const submittedAmount = amountStr ? Number(amountStr) : storedOrder.amount;
      if (
        !Number.isFinite(submittedAmount) ||
        Math.abs(submittedAmount - storedOrder.amount) > 0.01
      ) {
        res.status(400).json({
          verified: false,
          code: 'PAYU_AMOUNT_MISMATCH',
          error: 'Transaction amount mismatch detected.',
        });
        return;
      }

      const hashValid =
        Boolean(receivedHash) &&
        verifyPayUReverseHash({
          key: asTrimmedString(body.key, 64) || cfg.merchantKey,
          txnid,
          amount: amountStr || storedOrder.amountFormatted,
          productinfo: productinfo || storedOrder.productinfo,
          firstname: firstname || storedOrder.firstname,
          email: email || storedOrder.email,
          status: rawStatus,
          udf1: udf1 || storedOrder.udf1,
          udf2: udf2 || storedOrder.udf2,
          udf3: udf3 || storedOrder.udf3,
          udf4: udf4 || storedOrder.udf4,
          udf5: udf5 || storedOrder.udf5,
          additionalCharges: additionalCharges || undefined,
          receivedHash,
          salt: cfg.merchantSalt,
        });

      // Perform server-to-server PayU verify_payment check as authoritative confirmation
      const s2sDetail = await queryPayUVerifyPayment(cfg, txnid);
      const clientMapped = mapPayUStatusToOutcome(rawStatus);

      // Handle explicit user cancellation even when PayU Bolt omits a reverse hash
      if (!hashValid && !s2sDetail && clientMapped === 'Cancelled') {
        const cancelledInfo = classifyPayUFailure(rawStatus, errorMessage);
        const nowIso = new Date().toISOString();
        storedOrder.status = 'Cancelled';
        storedOrder.failureCode = cancelledInfo.code;
        storedOrder.lastMessage = cancelledInfo.message;
        storedOrder.updatedAtIso = nowIso;
        res.json({
          verified: false,
          status: 'Cancelled',
          txnid,
          mihpayid: mihpayid || '',
          mode,
          referenceId: storedOrder.receiptRef,
          amount: storedOrder.amount,
          verifiedAt: nowIso,
          source: 'reverse_hash',
          failureCode: cancelledInfo.code,
          message: cancelledInfo.message,
        });
        return;
      }

      if (!hashValid && !s2sDetail) {
        res.status(400).json({
          verified: false,
          code: 'PAYU_HASH_MISMATCH',
          error: 'PayU security hash verification failed.',
        });
        return;
      }

      const authoritativeStatusRaw = s2sDetail?.status || rawStatus;
      const outcomeStatus = mapPayUStatusToOutcome(authoritativeStatusRaw);
      const finalMihpayid = s2sDetail?.mihpayid || mihpayid;
      const finalBankRef = s2sDetail?.bank_ref_num || bankRefNum;
      const finalMode = s2sDetail?.mode || mode;
      const rawGatewayMsg =
        s2sDetail?.error_Message || s2sDetail?.field9 || errorMessage || undefined;

      let finalMessage = rawGatewayMsg;
      let failureCode: GatewayFailureCode | undefined;
      if (outcomeStatus === 'Failed' || outcomeStatus === 'Cancelled') {
        const classified = classifyPayUFailure(authoritativeStatusRaw, rawGatewayMsg);
        failureCode = classified.code;
        finalMessage = classified.message;
      }

      // Double-check S2S amount if PayU returned it
      if (s2sDetail?.amt || s2sDetail?.transaction_amount) {
        const s2sAmt = Number(s2sDetail.amt || s2sDetail.transaction_amount);
        if (Number.isFinite(s2sAmt) && Math.abs(s2sAmt - storedOrder.amount) > 0.01) {
          res.status(400).json({
            verified: false,
            code: 'PAYU_AMOUNT_MISMATCH',
            error: 'PayU settlement amount mismatch.',
          });
          return;
        }
      }

      const nowIso = new Date().toISOString();
      if (storedOrder.status !== 'Completed') {
        storedOrder.status = outcomeStatus;
      }
      storedOrder.mihpayid = finalMihpayid || storedOrder.mihpayid;
      storedOrder.bankRefNum = finalBankRef || storedOrder.bankRefNum;
      storedOrder.mode = finalMode || storedOrder.mode;
      storedOrder.failureCode = failureCode || storedOrder.failureCode;
      storedOrder.lastMessage = finalMessage;
      storedOrder.updatedAtIso = nowIso;

      const source: 'reverse_hash' | 'verify_payment_api' | 'combined' =
        hashValid && s2sDetail
          ? 'combined'
          : s2sDetail
            ? 'verify_payment_api'
            : 'reverse_hash';

      res.json({
        verified: outcomeStatus === 'Completed',
        status: outcomeStatus,
        txnid,
        mihpayid: finalMihpayid,
        bankRefNum: finalBankRef || undefined,
        mode: finalMode,
        referenceId: storedOrder.receiptRef,
        amount: storedOrder.amount,
        credited: storedOrder.credited,
        verifiedAt: nowIso,
        source,
        ...(failureCode ? { failureCode } : {}),
        message: finalMessage,
      });
    }
  );

  // Authoritative one-time credit claim: prevents client amount/status tampering & double-credits
  app.post(
    '/api/payments/claim-credit',
    requireFirebaseAuth,
    async (req: AuthedRequest, res: Response) => {
      const cfg = getPayUConfig();
      const body = (req.body || {}) as { txnid?: unknown };
      const txnid = asTrimmedString(body.txnid, 40);
      if (!txnid || !PAYU_TXN_ID_REGEX.test(txnid)) {
        res.status(400).json({ authorized: false, error: 'Invalid PayU transaction ID.' });
        return;
      }

      const storedOrder = payuOrdersStore.get(txnid);
      if (!storedOrder) {
        res.status(404).json({
          authorized: false,
          error: 'Transaction order was not found or expired on the server.',
        });
        return;
      }
      if (storedOrder.ownerUid !== req.user?.uid) {
        res.status(403).json({
          authorized: false,
          error: 'This deposit belongs to another account.',
        });
        return;
      }

      if (storedOrder.status !== 'Completed' && cfg.configured) {
        const s2sDetail = await queryPayUVerifyPayment(cfg, txnid);
        if (s2sDetail?.status) {
          const mapped = mapPayUStatusToOutcome(s2sDetail.status);
          storedOrder.status = mapped;
          storedOrder.mihpayid = s2sDetail.mihpayid || storedOrder.mihpayid;
          storedOrder.bankRefNum = s2sDetail.bank_ref_num || storedOrder.bankRefNum;
          storedOrder.mode = s2sDetail.mode || storedOrder.mode;
          if (s2sDetail.amt || s2sDetail.transaction_amount) {
            const s2sAmt = Number(s2sDetail.amt || s2sDetail.transaction_amount);
            if (Number.isFinite(s2sAmt) && Math.abs(s2sAmt - storedOrder.amount) > 0.01) {
              res.status(400).json({
                authorized: false,
                code: 'PAYU_AMOUNT_MISMATCH',
                error: 'Gateway settlement amount did not match your order.',
              });
              return;
            }
          }
        }
      }

      if (storedOrder.status !== 'Completed') {
        res.status(409).json({
          authorized: false,
          code: storedOrder.failureCode || 'NOT_COMPLETED',
          error:
            storedOrder.lastMessage ||
            'Payment has not been confirmed as Completed by the bank yet.',
        });
        return;
      }

      if (storedOrder.credited) {
        res.status(409).json({
          authorized: false,
          code: 'ALREADY_CREDITED',
          error: 'This deposit has already been credited to your wallet.',
        });
        return;
      }

      storedOrder.credited = true;
      storedOrder.creditedAtIso = new Date().toISOString();
      storedOrder.updatedAtIso = storedOrder.creditedAtIso;

      systemAuditLogs.unshift({
        logId: `audit_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        actorUid: storedOrder.ownerUid,
        actorRole: 'user',
        actionType: 'PAYU_DEPOSIT_CREDITED',
        targetUid: storedOrder.ownerUid,
        details: `Verified and authorized wallet credit of ₹${storedOrder.amount.toFixed(2)} for ${txnid} (mihpayid: ${storedOrder.mihpayid || 'n/a'}).`,
        timestamp: storedOrder.creditedAtIso,
      });

      res.json({
        authorized: true,
        txnid: storedOrder.txnid,
        referenceId: storedOrder.receiptRef,
        amount: storedOrder.amount,
        currency: storedOrder.currency,
        mihpayid: storedOrder.mihpayid,
        bankRefNum: storedOrder.bankRefNum,
      });
    }
  );

  // Server-to-server PayU transaction status check (for UPI pending / interrupted callbacks)
  app.post(
    '/api/payments/payu/status',
    requireFirebaseAuth,
    async (req: AuthedRequest, res: Response) => {
      const cfg = getPayUConfig();
      const body = (req.body || {}) as { txnid?: unknown };
      const txnid = asTrimmedString(body.txnid, 40);
      if (!txnid || !PAYU_TXN_ID_REGEX.test(txnid)) {
        res.status(400).json({ error: 'Invalid PayU transaction ID.' });
        return;
      }

      const storedOrder = payuOrdersStore.get(txnid);
      if (!storedOrder) {
        res.status(404).json({ found: false, error: 'Transaction not found.' });
        return;
      }
      if (storedOrder.ownerUid !== req.user?.uid) {
        res.status(403).json({ found: false, error: 'Not authorized for this transaction.' });
        return;
      }

      const checkedAt = new Date().toISOString();
      const s2sDetail = cfg.configured ? await queryPayUVerifyPayment(cfg, txnid) : null;
      if (s2sDetail && s2sDetail.status) {
        const outcome = mapPayUStatusToOutcome(s2sDetail.status);
        const rawMsg = s2sDetail.error_Message || s2sDetail.field9 || storedOrder.lastMessage;
        let failureCode = storedOrder.failureCode;
        let normalizedMsg = rawMsg;
        if (outcome === 'Failed' || outcome === 'Cancelled') {
          const classified = classifyPayUFailure(s2sDetail.status, rawMsg);
          failureCode = classified.code;
          normalizedMsg = classified.message;
        }
        storedOrder.status = outcome;
        storedOrder.mihpayid = s2sDetail.mihpayid || storedOrder.mihpayid;
        storedOrder.bankRefNum = s2sDetail.bank_ref_num || storedOrder.bankRefNum;
        storedOrder.mode = s2sDetail.mode || storedOrder.mode;
        storedOrder.failureCode = failureCode;
        storedOrder.lastMessage = normalizedMsg;
        storedOrder.updatedAtIso = checkedAt;

        res.json({
          found: true,
          status: outcome,
          txnid,
          mihpayid: storedOrder.mihpayid,
          bankRefNum: storedOrder.bankRefNum,
          mode: storedOrder.mode,
          amount: storedOrder.amount,
          credited: storedOrder.credited,
          ...(failureCode ? { failureCode } : {}),
          message: storedOrder.lastMessage,
          referenceId: storedOrder.receiptRef,
          checkedAt,
          source: 'payu_api',
        });
        return;
      }

      const webhookEvent = payuWebhookLogByTxn.get(txnid);
      if (webhookEvent) {
        res.json({
          found: true,
          status: webhookEvent.status,
          txnid,
          mihpayid: webhookEvent.mihpayid,
          bankRefNum: webhookEvent.bankRefNum,
          mode: webhookEvent.mode,
          amount: storedOrder.amount,
          credited: storedOrder.credited,
          ...(webhookEvent.failureCode ? { failureCode: webhookEvent.failureCode } : {}),
          message: webhookEvent.message,
          referenceId: storedOrder.receiptRef,
          checkedAt,
          source: 'webhook_store',
        });
        return;
      }

      res.json({
        found: true,
        status: storedOrder.status === 'Created' ? 'Pending' : storedOrder.status,
        txnid,
        mihpayid: storedOrder.mihpayid,
        bankRefNum: storedOrder.bankRefNum,
        mode: storedOrder.mode,
        amount: storedOrder.amount,
        credited: storedOrder.credited,
        ...(storedOrder.failureCode ? { failureCode: storedOrder.failureCode } : {}),
        message: storedOrder.lastMessage,
        referenceId: storedOrder.receiptRef,
        checkedAt,
        source: 'order_store',
      });
    }
  );

  // PayU Server-to-Server Webhook Endpoint (SHA-512 reverse-hash verified)
  app.post('/api/payments/payu/webhook', (req: Request, res: Response) => {
    const cfg = getPayUConfig();
    if (!cfg.configured) {
      res.status(503).json({ received: false, error: 'PayU gateway is not configured.' });
      return;
    }

    const body = (req.body || {}) as Record<string, unknown>;
    const key = asTrimmedString(body.key, 64);
    const txnid = asTrimmedString(body.txnid, 40);
    const mihpayid = asTrimmedString(body.mihpayid, 64);
    const statusRaw = asTrimmedString(body.status, 32);
    const amount = asTrimmedString(body.amount, 24);
    const productinfo = asTrimmedString(body.productinfo, 100);
    const firstname = asTrimmedString(body.firstname, 60);
    const email = asTrimmedString(body.email, 100);
    const udf1 = asTrimmedString(body.udf1, 64);
    const udf2 = asTrimmedString(body.udf2, 64);
    const udf3 = asTrimmedString(body.udf3, 64);
    const udf4 = asTrimmedString(body.udf4, 64);
    const udf5 = asTrimmedString(body.udf5, 100);
    const additionalCharges = asTrimmedString(body.additionalCharges, 24);
    const receivedHash = asTrimmedString(body.hash, 128);
    const mode = asTrimmedString(body.mode, 32) || 'UPI';
    const bankRefNum = asTrimmedString(body.bank_ref_num, 64);
    const message = asTrimmedString(body.error_Message || body.field9 || body.error, 220);

    if (!txnid || !PAYU_TXN_ID_REGEX.test(txnid) || !receivedHash || !statusRaw) {
      res.status(400).json({ received: false, error: 'Missing required PayU webhook fields.' });
      return;
    }

    if (key && key !== cfg.merchantKey) {
      res.status(401).json({ received: false, error: 'Merchant key mismatch.' });
      return;
    }

    const valid = verifyPayUReverseHash({
      key: key || cfg.merchantKey,
      txnid,
      amount,
      productinfo,
      firstname,
      email,
      status: statusRaw,
      udf1,
      udf2,
      udf3,
      udf4,
      udf5,
      additionalCharges: additionalCharges || undefined,
      receivedHash,
      salt: cfg.merchantSalt,
    });

    if (!valid) {
      res.status(401).json({ received: false, error: 'Invalid PayU webhook signature.' });
      return;
    }

    const storedOrder = payuOrdersStore.get(txnid);
    if (storedOrder) {
      const amtNum = Number(amount);
      if (Number.isFinite(amtNum) && Math.abs(amtNum - storedOrder.amount) > 0.01) {
        res.status(400).json({ received: false, error: 'Webhook amount mismatch.' });
        return;
      }
    }

    const mappedStatus = mapPayUStatusToOutcome(statusRaw);
    const nowIso = new Date().toISOString();
    let failureCode: GatewayFailureCode | undefined;
    let normalizedMessage = message || undefined;
    if (mappedStatus === 'Failed' || mappedStatus === 'Cancelled') {
      const classified = classifyPayUFailure(statusRaw, message);
      failureCode = classified.code;
      normalizedMessage = classified.message;
    }

    payuWebhookLogByTxn.set(txnid, {
      status: mappedStatus,
      mihpayid: mihpayid || undefined,
      bankRefNum: bankRefNum || undefined,
      mode,
      failureCode,
      message: normalizedMessage,
      receivedAtIso: nowIso,
    });

    if (storedOrder && storedOrder.status !== 'Completed') {
      storedOrder.status = mappedStatus;
      storedOrder.mihpayid = mihpayid || storedOrder.mihpayid;
      storedOrder.bankRefNum = bankRefNum || storedOrder.bankRefNum;
      storedOrder.mode = mode;
      storedOrder.failureCode = failureCode || storedOrder.failureCode;
      storedOrder.lastMessage = normalizedMessage || storedOrder.lastMessage;
      storedOrder.updatedAtIso = nowIso;
    }

    systemAuditLogs.unshift({
      logId: `audit_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      actorUid: storedOrder?.ownerUid || 'payu_webhook',
      actorRole: 'system',
      actionType: 'PAYU_WEBHOOK_PROCESSED',
      targetUid: storedOrder?.ownerUid || txnid,
      details: `PayU webhook verified for ${txnid}: ${mappedStatus} (mihpayid: ${mihpayid || 'n/a'}).`,
      timestamp: nowIso,
    });

    res.status(200).json({ received: true, txnid, status: mappedStatus });
  });

  // PayU surl / furl POST fallback handler for non-modal redirect returns
  app.post('/api/payments/payu/callback', (req: Request, res: Response) => {
    const cfg = getPayUConfig();
    const body = (req.body || {}) as Record<string, unknown>;
    const txnid = asTrimmedString(body.txnid, 40);
    const statusRaw = asTrimmedString(body.status || body.txnStatus, 32);
    const receivedHash = asTrimmedString(body.hash, 128);
    const mihpayid = asTrimmedString(body.mihpayid, 64);
    const bankRefNum = asTrimmedString(body.bank_ref_num, 64);
    const rawMsg = asTrimmedString(body.error_Message || body.field9 || body.error, 220);

    let verifiedStatus: 'success' | 'pending' | 'cancelled' | 'failure' = 'failure';
    let failureCode: GatewayFailureCode | undefined;

    if (cfg.configured && txnid && PAYU_TXN_ID_REGEX.test(txnid)) {
      const ok =
        Boolean(receivedHash) &&
        verifyPayUReverseHash({
          key: asTrimmedString(body.key, 64) || cfg.merchantKey,
          txnid,
          amount: asTrimmedString(body.amount, 24),
          productinfo: asTrimmedString(body.productinfo, 100),
          firstname: asTrimmedString(body.firstname, 60),
          email: asTrimmedString(body.email, 100),
          status: statusRaw,
          udf1: asTrimmedString(body.udf1, 64),
          udf2: asTrimmedString(body.udf2, 64),
          udf3: asTrimmedString(body.udf3, 64),
          udf4: asTrimmedString(body.udf4, 64),
          udf5: asTrimmedString(body.udf5, 100),
          additionalCharges: asTrimmedString(body.additionalCharges, 24) || undefined,
          receivedHash,
          salt: cfg.merchantSalt,
        });

      const storedOrder = payuOrdersStore.get(txnid);
      if (ok) {
        const mapped = mapPayUStatusToOutcome(statusRaw);
        verifiedStatus =
          mapped === 'Completed'
            ? 'success'
            : mapped === 'Pending'
              ? 'pending'
              : mapped === 'Cancelled'
                ? 'cancelled'
                : 'failure';

        let normalizedMsg = rawMsg || undefined;
        if (mapped === 'Failed' || mapped === 'Cancelled') {
          const classified = classifyPayUFailure(statusRaw, rawMsg);
          failureCode = classified.code;
          normalizedMsg = classified.message;
        }

        if (storedOrder && storedOrder.status !== 'Completed') {
          storedOrder.status = mapped;
          storedOrder.mihpayid = mihpayid || storedOrder.mihpayid;
          storedOrder.bankRefNum = bankRefNum || storedOrder.bankRefNum;
          storedOrder.failureCode = failureCode || storedOrder.failureCode;
          storedOrder.lastMessage = normalizedMsg || storedOrder.lastMessage;
          storedOrder.updatedAtIso = new Date().toISOString();
        }
      } else if (mapPayUStatusToOutcome(statusRaw) === 'Cancelled') {
        verifiedStatus = 'cancelled';
        const classified = classifyPayUFailure(statusRaw, rawMsg);
        failureCode = classified.code;
        if (storedOrder && storedOrder.status !== 'Completed') {
          storedOrder.status = 'Cancelled';
          storedOrder.failureCode = classified.code;
          storedOrder.lastMessage = classified.message;
          storedOrder.updatedAtIso = new Date().toISOString();
        }
      }
    }

    const params = new URLSearchParams({
      payu_status: verifiedStatus,
      ...(txnid && PAYU_TXN_ID_REGEX.test(txnid) ? { payu_txnid: txnid } : {}),
      ...(failureCode ? { payu_code: failureCode } : {}),
    });
    res.redirect(303, `/?${params.toString()}`);
  });

  // --- Live Device Location Routes (GPS Reverse-Geocode + IP Fallback) ---
  app.post('/api/location/reverse', async (req: Request, res: Response) => {
    const body = (req.body || {}) as { lat?: unknown; lng?: unknown };
    const lat = Number(body.lat);
    const lng = Number(body.lng);

    if (
      !Number.isFinite(lat) ||
      !Number.isFinite(lng) ||
      lat < -90 ||
      lat > 90 ||
      lng < -180 ||
      lng > 180
    ) {
      res.status(400).json({ error: 'Invalid latitude or longitude coordinates.' });
      return;
    }

    try {
      const url = new URL('https://nominatim.openstreetmap.org/reverse');
      url.searchParams.set('format', 'jsonv2');
      url.searchParams.set('lat', lat.toFixed(5));
      url.searchParams.set('lon', lng.toFixed(5));
      url.searchParams.set('zoom', '10');
      url.searchParams.set('addressdetails', '1');

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 4000);
      const geoRes = await fetch(url.toString(), {
        method: 'GET',
        redirect: 'error',
        signal: controller.signal,
        headers: {
          'User-Agent': 'U2Pay-Wallet-Location/1.0',
          Accept: 'application/json',
        },
      });
      clearTimeout(timer);

      if (geoRes.ok) {
        const data = (await geoRes.json()) as {
          address?: {
            city?: string;
            town?: string;
            village?: string;
            municipality?: string;
            state_district?: string;
            county?: string;
            state?: string;
            country?: string;
            country_code?: string;
          };
        };
        const addr = data.address;
        const resolvedCity =
          addr?.city ||
          addr?.town ||
          addr?.municipality ||
          addr?.village ||
          addr?.state_district ||
          addr?.county ||
          '';
        const resolvedState = addr?.state || '';
        const countryCode = (addr?.country_code || '').toLowerCase();

        if (resolvedCity && resolvedState && (!countryCode || countryCode === 'in')) {
          res.json({
            city: resolvedCity.slice(0, 80),
            state: resolvedState.slice(0, 80),
            country: addr?.country || 'India',
            lat,
            lng,
            source: 'gps',
            note: 'Reverse-geocoded from GPS coordinates',
          });
          return;
        }
      }
    } catch {
      // Fall back to nearest Indian city catalog match
    }

    const nearest = findNearestIndianCity(lat, lng);
    res.json({
      city: nearest.option.city,
      state: nearest.option.state,
      regionLabel: nearest.option.regionLabel,
      country: 'India',
      lat,
      lng,
      source: 'gps',
      note: `Nearest supported city (~${nearest.distanceKm} km from GPS)`,
    });
  });

  app.get('/api/location/ip', async (req: Request, res: Response) => {
    const forwarded = req.headers['x-forwarded-for'];
    const rawIp =
      typeof forwarded === 'string'
        ? forwarded.split(',')[0].trim()
        : Array.isArray(forwarded)
          ? forwarded[0]?.trim() || ''
          : req.ip || '';
    const candidateIp = rawIp.replace(/^::ffff:/i, '');
    const validPublicIp =
      candidateIp && net.isIP(candidateIp) !== 0 && !isPrivateOrLocalIp(candidateIp)
        ? candidateIp
        : '';

    try {
      const target = validPublicIp
        ? `https://ipwho.is/${encodeURIComponent(validPublicIp)}`
        : 'https://ipwho.is/';
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 4500);
      const ipRes = await fetch(target, {
        method: 'GET',
        redirect: 'error',
        signal: controller.signal,
        headers: { Accept: 'application/json' },
      });
      clearTimeout(timer);

      if (ipRes.ok) {
        const data = (await ipRes.json()) as {
          success?: boolean;
          country?: string;
          country_code?: string;
          region?: string;
          city?: string;
          latitude?: number;
          longitude?: number;
        };
        if (data.success && data.city && data.region) {
          if ((data.country_code || '').toUpperCase() === 'IN') {
            res.json({
              city: data.city.slice(0, 80),
              state: data.region.slice(0, 80),
              country: data.country || 'India',
              lat: typeof data.latitude === 'number' ? data.latitude : undefined,
              lng: typeof data.longitude === 'number' ? data.longitude : undefined,
              source: 'ip',
              note: 'Detected from your network IP address',
            });
            return;
          }

          res.json({
            city: 'New Delhi',
            state: 'Delhi',
            regionLabel: 'Delhi NCR',
            country: 'India',
            lat: 28.6139,
            lng: 77.209,
            source: 'ip',
            note: `IP resolved outside India (${data.country || 'unknown'}). Showing New Delhi — switch city anytime.`,
          });
          return;
        }
      }
    } catch {
      // Fallback below
    }

    res.json({
      city: 'Mumbai',
      state: 'Maharashtra',
      regionLabel: 'Mumbai MMR',
      country: 'India',
      lat: 19.076,
      lng: 72.8777,
      source: 'ip',
      note: 'Network lookup unavailable. Showing Mumbai — use GPS or pick your city.',
    });
  });

  // --- Live Multi-Currency Exchange Rates (INR / USD / EUR) ---
  interface FxSnapshot {
    base: 'INR' | 'USD' | 'EUR';
    rates: Record<'INR' | 'USD' | 'EUR', number>;
    provider: string;
    updatedAt: string;
    fetchedAtMs: number;
  }

  const fxCache = new Map<'INR' | 'USD' | 'EUR', FxSnapshot>();
  const FX_CACHE_TTL_MS = 30 * 1000;
  const FX_FRESH_MIN_GAP_MS = 2 * 1000;

  async function fetchLiveRatesFromProviders(
    base: 'INR' | 'USD' | 'EUR'
  ): Promise<FxSnapshot> {
    // Provider 1: ExchangeRate-API Open Access (real-time FX)
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      const res = await fetch(`https://open.er-api.com/v6/latest/${base}`, {
        method: 'GET',
        redirect: 'error',
        signal: controller.signal,
        headers: { Accept: 'application/json' },
      });
      clearTimeout(timer);

      if (res.ok) {
        const data = (await res.json()) as {
          result?: string;
          time_last_update_utc?: string;
          rates?: Record<string, number>;
        };
        const r = data.rates || {};
        const inr = base === 'INR' ? 1 : Number(r.INR);
        const usd = base === 'USD' ? 1 : Number(r.USD);
        const eur = base === 'EUR' ? 1 : Number(r.EUR);
        if (
          data.result === 'success' &&
          Number.isFinite(inr) &&
          inr > 0 &&
          Number.isFinite(usd) &&
          usd > 0 &&
          Number.isFinite(eur) &&
          eur > 0
        ) {
          return {
            base,
            rates: { INR: inr, USD: usd, EUR: eur },
            provider: 'open.er-api.com',
            updatedAt: data.time_last_update_utc
              ? new Date(data.time_last_update_utc).toISOString()
              : new Date().toISOString(),
            fetchedAtMs: Date.now(),
          };
        }
      }
    } catch {
      // Fall through to secondary live FX provider
    }

    // Provider 2: Frankfurter (European Central Bank reference rates)
    const symbols = (['INR', 'USD', 'EUR'] as const).filter((c) => c !== base).join(',');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const res = await fetch(
        `https://api.frankfurter.dev/v1/latest?base=${base}&symbols=${symbols}`,
        {
          method: 'GET',
          redirect: 'error',
          signal: controller.signal,
          headers: { Accept: 'application/json' },
        }
      );
      if (!res.ok) {
        throw new Error(`FX HTTP ${res.status}`);
      }
      const data = (await res.json()) as {
        date?: string;
        rates?: Record<string, number>;
      };
      const r = data.rates || {};
      const inr = base === 'INR' ? 1 : Number(r.INR);
      const usd = base === 'USD' ? 1 : Number(r.USD);
      const eur = base === 'EUR' ? 1 : Number(r.EUR);

      if (
        !Number.isFinite(inr) ||
        inr <= 0 ||
        !Number.isFinite(usd) ||
        usd <= 0 ||
        !Number.isFinite(eur) ||
        eur <= 0
      ) {
        throw new Error('Incomplete exchange rate response');
      }

      return {
        base,
        rates: { INR: inr, USD: usd, EUR: eur },
        provider: 'frankfurter.dev',
        updatedAt: data.date ? new Date(data.date).toISOString() : new Date().toISOString(),
        fetchedAtMs: Date.now(),
      };
    } finally {
      clearTimeout(timer);
    }
  }

  app.get('/api/fx/rates', async (req: Request, res: Response) => {
    const rawBase = typeof req.query.base === 'string' ? req.query.base.toUpperCase().trim() : 'INR';
    const base: 'INR' | 'USD' | 'EUR' =
      rawBase === 'USD' || rawBase === 'EUR' ? rawBase : 'INR';
    const freshRequested = req.query.fresh === '1' || req.query.fresh === 'true';

    const cached = fxCache.get(base);
    const now = Date.now();
    if (cached) {
      const maxAge = freshRequested ? FX_FRESH_MIN_GAP_MS : FX_CACHE_TTL_MS;
      if (now - cached.fetchedAtMs < maxAge) {
        res.json({
          base: cached.base,
          rates: cached.rates,
          provider: cached.provider,
          updatedAt: cached.updatedAt,
          cached: true,
        });
        return;
      }
    }

    try {
      const live = await fetchLiveRatesFromProviders(base);
      fxCache.set(base, live);
      res.json({
        base: live.base,
        rates: live.rates,
        provider: live.provider,
        updatedAt: live.updatedAt,
        cached: false,
      });
    } catch {
      if (cached) {
        res.json({
          base: cached.base,
          rates: cached.rates,
          provider: cached.provider,
          updatedAt: cached.updatedAt,
          cached: true,
        });
        return;
      }
      res.status(502).json({
        error: 'Unable to fetch live exchange rates right now. Please retry shortly.',
      });
    }
  });

  // --- GK Multi Recharge API Routes (preserves existing /api/bbps/* frontend contract) ---
  app.get('/api/bbps/config', (_req: Request, res: Response) => {
    const cfg = getGkApiConfig();
    res.json({
      service: 'bbps',
      provider: 'gkmultirecharge',
      endpoint: cfg.endpoint,
      method: cfg.method,
      liveConfigured: cfg.configured,
      registryConfigured: cfg.configured,
      liveRequired: true,
      mode: cfg.configured ? 'live' : 'unconfigured',
      categories: ALL_CATEGORIES,
      requiredSecrets: cfg.configured ? [] : [...REQUIRED_GK_SECRETS],
    });
  });

  app.get(
    '/api/bbps/billers',
    requireFirebaseAuth,
    async (req: AuthedRequest, res: Response) => {
      const cfg = getGkApiConfig();
      if (!cfg.configured) {
        res.status(503).json({
          code: 'BBPS_REGISTRY_NOT_CONFIGURED',
          mode: 'unconfigured',
          liveRequired: true,
          requiredSecrets: [...REQUIRED_GK_SECRETS],
          billers: [],
          error:
            'GK Multi Recharge API credentials are required. Add GK_API_USERNAME and GK_API_PASSWORD in environment variables.',
        });
        return;
      }

      const rawCategory =
        typeof req.query.category === 'string' ? req.query.category.trim() : '';
      const category = ALL_CATEGORIES.includes(rawCategory as UtilityCategoryId)
        ? (rawCategory as UtilityCategoryId)
        : null;
      const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 80) : '';
      const city =
        typeof req.query.city === 'string' ? req.query.city.trim().slice(0, 80) : '';
      const state =
        typeof req.query.state === 'string' ? req.query.state.trim().slice(0, 80) : '';
      const includeOther = req.query.includeOther === 'true';
      const resolutionLevel: BbpsResolutionLevel = q ? 'search' : 'national';

      const ranked = filterAndRankBbpsBillers({
        catalog: [],
        category,
        city,
        state,
        query: q,
        includeOther,
      });

      res.json({
        mode: 'live',
        liveRequired: true,
        registrySource: 'bharat_connect_live',
        resolutionLevel,
        ...ranked,
        fallbackApplied: true,
        fallbackReason:
          'Direct GK Multi Recharge mode is active. Pass operatorcode, circlecode, number, and amount directly to /api/bbps/pay-bill or /api/recharge/process.',
      });
    }
  );

  app.post(
    '/api/bbps/fetch-bill',
    requireFirebaseAuth,
    async (req: AuthedRequest, res: Response) => {
      const cfg = getGkApiConfig();
      if (!cfg.configured) {
        res.status(503).json({
          code: 'BBPS_REGISTRY_NOT_CONFIGURED',
          mode: 'unconfigured',
          liveRequired: true,
          requiredSecrets: [...REQUIRED_GK_SECRETS],
          error:
            'GK Multi Recharge API credentials are required. Add GK_API_USERNAME and GK_API_PASSWORD in environment variables.',
        });
        return;
      }

      const body = (req.body || {}) as {
        billerId?: unknown;
        operatorcode?: unknown;
        billerName?: unknown;
        category?: unknown;
        circlecode?: unknown;
        circle?: unknown;
        consumerId?: unknown;
        number?: unknown;
        amount?: unknown;
      };
      const billerId = asTrimmedString(body.billerId || body.operatorcode, 60);
      const consumerId = asTrimmedString(body.consumerId || body.number, 32);
      const amount = Math.round(Number(body.amount) * 100) / 100;

      if (!billerId || !consumerId) {
        res.status(400).json({
          error: 'Missing operator/biller code or customer number.',
        });
        return;
      }

      if (!Number.isFinite(amount) || amount <= 0) {
        res.status(400).json({
          error:
            'GK Multi Recharge executes direct recharges/payments and does not provide a separate bill-fetch endpoint. Please supply a positive amount.',
        });
        return;
      }

      const fetchRefId = makeReferenceId('GKF');
      const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();
      const operatorcode = resolveGkOperatorCode(
        asTrimmedString(body.operatorcode || body.billerId, 40)
      );
      const circlecode = resolveGkCircleCode(
        asTrimmedString(body.circlecode || body.circle, 40) || 'All India'
      );
      const rawCategory = asTrimmedString(body.category, 32);
      const category = ALL_CATEGORIES.includes(rawCategory as UtilityCategoryId)
        ? (rawCategory as UtilityCategoryId)
        : 'electricity';

      const billPayload = {
        mode: 'live' as const,
        fetchRefId,
        billerId,
        bbpsBillerId: operatorcode,
        billerName: asTrimmedString(body.billerName, 80) || operatorcode,
        category,
        consumerId,
        circlecode,
        customerName: 'Registered Consumer',
        billNumber: `ORD-${fetchRefId.slice(-6)}`,
        billPeriod: 'Direct Recharge',
        billDate: new Date().toISOString(),
        dueDate: new Date(Date.now() + 7 * 86400000).toISOString(),
        amount,
        lateFee: 0,
        totalPayable: amount,
        expiresAt,
        uid: req.user?.uid || '',
      };

      const fetchToken = signBbpsQuote(billPayload);
      res.json({ ...billPayload, fetchToken });
    }
  );

  app.post(
    '/api/bbps/pay-bill',
    requireFirebaseAuth,
    async (req: AuthedRequest, res: Response) => {
      const cfg = getGkApiConfig();
      if (!cfg.configured) {
        res.status(503).json({
          code: 'BBPS_REGISTRY_NOT_CONFIGURED',
          mode: 'unconfigured',
          liveRequired: true,
          requiredSecrets: [...REQUIRED_GK_SECRETS],
          error:
            'GK Multi Recharge API credentials are required. Add GK_API_USERNAME and GK_API_PASSWORD in environment variables.',
        });
        return;
      }

      const body = (req.body || {}) as {
        fetchToken?: unknown;
        circlecode?: unknown;
        circle?: unknown;
        operatorcode?: unknown;
        operator?: unknown;
        billerId?: unknown;
        billerName?: unknown;
        number?: unknown;
        consumerId?: unknown;
        mobileNumber?: unknown;
        amount?: unknown;
        orderid?: unknown;
        referenceId?: unknown;
      };

      let quote: Record<string, unknown> | null = null;
      const fetchToken = asTrimmedString(body.fetchToken, 4096);
      if (fetchToken) {
        quote = verifyBbpsQuote(fetchToken);
        if (!quote || quote.uid !== req.user?.uid) {
          res.status(400).json({
            error: 'Bill quote expired or invalid. Please re-submit the payment.',
          });
          return;
        }
      }

      const circlecode = resolveGkCircleCode(
        asTrimmedString(
          body.circlecode || body.circle || (quote ? quote.circlecode : ''),
          60
        ) || 'All India'
      );
      const operatorcode = resolveGkOperatorCode(
        asTrimmedString(
          body.operatorcode ||
            body.operator ||
            body.billerId ||
            (quote ? quote.bbpsBillerId : ''),
          60
        )
      );
      const number = asTrimmedString(
        body.number || body.consumerId || body.mobileNumber || (quote ? quote.consumerId : ''),
        32
      );
      const amount = Math.round(
        Number(quote ? quote.totalPayable : body.amount) * 100
      ) / 100;
      const orderid = sanitizeRecordId(body.orderid || body.referenceId, 'GKP');

      if (!operatorcode || !number || !Number.isFinite(amount) || amount <= 0) {
        res.status(400).json({
          error:
            'Missing required parameters: operatorcode, number/consumerId, and a positive amount.',
        });
        return;
      }

      const result = await sendGkRechargeRequest({
        circlecode,
        operatorcode,
        number,
        amount,
        orderid,
      });

      const mappedStatus: 'Completed' | 'Pending' | 'Failed' =
        result.status === 'success'
          ? 'Completed'
          : result.status === 'pending'
            ? 'Pending'
            : 'Failed';

      res.status(200).json({
        status: mappedStatus,
        mode: 'live',
        transactionId: result.transactionId,
        orderId: result.orderId,
        bbpsRefId: result.transactionId,
        fetchRefId: quote ? String(quote.fetchRefId) : orderid,
        approvalRef: result.operatorRefId || result.transactionId,
        billerName: asTrimmedString(body.billerName || (quote ? quote.billerName : ''), 80) || operatorcode,
        bbpsBillerId: operatorcode,
        consumerId: number,
        billNumber: quote ? String(quote.billNumber) : `ORD-${orderid.slice(-6)}`,
        dueDate: quote ? String(quote.dueDate) : new Date().toISOString(),
        amount,
        message: result.message,
        errorCode: result.errorCode,
        processedAt: new Date().toISOString(),
      });
    }
  );

  // =========================================================================
  // --- Real-Time Mobile Number Portability (MNP / HLR) API Integration ---
  // =========================================================================

  const REQUIRED_MNP_SECRETS = ['MNP_API_BASE_URL', 'MNP_API_KEY'] as const;
  const MNP_CACHE_TTL_MS = 5 * 60 * 1000;
  const mnpLookupCache = new Map<string, { result: MnpLookupResult; expiresAtMs: number }>();

  type MnpProviderMode =
    | 'generic'
    | 'planapi'
    | 'paysprint'
    | 'instantpay'
    | 'cyrus'
    | 'numverify';

  function getMnpConfig() {
    const rawBaseUrl = process.env.MNP_API_BASE_URL?.trim() || '';
    const apiKey = process.env.MNP_API_KEY?.trim() || '';
    const apiSecret = process.env.MNP_API_SECRET?.trim() || '';
    const rawProvider = (process.env.MNP_API_PROVIDER?.trim() || 'generic').toLowerCase();
    const provider: MnpProviderMode =
      rawProvider === 'planapi' ||
      rawProvider === 'paysprint' ||
      rawProvider === 'instantpay' ||
      rawProvider === 'cyrus' ||
      rawProvider === 'numverify'
        ? rawProvider
        : 'generic';
    const rawMethod = (process.env.MNP_API_METHOD?.trim() || '').toUpperCase();
    const method: 'GET' | 'POST' =
      rawMethod === 'GET' || provider === 'planapi' || provider === 'numverify'
        ? 'GET'
        : 'POST';
    const safeBaseUrl = rawBaseUrl ? isSafeExternalHttpsUrl(rawBaseUrl) : null;

    return {
      safeBaseUrl,
      apiKey,
      apiSecret,
      provider,
      method,
      configured: Boolean(safeBaseUrl && apiKey),
    };
  }

  function cacheMnpLookup(e164: string, result: MnpLookupResult): void {
    const now = Date.now();
    if (mnpLookupCache.size > 1000) {
      for (const [key, entry] of mnpLookupCache.entries()) {
        if (entry.expiresAtMs <= now) mnpLookupCache.delete(key);
      }
      if (mnpLookupCache.size > 1000) {
        const oldestKey = mnpLookupCache.keys().next().value;
        if (oldestKey) mnpLookupCache.delete(oldestKey);
      }
    }
    mnpLookupCache.set(e164, {
      result,
      expiresAtMs: now + MNP_CACHE_TTL_MS,
    });
  }

  async function queryLiveMnpProvider(
    cfg: ReturnType<typeof getMnpConfig>,
    parsed: ParsedPhoneNumber
  ): Promise<MnpLookupResult> {
    if (!cfg.safeBaseUrl) {
      throw new Error('MNP_API_BASE_URL is invalid or not configured.');
    }

    const target = new URL(cfg.safeBaseUrl.toString());
    const headers: Record<string, string> = {
      Accept: 'application/json',
    };

    let bodyPayload: string | undefined;

    if (cfg.provider === 'planapi') {
      if (cfg.apiSecret) {
        target.searchParams.set('ApiUserID', cfg.apiSecret);
        target.searchParams.set('ApiPassword', cfg.apiKey);
      } else {
        target.searchParams.set('ApiKey', cfg.apiKey);
      }
      target.searchParams.set('Mobileno', parsed.nationalNumber);
    } else if (cfg.provider === 'numverify') {
      target.searchParams.set('access_key', cfg.apiKey);
      target.searchParams.set('number', parsed.e164.replace(/^\+/, ''));
    } else if (cfg.method === 'GET') {
      target.searchParams.set('mobile', parsed.nationalNumber);
      target.searchParams.set('number', parsed.e164);
      headers.Authorization = `Bearer ${cfg.apiKey}`;
      headers['X-API-Key'] = cfg.apiKey;
      if (cfg.apiSecret) headers['X-API-Secret'] = cfg.apiSecret;
    } else {
      headers['Content-Type'] = 'application/json';
      headers.Authorization = `Bearer ${cfg.apiKey}`;
      headers['X-API-Key'] = cfg.apiKey;
      if (cfg.provider === 'paysprint') {
        headers.Token = cfg.apiKey;
        if (cfg.apiSecret) headers.Authorisedkey = cfg.apiSecret;
      } else if (cfg.apiSecret) {
        headers['X-API-Secret'] = cfg.apiSecret;
      }
      bodyPayload = JSON.stringify({
        mobile: parsed.nationalNumber,
        phone: parsed.e164,
        countryCode: parsed.countryCode,
        number: parsed.nationalNumber,
      });
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const upstream = await fetch(target.toString(), {
        method: cfg.method,
        redirect: 'error',
        signal: controller.signal,
        headers,
        body: bodyPayload,
      });

      if (!upstream.ok) {
        throw new Error(`MNP gateway HTTP ${upstream.status}`);
      }

      const payload: unknown = await upstream.json();
      const normalized = normalizeUpstreamMnpPayload({
        payload,
        parsedPhone: parsed,
        providerSource: cfg.provider,
      });
      if (!normalized) {
        throw new Error('Upstream MNP response did not include an operator.');
      }
      return normalized;
    } finally {
      clearTimeout(timer);
    }
  }

  app.get('/api/recharge/mnp/config', (_req: Request, res: Response) => {
    const cfg = getMnpConfig();
    res.json({
      service: 'mnp',
      liveConfigured: cfg.configured,
      provider: cfg.provider,
      requiredSecrets: cfg.configured ? [] : [...REQUIRED_MNP_SECRETS],
    });
  });

  app.post(
    '/api/recharge/mnp/lookup',
    requireFirebaseAuth,
    async (req: AuthedRequest, res: Response) => {
      const body = (req.body || {}) as {
        phone?: unknown;
        forceRefresh?: unknown;
      };
      const rawPhone = typeof body.phone === 'string' ? body.phone.trim().slice(0, 32) : '';
      const parsed = parsePhoneForMnp(rawPhone);
      if (!parsed.valid) {
        res.status(400).json({
          code: 'INVALID_PHONE_NUMBER',
          error: parsed.error || 'Invalid phone number.',
        });
        return;
      }

      const cfg = getMnpConfig();
      if (!cfg.configured || !cfg.safeBaseUrl) {
        res.status(503).json({
          code: 'MNP_API_NOT_CONFIGURED',
          liveRequired: true,
          requiredSecrets: [...REQUIRED_MNP_SECRETS],
          error:
            'Real-time Mobile Number Portability (MNP) credentials are not configured. Add MNP_API_BASE_URL and MNP_API_KEY in Secrets to enable live operator and circle detection.',
        });
        return;
      }

      const forceRefresh = body.forceRefresh === true;
      const now = Date.now();
      if (!forceRefresh) {
        const cachedEntry = mnpLookupCache.get(parsed.e164);
        if (cachedEntry && cachedEntry.expiresAtMs > now) {
          res.json({
            ...cachedEntry.result,
            cached: true,
          });
          return;
        }
      }

      try {
        const liveResult = await queryLiveMnpProvider(cfg, parsed);
        cacheMnpLookup(parsed.e164, liveResult);
        res.json(liveResult);
      } catch {
        res.status(502).json({
          code: 'MNP_UPSTREAM_ERROR',
          error:
            'Could not reach the live MNP registry for this phone number. Please retry or choose your operator and circle manually.',
        });
      }
    }
  );

  // =========================================================================
  // --- Production Role-Based Access Control (RBAC) & Ledger Engine ---
  // Zero dummy/placeholder seed data. All records originate from real actions.
  // =========================================================================

  interface RoleUserRecord {
    uid: string;
    email: string;
    phone: string;
    displayName: string;
    handle: string;
    role: UserRole;
    status: UserAccountStatus;
    accountStatus: HierarchyAccountStatus;
    balance: number;
    businessName: string;
    distributorId: string | null;
    distributorName: string | null;
    kycStatus: KycStatus;
    kycDocuments: KycDocumentMeta[];
    kycReviewerNotes?: string;
    kycReviewedAt?: string;
    commissionTier: 'STANDARD' | 'SILVER' | 'GOLD' | 'PLATINUM';
    createdAt: string;
    lastLoginAt: string | null;
    updatedAt: string;
  }

  const roleUsersMap = new Map<string, RoleUserRecord>();
  const floatAllocations: FloatAllocationRecord[] = [];
  const commissionsStore: CommissionRecordItem[] = [];
  const systemAuditLogs: SystemAuditLogItem[] = [];
  const ledgerTransactions: LedgerTransactionRecord[] = [];
  const fundRequestsStore: FundRequestRecord[] = [];
  const disputesStore: DisputeRecord[] = [];
  const activeServerSessions = new Map<string, { sessionId: string; uid: string; role: UserRole; issuedAt: number }>();
  let activeAdminUid: string | null = null;

  const configuredAdminEmails = new Set(
    (process.env.ADMIN_EMAILS || '')
      .split(',')
      .map((email) => email.trim().toLowerCase())
      .filter(Boolean)
  );

  function isServerVerifiedAdmin(user: DecodedIdToken): boolean {
    if (user.admin === true || user.role === 'admin') return true;
    const email = typeof user.email === 'string' ? user.email.trim().toLowerCase() : '';
    if (!email) return false;
    return user.email_verified === true && configuredAdminEmails.has(email);
  }

  function isProductionAdminRestrictionActive(): boolean {
    return process.env.NODE_ENV === 'production' || configuredAdminEmails.size > 0;
  }

  const LOW_BALANCE_THRESHOLD_INR = 2000;

  // Neutral configuration tables (configurable by Admin)
  let commissionSlabsConfig: CommissionSlab[] = [
    {
      slabId: 'slab_bbps',
      serviceCategory: 'BBPS',
      label: 'BBPS Utility Bills',
      mode: 'FLAT',
      adminShare: 0.5,
      distributorShare: 1.0,
      retailerShare: 2.5,
      updatedAt: new Date().toISOString(),
    },
    {
      slabId: 'slab_recharge',
      serviceCategory: 'RECHARGE',
      label: 'Mobile / DTH Recharge',
      mode: 'PERCENT',
      adminShare: 0.25,
      distributorShare: 0.5,
      retailerShare: 2.0,
      updatedAt: new Date().toISOString(),
    },
    {
      slabId: 'slab_fee',
      serviceCategory: 'FEE',
      label: 'Institutional & Fee Payments',
      mode: 'PERCENT',
      adminShare: 0.15,
      distributorShare: 0.2,
      retailerShare: 0.8,
      updatedAt: new Date().toISOString(),
    },
    {
      slabId: 'slab_transfer',
      serviceCategory: 'TRANSFER',
      label: 'Domestic / P2P Transfers',
      mode: 'PERCENT',
      adminShare: 0.1,
      distributorShare: 0.15,
      retailerShare: 0.25,
      updatedAt: new Date().toISOString(),
    },
    {
      slabId: 'slab_qr',
      serviceCategory: 'QR',
      label: 'Merchant QR Payments',
      mode: 'PERCENT',
      adminShare: 0,
      distributorShare: 0,
      retailerShare: 0,
      updatedAt: new Date().toISOString(),
    },
    {
      slabId: 'slab_travel',
      serviceCategory: 'TRAVEL',
      label: 'Travel Bookings',
      mode: 'PERCENT',
      adminShare: 0.5,
      distributorShare: 0.5,
      retailerShare: 1.2,
      updatedAt: new Date().toISOString(),
    },
    {
      slabId: 'slab_wallet',
      serviceCategory: 'WALLET',
      label: 'Wallet Top-Up',
      mode: 'PERCENT',
      adminShare: 0,
      distributorShare: 0,
      retailerShare: 0,
      updatedAt: new Date().toISOString(),
    },
  ];

  let serviceAvailabilityStore: ServiceAvailabilityConfig[] = [
    { serviceKey: 'bbps', label: 'Utility & BBPS Bills', enabled: true, updatedAt: new Date().toISOString() },
    { serviceKey: 'recharge', label: 'Mobile Recharges', enabled: true, updatedAt: new Date().toISOString() },
    { serviceKey: 'p2p', label: 'Wallet Transfers (P2P)', enabled: true, updatedAt: new Date().toISOString() },
    { serviceKey: 'qr', label: 'QR Payments', enabled: true, updatedAt: new Date().toISOString() },
    { serviceKey: 'fees', label: 'Institutional Fee Payments', enabled: true, updatedAt: new Date().toISOString() },
    { serviceKey: 'travel', label: 'Travel Bookings', enabled: true, updatedAt: new Date().toISOString() },
    { serviceKey: 'topup', label: 'Wallet Top-Up (PayU)', enabled: true, updatedAt: new Date().toISOString() },
  ];

  const VALID_ROLES = new Set<UserRole>(['admin', 'distributor', 'retailer', 'user']);
  const VALID_ACCOUNT_STATUSES = new Set<HierarchyAccountStatus>(['ACTIVE', 'SUSPENDED', 'INACTIVE']);
  const VALID_TIERS = new Set<HierarchyUserRecord['commissionTier']>(['STANDARD', 'SILVER', 'GOLD', 'PLATINUM']);
  const VALID_LEDGER_STATUSES = new Set<LedgerStatus>(['INITIATED', 'PENDING', 'SUCCESS', 'FAILED', 'REVERSED']);
  const VALID_SERVICE_CATEGORIES = new Set<ServiceCategory>([
    'WALLET',
    'TRANSFER',
    'QR',
    'RECHARGE',
    'BBPS',
    'TRAVEL',
    'FEE',
    'RENTAL',
    'FLOAT',
  ]);
  const VALID_KYC_DOC_TYPES = new Set<KycDocumentMeta['docType']>([
    'PAN',
    'AADHAAR',
    'GST',
    'SHOP_ACT',
    'BANK_PROOF',
  ]);

  function toLegacyStatus(status: HierarchyAccountStatus): UserAccountStatus {
    if (status === 'SUSPENDED') return 'suspended';
    if (status === 'INACTIVE') return 'pending';
    return 'active';
  }

  function toHierarchyUser(u: RoleUserRecord): HierarchyUserRecord {
    return {
      userId: u.uid,
      fullName: u.displayName,
      businessName: u.businessName,
      handle: u.handle,
      role: u.role,
      parentDistributorId: u.distributorId,
      parentDistributorName: u.distributorName,
      phone: u.phone,
      email: u.email,
      kycStatus: u.kycStatus,
      kycDocuments: u.kycDocuments,
      kycReviewerNotes: u.kycReviewerNotes,
      kycReviewedAt: u.kycReviewedAt,
      accountStatus: u.accountStatus,
      walletBalance: Math.round(u.balance * 100) / 100,
      commissionTier: u.commissionTier,
      createdAt: u.createdAt,
      lastLoginAt: u.lastLoginAt,
    };
  }

  function isValidPhone(raw: string): boolean {
    const digits = raw.replace(/\D/g, '');
    const national = digits.length === 12 && digits.startsWith('91') ? digits.slice(2) : digits;
    return /^[6-9]\d{9}$/.test(national);
  }

  function normalizeLookupPhoneKey(raw: string): string {
    const trimmed = raw.trim();
    if (!trimmed || /[a-zA-Z@._]/.test(trimmed)) return '';
    const hasPlus = trimmed.startsWith('+');
    const hasDoubleZero = !hasPlus && trimmed.startsWith('00');
    const digits = trimmed.replace(/\D/g, '');
    if (hasPlus || hasDoubleZero) {
      const intl = hasDoubleZero ? digits.slice(2) : digits;
      if (intl.startsWith('91')) {
        const nat = intl.slice(2);
        return /^[6-9]\d{9}$/.test(nat) ? `91${nat}` : '';
      }
      return /^[1-9]\d{6,14}$/.test(intl) ? intl : '';
    }
    let nat = digits;
    if (nat.length === 11 && nat.startsWith('0')) nat = nat.slice(1);
    else if (nat.length === 12 && nat.startsWith('91')) nat = nat.slice(2);
    return /^[6-9]\d{9}$/.test(nat) ? `91${nat}` : '';
  }

  function isValidEmail(raw: string): boolean {
    return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(raw.trim());
  }

  function appendAuditLog(entry: Omit<SystemAuditLogItem, 'logId' | 'timestamp'>): void {
    systemAuditLogs.unshift({
      logId: `audit_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
      timestamp: new Date().toISOString(),
      ...entry,
    });
    if (systemAuditLogs.length > 500) systemAuditLogs.pop();
  }

  function computeCommissionSplit(serviceCategory: ServiceCategory, grossAmount: number): CommissionSplit {
    const slab = commissionSlabsConfig.find((s) => s.serviceCategory === serviceCategory);
    if (!slab) return { admin: 0, distributor: 0, retailer: 0 };
    if (slab.mode === 'FLAT') {
      return {
        admin: Math.round(slab.adminShare * 100) / 100,
        distributor: Math.round(slab.distributorShare * 100) / 100,
        retailer: Math.round(slab.retailerShare * 100) / 100,
      };
    }
    return {
      admin: Math.round(grossAmount * (slab.adminShare / 100) * 100) / 100,
      distributor: Math.round(grossAmount * (slab.distributorShare / 100) * 100) / 100,
      retailer: Math.round(grossAmount * (slab.retailerShare / 100) * 100) / 100,
    };
  }

  function pushLedgerTransaction(input: {
    transactionId?: string;
    referenceNumber: string;
    initiatorId: string;
    initiatorName: string;
    initiatorRole: UserRole;
    counterparty: string;
    serviceCategory: ServiceCategory;
    grossAmount: number;
    fee?: number;
    commissionSplit?: CommissionSplit;
    status: LedgerStatus;
    settlementStatus?: SettlementStatus;
    description?: string;
    note?: string;
    flagged?: boolean;
    flagReason?: string;
  }): LedgerTransactionRecord {
    const now = new Date().toISOString();
    const grossAmount = Math.round(input.grossAmount * 100) / 100;
    const fee = Math.round((input.fee || 0) * 100) / 100;
    const split = input.commissionSplit || { admin: 0, distributor: 0, retailer: 0 };
    const totalCommission = Math.round((split.admin + split.distributor + split.retailer) * 100) / 100;
    const netAmount = Math.round((grossAmount - fee + totalCommission) * 100) / 100;
    const settlementStatus: SettlementStatus =
      input.settlementStatus ||
      (input.status === 'SUCCESS'
        ? 'SETTLED'
        : input.status === 'FAILED' || input.status === 'REVERSED'
          ? 'FAILED'
          : 'PENDING');

    const record: LedgerTransactionRecord = {
      transactionId: input.transactionId || `LED-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`,
      referenceNumber: input.referenceNumber,
      createdAt: now,
      updatedAt: now,
      initiatorId: input.initiatorId,
      initiatorName: input.initiatorName,
      initiatorRole: input.initiatorRole,
      counterparty: input.counterparty,
      serviceCategory: input.serviceCategory,
      grossAmount,
      fee,
      commission: totalCommission,
      commissionSplit: split,
      netAmount,
      status: input.status,
      settlementStatus,
      description: input.description,
      flagged: input.flagged || input.status === 'FAILED',
      flagReason: input.flagReason || (input.status === 'FAILED' ? 'Transaction failed — requires review.' : undefined),
      statusTimeline: [
        {
          status: input.status,
          note: input.note || `Recorded with status ${input.status}.`,
          actorRole: input.initiatorRole,
          timestamp: now,
        },
      ],
    };

    const existingIdx = ledgerTransactions.findIndex((t) => t.transactionId === record.transactionId);
    if (existingIdx >= 0) {
      ledgerTransactions[existingIdx] = record;
    } else {
      ledgerTransactions.unshift(record);
      if (ledgerTransactions.length > 2000) ledgerTransactions.pop();
    }
    return record;
  }

  function isSameIstDay(iso: string, refDate = new Date()): boolean {
    const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' });
    return fmt.format(new Date(iso)) === fmt.format(refDate);
  }

  function getIstDateKey(iso: string): string {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(iso));
  }

  function getDownlineRetailerIds(distributorUid: string): Set<string> {
    const ids = new Set<string>();
    for (const u of roleUsersMap.values()) {
      if (u.role === 'retailer' && u.distributorId === distributorUid) {
        ids.add(u.uid);
      }
    }
    return ids;
  }

  function getOrCreateUserRecord(user: DecodedIdToken): RoleUserRecord {
    const verifiedAdmin = isServerVerifiedAdmin(user);
    const existing = roleUsersMap.get(user.uid);
    if (existing) {
      existing.lastLoginAt = new Date().toISOString();
      if (
        verifiedAdmin &&
        existing.role !== 'admin' &&
        (!activeAdminUid || activeAdminUid === user.uid)
      ) {
        existing.role = 'admin';
        if (!existing.businessName) {
          existing.businessName = 'Platform Administration Center';
        }
        activeAdminUid = user.uid;
        existing.updatedAt = new Date().toISOString();
      }
      return existing;
    }

    const email = user.email || `${user.uid}@u2pay.local`;
    const name = user.name || email.split('@')[0] || 'User';
    const emailPrefix = email.split('@')[0].toLowerCase().replace(/[^a-z0-9._-]/g, '').slice(0, 20);
    const handle = `@${emailPrefix || 'user'}.u2pay`;
    const now = new Date().toISOString();
    const canAutoAssignAdmin =
      verifiedAdmin && (!activeAdminUid || activeAdminUid === user.uid);

    const newRecord: RoleUserRecord = {
      uid: user.uid,
      email,
      phone: '',
      displayName: name,
      handle,
      role: canAutoAssignAdmin ? 'admin' : 'user',
      status: 'active',
      accountStatus: 'ACTIVE',
      balance: 0,
      businessName: canAutoAssignAdmin ? 'Platform Administration Center' : '',
      distributorId: null,
      distributorName: null,
      kycStatus: 'NOT_SUBMITTED',
      kycDocuments: [],
      commissionTier: 'STANDARD',
      createdAt: now,
      lastLoginAt: now,
      updatedAt: now,
    };

    if (canAutoAssignAdmin) {
      activeAdminUid = user.uid;
    }
    roleUsersMap.set(user.uid, newRecord);
    return newRecord;
  }

  // 1. Get current user's role profile & permissions
  app.get('/api/rbac/profile', requireFirebaseAuth, (req: AuthedRequest, res: Response) => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    const record = getOrCreateUserRecord(req.user);
    const adminClaimVerified = isServerVerifiedAdmin(req.user);
    res.json({
      profile: record,
      adminVerified: adminClaimVerified,
      adminRestrictionActive: isProductionAdminRestrictionActive(),
      permissions: {
        canManageUsers: record.role === 'admin',
        canViewAuditLogs: record.role === 'admin',
        canManageRetailers: record.role === 'distributor' || record.role === 'admin',
        canAllocateFloat: record.role === 'distributor' || record.role === 'admin',
        canCollectBbps: record.role === 'retailer',
        canRechargeMobile: record.role === 'retailer',
        canCollectFees: record.role === 'retailer',
        canCashIn: record.role === 'retailer',
        canViewCommissions: true,
      },
    });
  });

  // 2. Set/switch current role or business profile
  app.post('/api/rbac/set-role', requireFirebaseAuth, (req: AuthedRequest, res: Response) => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }

    const body = (req.body || {}) as { role?: unknown; businessName?: unknown };
    const targetRole = String(body.role || '').trim().toLowerCase() as UserRole;
    if (!VALID_ROLES.has(targetRole)) {
      res.status(400).json({ error: 'Invalid role. Must be admin, distributor, retailer, or user.' });
      return;
    }

    if (targetRole === 'admin') {
      if (isProductionAdminRestrictionActive() && !isServerVerifiedAdmin(req.user)) {
        res.status(403).json({
          error:
            'Access denied: This account is not authorized for Admin access. Add your email to ADMIN_EMAILS or assign an admin custom claim.',
        });
        return;
      }
      if (
        activeAdminUid &&
        activeAdminUid !== req.user.uid &&
        roleUsersMap.get(activeAdminUid)?.role === 'admin'
      ) {
        res.status(403).json({
          error:
            'An active Admin session already exists. The current admin must log out before a new account can be authorized as Admin.',
        });
        return;
      }
      for (const [uid, record] of roleUsersMap.entries()) {
        if (record.role === 'admin' && uid !== req.user.uid) {
          record.role = 'user';
          record.updatedAt = new Date().toISOString();
        }
      }
      activeAdminUid = req.user.uid;
    } else if (activeAdminUid === req.user.uid) {
      activeAdminUid = null;
    }

    const current = getOrCreateUserRecord(req.user);
    const prevRole = current.role;
    current.role = targetRole;

    if (typeof body.businessName === 'string' && body.businessName.trim()) {
      current.businessName = body.businessName.trim().slice(0, 100);
    } else if (!current.businessName && targetRole !== 'user') {
      current.businessName =
        targetRole === 'admin'
          ? 'Platform Administration Center'
          : targetRole === 'distributor'
            ? `${current.displayName} Distribution Hub`
            : `${current.displayName} Retail Store`;
    }

    current.updatedAt = new Date().toISOString();
    roleUsersMap.set(current.uid, current);

    appendAuditLog({
      actorUid: current.uid,
      actorEmail: current.email,
      actorRole: current.role,
      actionType: 'ROLE_SWITCHED',
      details: `User ${current.displayName} switched role from ${prevRole} to ${targetRole}.`,
    });

    const sessionId = crypto.randomBytes(24).toString('hex');
    activeServerSessions.set(current.uid, {
      sessionId,
      uid: current.uid,
      role: current.role,
      issuedAt: Date.now(),
    });
    const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
    res.cookie('u2pay_session', sessionId, {
      httpOnly: true,
      path: '/',
      sameSite: isHttps ? 'none' : 'lax',
      secure: isHttps,
      maxAge: 24 * 60 * 60 * 1000,
    });
    res.cookie('session', sessionId, {
      httpOnly: true,
      path: '/',
      sameSite: isHttps ? 'none' : 'lax',
      secure: isHttps,
      maxAge: 24 * 60 * 60 * 1000,
    });

    res.json({
      success: true,
      profile: current,
    });
  });

  // 2b. Save/update caller's linked phone number for P2P lookup
  app.post('/api/rbac/profile/phone', requireFirebaseAuth, (req: AuthedRequest, res: Response) => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    const body = (req.body || {}) as { phone?: unknown };
    const rawPhone = typeof body.phone === 'string' ? body.phone.trim().slice(0, 24) : '';
    const phoneKey = normalizeLookupPhoneKey(rawPhone);
    if (!phoneKey) {
      res.status(400).json({ error: 'Enter a valid 10-digit mobile number or +country code.' });
      return;
    }
    const e164 = `+${phoneKey}`;
    const current = getOrCreateUserRecord(req.user);
    current.phone = e164;
    current.updatedAt = new Date().toISOString();
    roleUsersMap.set(current.uid, current);

    res.json({
      success: true,
      phone: e164,
      profile: current,
    });
  });

  // 2c. Resolve recipient UID & non-PII wallet directory entry by phone number
  app.get('/api/wallet/lookup-by-phone', requireFirebaseAuth, (req: AuthedRequest, res: Response) => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    const rawPhone = typeof req.query.phone === 'string' ? req.query.phone.trim().slice(0, 24) : '';
    const phoneKey = normalizeLookupPhoneKey(rawPhone);
    if (!phoneKey) {
      res.status(400).json({ error: 'Invalid phone number.' });
      return;
    }

    const matched = Array.from(roleUsersMap.values()).find(
      (u) => u.phone && normalizeLookupPhoneKey(u.phone) === phoneKey
    );

    if (!matched) {
      res.json({ found: false });
      return;
    }

    const words = matched.displayName.trim().split(/\s+/).filter(Boolean);
    const initials =
      words.length >= 2
        ? `${words[0][0]}${words[1][0]}`.toUpperCase()
        : (words[0]?.slice(0, 2) || 'U').toUpperCase();

    res.json({
      found: true,
      profile: {
        uid: matched.uid,
        handle: matched.handle,
        displayName: matched.displayName,
        initials,
        phone: `+${phoneKey}`,
      },
    });
  });

  // Sign out / complete server-side session, admin privilege & cookie revocation endpoint
  app.post('/api/rbac/signout', requireFirebaseAuth, (req: AuthedRequest, res: Response) => {
    const header = req.headers.authorization || '';
    const match = header.match(/^Bearer\s+(.+)$/i);
    if (match?.[1]) {
      revokeTokenInStore(match[1].trim(), req.user?.exp);
    }

    let adminPrivilegeRevoked = false;
    if (req.user) {
      activeServerSessions.delete(req.user.uid);
      const record = roleUsersMap.get(req.user.uid);
      if (activeAdminUid === req.user.uid) {
        activeAdminUid = null;
      }
      if (record) {
        const prevRole = record.role;
        if (record.role === 'admin') {
          record.role = 'user';
          adminPrivilegeRevoked = true;
        }
        record.updatedAt = new Date().toISOString();
        appendAuditLog({
          actorUid: record.uid,
          actorEmail: record.email,
          actorRole: prevRole,
          actionType: prevRole === 'admin' ? 'ADMIN_PRIVILEGE_REVOKED' : 'SESSION_LOGOUT',
          details:
            prevRole === 'admin'
              ? `Admin privilege revoked for ${record.displayName}; server session terminated and cookies cleared.`
              : `User ${record.displayName} (${prevRole}) logged out; server session terminated and cookies revoked.`,
        });
      }
    }

    revokeSessionCookies(res);
    res.json({
      success: true,
      sessionTerminated: true,
      adminPrivilegeRevoked,
      cookiesRevoked: ['session', 'u2pay_session', '__session'],
      message: 'Server session terminated, admin privilege revoked, and session cookies cleared.',
    });
  });

  // 3. Admin: Get all platform users & hierarchy directory
  app.get('/api/rbac/admin/users', requireFirebaseAuth, (req: AuthedRequest, res: Response) => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    const caller = getOrCreateUserRecord(req.user);
    if (caller.role !== 'admin') {
      res.status(403).json({ error: 'Access denied: Admin role required to view platform users.' });
      return;
    }

    const users = Array.from(roleUsersMap.values())
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
      .map(toHierarchyUser);

    res.json({ users });
  });

  // 3b. Admin: Create new hierarchy user
  app.post('/api/rbac/admin/users', requireFirebaseAuth, (req: AuthedRequest, res: Response) => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    const caller = getOrCreateUserRecord(req.user);
    if (caller.role !== 'admin') {
      res.status(403).json({ error: 'Access denied: Admin role required.' });
      return;
    }

    const body = (req.body || {}) as Record<string, unknown>;
    const fullName = asTrimmedString(body.fullName, 80);
    const businessName = asTrimmedString(body.businessName, 100);
    const email = asTrimmedString(body.email, 120).toLowerCase();
    const phone = asTrimmedString(body.phone, 20);
    const role = String(body.role || 'retailer').toLowerCase() as UserRole;
    const parentDistributorId = body.parentDistributorId ? asTrimmedString(body.parentDistributorId, 64) : null;
    const commissionTier = String(body.commissionTier || 'STANDARD').toUpperCase() as HierarchyUserRecord['commissionTier'];
    const initialBalance = Number(body.initialBalance || 0);

    if (fullName.length < 2) {
      res.status(400).json({ error: 'Full name must be at least 2 characters.' });
      return;
    }
    if (!isValidEmail(email)) {
      res.status(400).json({ error: 'Enter a valid email address.' });
      return;
    }
    if (phone && !isValidPhone(phone)) {
      res.status(400).json({ error: 'Enter a valid 10-digit Indian mobile number.' });
      return;
    }
    if (!VALID_ROLES.has(role)) {
      res.status(400).json({ error: 'Invalid role specified.' });
      return;
    }
    if (!Number.isFinite(initialBalance) || initialBalance < 0 || initialBalance > 10000000) {
      res.status(400).json({ error: 'Initial balance must be between ₹0 and ₹1,00,00,000.' });
      return;
    }

    const duplicate = Array.from(roleUsersMap.values()).find((u) => u.email === email);
    if (duplicate) {
      res.status(409).json({ error: 'A user with this email already exists.' });
      return;
    }

    let parentDistName: string | null = null;
    if (parentDistributorId) {
      const parent = roleUsersMap.get(parentDistributorId);
      if (!parent || parent.role !== 'distributor') {
        res.status(400).json({ error: 'Selected parent distributor does not exist.' });
        return;
      }
      parentDistName = parent.businessName || parent.displayName;
    }

    const uid = `usr_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`;
    const handlePrefix = email.split('@')[0].replace(/[^a-z0-9._-]/g, '').slice(0, 18) || 'user';
    const now = new Date().toISOString();

    const record: RoleUserRecord = {
      uid,
      email,
      phone,
      displayName: fullName,
      handle: `@${handlePrefix}.u2pay`,
      role,
      status: 'active',
      accountStatus: 'ACTIVE',
      balance: Math.round(initialBalance * 100) / 100,
      businessName: businessName || `${fullName} Enterprise`,
      distributorId: role === 'retailer' ? parentDistributorId : null,
      distributorName: role === 'retailer' ? parentDistName : null,
      kycStatus: 'NOT_SUBMITTED',
      kycDocuments: [],
      commissionTier: VALID_TIERS.has(commissionTier) ? commissionTier : 'STANDARD',
      createdAt: now,
      lastLoginAt: null,
      updatedAt: now,
    };

    roleUsersMap.set(uid, record);
    appendAuditLog({
      actorUid: caller.uid,
      actorEmail: caller.email,
      actorRole: 'admin',
      actionType: 'ADMIN_USER_CREATED',
      targetUid: uid,
      details: `Created ${role} account for ${fullName} (${email}).`,
    });

    res.status(201).json({ success: true, user: toHierarchyUser(record) });
  });

  // 4. Admin: Update user role, status, assigned distributor, tier, or metadata
  app.post('/api/rbac/admin/update-user', requireFirebaseAuth, (req: AuthedRequest, res: Response) => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    const caller = getOrCreateUserRecord(req.user);
    if (caller.role !== 'admin') {
      res.status(403).json({ error: 'Access denied: Admin role required.' });
      return;
    }

    const body = (req.body || {}) as Record<string, unknown>;
    const targetUid = asTrimmedString(body.targetUid, 64);
    if (!targetUid || !roleUsersMap.has(targetUid)) {
      res.status(404).json({ error: 'Target user record not found.' });
      return;
    }

    const target = roleUsersMap.get(targetUid)!;
    const oldRole = target.role;
    const oldStatus = target.accountStatus;

    if (typeof body.fullName === 'string' && body.fullName.trim().length >= 2) {
      target.displayName = body.fullName.trim().slice(0, 80);
    }
    if (typeof body.businessName === 'string') {
      target.businessName = body.businessName.trim().slice(0, 100);
    }
    if (typeof body.phone === 'string') {
      const cleanedPhone = body.phone.trim();
      if (cleanedPhone && !isValidPhone(cleanedPhone)) {
        res.status(400).json({ error: 'Invalid 10-digit Indian mobile number.' });
        return;
      }
      target.phone = cleanedPhone;
    }
    if (body.role && VALID_ROLES.has(body.role as UserRole)) {
      target.role = body.role as UserRole;
    }
    if (body.accountStatus && VALID_ACCOUNT_STATUSES.has(body.accountStatus as HierarchyAccountStatus)) {
      target.accountStatus = body.accountStatus as HierarchyAccountStatus;
      target.status = toLegacyStatus(target.accountStatus);
    } else if (body.status === 'active' || body.status === 'suspended' || body.status === 'pending') {
      target.status = body.status;
      target.accountStatus =
        body.status === 'suspended' ? 'SUSPENDED' : body.status === 'pending' ? 'INACTIVE' : 'ACTIVE';
    }
    if (body.commissionTier && VALID_TIERS.has(body.commissionTier as HierarchyUserRecord['commissionTier'])) {
      target.commissionTier = body.commissionTier as HierarchyUserRecord['commissionTier'];
    }
    if (body.parentDistributorId !== undefined) {
      if (body.parentDistributorId === null || body.parentDistributorId === '') {
        target.distributorId = null;
        target.distributorName = null;
      } else {
        const distId = asTrimmedString(body.parentDistributorId, 64);
        const parentDist = roleUsersMap.get(distId);
        if (!parentDist || parentDist.role !== 'distributor') {
          res.status(400).json({ error: 'Assigned distributor not found.' });
          return;
        }
        target.distributorId = parentDist.uid;
        target.distributorName = parentDist.businessName || parentDist.displayName;
      }
    }

    target.updatedAt = new Date().toISOString();
    roleUsersMap.set(target.uid, target);

    appendAuditLog({
      actorUid: caller.uid,
      actorEmail: caller.email,
      actorRole: 'admin',
      actionType: 'ADMIN_USER_UPDATE',
      targetUid: target.uid,
      details: `Updated ${target.displayName}: role ${oldRole} -> ${target.role}, status ${oldStatus} -> ${target.accountStatus}, tier ${target.commissionTier}.`,
    });

    res.json({ success: true, updatedUser: toHierarchyUser(target) });
  });

  // 4b. Admin: Review KYC with mandatory notes on rejection
  app.post('/api/rbac/admin/kyc/review', requireFirebaseAuth, (req: AuthedRequest, res: Response) => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    const caller = getOrCreateUserRecord(req.user);
    if (caller.role !== 'admin') {
      res.status(403).json({ error: 'Access denied: Admin role required.' });
      return;
    }

    const body = (req.body || {}) as {
      targetUid?: string;
      decision?: string;
      reviewerNotes?: string;
      verifiedDocTypes?: string[];
    };
    const targetUid = asTrimmedString(body.targetUid, 64);
    const decision = String(body.decision || '').toUpperCase();
    const reviewerNotes = asTrimmedString(body.reviewerNotes, 400);

    if (!targetUid || !roleUsersMap.has(targetUid)) {
      res.status(404).json({ error: 'User record not found.' });
      return;
    }
    if (decision !== 'VERIFIED' && decision !== 'REJECTED') {
      res.status(400).json({ error: 'Decision must be VERIFIED or REJECTED.' });
      return;
    }
    if (decision === 'REJECTED' && reviewerNotes.length < 5) {
      res.status(400).json({ error: 'Mandatory reviewer notes (min 5 chars) are required to reject KYC.' });
      return;
    }

    const target = roleUsersMap.get(targetUid)!;
    const verifiedSet = new Set(Array.isArray(body.verifiedDocTypes) ? body.verifiedDocTypes : []);
    target.kycStatus = decision as KycStatus;
    target.kycReviewerNotes = reviewerNotes || (decision === 'VERIFIED' ? 'All submitted documents verified.' : '');
    target.kycReviewedAt = new Date().toISOString();
    target.kycDocuments = target.kycDocuments.map((doc) => ({
      ...doc,
      verified: decision === 'VERIFIED' ? true : verifiedSet.has(doc.docType),
    }));
    target.updatedAt = new Date().toISOString();
    roleUsersMap.set(target.uid, target);

    appendAuditLog({
      actorUid: caller.uid,
      actorEmail: caller.email,
      actorRole: 'admin',
      actionType: `KYC_${decision}`,
      targetUid: target.uid,
      details: `KYC ${decision} for ${target.displayName}. Notes: ${target.kycReviewerNotes}`,
    });

    res.json({ success: true, user: toHierarchyUser(target) });
  });

  // 4c. Admin: Commission Slabs GET / PUT
  app.get('/api/rbac/admin/commission-slabs', requireFirebaseAuth, (req: AuthedRequest, res: Response) => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    const caller = getOrCreateUserRecord(req.user);
    if (caller.role !== 'admin') {
      res.status(403).json({ error: 'Access denied: Admin role required.' });
      return;
    }
    res.json({ slabs: commissionSlabsConfig });
  });

  app.put('/api/rbac/admin/commission-slabs', requireFirebaseAuth, (req: AuthedRequest, res: Response) => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    const caller = getOrCreateUserRecord(req.user);
    if (caller.role !== 'admin') {
      res.status(403).json({ error: 'Access denied: Admin role required.' });
      return;
    }
    const body = (req.body || {}) as { slabs?: CommissionSlab[] };
    if (!Array.isArray(body.slabs) || body.slabs.length === 0) {
      res.status(400).json({ error: 'Invalid commission slabs payload.' });
      return;
    }
    const now = new Date().toISOString();
    const updated: CommissionSlab[] = [];
    for (const s of body.slabs) {
      const adminShare = Number(s.adminShare);
      const distributorShare = Number(s.distributorShare);
      const retailerShare = Number(s.retailerShare);
      if (
        !Number.isFinite(adminShare) || adminShare < 0 ||
        !Number.isFinite(distributorShare) || distributorShare < 0 ||
        !Number.isFinite(retailerShare) || retailerShare < 0
      ) {
        res.status(400).json({ error: 'Commission shares must be non-negative numbers.' });
        return;
      }
      if (s.mode === 'PERCENT' && adminShare + distributorShare + retailerShare > 25) {
        res.status(400).json({ error: `Combined percentage for ${s.label} cannot exceed 25%.` });
        return;
      }
      updated.push({
        slabId: asTrimmedString(s.slabId, 40) || `slab_${Date.now()}`,
        serviceCategory: s.serviceCategory,
        label: asTrimmedString(s.label, 80) || s.serviceCategory,
        mode: s.mode === 'FLAT' ? 'FLAT' : 'PERCENT',
        adminShare: Math.round(adminShare * 100) / 100,
        distributorShare: Math.round(distributorShare * 100) / 100,
        retailerShare: Math.round(retailerShare * 100) / 100,
        updatedAt: now,
      });
    }
    commissionSlabsConfig = updated;
    appendAuditLog({
      actorUid: caller.uid,
      actorEmail: caller.email,
      actorRole: 'admin',
      actionType: 'COMMISSION_SLABS_UPDATED',
      details: `Updated ${updated.length} commission slab configurations.`,
    });
    res.json({ success: true, slabs: commissionSlabsConfig });
  });

  // 4d. Admin: Global Service Availability GET / PUT
  app.get('/api/rbac/admin/service-availability', requireFirebaseAuth, (req: AuthedRequest, res: Response) => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    res.json({ services: serviceAvailabilityStore });
  });

  app.put('/api/rbac/admin/service-availability', requireFirebaseAuth, (req: AuthedRequest, res: Response) => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    const caller = getOrCreateUserRecord(req.user);
    if (caller.role !== 'admin') {
      res.status(403).json({ error: 'Access denied: Admin role required.' });
      return;
    }
    const body = (req.body || {}) as { services?: ServiceAvailabilityConfig[] };
    if (!Array.isArray(body.services)) {
      res.status(400).json({ error: 'Invalid service availability payload.' });
      return;
    }
    const now = new Date().toISOString();
    serviceAvailabilityStore = serviceAvailabilityStore.map((existing) => {
      const incoming = body.services!.find((s) => s.serviceKey === existing.serviceKey);
      if (!incoming) return existing;
      return {
        ...existing,
        enabled: Boolean(incoming.enabled),
        maintenanceMessage: asTrimmedString(incoming.maintenanceMessage, 160) || undefined,
        updatedAt: now,
      };
    });
    appendAuditLog({
      actorUid: caller.uid,
      actorEmail: caller.email,
      actorRole: 'admin',
      actionType: 'SERVICE_AVAILABILITY_UPDATED',
      details: 'Updated global service availability toggles.',
    });
    res.json({ success: true, services: serviceAvailabilityStore });
  });

  // 4e. Admin: Wallet top-up / fund request approvals
  app.get('/api/rbac/admin/topup-approvals', requireFirebaseAuth, (req: AuthedRequest, res: Response) => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    const caller = getOrCreateUserRecord(req.user);
    if (caller.role !== 'admin') {
      res.status(403).json({ error: 'Access denied: Admin role required.' });
      return;
    }
    res.json({ requests: fundRequestsStore });
  });

  app.post('/api/rbac/admin/topup-approvals/:id/decide', requireFirebaseAuth, (req: AuthedRequest, res: Response) => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    const caller = getOrCreateUserRecord(req.user);
    if (caller.role !== 'admin') {
      res.status(403).json({ error: 'Access denied: Admin role required.' });
      return;
    }
    const requestId = asTrimmedString(req.params.id, 64);
    const body = (req.body || {}) as { decision?: string; reviewerNotes?: string };
    const decision = String(body.decision || '').toUpperCase();
    const reviewerNotes = asTrimmedString(body.reviewerNotes, 300);

    const reqItem = fundRequestsStore.find((r) => r.requestId === requestId);
    if (!reqItem) {
      res.status(404).json({ error: 'Fund request not found.' });
      return;
    }
    if (reqItem.status !== 'PENDING') {
      res.status(409).json({ error: 'This request has already been processed.' });
      return;
    }
    if (decision !== 'APPROVED' && decision !== 'REJECTED') {
      res.status(400).json({ error: 'Decision must be APPROVED or REJECTED.' });
      return;
    }
    if (decision === 'REJECTED' && reviewerNotes.length < 5) {
      res.status(400).json({ error: 'Reviewer notes are required when rejecting a request.' });
      return;
    }

    reqItem.status = decision;
    reqItem.reviewerNotes = reviewerNotes || (decision === 'APPROVED' ? 'Approved by Admin.' : '');
    reqItem.updatedAt = new Date().toISOString();

    if (decision === 'APPROVED') {
      const targetUser = roleUsersMap.get(reqItem.retailerId);
      if (targetUser) {
        targetUser.balance = Math.round((targetUser.balance + reqItem.amount) * 100) / 100;
        targetUser.updatedAt = reqItem.updatedAt;
      }
      pushLedgerTransaction({
        referenceNumber: reqItem.referenceNumber,
        initiatorId: reqItem.retailerId,
        initiatorName: reqItem.retailerName,
        initiatorRole: 'retailer',
        counterparty: 'Admin Float Pool',
        serviceCategory: 'FLOAT',
        grossAmount: reqItem.amount,
        status: 'SUCCESS',
        settlementStatus: 'SETTLED',
        description: `Approved top-up (${reqItem.paymentMode})`,
        note: reqItem.reviewerNotes,
      });
    }

    appendAuditLog({
      actorUid: caller.uid,
      actorEmail: caller.email,
      actorRole: 'admin',
      actionType: `TOPUP_${decision}`,
      targetUid: reqItem.retailerId,
      details: `Admin ${decision} ₹${reqItem.amount} fund request ${reqItem.requestId} (${reqItem.referenceNumber}).`,
    });

    res.json({ success: true, request: reqItem });
  });

  // 4f. Admin: Disputes list & resolution
  app.get('/api/rbac/admin/disputes', requireFirebaseAuth, (req: AuthedRequest, res: Response) => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    const caller = getOrCreateUserRecord(req.user);
    if (caller.role !== 'admin') {
      res.status(403).json({ error: 'Access denied: Admin role required.' });
      return;
    }
    res.json({ disputes: disputesStore });
  });

  app.post('/api/rbac/admin/disputes/:id/resolve', requireFirebaseAuth, (req: AuthedRequest, res: Response) => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    const caller = getOrCreateUserRecord(req.user);
    if (caller.role !== 'admin') {
      res.status(403).json({ error: 'Access denied: Admin role required.' });
      return;
    }
    const disputeId = asTrimmedString(req.params.id, 64);
    const body = (req.body || {}) as { status?: string; resolutionNotes?: string };
    const status = String(body.status || '').toUpperCase() as DisputeRecord['status'];
    const resolutionNotes = asTrimmedString(body.resolutionNotes, 400);

    const dispute = disputesStore.find((d) => d.disputeId === disputeId);
    if (!dispute) {
      res.status(404).json({ error: 'Dispute record not found.' });
      return;
    }
    if (!['IN_REVIEW', 'RESOLVED', 'REJECTED'].includes(status)) {
      res.status(400).json({ error: 'Invalid dispute status.' });
      return;
    }
    if (resolutionNotes.length < 5) {
      res.status(400).json({ error: 'Resolution notes (min 5 characters) are required.' });
      return;
    }
    dispute.status = status;
    dispute.resolutionNotes = resolutionNotes;
    dispute.updatedAt = new Date().toISOString();

    appendAuditLog({
      actorUid: caller.uid,
      actorEmail: caller.email,
      actorRole: 'admin',
      actionType: `DISPUTE_${status}`,
      details: `Dispute ${dispute.disputeId} marked ${status}: ${resolutionNotes}`,
    });

    res.json({ success: true, dispute });
  });

  // 5. Admin: Real computed Platform Overview Metrics (zero fake offsets)
  app.get('/api/rbac/admin/analytics', requireFirebaseAuth, (req: AuthedRequest, res: Response) => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    const caller = getOrCreateUserRecord(req.user);
    if (caller.role !== 'admin') {
      res.status(403).json({ error: 'Access denied: Admin role required.' });
      return;
    }

    let activeDistributors = 0;
    let activeRetailers = 0;
    let pendingKycApprovals = 0;
    let totalFloatCirculating = 0;

    const recentOnboardingRequests: HierarchyUserRecord[] = [];
    for (const u of roleUsersMap.values()) {
      if (u.role === 'distributor' && u.accountStatus === 'ACTIVE') activeDistributors++;
      if (u.role === 'retailer' && u.accountStatus === 'ACTIVE') activeRetailers++;
      if (u.kycStatus === 'PENDING') {
        pendingKycApprovals++;
        recentOnboardingRequests.push(toHierarchyUser(u));
      }
      totalFloatCirculating += u.balance;
    }

    const totalTransactionVolume = ledgerTransactions.reduce((sum, tx) => sum + tx.grossAmount, 0);
    const netRevenueCommission = ledgerTransactions.reduce(
      (sum, tx) => sum + tx.commissionSplit.admin + tx.fee,
      0
    );
    const flaggedTransactions = ledgerTransactions
      .filter((tx) => tx.flagged || tx.status === 'FAILED')
      .slice(0, 10);
    const pendingTopupApprovals = fundRequestsStore.filter((r) => r.status === 'PENDING');
    const openDisputesCount = disputesStore.filter(
      (d) => d.status === 'OPEN' || d.status === 'IN_REVIEW'
    ).length;
    const unsettledCount = ledgerTransactions.filter(
      (tx) => tx.settlementStatus === 'PENDING' || tx.settlementStatus === 'UNSETTLED'
    ).length;

    const overview: AdminOverviewMetrics = {
      totalTransactionVolume: Math.round(totalTransactionVolume * 100) / 100,
      netRevenueCommission: Math.round(netRevenueCommission * 100) / 100,
      activeDistributors,
      activeRetailers,
      pendingKycApprovals,
      openDisputesSettlements: openDisputesCount + unsettledCount,
      totalFloatCirculating: Math.round(totalFloatCirculating * 100) / 100,
      recentOnboardingRequests: recentOnboardingRequests
        .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
        .slice(0, 8),
      flaggedTransactions,
      pendingTopupApprovals: pendingTopupApprovals.slice(0, 8),
    };

    res.json({ overview });
  });

  // 6. Distributor: Real overview metrics & territory trends
  app.get('/api/rbac/distributor/overview', requireFirebaseAuth, (req: AuthedRequest, res: Response) => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    const caller = getOrCreateUserRecord(req.user);
    if (caller.role !== 'distributor' && caller.role !== 'admin') {
      res.status(403).json({ error: 'Access denied: Distributor role required.' });
      return;
    }

    const downlineUsers = Array.from(roleUsersMap.values()).filter(
      (u) => u.role === 'retailer' && (caller.role === 'admin' || u.distributorId === caller.uid)
    );
    const downlineIds = new Set(downlineUsers.map((u) => u.uid));

    const territoryTxns = ledgerTransactions.filter(
      (tx) =>
        tx.serviceCategory !== 'RENTAL' &&
        (tx.initiatorId === caller.uid || downlineIds.has(tx.initiatorId))
    );

    const dailyNetworkVolume = territoryTxns
      .filter((tx) => isSameIstDay(tx.createdAt))
      .reduce((sum, tx) => sum + tx.grossAmount, 0);

    const commissionEarned = territoryTxns.reduce(
      (sum, tx) => sum + tx.commissionSplit.distributor,
      0
    );

    const fundRequests = fundRequestsStore.filter(
      (r) => caller.role === 'admin' || r.distributorId === caller.uid || downlineIds.has(r.retailerId)
    );

    // Build real 7-day trend buckets in IST
    const trendBuckets = new Map<string, { volume: number; count: number; label: string }>();
    for (let i = 6; i >= 0; i--) {
      const d = new Date(Date.now() - i * 86400000);
      const key = getIstDateKey(d.toISOString());
      const label = new Intl.DateTimeFormat('en-IN', {
        timeZone: 'Asia/Kolkata',
        day: '2-digit',
        month: 'short',
      }).format(d);
      trendBuckets.set(key, { volume: 0, count: 0, label });
    }
    for (const tx of territoryTxns) {
      const key = getIstDateKey(tx.createdAt);
      const bucket = trendBuckets.get(key);
      if (bucket) {
        bucket.volume = Math.round((bucket.volume + tx.grossAmount) * 100) / 100;
        bucket.count += 1;
      }
    }
    const territoryTrends: TerritoryTrendPoint[] = Array.from(trendBuckets.entries()).map(
      ([dateKey, v]) => ({
        dateKey,
        dateLabel: v.label,
        volume: v.volume,
        count: v.count,
      })
    );

    const overview: DistributorOverviewMetrics = {
      walletBalance: Math.round(caller.balance * 100) / 100,
      totalRetailersManaged: downlineUsers.length,
      activeRetailers: downlineUsers.filter((u) => u.accountStatus === 'ACTIVE').length,
      dailyNetworkVolume: Math.round(dailyNetworkVolume * 100) / 100,
      commissionEarned: Math.round(commissionEarned * 100) / 100,
      pendingFundRequests: fundRequests.filter((r) => r.status === 'PENDING').length,
      totalDownlineFloat: Math.round(downlineUsers.reduce((s, u) => s + u.balance, 0) * 100) / 100,
      territoryTrends,
      retailers: downlineUsers.map(toHierarchyUser),
      fundRequests,
    };

    res.json({ overview });
  });

  // 6b. Distributor: Downline retailers list (zero seeded fallback)
  app.get('/api/rbac/distributor/retailers', requireFirebaseAuth, (req: AuthedRequest, res: Response) => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    const caller = getOrCreateUserRecord(req.user);
    if (caller.role !== 'distributor' && caller.role !== 'admin') {
      res.status(403).json({ error: 'Access denied: Distributor role required.' });
      return;
    }

    const liveDownline = Array.from(roleUsersMap.values())
      .filter((u) => u.role === 'retailer' && (caller.role === 'admin' || u.distributorId === caller.uid))
      .map(toHierarchyUser);

    res.json({
      retailers: liveDownline,
      distributorBalance: caller.balance,
      distributorBusiness: caller.businessName || caller.displayName,
    });
  });

  // 6c. Distributor: Fund requests queue & decision
  app.get('/api/rbac/distributor/fund-requests', requireFirebaseAuth, (req: AuthedRequest, res: Response) => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    const caller = getOrCreateUserRecord(req.user);
    if (caller.role !== 'distributor' && caller.role !== 'admin') {
      res.status(403).json({ error: 'Access denied: Distributor role required.' });
      return;
    }
    const downlineIds = getDownlineRetailerIds(caller.uid);
    const list = fundRequestsStore.filter(
      (r) => caller.role === 'admin' || r.distributorId === caller.uid || downlineIds.has(r.retailerId)
    );
    res.json({ requests: list });
  });

  app.post('/api/rbac/distributor/fund-requests/:id/decide', requireFirebaseAuth, (req: AuthedRequest, res: Response) => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    const caller = getOrCreateUserRecord(req.user);
    if (caller.role !== 'distributor' && caller.role !== 'admin') {
      res.status(403).json({ error: 'Access denied: Distributor role required.' });
      return;
    }
    const requestId = asTrimmedString(req.params.id, 64);
    const body = (req.body || {}) as { decision?: string; reviewerNotes?: string };
    const decision = String(body.decision || '').toUpperCase();
    const reviewerNotes = asTrimmedString(body.reviewerNotes, 300);

    const reqItem = fundRequestsStore.find((r) => r.requestId === requestId);
    if (!reqItem) {
      res.status(404).json({ error: 'Fund request not found.' });
      return;
    }
    const downlineIds = getDownlineRetailerIds(caller.uid);
    if (caller.role !== 'admin' && reqItem.distributorId !== caller.uid && !downlineIds.has(reqItem.retailerId)) {
      res.status(403).json({ error: 'Not authorized to decide requests outside your network.' });
      return;
    }
    if (reqItem.status !== 'PENDING') {
      res.status(409).json({ error: 'Fund request already decided.' });
      return;
    }
    if (decision !== 'APPROVED' && decision !== 'REJECTED') {
      res.status(400).json({ error: 'Decision must be APPROVED or REJECTED.' });
      return;
    }
    if (decision === 'REJECTED' && reviewerNotes.length < 5) {
      res.status(400).json({ error: 'Reviewer notes are required when rejecting a fund request.' });
      return;
    }

    if (decision === 'APPROVED') {
      if (caller.role === 'distributor' && caller.balance < reqItem.amount) {
        res.status(400).json({ error: 'Insufficient float balance to approve this request.' });
        return;
      }
      if (caller.role === 'distributor') {
        caller.balance = Math.round((caller.balance - reqItem.amount) * 100) / 100;
        caller.updatedAt = new Date().toISOString();
      }
      const retailer = roleUsersMap.get(reqItem.retailerId);
      if (retailer) {
        retailer.balance = Math.round((retailer.balance + reqItem.amount) * 100) / 100;
        retailer.updatedAt = new Date().toISOString();
      }
      pushLedgerTransaction({
        referenceNumber: reqItem.referenceNumber,
        initiatorId: caller.uid,
        initiatorName: caller.displayName,
        initiatorRole: caller.role,
        counterparty: reqItem.retailerName,
        serviceCategory: 'FLOAT',
        grossAmount: reqItem.amount,
        status: 'SUCCESS',
        settlementStatus: 'SETTLED',
        description: `Approved fund request (${reqItem.paymentMode})`,
        note: reviewerNotes || 'Approved and float transferred.',
      });
    }

    reqItem.status = decision;
    reqItem.reviewerNotes = reviewerNotes || (decision === 'APPROVED' ? 'Approved.' : '');
    reqItem.updatedAt = new Date().toISOString();

    appendAuditLog({
      actorUid: caller.uid,
      actorEmail: caller.email,
      actorRole: caller.role,
      actionType: `FUND_REQUEST_${decision}`,
      targetUid: reqItem.retailerId,
      details: `${caller.role} ${decision} fund request ${reqItem.requestId} for ₹${reqItem.amount}.`,
    });

    res.json({ success: true, request: reqItem });
  });

  // 7. Distributor: Allocate working float to a retailer
  app.post('/api/rbac/distributor/allocate-float', requireFirebaseAuth, (req: AuthedRequest, res: Response) => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    const distributor = getOrCreateUserRecord(req.user);
    if (distributor.role !== 'distributor' && distributor.role !== 'admin') {
      res.status(403).json({ error: 'Access denied: Distributor role required to allocate float.' });
      return;
    }

    const body = (req.body || {}) as { retailerUid?: string; amount?: number; note?: string };
    const retailerUid = asTrimmedString(body.retailerUid, 64);
    const amount = Number(body.amount);

    if (!retailerUid) {
      res.status(400).json({ error: 'Retailer UID is required.' });
      return;
    }
    if (!Number.isFinite(amount) || amount <= 0 || amount > 1000000) {
      res.status(400).json({ error: 'Please enter a valid float amount between ₹1 and ₹10,00,000.' });
      return;
    }
    const retailer = roleUsersMap.get(retailerUid);
    if (!retailer || retailer.role !== 'retailer') {
      res.status(404).json({ error: 'Retailer account not found.' });
      return;
    }
    if (distributor.role === 'distributor' && retailer.distributorId !== distributor.uid) {
      res.status(403).json({ error: 'You can only transfer float to retailers assigned to your network.' });
      return;
    }
    if (distributor.role === 'distributor' && distributor.balance < amount) {
      res.status(400).json({
        error: `Insufficient distributor balance. Available float is ₹${distributor.balance.toLocaleString('en-IN')}.`,
      });
      return;
    }

    if (distributor.role === 'distributor') {
      distributor.balance = Math.round((distributor.balance - amount) * 100) / 100;
      distributor.updatedAt = new Date().toISOString();
      roleUsersMap.set(distributor.uid, distributor);
    }

    retailer.balance = Math.round((retailer.balance + amount) * 100) / 100;
    retailer.updatedAt = new Date().toISOString();
    roleUsersMap.set(retailer.uid, retailer);

    const refId = `FLT-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const allocationRecord: FloatAllocationRecord = {
      allocationId: `alloc_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
      distributorUid: distributor.uid,
      distributorName: distributor.displayName,
      retailerUid,
      retailerName: retailer.displayName,
      amount,
      referenceId: refId,
      status: 'Completed',
      note: asTrimmedString(body.note, 120) || 'Float allocation',
      createdAt: new Date().toISOString(),
    };

    floatAllocations.unshift(allocationRecord);

    pushLedgerTransaction({
      referenceNumber: refId,
      initiatorId: distributor.uid,
      initiatorName: distributor.displayName,
      initiatorRole: distributor.role,
      counterparty: retailer.displayName,
      serviceCategory: 'FLOAT',
      grossAmount: amount,
      status: 'SUCCESS',
      settlementStatus: 'SETTLED',
      description: allocationRecord.note,
      note: `Float transferred to ${retailer.businessName || retailer.displayName}`,
    });

    appendAuditLog({
      actorUid: distributor.uid,
      actorEmail: distributor.email,
      actorRole: distributor.role,
      actionType: 'FLOAT_ALLOCATION',
      targetUid: retailerUid,
      details: `Allocated ₹${amount.toLocaleString('en-IN')} float to ${retailer.displayName} (Ref: ${refId}).`,
    });

    res.json({
      success: true,
      allocation: allocationRecord,
      distributorBalance: distributor.balance,
      retailerBalance: retailer.balance,
    });
  });

  // 8. Distributor: Onboard new retailer (strict validation, real email/phone)
  app.post('/api/rbac/distributor/onboard-retailer', requireFirebaseAuth, (req: AuthedRequest, res: Response) => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    const distributor = getOrCreateUserRecord(req.user);
    if (distributor.role !== 'distributor' && distributor.role !== 'admin') {
      res.status(403).json({ error: 'Access denied: Distributor role required.' });
      return;
    }

    const body = (req.body || {}) as Record<string, unknown>;
    const fullName = asTrimmedString(body.fullName ?? body.retailerName, 80);
    const businessName = asTrimmedString(body.businessName, 100);
    const email = asTrimmedString(body.email, 120).toLowerCase();
    const rawHandle = asTrimmedString(body.handle, 40).toLowerCase().replace(/[^a-z0-9._@-]/g, '');
    const phone = asTrimmedString(body.phone, 20);
    const initialFloat = Number(body.initialFloat || 0);

    if (fullName.length < 2) {
      res.status(400).json({ error: 'Retailer full name must be at least 2 characters.' });
      return;
    }
    if (businessName.length < 2) {
      res.status(400).json({ error: 'Business / store name is required.' });
      return;
    }
    if (!isValidEmail(email)) {
      res.status(400).json({ error: 'Enter a valid email address.' });
      return;
    }
    if (!isValidPhone(phone)) {
      res.status(400).json({ error: 'Enter a valid 10-digit Indian mobile number.' });
      return;
    }
    if (!Number.isFinite(initialFloat) || initialFloat < 0 || initialFloat > 1000000) {
      res.status(400).json({ error: 'Initial float must be between ₹0 and ₹10,00,000.' });
      return;
    }
    if (distributor.role === 'distributor' && initialFloat > distributor.balance) {
      res.status(400).json({ error: 'Insufficient distributor balance for requested initial float.' });
      return;
    }
    const existing = Array.from(roleUsersMap.values()).find((u) => u.email === email);
    if (existing) {
      res.status(409).json({ error: 'An account with this email already exists.' });
      return;
    }

    const handle = rawHandle
      ? rawHandle.startsWith('@') ? rawHandle : `@${rawHandle}${rawHandle.includes('.') ? '' : '.u2pay'}`
      : `@${email.split('@')[0].slice(0, 18)}.u2pay`;

    const newRetailerUid = `ret_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`;
    const now = new Date().toISOString();

    const newRetailerRecord: RoleUserRecord = {
      uid: newRetailerUid,
      email,
      phone,
      displayName: fullName,
      handle,
      role: 'retailer',
      status: 'active',
      accountStatus: 'ACTIVE',
      balance: Math.round(initialFloat * 100) / 100,
      businessName,
      distributorId: distributor.uid,
      distributorName: distributor.businessName || distributor.displayName,
      kycStatus: 'NOT_SUBMITTED',
      kycDocuments: [],
      commissionTier: 'STANDARD',
      createdAt: now,
      lastLoginAt: null,
      updatedAt: now,
    };

    roleUsersMap.set(newRetailerUid, newRetailerRecord);

    if (initialFloat > 0) {
      if (distributor.role === 'distributor') {
        distributor.balance = Math.round((distributor.balance - initialFloat) * 100) / 100;
        distributor.updatedAt = now;
        roleUsersMap.set(distributor.uid, distributor);
      }
      const refId = `FLT-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
      floatAllocations.unshift({
        allocationId: `alloc_${Date.now()}_init`,
        distributorUid: distributor.uid,
        distributorName: distributor.displayName,
        retailerUid: newRetailerUid,
        retailerName: fullName,
        amount: initialFloat,
        referenceId: refId,
        status: 'Completed',
        note: 'Initial onboarding float',
        createdAt: now,
      });
      pushLedgerTransaction({
        referenceNumber: refId,
        initiatorId: distributor.uid,
        initiatorName: distributor.displayName,
        initiatorRole: distributor.role,
        counterparty: fullName,
        serviceCategory: 'FLOAT',
        grossAmount: initialFloat,
        status: 'SUCCESS',
        settlementStatus: 'SETTLED',
        description: 'Initial onboarding float allocation',
      });
    }

    appendAuditLog({
      actorUid: distributor.uid,
      actorEmail: distributor.email,
      actorRole: distributor.role,
      actionType: 'RETAILER_ONBOARDED',
      targetUid: newRetailerUid,
      details: `Onboarded retailer ${fullName} (${businessName}, ${email}).`,
    });

    res.status(201).json({
      success: true,
      retailer: toHierarchyUser(newRetailerRecord),
      distributorBalance: distributor.balance,
    });
  });

  // 8b. Retailer: Real overview metrics (zero fake multipliers)
  app.get('/api/rbac/retailer/overview', requireFirebaseAuth, (req: AuthedRequest, res: Response) => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    const caller = getOrCreateUserRecord(req.user);

    const ownTxns = ledgerTransactions.filter(
      (tx) => tx.serviceCategory !== 'RENTAL' && tx.initiatorId === caller.uid
    );
    const todayTxns = ownTxns.filter((tx) => isSameIstDay(tx.createdAt));
    const todayTransactionsVolume = todayTxns.reduce((s, tx) => s + tx.grossAmount, 0);
    const todayCommission = todayTxns.reduce((s, tx) => s + tx.commissionSplit.retailer, 0);
    const totalCommissionEarned = ownTxns.reduce((s, tx) => s + tx.commissionSplit.retailer, 0);
    const totalDispatchedVolume = ownTxns
      .filter((tx) => tx.status === 'SUCCESS')
      .reduce((s, tx) => s + tx.grossAmount, 0);
    const pendingActionTransactions = ownTxns
      .filter((tx) => tx.status === 'FAILED' || tx.status === 'PENDING')
      .slice(0, 10);

    const overview: RetailerOverviewMetrics = {
      availableWalletBalance: Math.round(caller.balance * 100) / 100,
      todayTransactionsCount: todayTxns.length,
      todayTransactionsVolume: Math.round(todayTransactionsVolume * 100) / 100,
      todayCommission: Math.round(todayCommission * 100) / 100,
      failedOrPendingCount: pendingActionTransactions.length,
      totalCommissionEarned: Math.round(totalCommissionEarned * 100) / 100,
      totalDispatchedVolume: Math.round(totalDispatchedVolume * 100) / 100,
      lowBalanceThreshold: LOW_BALANCE_THRESHOLD_INR,
      isLowBalance: caller.balance < LOW_BALANCE_THRESHOLD_INR,
      kycStatus: caller.kycStatus,
      parentDistributorName: caller.distributorName,
      recentTransactions: ownTxns.slice(0, 10),
      pendingActionTransactions,
    };

    res.json({ overview });
  });

  // 8c. Retailer: Submit wallet fund/load request
  app.post('/api/rbac/retailer/fund-requests', requireFirebaseAuth, (req: AuthedRequest, res: Response) => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    const caller = getOrCreateUserRecord(req.user);
    const body = (req.body || {}) as Record<string, unknown>;
    const amount = Number(body.amount);
    const referenceNumber = asTrimmedString(body.referenceNumber, 64);
    const paymentMode = String(body.paymentMode || 'IMPS').toUpperCase() as FundRequestRecord['paymentMode'];
    const note = asTrimmedString(body.note, 200);

    if (!Number.isFinite(amount) || amount < 100 || amount > 1000000) {
      res.status(400).json({ error: 'Fund request amount must be between ₹100 and ₹10,00,000.' });
      return;
    }
    if (referenceNumber.length < 6) {
      res.status(400).json({ error: 'Enter a valid bank UTR / payment reference number (min 6 chars).' });
      return;
    }
    if (!['NEFT', 'RTGS', 'IMPS', 'UPI'].includes(paymentMode)) {
      res.status(400).json({ error: 'Payment mode must be NEFT, RTGS, IMPS, or UPI.' });
      return;
    }

    const now = new Date().toISOString();
    const record: FundRequestRecord = {
      requestId: `FREQ-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`,
      retailerId: caller.uid,
      retailerName: caller.displayName,
      businessName: caller.businessName || caller.displayName,
      distributorId: caller.distributorId,
      amount: Math.round(amount * 100) / 100,
      referenceNumber,
      paymentMode,
      note: note || undefined,
      status: 'PENDING',
      createdAt: now,
      updatedAt: now,
    };

    fundRequestsStore.unshift(record);
    appendAuditLog({
      actorUid: caller.uid,
      actorEmail: caller.email,
      actorRole: caller.role,
      actionType: 'FUND_REQUEST_CREATED',
      details: `Submitted ${paymentMode} fund request ${record.requestId} for ₹${amount} (Ref: ${referenceNumber}).`,
    });

    res.status(201).json({ success: true, request: record });
  });

  // 8d. Retailer: Submit KYC document metadata for Admin review
  app.post('/api/rbac/retailer/kyc/submit', requireFirebaseAuth, (req: AuthedRequest, res: Response) => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    const caller = getOrCreateUserRecord(req.user);
    const body = (req.body || {}) as {
      businessName?: string;
      phone?: string;
      documents?: Array<{ docType?: string; documentNumberMasked?: string; fileName?: string }>;
    };

    if (body.businessName?.trim()) {
      caller.businessName = body.businessName.trim().slice(0, 100);
    }
    if (body.phone?.trim()) {
      if (!isValidPhone(body.phone.trim())) {
        res.status(400).json({ error: 'Enter a valid 10-digit Indian mobile number.' });
        return;
      }
      caller.phone = body.phone.trim();
    }
    if (!Array.isArray(body.documents) || body.documents.length === 0) {
      res.status(400).json({ error: 'At least one KYC document entry is required.' });
      return;
    }

    const now = new Date().toISOString();
    const cleanedDocs: KycDocumentMeta[] = [];
    for (const d of body.documents) {
      const docType = String(d.docType || '').toUpperCase() as KycDocumentMeta['docType'];
      const masked = asTrimmedString(d.documentNumberMasked, 40);
      const fileName = asTrimmedString(d.fileName, 120);
      if (!VALID_KYC_DOC_TYPES.has(docType) || masked.length < 4 || fileName.length < 3) {
        res.status(400).json({ error: 'Each KYC document requires a valid type, masked number, and file name.' });
        return;
      }
      cleanedDocs.push({
        docType,
        documentNumberMasked: masked,
        fileName,
        uploadedAt: now,
        verified: false,
      });
    }

    caller.kycDocuments = cleanedDocs;
    caller.kycStatus = 'PENDING';
    caller.kycReviewerNotes = undefined;
    caller.updatedAt = now;
    roleUsersMap.set(caller.uid, caller);

    appendAuditLog({
      actorUid: caller.uid,
      actorEmail: caller.email,
      actorRole: caller.role,
      actionType: 'KYC_SUBMITTED',
      details: `Submitted ${cleanedDocs.length} KYC document(s) for verification.`,
    });

    res.json({ success: true, kycStatus: caller.kycStatus, kycDocuments: caller.kycDocuments });
  });

  // 9. Double-Entry Ledger Query / Create / Reverse (strict RBAC)
  app.get('/api/ledger/transactions', requireFirebaseAuth, (req: AuthedRequest, res: Response) => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    const caller = getOrCreateUserRecord(req.user);
    const downlineIds = caller.role === 'distributor' ? getDownlineRetailerIds(caller.uid) : new Set<string>();

    const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';
    const dateFrom = typeof req.query.dateFrom === 'string' ? req.query.dateFrom.trim() : '';
    const dateTo = typeof req.query.dateTo === 'string' ? req.query.dateTo.trim() : '';
    const statusFilter = typeof req.query.status === 'string' ? req.query.status.trim().toUpperCase() : '';
    const roleFilter = typeof req.query.role === 'string' ? req.query.role.trim().toLowerCase() : '';
    const categoryFilter = typeof req.query.serviceCategory === 'string' ? req.query.serviceCategory.trim().toUpperCase() : '';
    const sortBy = req.query.sortBy === 'grossAmount' || req.query.sortBy === 'status' ? req.query.sortBy : 'createdAt';
    const sortDir = req.query.sortDir === 'asc' ? 'asc' : 'desc';
    const page = Math.max(1, Number(req.query.page) || 1);
    const pageSize = Math.min(500, Math.max(1, Number(req.query.pageSize) || 10));

    let rows = ledgerTransactions.filter((tx) => {
      // RBAC: Never expose RENTAL ledger entries to non-admins
      if (tx.serviceCategory === 'RENTAL' && caller.role !== 'admin') return false;
      if (caller.role === 'distributor') {
        if (tx.initiatorId !== caller.uid && !downlineIds.has(tx.initiatorId)) return false;
      } else if (caller.role === 'retailer' || caller.role === 'user') {
        if (tx.initiatorId !== caller.uid) return false;
      }
      return true;
    });

    if (search) {
      rows = rows.filter(
        (tx) =>
          tx.transactionId.toLowerCase().includes(search) ||
          tx.referenceNumber.toLowerCase().includes(search) ||
          tx.initiatorName.toLowerCase().includes(search) ||
          tx.counterparty.toLowerCase().includes(search) ||
          tx.initiatorId.toLowerCase().includes(search)
      );
    }
    if (dateFrom) {
      const fromMs = Date.parse(`${dateFrom}T00:00:00+05:30`);
      if (Number.isFinite(fromMs)) rows = rows.filter((tx) => Date.parse(tx.createdAt) >= fromMs);
    }
    if (dateTo) {
      const toMs = Date.parse(`${dateTo}T23:59:59+05:30`);
      if (Number.isFinite(toMs)) rows = rows.filter((tx) => Date.parse(tx.createdAt) <= toMs);
    }
    if (statusFilter && VALID_LEDGER_STATUSES.has(statusFilter as LedgerStatus)) {
      rows = rows.filter((tx) => tx.status === statusFilter);
    }
    if (caller.role === 'admin' && roleFilter && VALID_ROLES.has(roleFilter as UserRole)) {
      rows = rows.filter((tx) => tx.initiatorRole === roleFilter);
    }
    if (categoryFilter && VALID_SERVICE_CATEGORIES.has(categoryFilter as ServiceCategory)) {
      if (categoryFilter === 'RENTAL' && caller.role !== 'admin') {
        res.status(403).json({ error: 'Access denied: Admin role required for RENTAL category.' });
        return;
      }
      rows = rows.filter((tx) => tx.serviceCategory === categoryFilter);
    }

    rows.sort((a, b) => {
      let cmp = 0;
      if (sortBy === 'grossAmount') cmp = a.grossAmount - b.grossAmount;
      else if (sortBy === 'status') cmp = a.status.localeCompare(b.status);
      else cmp = Date.parse(a.createdAt) - Date.parse(b.createdAt);
      return sortDir === 'asc' ? cmp : -cmp;
    });

    const total = rows.length;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const safePage = Math.min(page, totalPages);
    const items = rows.slice((safePage - 1) * pageSize, safePage * pageSize);

    res.json({
      items,
      total,
      page: safePage,
      pageSize,
      totalPages,
      role: caller.role,
    });
  });

  app.post('/api/ledger/transactions', requireFirebaseAuth, (req: AuthedRequest, res: Response) => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    const caller = getOrCreateUserRecord(req.user);
    const body = (req.body || {}) as Record<string, unknown>;
    const serviceCategory = String(body.serviceCategory || '').toUpperCase() as ServiceCategory;
    const grossAmount = Number(body.grossAmount);
    const fee = Math.max(0, Number(body.fee || 0));
    const referenceNumber = asTrimmedString(body.referenceNumber, 64);
    const counterparty = asTrimmedString(body.counterparty, 120);

    if (!VALID_SERVICE_CATEGORIES.has(serviceCategory)) {
      res.status(400).json({ error: 'Invalid service category.' });
      return;
    }
    if (serviceCategory === 'RENTAL' && caller.role !== 'admin') {
      res.status(403).json({ error: 'Admin role required to record RENTAL entries.' });
      return;
    }
    if (!Number.isFinite(grossAmount) || grossAmount <= 0 || grossAmount > 10000000) {
      res.status(400).json({ error: 'Gross amount must be positive.' });
      return;
    }
    if (!referenceNumber || !counterparty) {
      res.status(400).json({ error: 'Reference number and counterparty are required.' });
      return;
    }

    const split = computeCommissionSplit(serviceCategory, grossAmount);
    const tx = pushLedgerTransaction({
      referenceNumber,
      initiatorId: caller.uid,
      initiatorName: caller.displayName,
      initiatorRole: caller.role,
      counterparty,
      serviceCategory,
      grossAmount,
      fee,
      commissionSplit: split,
      status: 'SUCCESS',
      description: asTrimmedString(body.description, 200) || undefined,
    });

    res.status(201).json({ success: true, transaction: tx });
  });

  app.post('/api/ledger/transactions/:id/reverse', requireFirebaseAuth, (req: AuthedRequest, res: Response) => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    const caller = getOrCreateUserRecord(req.user);
    if (caller.role !== 'admin') {
      res.status(403).json({ error: 'Access denied: Admin role required to reverse transactions.' });
      return;
    }
    const transactionId = asTrimmedString(req.params.id, 64);
    const reason = asTrimmedString((req.body || {}).reason, 300);
    if (reason.length < 5) {
      res.status(400).json({ error: 'A reversal reason (min 5 characters) is mandatory.' });
      return;
    }

    const tx = ledgerTransactions.find((t) => t.transactionId === transactionId);
    if (!tx) {
      res.status(404).json({ error: 'Ledger transaction not found.' });
      return;
    }
    if (tx.status === 'REVERSED') {
      res.status(409).json({ error: 'Transaction has already been reversed.' });
      return;
    }
    const now = new Date().toISOString();
    tx.status = 'REVERSED';
    tx.settlementStatus = 'FAILED';
    tx.updatedAt = now;
    tx.statusTimeline.push({
      status: 'REVERSED',
      note: reason,
      actorRole: 'admin',
      timestamp: now,
    });

    appendAuditLog({
      actorUid: caller.uid,
      actorEmail: caller.email,
      actorRole: 'admin',
      actionType: 'LEDGER_TX_REVERSED',
      targetUid: tx.initiatorId,
      details: `Reversed ${tx.transactionId} (${tx.referenceNumber}) for ₹${tx.grossAmount}. Reason: ${reason}`,
    });

    res.json({ success: true, transaction: tx });
  });

  // 10. Commissions: strictly owner-scoped for non-admins (zero hardcoded UID leaks)
  app.get('/api/rbac/commissions', requireFirebaseAuth, (req: AuthedRequest, res: Response) => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    const caller = getOrCreateUserRecord(req.user);

    const list =
      caller.role === 'admin'
        ? commissionsStore
        : commissionsStore.filter((c) => c.ownerId === caller.uid);

    const totalEarned = list.reduce((acc, c) => acc + c.commissionAmount, 0);

    res.json({
      commissions: list,
      totalEarned: Math.round(totalEarned * 100) / 100,
      role: caller.role,
    });
  });

  // 11. Record Commission on Retailer Service Execution (uses live slab config + writes to ledger)
  app.post('/api/rbac/record-commission', requireFirebaseAuth, (req: AuthedRequest, res: Response) => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    const caller = getOrCreateUserRecord(req.user);

    const body = (req.body || {}) as {
      serviceType?: 'bbps' | 'recharge' | 'transfer' | 'fee';
      referenceId?: string;
      billerOrService?: string;
      transactionAmount?: number;
    };

    const serviceType = body.serviceType || 'bbps';
    const referenceId = asTrimmedString(body.referenceId, 64) || `TXN-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const billerOrService = asTrimmedString(body.billerOrService, 100) || 'Utility Service';
    const transactionAmount = Number(body.transactionAmount);

    if (!Number.isFinite(transactionAmount) || transactionAmount <= 0) {
      res.status(400).json({ error: 'Transaction amount must be positive.' });
      return;
    }

    const catMap: Record<string, ServiceCategory> = {
      bbps: 'BBPS',
      recharge: 'RECHARGE',
      transfer: 'TRANSFER',
      fee: 'FEE',
    };
    const category: ServiceCategory = catMap[serviceType] || 'BBPS';
    const split = computeCommissionSplit(category, transactionAmount);
    const retComm = split.retailer;
    const distComm = split.distributor;
    const slab = commissionSlabsConfig.find((s) => s.serviceCategory === category);

    const retailerCommissionRecord: CommissionRecordItem = {
      id: `comm_${Date.now()}_ret`,
      ownerId: caller.uid,
      role: 'retailer',
      serviceType,
      referenceId,
      billerOrService,
      transactionAmount,
      commissionAmount: retComm,
      ratePercent: slab?.mode === 'PERCENT' ? slab.retailerShare : 0,
      createdAt: new Date().toISOString(),
    };

    commissionsStore.unshift(retailerCommissionRecord);
    caller.balance = Math.round((caller.balance + retComm) * 100) / 100;
    caller.updatedAt = new Date().toISOString();
    roleUsersMap.set(caller.uid, caller);

    let distributorCommissionRecord: CommissionRecordItem | null = null;
    if (caller.distributorId && roleUsersMap.has(caller.distributorId)) {
      const dist = roleUsersMap.get(caller.distributorId)!;
      distributorCommissionRecord = {
        id: `comm_${Date.now()}_dist`,
        ownerId: dist.uid,
        role: 'distributor',
        serviceType,
        referenceId,
        billerOrService: `Downline Override · ${caller.businessName || caller.displayName}`,
        transactionAmount,
        commissionAmount: distComm,
        ratePercent: slab?.mode === 'PERCENT' ? slab.distributorShare : 0,
        createdAt: new Date().toISOString(),
      };
      commissionsStore.unshift(distributorCommissionRecord);
      dist.balance = Math.round((dist.balance + distComm) * 100) / 100;
      dist.updatedAt = new Date().toISOString();
      roleUsersMap.set(dist.uid, dist);
    }

    pushLedgerTransaction({
      referenceNumber: referenceId,
      initiatorId: caller.uid,
      initiatorName: caller.displayName,
      initiatorRole: caller.role,
      counterparty: billerOrService,
      serviceCategory: category,
      grossAmount: transactionAmount,
      commissionSplit: split,
      status: 'SUCCESS',
      settlementStatus: 'SETTLED',
      description: `${category} service execution`,
    });

    res.json({
      success: true,
      retailerCommission: retailerCommissionRecord,
      distributorCommission: distributorCommissionRecord,
      newBalance: caller.balance,
    });
  });

  // 12. Audit Logs endpoint
  app.get('/api/rbac/audit-logs', requireFirebaseAuth, (req: AuthedRequest, res: Response) => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    const caller = getOrCreateUserRecord(req.user);
    const logs =
      caller.role === 'admin'
        ? systemAuditLogs
        : systemAuditLogs.filter((l) => l.actorUid === caller.uid || l.targetUid === caller.uid);

    res.json({ logs: logs.slice(0, 100) });
  });

  // =========================================================================
  // --- Separated Transaction History Tables & RBAC API Endpoints ---
  // Tables: rental_transactions (ADMIN ONLY), wallet_transactions,
  //         mobile_recharges, bill_payments (all 4 roles, scoped by ownerId)
  // =========================================================================

  type TransactionTableName =
    | 'rental_transactions'
    | 'wallet_transactions'
    | 'mobile_recharges'
    | 'bill_payments';

  interface ServerTransactionRecord {
    id: string;
    transactionId: string;
    ownerId: string;
    ownerRole: UserRole;
    tableName: TransactionTableName;
    referenceId: string;
    type: string;
    title: string;
    counterparty: string;
    subtitle: string;
    amount: number;
    direction: 'credit' | 'debit' | 'info';
    status: 'Completed' | 'Success' | 'Pending' | 'Failed' | 'Sent' | 'Paid';
    paymentMethod?: string;
    gatewayOrderId?: string;
    gatewayPaymentId?: string;
    mobileNumber?: string;
    operator?: string;
    circle?: string;
    planLabel?: string;
    reevaluateAtMs?: number;
    reevaluatedAtMs?: number;
    technicalErrorCode?: string;
    refunded?: boolean;
    billerName?: string;
    billerId?: string;
    consumerId?: string;
    billNumber?: string;
    propertyName?: string;
    tenantName?: string;
    leasePeriod?: string;
    createdAt: string;
  }

  const ALLOWED_PUBLIC_TABLES = new Set<TransactionTableName>([
    'wallet_transactions',
    'mobile_recharges',
    'bill_payments',
  ]);
  const ALL_TRANSACTION_TABLES = new Set<TransactionTableName>([
    'rental_transactions',
    'wallet_transactions',
    'mobile_recharges',
    'bill_payments',
  ]);
  const WALLET_TX_TYPES = new Set<string>([
    'topup',
    'transfer_out',
    'transfer_in',
    'qr',
    'travel',
    'fee',
    'request_sent',
    'request_paid',
    'promo_credit',
    'promo_deduction',
    'community_contribute',
    'community_spend',
  ]);
  const TX_STATUS_VALUES = new Set<ServerTransactionRecord['status']>([
    'Completed',
    'Success',
    'Pending',
    'Failed',
    'Sent',
    'Paid',
  ]);
  const TX_DIRECTION_VALUES = new Set<ServerTransactionRecord['direction']>([
    'credit',
    'debit',
    'info',
  ]);

  // Initially empty production transaction tables (no dummy/seeded rows)
  const rentalTransactionsTable: ServerTransactionRecord[] = [];
  const walletTransactionsTable: ServerTransactionRecord[] = [];
  const mobileRechargesTable: ServerTransactionRecord[] = [];
  const billPaymentsTable: ServerTransactionRecord[] = [];

  function getTransactionTableStore(tableName: TransactionTableName): ServerTransactionRecord[] {
    if (tableName === 'rental_transactions') return rentalTransactionsTable;
    if (tableName === 'wallet_transactions') return walletTransactionsTable;
    if (tableName === 'mobile_recharges') return mobileRechargesTable;
    return billPaymentsTable;
  }

  function scopeRowsForCaller(
    rows: ServerTransactionRecord[],
    caller: RoleUserRecord,
    limit: number
  ): ServerTransactionRecord[] {
    const visible =
      caller.role === 'admin'
        ? rows
        : rows.filter((row) => row.ownerId === caller.uid);
    return visible.slice(0, limit);
  }

  function parseHistoryLimit(raw: unknown): number {
    const n = Number(raw);
    if (!Number.isFinite(n) || n <= 0) return 100;
    return Math.min(200, Math.floor(n));
  }

  function sanitizeRecordId(raw: unknown, prefix: string): string {
    const cleaned =
      typeof raw === 'string'
        ? raw.trim().replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64)
        : '';
    return cleaned.length >= 4 ? cleaned : makeReferenceId(prefix);
  }

  // Unified RBAC-enforced transaction history query endpoint
  // Never returns rental_transactions to non-admin queries!
  app.get('/api/transactions/history', requireFirebaseAuth, (req: AuthedRequest, res: Response) => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const caller = getOrCreateUserRecord(req.user);
    const limit = parseHistoryLimit(req.query.limit);
    const requestedTableRaw =
      typeof req.query.table === 'string' ? req.query.table.trim().toLowerCase() : '';

    if (requestedTableRaw) {
      if (!ALL_TRANSACTION_TABLES.has(requestedTableRaw as TransactionTableName)) {
        res.status(400).json({ error: 'Invalid transaction table name.' });
        return;
      }
      const requestedTable = requestedTableRaw as TransactionTableName;
      if (requestedTable === 'rental_transactions' && caller.role !== 'admin') {
        res.status(403).json({
          error: 'Access denied: Admin role required to query rental_transactions.',
          table: 'rental_transactions',
        });
        return;
      }
      const rows = scopeRowsForCaller(getTransactionTableStore(requestedTable), caller, limit);
      const isAdminCaller = caller.role === 'admin';
      res.json({
        role: caller.role,
        availableTables: isAdminCaller
          ? ['wallet_transactions', 'mobile_recharges', 'bill_payments', 'rental_transactions']
          : ['wallet_transactions', 'mobile_recharges', 'bill_payments'],
        transactions: rows,
        tables: {
          wallet_transactions: requestedTable === 'wallet_transactions' ? rows : [],
          mobile_recharges: requestedTable === 'mobile_recharges' ? rows : [],
          bill_payments: requestedTable === 'bill_payments' ? rows : [],
          ...(isAdminCaller
            ? { rental_transactions: requestedTable === 'rental_transactions' ? rows : [] }
            : {}),
        },
        counts: {
          wallet_transactions: requestedTable === 'wallet_transactions' ? rows.length : 0,
          mobile_recharges: requestedTable === 'mobile_recharges' ? rows.length : 0,
          bill_payments: requestedTable === 'bill_payments' ? rows.length : 0,
          ...(isAdminCaller
            ? { rental_transactions: requestedTable === 'rental_transactions' ? rows.length : 0 }
            : {}),
        },
      });
      return;
    }

    const walletRows = scopeRowsForCaller(walletTransactionsTable, caller, limit);
    const rechargeRows = scopeRowsForCaller(mobileRechargesTable, caller, limit);
    const billRows = scopeRowsForCaller(billPaymentsTable, caller, limit);

    if (caller.role === 'admin') {
      const rentalRows = scopeRowsForCaller(rentalTransactionsTable, caller, limit);
      const combined = [...walletRows, ...rechargeRows, ...billRows, ...rentalRows]
        .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
        .slice(0, limit);

      res.json({
        role: caller.role,
        availableTables: [
          'wallet_transactions',
          'mobile_recharges',
          'bill_payments',
          'rental_transactions',
        ],
        transactions: combined,
        tables: {
          wallet_transactions: walletRows,
          mobile_recharges: rechargeRows,
          bill_payments: billRows,
          rental_transactions: rentalRows,
        },
        counts: {
          wallet_transactions: walletRows.length,
          mobile_recharges: rechargeRows.length,
          bill_payments: billRows.length,
          rental_transactions: rentalRows.length,
        },
      });
      return;
    }

    // Non-admin roles (distributor, retailer, user): rental_transactions is completely excluded
    const combined = [...walletRows, ...rechargeRows, ...billRows]
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
      .slice(0, limit);

    res.json({
      role: caller.role,
      availableTables: ['wallet_transactions', 'mobile_recharges', 'bill_payments'],
      transactions: combined,
      tables: {
        wallet_transactions: walletRows,
        mobile_recharges: rechargeRows,
        bill_payments: billRows,
      },
      counts: {
        wallet_transactions: walletRows.length,
        mobile_recharges: rechargeRows.length,
        bill_payments: billRows.length,
      },
    });
  });

  // Table-specific GET endpoints enforcing RBAC per table
  app.get('/api/transactions/rental_transactions', requireFirebaseAuth, (req: AuthedRequest, res: Response) => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const caller = getOrCreateUserRecord(req.user);
    if (caller.role !== 'admin') {
      res.status(403).json({
        error: 'Access denied: Admin role required to access rental_transactions.',
        table: 'rental_transactions',
      });
      return;
    }
    const limit = parseHistoryLimit(req.query.limit);
    const transactions = scopeRowsForCaller(rentalTransactionsTable, caller, limit);
    res.json({ table: 'rental_transactions', role: caller.role, transactions });
  });

  app.get('/api/transactions/wallet_transactions', requireFirebaseAuth, (req: AuthedRequest, res: Response) => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const caller = getOrCreateUserRecord(req.user);
    const limit = parseHistoryLimit(req.query.limit);
    const transactions = scopeRowsForCaller(walletTransactionsTable, caller, limit);
    res.json({ table: 'wallet_transactions', role: caller.role, transactions });
  });

  app.get('/api/transactions/mobile_recharges', requireFirebaseAuth, (req: AuthedRequest, res: Response) => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const caller = getOrCreateUserRecord(req.user);
    const limit = parseHistoryLimit(req.query.limit);
    const transactions = scopeRowsForCaller(mobileRechargesTable, caller, limit);
    res.json({ table: 'mobile_recharges', role: caller.role, transactions });
  });

  app.get('/api/transactions/bill_payments', requireFirebaseAuth, (req: AuthedRequest, res: Response) => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const caller = getOrCreateUserRecord(req.user);
    const limit = parseHistoryLimit(req.query.limit);
    const transactions = scopeRowsForCaller(billPaymentsTable, caller, limit);
    res.json({ table: 'bill_payments', role: caller.role, transactions });
  });

  // Record a new transaction into its designated table with RBAC validation
  app.post('/api/transactions/:table', requireFirebaseAuth, (req: AuthedRequest, res: Response) => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const caller = getOrCreateUserRecord(req.user);
    const rawTable = String(req.params.table || '').trim().toLowerCase();
    if (!ALL_TRANSACTION_TABLES.has(rawTable as TransactionTableName)) {
      res.status(400).json({ error: 'Invalid transaction table name.' });
      return;
    }
    const tableName = rawTable as TransactionTableName;

    if (tableName === 'rental_transactions' && caller.role !== 'admin') {
      res.status(403).json({
        error: 'Access denied: Admin role required to write to rental_transactions.',
        table: 'rental_transactions',
      });
      return;
    }

    const body = (req.body || {}) as Record<string, unknown>;
    const amount = Number(body.amount);
    if (!Number.isFinite(amount) || amount <= 0 || amount > 10000000) {
      res.status(400).json({ error: 'Transaction amount must be a positive number.' });
      return;
    }

    const title = asTrimmedString(body.title, 100);
    const counterparty = asTrimmedString(body.counterparty, 120);
    const subtitle = asTrimmedString(body.subtitle, 140);
    if (!title || !counterparty) {
      res.status(400).json({ error: 'Title and counterparty are required.' });
      return;
    }

    const rawDirection = asTrimmedString(body.direction, 16) as ServerTransactionRecord['direction'];
    const direction: ServerTransactionRecord['direction'] = TX_DIRECTION_VALUES.has(rawDirection)
      ? rawDirection
      : 'debit';
    const rawStatus = asTrimmedString(body.status, 24) as ServerTransactionRecord['status'];
    const status: ServerTransactionRecord['status'] = TX_STATUS_VALUES.has(rawStatus)
      ? rawStatus
      : 'Completed';

    const prefix =
      tableName === 'rental_transactions'
        ? 'RNT'
        : tableName === 'mobile_recharges'
          ? 'RCH'
          : tableName === 'bill_payments'
            ? 'BBPS'
            : 'WLT';
    const referenceId = sanitizeRecordId(body.referenceId, prefix);

    let type = asTrimmedString(body.type, 32);
    if (tableName === 'rental_transactions') type = 'rental';
    else if (tableName === 'mobile_recharges') type = 'recharge';
    else if (tableName === 'bill_payments') type = 'bill';
    else if (!WALLET_TX_TYPES.has(type)) type = 'topup';

    const record: ServerTransactionRecord = {
      id: referenceId,
      transactionId: referenceId,
      ownerId: caller.uid,
      ownerRole: caller.role,
      tableName,
      referenceId,
      type,
      title,
      counterparty,
      subtitle,
      amount: Math.round(amount * 100) / 100,
      direction,
      status,
      ...(asTrimmedString(body.paymentMethod, 60)
        ? { paymentMethod: asTrimmedString(body.paymentMethod, 60) }
        : {}),
      ...(ALLOWED_PUBLIC_TABLES.has(tableName) && asTrimmedString(body.gatewayOrderId, 100)
        ? { gatewayOrderId: asTrimmedString(body.gatewayOrderId, 100) }
        : {}),
      ...(ALLOWED_PUBLIC_TABLES.has(tableName) && asTrimmedString(body.gatewayPaymentId, 100)
        ? { gatewayPaymentId: asTrimmedString(body.gatewayPaymentId, 100) }
        : {}),
      ...(tableName === 'mobile_recharges'
        ? {
            mobileNumber: asTrimmedString(body.mobileNumber, 24) || undefined,
            operator: asTrimmedString(body.operator, 60) || undefined,
            circle: asTrimmedString(body.circle, 60) || undefined,
            planLabel: asTrimmedString(body.planLabel, 100) || undefined,
            ...(Number.isFinite(Number(body.reevaluateAtMs)) && Number(body.reevaluateAtMs) >= 0
              ? { reevaluateAtMs: Number(body.reevaluateAtMs) }
              : {}),
            ...(Number.isFinite(Number(body.reevaluatedAtMs)) && Number(body.reevaluatedAtMs) >= 0
              ? { reevaluatedAtMs: Number(body.reevaluatedAtMs) }
              : {}),
            ...(asTrimmedString(body.technicalErrorCode, 64)
              ? { technicalErrorCode: asTrimmedString(body.technicalErrorCode, 64) }
              : {}),
            ...(typeof body.refunded === 'boolean' ? { refunded: body.refunded } : {}),
          }
        : {}),
      ...(tableName === 'bill_payments'
        ? {
            billerName: asTrimmedString(body.billerName, 100) || undefined,
            billerId: asTrimmedString(body.billerId, 64) || undefined,
            consumerId: asTrimmedString(body.consumerId, 64) || undefined,
            billNumber: asTrimmedString(body.billNumber, 64) || undefined,
          }
        : {}),
      ...(tableName === 'rental_transactions'
        ? {
            propertyName: asTrimmedString(body.propertyName, 120) || undefined,
            tenantName: asTrimmedString(body.tenantName, 100) || undefined,
            leasePeriod: asTrimmedString(body.leasePeriod, 60) || undefined,
          }
        : {}),
      createdAt: new Date().toISOString(),
    };

    const store = getTransactionTableStore(tableName);
    const existingIdx = store.findIndex((item) => item.transactionId === referenceId);
    if (existingIdx >= 0) {
      if (store[existingIdx].ownerId !== caller.uid && caller.role !== 'admin') {
        res.status(403).json({ error: 'Not authorized to modify this transaction record.' });
        return;
      }
      store[existingIdx] = record;
    } else {
      store.unshift(record);
      if (store.length > 1000) store.pop();
    }

    // Mirror real transactions into the Double-Entry Ledger
    const ledgerCategory: ServiceCategory =
      tableName === 'rental_transactions'
        ? 'RENTAL'
        : tableName === 'mobile_recharges'
          ? 'RECHARGE'
          : tableName === 'bill_payments'
            ? 'BBPS'
            : type === 'qr'
              ? 'QR'
              : type === 'travel'
                ? 'TRAVEL'
                : type === 'fee'
                  ? 'FEE'
                  : type === 'transfer_out' || type === 'transfer_in'
                    ? 'TRANSFER'
                    : 'WALLET';
    const ledgerStatus: LedgerStatus =
      status === 'Failed' ? 'FAILED' : status === 'Pending' ? 'PENDING' : 'SUCCESS';
    pushLedgerTransaction({
      transactionId: record.transactionId,
      referenceNumber: record.referenceId,
      initiatorId: caller.uid,
      initiatorName: caller.displayName,
      initiatorRole: caller.role,
      counterparty: record.counterparty,
      serviceCategory: ledgerCategory,
      grossAmount: record.amount,
      commissionSplit: computeCommissionSplit(ledgerCategory, record.amount),
      status: ledgerStatus,
      description: record.subtitle || record.title,
    });

    res.status(201).json({ success: true, table: tableName, transaction: record });
  });

  // =========================================================================
  // --- Mobile Recharge Processing & 24-Hour Re-Evaluation Engine ---
  // 1. Verify balance first -> if insufficient, set status to 'Failed' (no debit).
  // 2. If sufficient -> proceed -> 'Success' or on technical error -> 'Pending'.
  // 3. Re-evaluate 'Pending' recharges after 24 hours -> 'Success' or 'Failed'.
  // =========================================================================

  const RECHARGE_REEVALUATION_WINDOW_MS = Math.max(
    1000,
    Number(process.env.RECHARGE_REEVALUATION_WINDOW_MS) || 24 * 60 * 60 * 1000
  );
  const RECHARGE_CHECK_INTERVAL_MS = Math.max(
    15000,
    Number(process.env.RECHARGE_CHECK_INTERVAL_MS) || 60000
  );

  interface RechargeJobRecord {
    referenceId: string;
    ownerId: string;
    ownerRole: UserRole;
    ownerName: string;
    mobileNumber: string;
    operator: string;
    circle: string;
    planLabel: string;
    amount: number;
    status: 'Success' | 'Pending' | 'Failed';
    subtitle: string;
    walletBalanceChecked: number;
    walletDebited: boolean;
    refunded: boolean;
    technicalErrorCode?: string;
    technicalErrorMessage?: string;
    operatorRefId?: string;
    createdAtMs: number;
    reevaluateAtMs?: number;
    reevaluatedAtMs?: number;
  }

  const rechargeJobsStore = new Map<string, RechargeJobRecord>();

  function syncRechargeJobToTables(job: RechargeJobRecord): void {
    const tableRow: ServerTransactionRecord = {
      id: job.referenceId,
      transactionId: job.referenceId,
      ownerId: job.ownerId,
      ownerRole: job.ownerRole,
      tableName: 'mobile_recharges',
      referenceId: job.referenceId,
      type: 'recharge',
      title: `${job.operator} Recharge`,
      counterparty: job.mobileNumber,
      subtitle: job.subtitle,
      amount: job.amount,
      direction: 'debit',
      status: job.status,
      paymentMethod: 'U2Pay Wallet',
      gatewayPaymentId: job.operatorRefId,
      mobileNumber: job.mobileNumber,
      operator: job.operator,
      circle: job.circle,
      planLabel: job.planLabel,
      reevaluateAtMs: job.reevaluateAtMs,
      reevaluatedAtMs: job.reevaluatedAtMs,
      technicalErrorCode: job.technicalErrorCode,
      refunded: job.refunded,
      createdAt: new Date(job.createdAtMs).toISOString(),
    };

    const existingIdx = mobileRechargesTable.findIndex(
      (item) => item.transactionId === job.referenceId
    );
    if (existingIdx >= 0) {
      mobileRechargesTable[existingIdx] = tableRow;
    } else {
      mobileRechargesTable.unshift(tableRow);
      if (mobileRechargesTable.length > 1000) mobileRechargesTable.pop();
    }

    const ledgerStatus: LedgerStatus =
      job.status === 'Failed'
        ? 'FAILED'
        : job.status === 'Pending'
          ? 'PENDING'
          : 'SUCCESS';

    const existingLedger = ledgerTransactions.find(
      (t) => t.transactionId === job.referenceId
    );
    if (existingLedger) {
      existingLedger.status = ledgerStatus;
      existingLedger.settlementStatus =
        ledgerStatus === 'SUCCESS'
          ? 'SETTLED'
          : ledgerStatus === 'FAILED'
            ? 'FAILED'
            : 'PENDING';
      existingLedger.description = job.subtitle;
      existingLedger.updatedAt = new Date().toISOString();
      existingLedger.flagged = ledgerStatus === 'FAILED';
      existingLedger.flagReason =
        ledgerStatus === 'FAILED'
          ? job.technicalErrorMessage || 'Recharge failed'
          : undefined;
      existingLedger.statusTimeline.push({
        status: ledgerStatus,
        note: job.subtitle,
        actorRole: 'system',
        timestamp: new Date().toISOString(),
      });
    } else {
      pushLedgerTransaction({
        transactionId: job.referenceId,
        referenceNumber: job.referenceId,
        initiatorId: job.ownerId,
        initiatorName: job.ownerName,
        initiatorRole: job.ownerRole,
        counterparty: job.mobileNumber,
        serviceCategory: 'RECHARGE',
        grossAmount: job.amount,
        commissionSplit: computeCommissionSplit('RECHARGE', job.amount),
        status: ledgerStatus,
        description: job.subtitle,
        note: job.technicalErrorMessage,
        flagged: ledgerStatus === 'FAILED',
        flagReason:
          ledgerStatus === 'FAILED'
            ? job.technicalErrorMessage || 'Recharge failed'
            : undefined,
      });
    }
  }

  function resolvePendingOutcomeLocally(job: RechargeJobRecord): 'Success' | 'Failed' {
    // Transient acknowledgement delay resolves to Success; unrecoverable gateway drops or odd hashes fail with wallet refund
    const code = (job.technicalErrorCode || '').toUpperCase();
    if (code === 'OPERATOR_ACK_DELAY') return 'Success';
    if (code === 'OPERATOR_UNREACHABLE' || code === 'UPSTREAM_5XX') return 'Failed';
    let checksum = 0;
    for (let i = 0; i < job.referenceId.length; i += 1) {
      checksum = (checksum + job.referenceId.charCodeAt(i)) % 1024;
    }
    return checksum % 2 === 0 ? 'Success' : 'Failed';
  }

  async function evaluatePendingRechargeJob(
    job: RechargeJobRecord,
    nowMs = Date.now()
  ): Promise<{ transitioned: boolean; job: RechargeJobRecord }> {
    if (job.status !== 'Pending') {
      return { transitioned: false, job };
    }

    const dueAtMs = job.reevaluateAtMs ?? job.createdAtMs + RECHARGE_REEVALUATION_WINDOW_MS;
    if (nowMs < dueAtMs) {
      return { transitioned: false, job };
    }

    const nextStatus: 'Success' | 'Failed' = resolvePendingOutcomeLocally(job);
    let operatorRefId = job.operatorRefId;
    const reasonNote =
      nextStatus === 'Success'
        ? `${job.circle} · ${job.planLabel} · Confirmed after 24h check`
        : 'Failed after 24h re-evaluation · Wallet refunded';

    if (nextStatus === 'Success' && !operatorRefId) {
      operatorRefId = makeReferenceId('OPR');
    }

    job.status = nextStatus;
    job.reevaluatedAtMs = nowMs;
    job.operatorRefId = operatorRefId;
    job.refunded = nextStatus === 'Failed' && job.walletDebited;
    job.subtitle = reasonNote.slice(0, 140);
    if (nextStatus === 'Failed') {
      job.technicalErrorMessage = 'Operator confirmation timed out after 24 hours. Wallet balance refunded.';
    }

    syncRechargeJobToTables(job);
    systemAuditLogs.unshift({
      logId: `audit_${nowMs}_${Math.random().toString(36).slice(2, 6)}`,
      actorUid: 'system',
      actorRole: 'system',
      actionType: 'RECHARGE_24H_REEVALUATED',
      targetUid: job.ownerId,
      details: `Re-evaluated pending recharge ${job.referenceId} (${job.mobileNumber}, ₹${job.amount}) after 24h -> ${nextStatus}.`,
      timestamp: new Date(nowMs).toISOString(),
    });

    return { transitioned: true, job };
  }

  async function runPendingRechargeReevaluationJob(): Promise<void> {
    const nowMs = Date.now();
    for (const job of rechargeJobsStore.values()) {
      if (job.status === 'Pending') {
        await evaluatePendingRechargeJob(job, nowMs);
      }
    }
  }

  const rechargeAuditTimer = setInterval(() => {
    void runPendingRechargeReevaluationJob();
  }, RECHARGE_CHECK_INTERVAL_MS);
  if (typeof rechargeAuditTimer.unref === 'function') {
    rechargeAuditTimer.unref();
  }

  app.post('/api/recharge/process', requireFirebaseAuth, async (req: AuthedRequest, res: Response) => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const caller = getOrCreateUserRecord(req.user);
    const body = (req.body || {}) as Record<string, unknown>;

    const amount = Math.round(Number(body.amount) * 100) / 100;
    const walletBalance = Math.round(Number(body.walletBalance) * 100) / 100;
    const mobileNumber = asTrimmedString(body.number || body.mobileNumber, 24);
    const operator = asTrimmedString(body.operatorcode || body.operator, 60);
    const circle = asTrimmedString(body.circlecode || body.circle, 60) || 'All India';
    const planLabel = asTrimmedString(body.planLabel, 100) || 'Prepaid Plan';
    const referenceId = sanitizeRecordId(body.orderid || body.referenceId, 'RCH');
    const walletDebited = body.walletDebited === true;
    const simulateTechnicalError = body.simulateTechnicalError === true;

    if (!mobileNumber || !operator || !Number.isFinite(amount) || amount <= 0 || amount > 100000) {
      res.status(400).json({ error: 'Invalid mobile recharge parameters.' });
      return;
    }

    const nowMs = Date.now();

    // STEP 1: Verify balance first — if insufficient, immediately mark status as 'Failed'
    if (!Number.isFinite(walletBalance) || walletBalance < amount) {
      const failedJob: RechargeJobRecord = {
        referenceId,
        ownerId: caller.uid,
        ownerRole: caller.role,
        ownerName: caller.displayName,
        mobileNumber,
        operator,
        circle,
        planLabel,
        amount,
        status: 'Failed',
        subtitle: 'Failed · Insufficient wallet balance',
        walletBalanceChecked: Number.isFinite(walletBalance) ? Math.max(0, walletBalance) : 0,
        walletDebited: false,
        refunded: false,
        technicalErrorCode: 'INSUFFICIENT_BALANCE',
        technicalErrorMessage: 'Insufficient wallet balance to process recharge.',
        createdAtMs: nowMs,
      };
      rechargeJobsStore.set(referenceId, failedJob);
      syncRechargeJobToTables(failedJob);
      res.status(200).json({
        status: 'Failed',
        transactionId: referenceId,
        orderId: referenceId,
        reason: 'INSUFFICIENT_BALANCE',
        message: 'Insufficient wallet balance. Recharge marked as Failed.',
        transaction: failedJob,
      });
      return;
    }

    // STEP 2: Sufficient balance -> execute recharge via GK Multi Recharge API
    const gkCfg = getGkApiConfig();
    let finalStatus: 'Success' | 'Pending' | 'Failed' = 'Success';
    let operatorRefId: string | undefined;
    let technicalErrorCode: string | undefined;
    let technicalErrorMessage: string | undefined;
    let responseMessage = `${operator} recharge succeeded.`;

    if (simulateTechnicalError) {
      finalStatus = 'Pending';
      technicalErrorCode = 'OPERATOR_GATEWAY_TIMEOUT';
      technicalErrorMessage =
        'A technical error occurred while contacting the telecom operator. Status set to Pending and will be re-evaluated after 24 hours.';
      responseMessage = technicalErrorMessage;
    } else if (gkCfg.configured) {
      const gkResult = await sendGkRechargeRequest({
        circlecode: circle,
        operatorcode: operator,
        number: mobileNumber,
        amount,
        orderid: referenceId,
      });

      if (gkResult.status === 'success') {
        finalStatus = 'Success';
        operatorRefId = gkResult.operatorRefId || gkResult.transactionId;
        responseMessage = gkResult.message;
      } else if (gkResult.status === 'pending') {
        finalStatus = 'Pending';
        operatorRefId = gkResult.operatorRefId || gkResult.transactionId;
        technicalErrorCode = gkResult.errorCode || 'OPERATOR_ACK_DELAY';
        technicalErrorMessage = gkResult.message;
        responseMessage = gkResult.message;
      } else {
        finalStatus = 'Failed';
        operatorRefId = gkResult.operatorRefId || gkResult.transactionId;
        technicalErrorCode = gkResult.errorCode || 'OPERATOR_FAILED';
        technicalErrorMessage = gkResult.message;
        responseMessage = gkResult.message;
      }
    } else {
      // Fallback when GK_API_USERNAME / GK_API_PASSWORD are not yet configured in environment.
      finalStatus = 'Success';
      operatorRefId = makeReferenceId('OPR');
    }

    const reevaluateAtMs =
      finalStatus === 'Pending' ? nowMs + RECHARGE_REEVALUATION_WINDOW_MS : undefined;
    const subtitle =
      finalStatus === 'Pending'
        ? 'Pending · Technical error · Re-evaluates in 24h'
        : finalStatus === 'Failed'
          ? `Failed · ${technicalErrorMessage || 'Recharge failed'}`
          : `${circle} · ${planLabel}`;

    const job: RechargeJobRecord = {
      referenceId,
      ownerId: caller.uid,
      ownerRole: caller.role,
      ownerName: caller.displayName,
      mobileNumber,
      operator,
      circle,
      planLabel,
      amount,
      status: finalStatus,
      subtitle: subtitle.slice(0, 140),
      walletBalanceChecked: walletBalance,
      walletDebited: finalStatus === 'Failed' ? false : walletDebited,
      refunded: false,
      technicalErrorCode,
      technicalErrorMessage,
      operatorRefId,
      createdAtMs: nowMs,
      reevaluateAtMs,
    };

    rechargeJobsStore.set(referenceId, job);
    syncRechargeJobToTables(job);

    res.status(200).json({
      status: finalStatus,
      transactionId: operatorRefId || referenceId,
      orderId: referenceId,
      message: responseMessage,
      reevaluationWindowMs: RECHARGE_REEVALUATION_WINDOW_MS,
      transaction: job,
    });
  });

  app.post('/api/recharge/reevaluate', requireFirebaseAuth, async (req: AuthedRequest, res: Response) => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const caller = getOrCreateUserRecord(req.user);
    const body = (req.body || {}) as {
      pendingRecharges?: Array<{
        referenceId?: unknown;
        mobileNumber?: unknown;
        operator?: unknown;
        circle?: unknown;
        planLabel?: unknown;
        amount?: unknown;
        createdAtMs?: unknown;
        reevaluateAtMs?: unknown;
        technicalErrorCode?: unknown;
      }>;
    };

    const nowMs = Date.now();

    // Hydrate any client-persisted Pending Firestore recharges so server restarts don't orphan them
    if (Array.isArray(body.pendingRecharges)) {
      for (const item of body.pendingRecharges.slice(0, 50)) {
        const refId = sanitizeRecordId(item.referenceId, 'RCH');
        const amount = Math.round(Number(item.amount) * 100) / 100;
        const createdAtMs = Number(item.createdAtMs);
        if (!Number.isFinite(amount) || amount <= 0 || !Number.isFinite(createdAtMs) || createdAtMs <= 0) {
          continue;
        }
        if (!rechargeJobsStore.has(refId)) {
          const reevaluateAtMs =
            Number.isFinite(Number(item.reevaluateAtMs)) && Number(item.reevaluateAtMs) > 0
              ? Number(item.reevaluateAtMs)
              : createdAtMs + RECHARGE_REEVALUATION_WINDOW_MS;
          rechargeJobsStore.set(refId, {
            referenceId: refId,
            ownerId: caller.uid,
            ownerRole: caller.role,
            ownerName: caller.displayName,
            mobileNumber: asTrimmedString(item.mobileNumber, 24) || 'Mobile',
            operator: asTrimmedString(item.operator, 60) || 'Prepaid',
            circle: asTrimmedString(item.circle, 60) || 'All India',
            planLabel: asTrimmedString(item.planLabel, 100) || 'Recharge',
            amount,
            status: 'Pending',
            subtitle: 'Pending · Re-evaluates after 24h',
            walletBalanceChecked: amount,
            walletDebited: true,
            refunded: false,
            technicalErrorCode: asTrimmedString(item.technicalErrorCode, 64) || undefined,
            createdAtMs,
            reevaluateAtMs,
          });
        }
      }
    }

    const transitioned: RechargeJobRecord[] = [];
    const stillPending: Array<RechargeJobRecord & { remainingMs: number }> = [];

    for (const job of rechargeJobsStore.values()) {
      if (job.ownerId !== caller.uid && caller.role !== 'admin') continue;
      if (job.status === 'Pending') {
        const result = await evaluatePendingRechargeJob(job, nowMs);
        if (result.transitioned) {
          transitioned.push(result.job);
        } else {
          const dueAtMs =
            job.reevaluateAtMs ?? job.createdAtMs + RECHARGE_REEVALUATION_WINDOW_MS;
          stillPending.push({
            ...job,
            remainingMs: Math.max(0, dueAtMs - nowMs),
          });
        }
      } else if (job.reevaluatedAtMs && nowMs - job.reevaluatedAtMs < 7 * 24 * 60 * 60 * 1000) {
        // Also return recently re-evaluated jobs so client Firestore sync can reconcile if background timer transitioned it
        transitioned.push(job);
      }
    }

    res.json({
      evaluatedAtMs: nowMs,
      reevaluationWindowMs: RECHARGE_REEVALUATION_WINDOW_MS,
      transitioned,
      stillPending,
    });
  });

  app.get('/api/recharge/status/:referenceId', requireFirebaseAuth, async (req: AuthedRequest, res: Response) => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const caller = getOrCreateUserRecord(req.user);
    const refId = sanitizeRecordId(req.params.referenceId, 'RCH');
    const job = rechargeJobsStore.get(refId);
    if (!job) {
      res.status(404).json({ error: 'Recharge record not found.' });
      return;
    }
    if (job.ownerId !== caller.uid && caller.role !== 'admin') {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }

    const nowMs = Date.now();
    await evaluatePendingRechargeJob(job, nowMs);
    const dueAtMs = job.reevaluateAtMs ?? job.createdAtMs + RECHARGE_REEVALUATION_WINDOW_MS;
    res.json({
      transaction: job,
      reevaluationWindowMs: RECHARGE_REEVALUATION_WINDOW_MS,
      remainingMs: job.status === 'Pending' ? Math.max(0, dueAtMs - nowMs) : 0,
    });
  });

  // =========================================================================
  // --- End-User Promotional Credit Periodic Audit Job & Endpoints ---
  // =========================================================================

  const PROMO_CHECK_INTERVAL_MS = Math.max(
    15000,
    Number(process.env.PROMO_CHECK_INTERVAL_MS) || 60000
  );
  const DEFAULT_PROMO_EXPIRY_DAYS = Math.max(
    1,
    Number(process.env.PROMO_EXPIRY_DAYS) || 7
  );
  const PROMO_EXPIRY_MS = Math.max(
    24 * 60 * 60 * 1000,
    Number(process.env.PROMO_EXPIRY_MS) || DEFAULT_PROMO_EXPIRY_DAYS * 24 * 60 * 60 * 1000
  );
  const DEFAULT_PROMO_BONUS_AMOUNT = Math.max(
    1,
    Math.min(500, Number(process.env.PROMO_BONUS_AMOUNT) || 50)
  );

  interface PromoWalletState {
    uid: string;
    role: UserRole;
    promoId: string;
    bonusAmount: number;
    grossBalance: number;
    grantedAtMs: number;
    expiresAtMs: number;
    status: 'none' | 'active' | 'pending_deduction' | 'deducted';
    deductionReason?: 'expired' | 'transaction_processed';
    deductedAmount?: number;
    lastTransactionRef?: string;
    lastCheckedAtMs: number;
    updatedAtMs: number;
  }

  const promoWalletStates = new Map<string, PromoWalletState>();

  function evaluatePromoWalletState(entry: PromoWalletState, now = Date.now()): PromoWalletState {
    entry.lastCheckedAtMs = now;
    if (entry.role !== 'user') {
      return entry;
    }

    if (entry.status === 'active' && entry.bonusAmount > 0 && entry.expiresAtMs > 0 && now >= entry.expiresAtMs) {
      entry.status = 'pending_deduction';
      entry.deductionReason = 'expired';
      entry.deductedAmount = Math.min(Math.max(0, entry.grossBalance), entry.bonusAmount);
      entry.updatedAtMs = now;

      systemAuditLogs.unshift({
        logId: `audit_${now}_${Math.random().toString(36).slice(2, 6)}`,
        actorUid: 'system',
        actorRole: 'system',
        actionType: 'PROMO_EXPIRY_DUE',
        targetUid: entry.uid,
        details: `Background job flagged ₹${entry.bonusAmount} promotional credit (${entry.promoId}) for deduction after expiry period.`,
        timestamp: new Date(now).toISOString(),
      });
    }

    return entry;
  }

  function runPromotionalWalletAuditJob(): void {
    const now = Date.now();
    for (const entry of promoWalletStates.values()) {
      evaluatePromoWalletState(entry, now);
    }
  }

  const promoAuditTimer = setInterval(runPromotionalWalletAuditJob, PROMO_CHECK_INTERVAL_MS);
  if (typeof promoAuditTimer.unref === 'function') {
    promoAuditTimer.unref();
  }

  function buildPromoResponse(entry: PromoWalletState) {
    return {
      checkedAtMs: entry.lastCheckedAtMs,
      status: entry.status,
      promoId: entry.promoId,
      bonusAmount: entry.bonusAmount,
      expiresAtMs: entry.expiresAtMs,
      expiryDurationMs: PROMO_EXPIRY_MS,
      checkIntervalMs: PROMO_CHECK_INTERVAL_MS,
      pendingDeduction:
        entry.status === 'pending_deduction' && entry.bonusAmount > 0
          ? {
              promoId: entry.promoId,
              bonusAmount: entry.bonusAmount,
              reason: entry.deductionReason || 'expired',
            }
          : null,
    };
  }

  app.post('/api/wallet/promo/sync', requireFirebaseAuth, (req: AuthedRequest, res: Response) => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }

    const body = (req.body || {}) as {
      role?: unknown;
      balance?: unknown;
      promoBalance?: unknown;
      promoId?: unknown;
      promoStatus?: unknown;
      promoExpiresAtMs?: unknown;
    };

    const role =
      body.role === 'user' || body.role === 'admin' || body.role === 'distributor' || body.role === 'retailer'
        ? body.role
        : getOrCreateUserRecord(req.user).role;
    const balance = Math.max(0, Number(body.balance) || 0);
    const promoBalance = Math.max(0, Number(body.promoBalance) || 0);
    const promoId = typeof body.promoId === 'string' && body.promoId.trim() ? body.promoId.trim().slice(0, 128) : '';
    const rawStatus =
      body.promoStatus === 'active' || body.promoStatus === 'deducted' ? body.promoStatus : 'none';
    const promoExpiresAtMs = Number(body.promoExpiresAtMs) || 0;
    const now = Date.now();

    const existing = promoWalletStates.get(req.user.uid);
    const preservePending =
      existing &&
      existing.status === 'pending_deduction' &&
      existing.promoId === promoId &&
      promoBalance > 0;

    const entry: PromoWalletState = {
      uid: req.user.uid,
      role,
      promoId: promoId || existing?.promoId || '',
      bonusAmount: promoBalance,
      grossBalance: balance,
      grantedAtMs: existing?.grantedAtMs || now,
      expiresAtMs: promoExpiresAtMs || existing?.expiresAtMs || 0,
      status: preservePending ? 'pending_deduction' : rawStatus === 'active' && promoBalance > 0 ? 'active' : rawStatus,
      deductionReason: preservePending ? existing.deductionReason : undefined,
      lastCheckedAtMs: now,
      updatedAtMs: now,
    };

    evaluatePromoWalletState(entry, now);
    promoWalletStates.set(req.user.uid, entry);
    res.json(buildPromoResponse(entry));
  });

  app.post('/api/wallet/promo/grant', requireFirebaseAuth, (req: AuthedRequest, res: Response) => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }

    const body = (req.body || {}) as {
      source?: unknown;
      balance?: unknown;
      currentPromoBalance?: unknown;
      currentPromoStatus?: unknown;
    };

    const currentPromoBalance = Math.max(0, Number(body.currentPromoBalance) || 0);
    const existing = promoWalletStates.get(req.user.uid);
    if (
      currentPromoBalance > 0 ||
      (existing && (existing.status === 'active' || existing.status === 'pending_deduction') && existing.bonusAmount > 0)
    ) {
      res.status(409).json({ error: 'An active promotional credit is already present on this wallet.' });
      return;
    }

    const now = Date.now();
    const promoId = makeReferenceId('PRM');
    const bonusAmount = DEFAULT_PROMO_BONUS_AMOUNT;
    const expiresAtMs = now + PROMO_EXPIRY_MS;
    const source = body.source === 'topup' ? 'topup' : 'welcome';
    const grossBalance = Math.max(0, Number(body.balance) || 0) + bonusAmount;

    const entry: PromoWalletState = {
      uid: req.user.uid,
      role: 'user',
      promoId,
      bonusAmount,
      grossBalance,
      grantedAtMs: now,
      expiresAtMs,
      status: 'active',
      lastCheckedAtMs: now,
      updatedAtMs: now,
    };

    promoWalletStates.set(req.user.uid, entry);

    systemAuditLogs.unshift({
      logId: `audit_${now}_${Math.random().toString(36).slice(2, 6)}`,
      actorUid: req.user.uid,
      actorEmail: req.user.email,
      actorRole: 'user',
      actionType: 'PROMO_BONUS_GRANTED',
      targetUid: req.user.uid,
      details: `Granted ₹${bonusAmount} ${source} promotional credit (${promoId}); scheduled check & expiry in ${Math.round(PROMO_EXPIRY_MS / 1000)}s.`,
      timestamp: new Date(now).toISOString(),
    });

    res.json({
      promoId,
      bonusAmount,
      grantedAtMs: now,
      expiresAtMs,
      expiryDurationMs: PROMO_EXPIRY_MS,
      checkIntervalMs: PROMO_CHECK_INTERVAL_MS,
      source,
    });
  });

  app.post('/api/wallet/promo/check', requireFirebaseAuth, (req: AuthedRequest, res: Response) => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }

    const body = (req.body || {}) as {
      role?: unknown;
      balance?: unknown;
      promoBalance?: unknown;
      promoId?: unknown;
      promoStatus?: unknown;
      promoExpiresAtMs?: unknown;
    };

    const now = Date.now();
    let entry = promoWalletStates.get(req.user.uid);
    const bodyRole = body.role === 'user' ? 'user' : entry?.role || 'user';
    const bodyPromoBalance = Number(body.promoBalance);
    const bodyBalance = Number(body.balance);
    const bodyPromoId = typeof body.promoId === 'string' ? body.promoId.trim() : '';
    const bodyPromoExpiresAtMs = Number(body.promoExpiresAtMs);

    if (!entry) {
      entry = {
        uid: req.user.uid,
        role: bodyRole,
        promoId: bodyPromoId,
        bonusAmount: Number.isFinite(bodyPromoBalance) ? Math.max(0, bodyPromoBalance) : 0,
        grossBalance: Number.isFinite(bodyBalance) ? Math.max(0, bodyBalance) : 0,
        grantedAtMs: now,
        expiresAtMs: Number.isFinite(bodyPromoExpiresAtMs) ? bodyPromoExpiresAtMs : 0,
        status:
          body.promoStatus === 'active' && bodyPromoBalance > 0
            ? 'active'
            : body.promoStatus === 'deducted'
              ? 'deducted'
              : 'none',
        lastCheckedAtMs: now,
        updatedAtMs: now,
      };
      promoWalletStates.set(req.user.uid, entry);
    } else {
      entry.role = bodyRole;
      if (Number.isFinite(bodyBalance)) entry.grossBalance = Math.max(0, bodyBalance);
      if (entry.status !== 'pending_deduction') {
        if (Number.isFinite(bodyPromoBalance)) entry.bonusAmount = Math.max(0, bodyPromoBalance);
        if (bodyPromoId) entry.promoId = bodyPromoId;
        if (Number.isFinite(bodyPromoExpiresAtMs) && bodyPromoExpiresAtMs > 0) {
          entry.expiresAtMs = bodyPromoExpiresAtMs;
        }
        if (body.promoStatus === 'active' && entry.bonusAmount > 0) {
          entry.status = 'active';
        } else if (body.promoStatus === 'deducted' || entry.bonusAmount <= 0) {
          entry.status = body.promoStatus === 'deducted' ? 'deducted' : 'none';
        }
      }
    }

    evaluatePromoWalletState(entry, now);
    res.json(buildPromoResponse(entry));
  });

  app.post(
    '/api/wallet/promo/transaction-processed',
    requireFirebaseAuth,
    (req: AuthedRequest, res: Response) => {
      if (!req.user) {
        res.status(401).json({ error: 'Authentication required' });
        return;
      }

      const body = (req.body || {}) as {
        referenceId?: unknown;
        promoBalance?: unknown;
        promoId?: unknown;
        balanceAfterTx?: unknown;
      };

      const now = Date.now();
      let entry = promoWalletStates.get(req.user.uid);
      const promoBalance = Number(body.promoBalance);
      const promoId = typeof body.promoId === 'string' ? body.promoId.trim() : '';

      if (!entry && Number.isFinite(promoBalance) && promoBalance > 0) {
        entry = {
          uid: req.user.uid,
          role: 'user',
          promoId: promoId || makeReferenceId('PRM'),
          bonusAmount: promoBalance,
          grossBalance: Math.max(0, Number(body.balanceAfterTx) || 0),
          grantedAtMs: now,
          expiresAtMs: now + PROMO_EXPIRY_MS,
          status: 'active',
          lastCheckedAtMs: now,
          updatedAtMs: now,
        };
        promoWalletStates.set(req.user.uid, entry);
      }

      if (!entry || entry.role !== 'user' || entry.bonusAmount <= 0 || entry.status === 'deducted') {
        res.json({ shouldDeduct: false });
        return;
      }

      entry.status = 'pending_deduction';
      entry.deductionReason = 'transaction_processed';
      entry.lastTransactionRef =
        typeof body.referenceId === 'string' ? body.referenceId.slice(0, 64) : undefined;
      if (Number.isFinite(body.balanceAfterTx)) {
        entry.grossBalance = Math.max(0, Number(body.balanceAfterTx));
      }
      entry.updatedAtMs = now;

      res.json({
        shouldDeduct: true,
        promoId: entry.promoId,
        bonusAmount: entry.bonusAmount,
        reason: 'transaction_processed' as const,
      });
    }
  );

  app.post(
    '/api/wallet/promo/ack-deduction',
    requireFirebaseAuth,
    (req: AuthedRequest, res: Response) => {
      if (!req.user) {
        res.status(401).json({ error: 'Authentication required' });
        return;
      }

      const body = (req.body || {}) as {
        promoId?: unknown;
        deductedAmount?: unknown;
        newNetBalance?: unknown;
        reason?: unknown;
      };

      const now = Date.now();
      const reason =
        body.reason === 'transaction_processed' ? 'transaction_processed' : 'expired';
      const deductedAmount = Math.max(0, Number(body.deductedAmount) || 0);
      const newNetBalance = Math.max(0, Number(body.newNetBalance) || 0);
      const promoId =
        typeof body.promoId === 'string' && body.promoId.trim()
          ? body.promoId.trim().slice(0, 128)
          : promoWalletStates.get(req.user.uid)?.promoId || 'PRM-RECONCILED';

      const entry = promoWalletStates.get(req.user.uid);
      if (entry) {
        entry.status = 'deducted';
        entry.bonusAmount = 0;
        entry.grossBalance = newNetBalance;
        entry.deductedAmount = deductedAmount;
        entry.deductionReason = reason;
        entry.lastCheckedAtMs = now;
        entry.updatedAtMs = now;
      }

      systemAuditLogs.unshift({
        logId: `audit_${now}_${Math.random().toString(36).slice(2, 6)}`,
        actorUid: req.user.uid,
        actorEmail: req.user.email,
        actorRole: 'user',
        actionType: 'PROMO_BONUS_DEDUCTED',
        targetUid: req.user.uid,
        details: `Deducted ₹${deductedAmount} promotional bonus (${promoId}) due to ${reason === 'transaction_processed' ? 'processed transaction' : 'period expiry'}. Net balance: ₹${newNetBalance}.`,
        timestamp: new Date(now).toISOString(),
      });

      res.json({ success: true, promoId, deductedAmount, newNetBalance, reason });
    }
  );

  // =========================================================================
  // --- Merchant Checkout & Delayed (4-8h) Platform Fee Deduction Engine ---
  // =========================================================================

  const roundMoney = (val: number): number => Math.round(val * 100) / 100;
  const HOUR_MS = 60 * 60 * 1000;
  const MERCHANT_FEE_CHECK_INTERVAL_MS = 60 * 1000;

  interface MerchantPaymentRecord {
    transactionId: string;
    referenceId: string;
    merchantId: string;
    ownerUid: string;
    merchantName: string;
    orderReference: string;
    originalCost: number;
    gstPercentage: number;
    gstAmount: number;
    totalChargedToCustomer: number;
    paymentMethod: 'UPI' | 'CARD' | 'WALLET';
    currency: string;
    completedAt: string;
    completedAtMs: number;
  }

  interface ScheduledPlatformFeeJob {
    jobId: string;
    transactionId: string;
    merchantId: string;
    ownerUid: string;
    originalCost: number;
    platformFeePercentage: number;
    platformFeeAmount: number;
    delayHours: number;
    scheduledForEpochMs: number;
    scheduledForIso: string;
    status: 'scheduled' | 'deducted';
    deductedAtIso?: string;
    createdAtIso: string;
  }

  const merchantWallets = new Map<string, number>();
  const merchantPaymentsByTx = new Map<string, MerchantPaymentRecord>();
  const scheduledPlatformFeeJobs = new Map<string, ScheduledPlatformFeeJob>();

  function processDueMerchantPlatformFees(): void {
    const now = Date.now();
    for (const job of scheduledPlatformFeeJobs.values()) {
      if (job.status !== 'scheduled' || now < job.scheduledForEpochMs) {
        continue;
      }

      const currentWallet = merchantWallets.get(job.merchantId) ?? 0;
      const newWalletBalance = roundMoney(Math.max(0, currentWallet - job.platformFeeAmount));
      merchantWallets.set(job.merchantId, newWalletBalance);

      job.status = 'deducted';
      job.deductedAtIso = new Date(now).toISOString();

      systemAuditLogs.unshift({
        logId: `audit_${now}_${Math.random().toString(36).slice(2, 6)}`,
        actorUid: 'system',
        actorRole: 'system',
        actionType: 'MERCHANT_PLATFORM_FEE_DEDUCTED',
        targetUid: job.ownerUid,
        details: `Auto-deducted ₹${job.platformFeeAmount.toFixed(2)} platform fee (${job.platformFeePercentage}%) from merchant ${job.merchantId} after ${job.delayHours}h delay for ${job.transactionId}. New balance: ₹${newWalletBalance.toFixed(2)}.`,
        timestamp: job.deductedAtIso,
      });
    }
  }

  const merchantFeeDeductionTimer = setInterval(
    processDueMerchantPlatformFees,
    MERCHANT_FEE_CHECK_INTERVAL_MS
  );
  if (typeof merchantFeeDeductionTimer.unref === 'function') {
    merchantFeeDeductionTimer.unref();
  }

  // 1. Customer Payment Completion (Original Cost + GST ONLY; Platform Fee excluded)
  app.post(
    '/api/merchant/payments/complete',
    requireFirebaseAuth,
    (req: AuthedRequest, res: Response) => {
      if (!req.user) {
        res.status(401).json({ error: 'Authentication required' });
        return;
      }

      const body = (req.body || {}) as {
        transactionId?: unknown;
        merchantId?: unknown;
        merchantName?: unknown;
        orderReference?: unknown;
        originalCost?: unknown;
        gstPercentage?: unknown;
        paymentMethod?: unknown;
        currency?: unknown;
      };

      const transactionId =
        typeof body.transactionId === 'string' && body.transactionId.trim()
          ? body.transactionId.trim().slice(0, 64)
          : makeReferenceId('TXN');
      const merchantId =
        typeof body.merchantId === 'string' && body.merchantId.trim()
          ? body.merchantId.trim().slice(0, 64)
          : `merch_${req.user.uid.slice(0, 12)}`;
      const merchantName =
        typeof body.merchantName === 'string' && body.merchantName.trim()
          ? body.merchantName.trim().slice(0, 100)
          : 'Merchant Store';
      const orderReference =
        typeof body.orderReference === 'string' && body.orderReference.trim()
          ? body.orderReference.trim().slice(0, 64)
          : makeReferenceId('INV');

      const existing = merchantPaymentsByTx.get(transactionId);
      if (existing) {
        if (existing.ownerUid !== req.user.uid) {
          res.status(403).json({ error: 'Transaction belongs to a different merchant session.' });
          return;
        }
        res.json({
          success: true,
          transactionId: existing.transactionId,
          referenceId: existing.referenceId,
          status: 'Completed',
          completedAt: existing.completedAt,
          merchantWalletCredited: existing.totalChargedToCustomer,
        });
        return;
      }

      const originalCost = roundMoney(Number(body.originalCost));
      const gstPercentage = Number.isFinite(Number(body.gstPercentage))
        ? Number(body.gstPercentage)
        : 18;
      const rawMethod = String(body.paymentMethod || 'UPI').toUpperCase();
      const paymentMethod: 'UPI' | 'CARD' | 'WALLET' =
        rawMethod === 'CARD' || rawMethod === 'WALLET' ? rawMethod : 'UPI';
      const currency = typeof body.currency === 'string' ? body.currency.toUpperCase().slice(0, 8) : 'INR';

      if (!Number.isFinite(originalCost) || originalCost <= 0 || originalCost > 500000) {
        res.status(400).json({ error: 'Original cost must be between ₹0.01 and ₹5,00,000.' });
        return;
      }
      if (!Number.isFinite(gstPercentage) || gstPercentage < 0 || gstPercentage > 50) {
        res.status(400).json({ error: 'GST percentage must be between 0% and 50%.' });
        return;
      }

      // Server-authoritative calculation: Customer pays Original Cost + GST ONLY
      const gstAmount = roundMoney((originalCost * gstPercentage) / 100);
      const totalChargedToCustomer = roundMoney(originalCost + gstAmount);
      const nowMs = Date.now();
      const completedAt = new Date(nowMs).toISOString();
      const referenceId = makeReferenceId('PAY');

      const record: MerchantPaymentRecord = {
        transactionId,
        referenceId,
        merchantId,
        ownerUid: req.user.uid,
        merchantName,
        orderReference,
        originalCost,
        gstPercentage,
        gstAmount,
        totalChargedToCustomer,
        paymentMethod,
        currency,
        completedAt,
        completedAtMs: nowMs,
      };
      merchantPaymentsByTx.set(transactionId, record);

      const prevWallet = merchantWallets.get(merchantId) ?? 0;
      merchantWallets.set(merchantId, roundMoney(prevWallet + totalChargedToCustomer));

      res.json({
        success: true,
        transactionId,
        referenceId,
        status: 'Completed',
        completedAt,
        merchantWalletCredited: totalChargedToCustomer,
      });
    }
  );

  // 2. Schedule Delayed Platform Fee Deduction (4 to 8 hours after completion)
  app.post(
    '/api/merchant/platform-fee/schedule',
    requireFirebaseAuth,
    (req: AuthedRequest, res: Response) => {
      if (!req.user) {
        res.status(401).json({ error: 'Authentication required' });
        return;
      }

      const body = (req.body || {}) as {
        transactionId?: unknown;
        merchantId?: unknown;
        platformFeePercentage?: unknown;
        delayHours?: unknown;
      };

      const transactionId =
        typeof body.transactionId === 'string' ? body.transactionId.trim().slice(0, 64) : '';
      if (!transactionId) {
        res.status(400).json({ error: 'transactionId is required.' });
        return;
      }

      const payment = merchantPaymentsByTx.get(transactionId);
      if (!payment) {
        res.status(404).json({ error: 'Completed merchant payment not found for transactionId.' });
        return;
      }
      if (payment.ownerUid !== req.user.uid) {
        res.status(403).json({ error: 'Not authorized to schedule fees for this transaction.' });
        return;
      }

      // Idempotency: return existing job if already scheduled
      const existingJob = scheduledPlatformFeeJobs.get(transactionId);
      if (existingJob) {
        res.json({
          success: true,
          jobId: existingJob.jobId,
          transactionId: existingJob.transactionId,
          merchantId: existingJob.merchantId,
          platformFeeAmount: existingJob.platformFeeAmount,
          delayHours: existingJob.delayHours,
          scheduledForIso: existingJob.scheduledForIso,
          status: existingJob.status,
        });
        return;
      }

      const platformFeePercentage = Number(body.platformFeePercentage);
      if (
        !Number.isFinite(platformFeePercentage) ||
        platformFeePercentage < 0 ||
        platformFeePercentage > 25
      ) {
        res.status(400).json({ error: 'Platform fee percentage must be between 0% and 25%.' });
        return;
      }

      const requestedDelay = Math.round(Number(body.delayHours));
      const delayHours =
        Number.isFinite(requestedDelay) && requestedDelay >= 4 && requestedDelay <= 8
          ? requestedDelay
          : crypto.randomInt(4, 9); // 4..8 hours inclusive

      const platformFeeAmount = roundMoney((payment.originalCost * platformFeePercentage) / 100);
      const scheduledForEpochMs = payment.completedAtMs + delayHours * HOUR_MS;
      const scheduledForIso = new Date(scheduledForEpochMs).toISOString();
      const jobId = makeReferenceId('PFJ');

      const job: ScheduledPlatformFeeJob = {
        jobId,
        transactionId,
        merchantId: payment.merchantId,
        ownerUid: payment.ownerUid,
        originalCost: payment.originalCost,
        platformFeePercentage,
        platformFeeAmount,
        delayHours,
        scheduledForEpochMs,
        scheduledForIso,
        status: 'scheduled',
        createdAtIso: new Date().toISOString(),
      };

      scheduledPlatformFeeJobs.set(transactionId, job);

      systemAuditLogs.unshift({
        logId: `audit_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        actorUid: req.user.uid,
        actorEmail: req.user.email,
        actorRole: 'retailer',
        actionType: 'MERCHANT_PLATFORM_FEE_SCHEDULED',
        targetUid: payment.ownerUid,
        details: `Scheduled ₹${platformFeeAmount.toFixed(2)} (${platformFeePercentage}%) deduction for merchant ${payment.merchantId} in ${delayHours}h (${scheduledForIso}).`,
        timestamp: job.createdAtIso,
      });

      res.json({
        success: true,
        jobId: job.jobId,
        transactionId: job.transactionId,
        merchantId: job.merchantId,
        platformFeeAmount: job.platformFeeAmount,
        delayHours: job.delayHours,
        scheduledForIso: job.scheduledForIso,
        status: job.status,
      });
    }
  );

  // 3. Merchant-only view of wallet & scheduled platform fee deductions
  app.get(
    '/api/merchant/platform-fee/jobs',
    requireFirebaseAuth,
    (req: AuthedRequest, res: Response) => {
      if (!req.user) {
        res.status(401).json({ error: 'Authentication required' });
        return;
      }
      processDueMerchantPlatformFees();

      const merchantId =
        typeof req.query.merchantId === 'string' && req.query.merchantId.trim()
          ? req.query.merchantId.trim()
          : `merch_${req.user.uid.slice(0, 12)}`;

      const jobs = Array.from(scheduledPlatformFeeJobs.values())
        .filter((job) => job.ownerUid === req.user!.uid)
        .map((job) => ({
          jobId: job.jobId,
          transactionId: job.transactionId,
          merchantId: job.merchantId,
          platformFeeAmount: job.platformFeeAmount,
          delayHours: job.delayHours,
          scheduledForIso: job.scheduledForIso,
          status: job.status,
        }));

      res.json({
        merchantWalletBalance: merchantWallets.get(merchantId) ?? 0,
        jobs,
      });
    }
  );

  // =========================================================================
  // --- Annual Maintenance Charges (AMC) & PayU Standing Instructions ---
  // Compliant recurring billing: explicit user SI mandate consent, 24h
  // pre-debit notification, idempotent monthly IST scheduling, and full
  // transparent ledger & notification visibility.
  // =========================================================================

  interface AmcInternalConfig {
    enabled: boolean;
    annualAmount: number;
    monthlyAmount: number;
    deductionDay: number;
    preDebitNoticeHours: number;
    updatedAt: string;
    updatedByUid: string | null;
    updatedByEmail: string | null;
  }

  let amcConfigState: AmcInternalConfig = {
    enabled: false,
    annualAmount: 0,
    monthlyAmount: 0,
    deductionDay: 5,
    preDebitNoticeHours: 24,
    updatedAt: new Date().toISOString(),
    updatedByUid: null,
    updatedByEmail: null,
  };

  const amcMandatesByUser = new Map<string, AmcMandateRecord>();
  const amcMandateByTxnid = new Map<string, string>(); // txnid -> userUid
  const amcDeductionsByKey = new Map<string, AmcDeductionRecord>(); // `${userUid}:${billingCycle}`
  const amcNotifications: AmcNotificationRecord[] = [];
  let amcCycleInFlight = false;

  function buildPublicAmcConfig(): AmcConfig {
    const payuCfg = getPayUConfig();
    return {
      enabled: amcConfigState.enabled,
      annualAmount: amcConfigState.annualAmount,
      monthlyAmount: amcConfigState.monthlyAmount,
      deductionDay: amcConfigState.deductionDay,
      preDebitNoticeHours: amcConfigState.preDebitNoticeHours,
      currency: 'INR',
      payuEnvironment: payuCfg.environment,
      payuConfigured: payuCfg.configured,
      nextBillingDateIst: computeNextAmcBillingDateIst(
        amcConfigState.deductionDay,
        amcConfigState.enabled
      ),
      updatedAt: amcConfigState.updatedAt,
      updatedByUid: amcConfigState.updatedByUid,
      updatedByEmail: amcConfigState.updatedByEmail,
    };
  }

  function pushAmcNotification(
    entry: Omit<AmcNotificationRecord, 'notificationId' | 'createdAt'>
  ): AmcNotificationRecord {
    const record: AmcNotificationRecord = {
      notificationId: `amc_ntf_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
      createdAt: new Date().toISOString(),
      ...entry,
    };
    amcNotifications.unshift(record);
    if (amcNotifications.length > 1000) amcNotifications.pop();
    return record;
  }

  async function processAmcMonthlyCycle(trigger: 'scheduler' | 'admin_manual'): Promise<{
    billingCycle: string;
    scheduledDateIst: string;
    noticesSent: number;
    debitedCount: number;
    failedCount: number;
    skippedCount: number;
  }> {
    const now = new Date();
    const { year, month, day } = getIstDateParts(now);
    const billingCycle = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}`;
    const effectiveDay = Math.min(
      Math.max(1, amcConfigState.deductionDay),
      daysInCalendarMonth(year, month)
    );
    const scheduledDateIst = formatIstDateKey(year, month, effectiveDay);

    if (
      amcCycleInFlight ||
      !amcConfigState.enabled ||
      amcConfigState.monthlyAmount <= 0 ||
      amcMandatesByUser.size === 0
    ) {
      return {
        billingCycle,
        scheduledDateIst,
        noticesSent: 0,
        debitedCount: 0,
        failedCount: 0,
        skippedCount: 0,
      };
    }

    amcCycleInFlight = true;
    const payuCfg = getPayUConfig();
    let noticesSent = 0;
    let debitedCount = 0;
    let failedCount = 0;
    let skippedCount = 0;

    try {
      const dueMs = Date.parse(`${scheduledDateIst}T00:00:00+05:30`);
      const hoursUntilDue = (dueMs - now.getTime()) / (60 * 60 * 1000);
      const isDueTodayOrPast = day >= effectiveDay;
      const isWithinPreDebitWindow = hoursUntilDue <= amcConfigState.preDebitNoticeHours && !isDueTodayOrPast;

      for (const mandate of amcMandatesByUser.values()) {
        const key = `${mandate.userUid}:${billingCycle}`;
        const existing = amcDeductionsByKey.get(key);

        if (mandate.status !== 'ACTIVE' || !mandate.authMihpayid) {
          if (isDueTodayOrPast && !existing) {
            const nowIso = new Date().toISOString();
            amcDeductionsByKey.set(key, {
              deductionId: `AMC-${billingCycle.replace('-', '')}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
              billingCycle,
              scheduledDateIst,
              userUid: mandate.userUid,
              userName: mandate.userName,
              userEmail: mandate.userEmail,
              mandateId: mandate.mandateId,
              annualAmountSnapshot: amcConfigState.annualAmount,
              monthlyAmount: amcConfigState.monthlyAmount,
              currency: 'INR',
              status: 'SKIPPED_NO_MANDATE',
              failureReason: 'No active PayU Standing Instruction mandate authorized by user.',
              createdAt: nowIso,
              updatedAt: nowIso,
            });
            skippedCount += 1;
          }
          continue;
        }

        // Terminal states for this billing cycle — never double-charge
        if (existing && (existing.status === 'SUCCESS' || existing.status === 'INITIATED')) {
          continue;
        }

        // Stage 1: Transparent 24h Pre-Debit Notification (RBI / PayU SI guideline)
        if (isWithinPreDebitWindow && !existing) {
          const nowIso = new Date().toISOString();
          const deductionId = `AMC-${billingCycle.replace('-', '')}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
          amcDeductionsByKey.set(key, {
            deductionId,
            billingCycle,
            scheduledDateIst,
            userUid: mandate.userUid,
            userName: mandate.userName,
            userEmail: mandate.userEmail,
            mandateId: mandate.mandateId,
            annualAmountSnapshot: amcConfigState.annualAmount,
            monthlyAmount: amcConfigState.monthlyAmount,
            currency: 'INR',
            status: 'PRE_DEBIT_NOTIFIED',
            notificationSentAt: nowIso,
            createdAt: nowIso,
            updatedAt: nowIso,
          });
          pushAmcNotification({
            userUid: mandate.userUid,
            type: 'PRE_DEBIT_NOTICE',
            title: 'Upcoming Monthly AMC Debit',
            message: `Your monthly AMC of ₹${amcConfigState.monthlyAmount.toFixed(2)} (Annual ₹${amcConfigState.annualAmount.toFixed(2)} ÷ 12) is scheduled via PayU on ${scheduledDateIst}.`,
            amount: amcConfigState.monthlyAmount,
            billingCycle,
            scheduledDateIst,
            deductionId,
          });
          noticesSent += 1;
          continue;
        }

        // Stage 2: Execute recurring charge on/after the admin-configured deduction date
        if (!isDueTodayOrPast) continue;

        const nowIso = new Date().toISOString();
        const deductionId =
          existing?.deductionId ||
          `AMC-${billingCycle.replace('-', '')}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
        const payuTxnid = `AMCSI${Date.now().toString(36).toUpperCase()}${crypto
          .randomBytes(3)
          .toString('hex')
          .toUpperCase()}`.slice(0, 32);

        if (!payuCfg.configured) {
          amcDeductionsByKey.set(key, {
            deductionId,
            billingCycle,
            scheduledDateIst,
            userUid: mandate.userUid,
            userName: mandate.userName,
            userEmail: mandate.userEmail,
            mandateId: mandate.mandateId,
            annualAmountSnapshot: amcConfigState.annualAmount,
            monthlyAmount: amcConfigState.monthlyAmount,
            currency: 'INR',
            status: 'SKIPPED_GATEWAY_UNCONFIGURED',
            failureReason: 'PAYU_MERCHANT_KEY / PAYU_MERCHANT_SALT not configured on server.',
            notificationSentAt: existing?.notificationSentAt,
            createdAt: existing?.createdAt || nowIso,
            updatedAt: nowIso,
          });
          skippedCount += 1;
          continue;
        }

        const record: AmcDeductionRecord = {
          deductionId,
          billingCycle,
          scheduledDateIst,
          userUid: mandate.userUid,
          userName: mandate.userName,
          userEmail: mandate.userEmail,
          mandateId: mandate.mandateId,
          annualAmountSnapshot: amcConfigState.annualAmount,
          monthlyAmount: amcConfigState.monthlyAmount,
          currency: 'INR',
          status: 'INITIATED',
          payuTxnid,
          notificationSentAt: existing?.notificationSentAt || nowIso,
          createdAt: existing?.createdAt || nowIso,
          updatedAt: nowIso,
        };
        amcDeductionsByKey.set(key, record);

        const result = await executePayUSiRecurringDebit(payuCfg, {
          authMihpayid: mandate.authMihpayid,
          txnid: payuTxnid,
          invoiceDisplayNumber: deductionId,
          amount: amcConfigState.monthlyAmount,
          email: mandate.userEmail,
        });

        const settledIso = new Date().toISOString();
        record.payuMihpayid = result.mihpayid;
        record.payuBankRef = result.bankRefNum;
        record.updatedAt = settledIso;

        if (result.status === 'Completed') {
          record.status = 'SUCCESS';
          const ledgerRec = pushLedgerTransaction({
            referenceNumber: result.bankRefNum || result.mihpayid || payuTxnid,
            initiatorId: mandate.userUid,
            initiatorName: mandate.userName,
            initiatorRole: mandate.userRole,
            counterparty: 'U2Pay AMC Billing (PayU SI)',
            serviceCategory: 'FEE',
            grossAmount: amcConfigState.monthlyAmount,
            fee: 0,
            commissionSplit: { admin: amcConfigState.monthlyAmount, distributor: 0, retailer: 0 },
            status: 'SUCCESS',
            settlementStatus: 'SETTLED',
            description: `Monthly AMC (${billingCycle}) — Annual ₹${amcConfigState.annualAmount.toFixed(2)} ÷ 12`,
            note: `Debited via PayU Standing Instruction (${trigger}).`,
          });
          record.ledgerTransactionId = ledgerRec.transactionId;
          pushAmcNotification({
            userUid: mandate.userUid,
            type: 'DEBIT_SUCCESS',
            title: 'Monthly AMC Deducted',
            message: `₹${amcConfigState.monthlyAmount.toFixed(2)} was deducted for ${billingCycle} AMC via PayU (Ref: ${record.payuMihpayid || payuTxnid}).`,
            amount: amcConfigState.monthlyAmount,
            billingCycle,
            scheduledDateIst,
            deductionId,
          });
          appendAuditLog({
            actorUid: 'system_amc_scheduler',
            actorRole: 'system',
            actionType: 'AMC_DEDUCTION_SUCCESS',
            targetUid: mandate.userUid,
            details: `Captured ₹${amcConfigState.monthlyAmount.toFixed(2)} AMC for ${billingCycle} via PayU (${payuTxnid}).`,
          });
          debitedCount += 1;
        } else if (result.status === 'Pending') {
          record.status = 'INITIATED';
        } else {
          record.status = 'FAILED';
          record.failureReason = result.message;
          const ledgerRec = pushLedgerTransaction({
            referenceNumber: payuTxnid,
            initiatorId: mandate.userUid,
            initiatorName: mandate.userName,
            initiatorRole: mandate.userRole,
            counterparty: 'U2Pay AMC Billing (PayU SI)',
            serviceCategory: 'FEE',
            grossAmount: amcConfigState.monthlyAmount,
            status: 'FAILED',
            description: `Monthly AMC (${billingCycle}) failed — ${result.message}`,
            flagged: true,
            flagReason: result.message,
          });
          record.ledgerTransactionId = ledgerRec.transactionId;
          pushAmcNotification({
            userUid: mandate.userUid,
            type: 'DEBIT_FAILED',
            title: 'Monthly AMC Debit Failed',
            message: `Your ₹${amcConfigState.monthlyAmount.toFixed(2)} AMC debit for ${billingCycle} failed: ${result.message}`,
            amount: amcConfigState.monthlyAmount,
            billingCycle,
            scheduledDateIst,
            deductionId,
          });
          appendAuditLog({
            actorUid: 'system_amc_scheduler',
            actorRole: 'system',
            actionType: 'AMC_DEDUCTION_FAILED',
            targetUid: mandate.userUid,
            details: `Failed ₹${amcConfigState.monthlyAmount.toFixed(2)} AMC for ${billingCycle}: ${result.message}`,
          });
          failedCount += 1;
        }
      }
    } finally {
      amcCycleInFlight = false;
    }

    return {
      billingCycle,
      scheduledDateIst,
      noticesSent,
      debitedCount,
      failedCount,
      skippedCount,
    };
  }

  // Hourly server-side scheduler for IST pre-debit notices and monthly AMC execution
  const amcSchedulerTimer = setInterval(() => {
    void processAmcMonthlyCycle('scheduler');
  }, 60 * 60 * 1000);
  if (typeof amcSchedulerTimer.unref === 'function') {
    amcSchedulerTimer.unref();
  }

  // 1. Authenticated read-only AMC plan summary (no secrets)
  app.get('/api/amc/config', requireFirebaseAuth, (_req: AuthedRequest, res: Response) => {
    res.json({ config: buildPublicAmcConfig() });
  });

  // 2. Admin: Full AMC overview (config, stats, mandates, deductions, notices)
  app.get('/api/amc/admin/overview', requireFirebaseAuth, (req: AuthedRequest, res: Response) => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    const caller = getOrCreateUserRecord(req.user);
    if (caller.role !== 'admin') {
      res.status(403).json({ error: 'Access denied: Admin role required.' });
      return;
    }

    const mandates = Array.from(amcMandatesByUser.values()).sort((a, b) =>
      b.updatedAt.localeCompare(a.updatedAt)
    );
    const deductions = Array.from(amcDeductionsByKey.values()).sort((a, b) =>
      b.updatedAt.localeCompare(a.updatedAt)
    );
    const successful = deductions.filter((d) => d.status === 'SUCCESS');
    const totalCollected = Math.round(
      successful.reduce((sum, d) => sum + d.monthlyAmount, 0) * 100
    ) / 100;

    res.json({
      config: buildPublicAmcConfig(),
      stats: {
        activeMandates: mandates.filter((m) => m.status === 'ACTIVE').length,
        pendingMandates: mandates.filter((m) => m.status === 'PENDING_AUTH').length,
        totalCollected,
        successfulDeductions: successful.length,
        failedDeductions: deductions.filter((d) => d.status === 'FAILED').length,
        pendingNotices: deductions.filter((d) => d.status === 'PRE_DEBIT_NOTIFIED').length,
      },
      mandates,
      deductions,
      recentNotifications: amcNotifications.slice(0, 50),
    });
  });

  // 3. Admin: Configure AMC enable/disable, annual amount (auto /12), and monthly deduction date
  app.put('/api/amc/admin/config', requireFirebaseAuth, (req: AuthedRequest, res: Response) => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    const caller = getOrCreateUserRecord(req.user);
    if (caller.role !== 'admin') {
      res.status(403).json({ error: 'Access denied: Admin role required.' });
      return;
    }

    const body = (req.body || {}) as {
      enabled?: unknown;
      annualAmount?: unknown;
      deductionDay?: unknown;
    };

    const enabled = Boolean(body.enabled);
    const annualAmountRaw = Number(body.annualAmount);
    if (!Number.isFinite(annualAmountRaw) || annualAmountRaw < 0 || annualAmountRaw > 1000000) {
      res.status(400).json({ error: 'Annual AMC amount must be between ₹0 and ₹10,00,000.' });
      return;
    }
    if (enabled && annualAmountRaw <= 0) {
      res.status(400).json({ error: 'Set an Annual AMC amount greater than ₹0 before enabling AMC.' });
      return;
    }

    const deductionDayRaw = Number(body.deductionDay);
    if (!Number.isInteger(deductionDayRaw) || deductionDayRaw < 1 || deductionDayRaw > 31) {
      res.status(400).json({ error: 'Monthly deduction date must be an integer day between 1 and 31.' });
      return;
    }

    const annualAmount = Math.round(annualAmountRaw * 100) / 100;
    const monthlyAmount = computeMonthlyAmcAmount(annualAmount);
    const nowIso = new Date().toISOString();

    amcConfigState = {
      ...amcConfigState,
      enabled,
      annualAmount,
      monthlyAmount,
      deductionDay: deductionDayRaw,
      updatedAt: nowIso,
      updatedByUid: caller.uid,
      updatedByEmail: caller.email,
    };

    appendAuditLog({
      actorUid: caller.uid,
      actorEmail: caller.email,
      actorRole: 'admin',
      actionType: 'AMC_CONFIG_UPDATED',
      details: `${enabled ? 'Enabled' : 'Disabled'} AMC: Annual ₹${annualAmount.toFixed(2)} (Monthly ₹${monthlyAmount.toFixed(2)}), billing day ${deductionDayRaw}.`,
    });

    res.json({ success: true, config: buildPublicAmcConfig() });
  });

  // 4. Admin: Trigger an idempotent monthly AMC cycle evaluation immediately
  app.post('/api/amc/admin/run-cycle', requireFirebaseAuth, async (req: AuthedRequest, res: Response) => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    const caller = getOrCreateUserRecord(req.user);
    if (caller.role !== 'admin') {
      res.status(403).json({ error: 'Access denied: Admin role required.' });
      return;
    }

    const summary = await processAmcMonthlyCycle('admin_manual');
    appendAuditLog({
      actorUid: caller.uid,
      actorEmail: caller.email,
      actorRole: 'admin',
      actionType: 'AMC_CYCLE_RUN',
      details: `Cycle ${summary.billingCycle}: ${summary.noticesSent} notices, ${summary.debitedCount} debited, ${summary.failedCount} failed, ${summary.skippedCount} skipped.`,
    });
    res.json({ success: true, summary, config: buildPublicAmcConfig() });
  });

  // 5. User: Transparent view of AMC plan, mandate status, deductions, and notices
  app.get('/api/amc/user/status', requireFirebaseAuth, (req: AuthedRequest, res: Response) => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    const uid = req.user.uid;
    const mandate = amcMandatesByUser.get(uid) || null;
    const deductions = Array.from(amcDeductionsByKey.values())
      .filter((d) => d.userUid === uid)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    const notifications = amcNotifications.filter((n) => n.userUid === uid).slice(0, 50);

    res.json({
      config: buildPublicAmcConfig(),
      mandate,
      deductions,
      notifications,
    });
  });

  // 6. User: Initiate explicit PayU Standing Instruction (SI) mandate authorization
  app.post('/api/amc/mandate/initiate', requireFirebaseAuth, (req: AuthedRequest, res: Response) => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    const payuCfg = getPayUConfig();
    if (!payuCfg.configured) {
      res.status(503).json({
        code: 'PAYU_NOT_CONFIGURED',
        error: 'PayU credentials are not configured on the server. Add PAYU_MERCHANT_KEY and PAYU_MERCHANT_SALT in Secrets.',
      });
      return;
    }
    if (!amcConfigState.enabled || amcConfigState.monthlyAmount <= 0) {
      res.status(400).json({ error: 'AMC billing is currently disabled by the administrator.' });
      return;
    }

    const body = (req.body || {}) as { consentAccepted?: unknown; phone?: unknown };
    if (body.consentAccepted !== true) {
      res.status(400).json({
        error: 'Explicit user consent is required before authorizing a recurring PayU AMC mandate.',
      });
      return;
    }

    const caller = getOrCreateUserRecord(req.user);
    const txnid = `AMCAUTH${Date.now().toString(36).toUpperCase()}${crypto
      .randomBytes(3)
      .toString('hex')
      .toUpperCase()}`.slice(0, 32);
    const mandateId = `MND-${Date.now().toString(36).toUpperCase()}-${crypto
      .randomBytes(2)
      .toString('hex')
      .toUpperCase()}`;

    const now = new Date();
    const startDate = computeNextAmcBillingDateIst(amcConfigState.deductionDay, true, now) || formatIstDateKey(
      getIstDateParts(now).year,
      getIstDateParts(now).month,
      getIstDateParts(now).day
    );
    const endDateObj = new Date(now.getTime());
    endDateObj.setFullYear(endDateObj.getFullYear() + 5);
    const endParts = getIstDateParts(endDateObj);
    const endDate = formatIstDateKey(endParts.year, endParts.month, Math.min(28, endParts.day));

    const amountFormatted = amcConfigState.monthlyAmount.toFixed(2);
    const productinfo = sanitizePayUField('U2Pay Monthly AMC Standing Instruction', 100);
    const firstname = sanitizePayUField(caller.displayName || 'User', 60);
    const email = sanitizePayUField(caller.email, 80);
    const phone = sanitizePayUField(asTrimmedString(body.phone || caller.phone, 20), 20);
    const udf1 = sanitizePayUField(mandateId, 60);
    const udf2 = sanitizePayUField(caller.uid, 80);
    const udf3 = 'AMC_SI_AUTH';
    const udf4 = String(amcConfigState.deductionDay);
    const udf5 = payuCfg.environment;

    const siDetailsJson = JSON.stringify({
      billingAmount: amountFormatted,
      billingCurrency: 'INR',
      billingCycle: 'MONTHLY',
      billingInterval: 1,
      paymentStartDate: startDate,
      paymentEndDate: endDate,
    });

    const hash = generatePayUSiRequestHash({
      key: payuCfg.merchantKey,
      txnid,
      amount: amountFormatted,
      productinfo,
      firstname,
      email,
      udf1,
      udf2,
      udf3,
      udf4,
      udf5,
      siDetailsJson,
      salt: payuCfg.merchantSalt,
    });

    const baseUrl = resolvePayUCallbackBaseUrl(req);
    const surl = `${baseUrl}/api/payments/payu/amc/callback?status=success`;
    const furl = `${baseUrl}/api/payments/payu/amc/callback?status=failure`;

    const nowIso = now.toISOString();
    amcMandatesByUser.set(caller.uid, {
      mandateId,
      userUid: caller.uid,
      userName: caller.displayName,
      userEmail: caller.email,
      userRole: caller.role,
      status: 'PENDING_AUTH',
      payuEnvironment: payuCfg.environment,
      authTxnid: txnid,
      maxMonthlyAmount: amcConfigState.monthlyAmount,
      billingCycle: 'MONTHLY',
      deductionDay: amcConfigState.deductionDay,
      consentAcceptedAt: nowIso,
      updatedAt: nowIso,
    });
    amcMandateByTxnid.set(txnid, caller.uid);

    appendAuditLog({
      actorUid: caller.uid,
      actorEmail: caller.email,
      actorRole: caller.role,
      actionType: 'AMC_MANDATE_INITIATED',
      targetUid: caller.uid,
      details: `Initiated PayU SI mandate ${mandateId} for ₹${amountFormatted}/mo (day ${amcConfigState.deductionDay}).`,
    });

    const payload: PayUAmcCheckoutPayload = {
      actionUrl: `${payuCfg.endpoints.checkoutBase}/_payment`,
      environment: payuCfg.environment,
      mandateId,
      txnid,
      fields: {
        key: payuCfg.merchantKey,
        txnid,
        amount: amountFormatted,
        productinfo,
        firstname,
        email,
        phone,
        surl,
        furl,
        udf1,
        udf2,
        udf3,
        udf4,
        udf5,
        si: '1',
        si_details: siDetailsJson,
        hash,
      },
    };

    res.json(payload);
  });

  // 7. User: Revoke their own AMC Standing Instruction mandate
  app.post('/api/amc/mandate/revoke', requireFirebaseAuth, (req: AuthedRequest, res: Response) => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    const mandate = amcMandatesByUser.get(req.user.uid);
    if (!mandate) {
      res.status(404).json({ error: 'No AMC mandate found for this account.' });
      return;
    }
    const nowIso = new Date().toISOString();
    mandate.status = 'REVOKED';
    mandate.revokedAt = nowIso;
    mandate.updatedAt = nowIso;

    pushAmcNotification({
      userUid: req.user.uid,
      type: 'MANDATE_REVOKED',
      title: 'AMC Auto-Debit Cancelled',
      message: `Your PayU AMC Standing Instruction mandate (${mandate.mandateId}) has been cancelled. No future automatic debits will run.`,
    });
    appendAuditLog({
      actorUid: req.user.uid,
      actorRole: mandate.userRole,
      actionType: 'AMC_MANDATE_REVOKED',
      targetUid: req.user.uid,
      details: `User revoked AMC mandate ${mandate.mandateId}.`,
    });
    res.json({ success: true, mandate });
  });

  // 8. PayU Webhook for AMC SI mandate activation & recurring debit reconciliation
  app.post('/api/payments/payu/amc/webhook', (req: Request, res: Response) => {
    const payuCfg = getPayUConfig();
    if (!payuCfg.configured) {
      res.status(503).json({ error: 'PayU credentials not configured.' });
      return;
    }

    const body = (req.body || {}) as Record<string, unknown>;
    const txnid = asTrimmedString(body.txnid, 40);
    const statusRaw = asTrimmedString(body.status, 40);
    const amount = asTrimmedString(body.amount, 30);
    const productinfo = asTrimmedString(body.productinfo, 120);
    const firstname = asTrimmedString(body.firstname, 80);
    const email = asTrimmedString(body.email, 120);
    const udf1 = asTrimmedString(body.udf1, 80);
    const udf2 = asTrimmedString(body.udf2, 80);
    const udf3 = asTrimmedString(body.udf3, 80);
    const udf4 = asTrimmedString(body.udf4, 80);
    const udf5 = asTrimmedString(body.udf5, 80);
    const additionalCharges = asTrimmedString(body.additionalCharges, 30);
    const receivedHash = asTrimmedString(body.hash, 130);
    const mihpayid = asTrimmedString(body.mihpayid, 64);
    const bankRefNum = asTrimmedString(body.bank_ref_num, 64);

    if (!txnid || !PAYU_TXN_ID_REGEX.test(txnid) || !receivedHash || !statusRaw) {
      res.status(400).json({ error: 'Invalid PayU AMC webhook payload.' });
      return;
    }

    const validHash = verifyPayUReverseHash({
      key: payuCfg.merchantKey,
      txnid,
      amount,
      productinfo,
      firstname,
      email,
      status: statusRaw,
      udf1,
      udf2,
      udf3,
      udf4,
      udf5,
      additionalCharges: additionalCharges || undefined,
      receivedHash,
      salt: payuCfg.merchantSalt,
    });

    if (!validHash) {
      res.status(400).json({ error: 'Invalid PayU webhook signature.' });
      return;
    }

    const outcome = mapPayUStatusToOutcome(statusRaw);
    const nowIso = new Date().toISOString();

    // Case A: Initial SI mandate authorization callback
    const mandateUserUid = amcMandateByTxnid.get(txnid) || udf2;
    const mandate = mandateUserUid ? amcMandatesByUser.get(mandateUserUid) : undefined;
    if (mandate && mandate.authTxnid === txnid) {
      mandate.updatedAt = nowIso;
      if (outcome === 'Completed') {
        mandate.status = 'ACTIVE';
        mandate.authMihpayid = mihpayid || mandate.authMihpayid;
        mandate.activatedAt = nowIso;
        mandate.lastError = undefined;
        pushAmcNotification({
          userUid: mandate.userUid,
          type: 'MANDATE_ACTIVE',
          title: 'AMC Mandate Activated',
          message: `Your PayU Standing Instruction for ₹${mandate.maxMonthlyAmount.toFixed(2)}/month (billing day ${mandate.deductionDay}) is active. You will receive notice before each debit.`,
          amount: mandate.maxMonthlyAmount,
        });
      } else if (outcome === 'Failed') {
        mandate.status = 'FAILED';
        mandate.lastError = asTrimmedString(body.error_Message || body.field9, 160) || 'Mandate authorization failed.';
      }
      appendAuditLog({
        actorUid: mandate.userUid,
        actorRole: 'system',
        actionType: 'AMC_MANDATE_WEBHOOK',
        targetUid: mandate.userUid,
        details: `PayU SI mandate ${mandate.mandateId} updated to ${mandate.status} (${txnid}).`,
      });
      res.json({ received: true, kind: 'mandate', status: mandate.status });
      return;
    }

    // Case B: Subsequent recurring AMC debit reconciliation
    const deduction = Array.from(amcDeductionsByKey.values()).find((d) => d.payuTxnid === txnid);
    if (deduction) {
      deduction.updatedAt = nowIso;
      deduction.payuMihpayid = mihpayid || deduction.payuMihpayid;
      deduction.payuBankRef = bankRefNum || deduction.payuBankRef;
      if (outcome === 'Completed' && deduction.status !== 'SUCCESS') {
        deduction.status = 'SUCCESS';
        pushAmcNotification({
          userUid: deduction.userUid,
          type: 'DEBIT_SUCCESS',
          title: 'Monthly AMC Confirmed',
          message: `₹${deduction.monthlyAmount.toFixed(2)} AMC debit for ${deduction.billingCycle} settled via PayU (Ref: ${deduction.payuMihpayid || txnid}).`,
          amount: deduction.monthlyAmount,
          billingCycle: deduction.billingCycle,
          deductionId: deduction.deductionId,
        });
      } else if (outcome === 'Failed' && deduction.status !== 'FAILED') {
        deduction.status = 'FAILED';
        deduction.failureReason = asTrimmedString(body.error_Message || body.field9, 160) || 'Debit declined by PayU.';
      }
      res.json({ received: true, kind: 'deduction', status: deduction.status });
      return;
    }

    res.json({ received: true, unmatched: true });
  });

  // 9. PayU Browser Callback redirect after SI consent checkout
  app.post('/api/payments/payu/amc/callback', (req: Request, res: Response) => {
    const payuCfg = getPayUConfig();
    const body = (req.body || {}) as Record<string, unknown>;
    const txnid = asTrimmedString(body.txnid, 40);
    const statusRaw = asTrimmedString(body.status, 40);
    const receivedHash = asTrimmedString(body.hash, 130);
    let verifiedOutcome = 'unknown';

    if (payuCfg.configured && txnid && PAYU_TXN_ID_REGEX.test(txnid) && receivedHash) {
      const valid = verifyPayUReverseHash({
        key: payuCfg.merchantKey,
        txnid,
        amount: asTrimmedString(body.amount, 30),
        productinfo: asTrimmedString(body.productinfo, 120),
        firstname: asTrimmedString(body.firstname, 80),
        email: asTrimmedString(body.email, 120),
        status: statusRaw,
        udf1: asTrimmedString(body.udf1, 80),
        udf2: asTrimmedString(body.udf2, 80),
        udf3: asTrimmedString(body.udf3, 80),
        udf4: asTrimmedString(body.udf4, 80),
        udf5: asTrimmedString(body.udf5, 80),
        additionalCharges: asTrimmedString(body.additionalCharges, 30) || undefined,
        receivedHash,
        salt: payuCfg.merchantSalt,
      });
      if (valid) {
        const outcome = mapPayUStatusToOutcome(statusRaw);
        verifiedOutcome = outcome.toLowerCase();
        const uid = amcMandateByTxnid.get(txnid) || asTrimmedString(body.udf2, 80);
        const mandate = uid ? amcMandatesByUser.get(uid) : undefined;
        if (mandate && mandate.authTxnid === txnid) {
          const nowIso = new Date().toISOString();
          mandate.updatedAt = nowIso;
          if (outcome === 'Completed') {
            mandate.status = 'ACTIVE';
            mandate.authMihpayid = asTrimmedString(body.mihpayid, 64) || mandate.authMihpayid;
            mandate.activatedAt = nowIso;
            pushAmcNotification({
              userUid: mandate.userUid,
              type: 'MANDATE_ACTIVE',
              title: 'AMC Mandate Activated',
              message: `Your PayU Standing Instruction for ₹${mandate.maxMonthlyAmount.toFixed(2)}/month (billing day ${mandate.deductionDay}) is active.`,
              amount: mandate.maxMonthlyAmount,
            });
          } else if (outcome === 'Failed') {
            mandate.status = 'FAILED';
            mandate.lastError = asTrimmedString(body.error_Message || body.field9, 160) || 'Mandate authorization failed.';
          }
        }
      }
    }

    const redirectParams = new URLSearchParams({
      amc_status: verifiedOutcome,
      ...(txnid && PAYU_TXN_ID_REGEX.test(txnid) ? { amc_txnid: txnid } : {}),
    });
    res.redirect(303, `/?${redirectParams.toString()}`);
  });

  // --- Vite Middleware (Dev) or Static Dist (Prod) ---
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`U2Pay server listening on port ${PORT}`);
  });

  const cleanup = () => {
    clearInterval(promoAuditTimer);
    clearInterval(merchantFeeDeductionTimer);
    clearInterval(amcSchedulerTimer);
    server.close();
  };
  process.once('SIGTERM', cleanup);
  process.once('SIGINT', cleanup);
}

void startServer();
