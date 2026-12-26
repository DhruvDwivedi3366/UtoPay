import { auth } from './firebase';
import type { CurrencyCode } from '../types/wallet';

export type UpiAppId = 'gpay' | 'phonepe' | 'paytm' | 'other_upi';
export type PayUEnvironment = 'test' | 'production';

export const PAYU_BOLT_SDK_URLS: Record<PayUEnvironment, string> = {
  test: 'https://sboxcheckout-static.citruspay.com/bolt/run/bolt.min.js',
  production: 'https://checkout-static.citruspay.com/bolt/run/bolt.min.js',
};

export interface PaymentGatewayConfig {
  gateway: 'payu';
  payuConfigured: boolean;
  environment: PayUEnvironment;
  merchantKey: string | null;
  supportedUpiApps: UpiAppId[];
  webhookEndpoint: string;
}

export interface PayUCheckoutOrderResponse {
  gateway: 'payu';
  environment: PayUEnvironment;
  txnid: string;
  key: string;
  hash: string;
  amount: string;
  numericAmount: number;
  currency: CurrencyCode;
  productinfo: string;
  firstname: string;
  email: string;
  phone: string;
  udf1: string;
  udf2: string;
  udf3: string;
  udf4: string;
  udf5: string;
  surl: string;
  furl: string;
  enforce_paymethod: string;
  pg: string;
  bankcode: string;
  vpa?: string;
  upiIntent?: {
    app: UpiAppId;
    bankcode: string;
    schemeUrl: string;
    appSchemeUrl?: string;
  };
  receiptRef: string;
}

export interface PayUResponsePayload {
  txnid: string;
  mihpayid?: string;
  status?: string;
  txnStatus?: string;
  amount?: string;
  productinfo?: string;
  firstname?: string;
  email?: string;
  udf1?: string;
  udf2?: string;
  udf3?: string;
  udf4?: string;
  udf5?: string;
  additionalCharges?: string;
  hash?: string;
  mode?: string;
  bank_ref_num?: string;
  error?: string;
  error_Message?: string;
  field9?: string;
  txnMessage?: string;
  key?: string;
}

export interface PayUVerifyResponse {
  verified: boolean;
  status: 'Completed' | 'Pending' | 'Failed' | 'Cancelled';
  txnid: string;
  mihpayid: string;
  bankRefNum?: string;
  mode?: string;
  referenceId: string;
  amount: number;
  credited?: boolean;
  verifiedAt: string;
  source: 'reverse_hash' | 'verify_payment_api' | 'combined';
  failureCode?: string;
  message?: string;
}

export interface PayUStatusResponse {
  found: boolean;
  status: 'Completed' | 'Pending' | 'Failed' | 'Cancelled';
  txnid: string;
  mihpayid?: string;
  bankRefNum?: string;
  mode?: string;
  amount?: number;
  credited?: boolean;
  failureCode?: string;
  message?: string;
  referenceId?: string;
  checkedAt: string;
  source: 'payu_api' | 'webhook_store' | 'order_store';
}

export interface PayUCreditClaimResponse {
  authorized: boolean;
  txnid: string;
  referenceId: string;
  amount: number;
  currency: CurrencyCode;
  mihpayid?: string;
  bankRefNum?: string;
}

interface PayUBoltCallbackPayload {
  response?: PayUResponsePayload;
  message?: string;
}

interface PayUBoltLaunchOptions {
  key: string;
  txnid: string;
  hash: string;
  amount: string;
  firstname: string;
  email: string;
  phone: string;
  productinfo: string;
  surl: string;
  furl: string;
  udf1?: string;
  udf2?: string;
  udf3?: string;
  udf4?: string;
  udf5?: string;
  enforce_paymethod?: string;
  pg?: string;
  bankcode?: string;
  vpa?: string;
  drop_category?: string;
}

interface PayUBoltHandlers {
  responseHandler: (bolt: PayUBoltCallbackPayload) => void;
  catchException: (bolt: PayUBoltCallbackPayload) => void;
}

interface PayUBoltSDK {
  launch: (data: PayUBoltLaunchOptions, handlers: PayUBoltHandlers) => void;
}

declare global {
  interface Window {
    bolt?: PayUBoltSDK;
  }
}

let loadedEnv: PayUEnvironment | null = null;
let sdkLoadPromise: Promise<boolean> | null = null;

/**
 * Loads PayU's official Bolt JS Checkout SDK for the active environment
 * (sandbox or production). Strictly validates the SDK URL against the allowlist.
 */
export function loadPayUBoltScript(env: PayUEnvironment): Promise<boolean> {
  if (typeof window === 'undefined') return Promise.resolve(false);
  const targetUrl =
    env === 'production' ? PAYU_BOLT_SDK_URLS.production : PAYU_BOLT_SDK_URLS.test;

  if (window.bolt && loadedEnv === env) {
    return Promise.resolve(true);
  }
  if (sdkLoadPromise && loadedEnv === env) {
    return sdkLoadPromise;
  }

  // If switching environments, drop the previous Bolt script tag cleanly
  if (loadedEnv && loadedEnv !== env) {
    const prev = document.getElementById('payu-bolt-sdk');
    if (prev) prev.remove();
    delete window.bolt;
    sdkLoadPromise = null;
  }

  loadedEnv = env;
  sdkLoadPromise = new Promise((resolve) => {
    const existing = document.querySelector<HTMLScriptElement>(
      `script[src="${targetUrl}"]`
    );
    if (existing) {
      if (window.bolt) {
        resolve(true);
        return;
      }
      existing.addEventListener('load', () => resolve(Boolean(window.bolt)), {
        once: true,
      });
      existing.addEventListener(
        'error',
        () => {
          sdkLoadPromise = null;
          resolve(false);
        },
        { once: true }
      );
      return;
    }

    const script = document.createElement('script');
    script.id = 'payu-bolt-sdk';
    script.src = targetUrl;
    script.async = true;
    script.setAttribute('bolt-color', '4F46E5');
    script.setAttribute('bolt-logo', '');
    script.onload = () => resolve(Boolean(window.bolt));
    script.onerror = () => {
      sdkLoadPromise = null;
      resolve(false);
    };
    document.body.appendChild(script);
  });

  return sdkLoadPromise;
}

export const INSUFFICIENT_BANK_FUNDS_MESSAGE =
  'Transaction could not be processed due to insufficient funds in your linked bank account. Your wallet balance was not updated.';

export function isInsufficientFundsMessage(rawText?: string | null): boolean {
  if (!rawText) return false;
  const lower = rawText.toLowerCase();
  return (
    lower.includes('not sufficient balance') ||
    lower.includes('insufficient balance') ||
    lower.includes('insufficient fund') ||
    lower.includes('insufficient_funds') ||
    lower.includes('low balance') ||
    /\b(u30|nsb|z9|zm|respcode[=:\s]*51|error[=:\s]*51)\b/i.test(lower)
  );
}

/**
 * Normalizes PayU Bolt / UPI callback error messages into clear user copy.
 */
export function formatPayUErrorMessage(
  payload?: PayUResponsePayload | null,
  fallbackMessage?: string
): string {
  const raw =
    payload?.error_Message ||
    payload?.field9 ||
    payload?.txnMessage ||
    payload?.error ||
    fallbackMessage ||
    '';
  const trimmed = raw.trim();
  if (isInsufficientFundsMessage(trimmed) || isInsufficientFundsMessage(fallbackMessage)) {
    return INSUFFICIENT_BANK_FUNDS_MESSAGE;
  }
  if (!trimmed) {
    return 'Transaction was declined or could not be completed by your bank. Your wallet balance was not updated.';
  }
  const lower = trimmed.toLowerCase();
  if (lower === 'no error' || lower === 'none') {
    return 'Payment was cancelled before confirmation. Your wallet balance was not updated.';
  }
  if (lower.includes('hash') && lower.includes('mismatch')) {
    return 'Security signature verification failed. Your wallet balance was not updated.';
  }
  if (lower.includes('cancel') || lower.includes('aborted') || lower.includes('dropped')) {
    return 'Payment was cancelled before confirmation. Your wallet balance was not updated.';
  }
  return trimmed.slice(0, 220);
}

/**
 * Returns true if the URL is a valid UPI deep-link intent scheme.
 */
export function isSafeUpiIntentUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return (
      parsed.protocol === 'upi:' ||
      parsed.protocol === 'tez:' ||
      parsed.protocol === 'phonepe:' ||
      parsed.protocol === 'paytmmp:'
    );
  } catch {
    return false;
  }
}

/**
 * Safely triggers a UPI app deep-link intent via an ephemeral anchor click
 * without navigating the top-level window away or calling window.open.
 */
export function triggerUpiAppIntent(rawUrl: string): boolean {
  if (typeof document === 'undefined' || !isSafeUpiIntentUrl(rawUrl)) {
    return false;
  }
  try {
    const link = document.createElement('a');
    link.href = rawUrl;
    link.rel = 'noopener noreferrer';
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    return true;
  } catch {
    return false;
  }
}

async function getBearerToken(): Promise<string> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Please sign in to continue.');
  }
  return user.getIdToken();
}

export async function fetchPaymentGatewayConfig(): Promise<PaymentGatewayConfig> {
  const res = await fetch('/api/payments/config');
  if (!res.ok) {
    throw new Error('Unable to check PayU payment gateway availability.');
  }
  return (await res.json()) as PaymentGatewayConfig;
}

export async function createPayUOrder(params: {
  amount: number;
  currency: CurrencyCode;
  upiApp: UpiAppId;
  phone?: string;
  vpa?: string;
}): Promise<PayUCheckoutOrderResponse> {
  const token = await getBearerToken();
  const res = await fetch('/api/payments/create-order', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(params),
  });

  const data = (await res.json()) as PayUCheckoutOrderResponse & {
    error?: string;
    code?: string;
  };
  if (!res.ok) {
    const err = new Error(data.error || 'Could not initialize PayU transaction.') as Error & {
      code?: string;
    };
    err.code = data.code;
    throw err;
  }
  return data;
}

export async function verifyPayUPayment(
  payload: PayUResponsePayload
): Promise<PayUVerifyResponse> {
  const token = await getBearerToken();
  const res = await fetch('/api/payments/verify', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(payload),
  });

  const data = (await res.json()) as PayUVerifyResponse & {
    error?: string;
    code?: string;
  };
  if (!res.ok) {
    const err = new Error(data.error || 'PayU payment verification failed.') as Error & {
      code?: string;
    };
    err.code = data.code;
    throw err;
  }
  return data;
}

export async function checkPayUTransactionStatus(
  txnid: string
): Promise<PayUStatusResponse> {
  const token = await getBearerToken();
  const res = await fetch('/api/payments/payu/status', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ txnid }),
  });

  const data = (await res.json()) as PayUStatusResponse & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || 'Could not fetch PayU transaction status.');
  }
  return data;
}

export async function claimVerifiedPayUCredit(
  txnid: string
): Promise<PayUCreditClaimResponse> {
  const token = await getBearerToken();
  const res = await fetch('/api/payments/claim-credit', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ txnid }),
  });

  const data = (await res.json()) as PayUCreditClaimResponse & {
    error?: string;
    code?: string;
  };
  if (!res.ok || !data.authorized) {
    const err = new Error(
      data.error || 'Payment verification required before wallet credit.'
    ) as Error & { code?: string };
    err.code = data.code;
    throw err;
  }
  return data;
}
