import { normalizePhoneNumber, parsePersonalQrPayload } from './walletQr';
import type { ParsedPersonalQr } from '../types/wallet';

export type PaymentQrStandard = 'U2PAY' | 'UPI' | 'BHARATQR' | 'EMVCO';

export type PaymentQrRoute =
  | 'u2pay_wallet'
  | 'upi_intent'
  | 'bharatqr_upi'
  | 'bharatqr_card'
  | 'emvco_merchant';

export interface TlvField {
  tag: string;
  label: string;
  length: number;
  value: string;
  children?: TlvField[];
}

export interface CrcVerificationResult {
  present: boolean;
  expected: string | null;
  computed: string | null;
  valid: boolean;
}

export interface MerchantAccountNetwork {
  tag: string;
  scheme: 'VISA' | 'MASTERCARD' | 'RUPAY' | 'UPI' | 'OTHER';
  identifier: string;
  gui?: string;
  vpa?: string;
}

export interface ParsedUniversalQr {
  standard: PaymentQrStandard;
  route: PaymentQrRoute;
  routeLabel: string;
  raw: string;
  initiationType: 'STATIC' | 'DYNAMIC';
  isAmountLocked: boolean;
  payeeName: string;
  payeeVpa?: string;
  merchantId?: string;
  merchantCategoryCode?: string;
  merchantCity?: string;
  countryCode?: string;
  postalCode?: string;
  currencyNumeric?: string;
  currencyCode: string;
  amount?: number;
  tipIndicator?: string;
  convenienceFee?: string;
  note?: string;
  transactionRef?: string;
  billNumber?: string;
  storeLabel?: string;
  terminalLabel?: string;
  mobileNumber?: string;
  upiIntentUri?: string;
  networks: MerchantAccountNetwork[];
  crc: CrcVerificationResult;
  tlvFields: TlvField[];
  personalQr?: ParsedPersonalQr;
  warnings: string[];
}

const VALID_VPA_RE = /^[a-zA-Z0-9._-]{2,256}@[a-zA-Z]{2,64}$/;
const VALID_CURRENCY_ALPHA_RE = /^[A-Z]{3}$/;
const MAX_QR_PAYLOAD_LENGTH = 2048;

const ISO_4217_MAP: Record<string, string> = {
  '356': 'INR',
  '840': 'USD',
  '978': 'EUR',
  '826': 'GBP',
  '784': 'AED',
  '702': 'SGD',
  '036': 'AUD',
  '124': 'CAD',
  '392': 'JPY',
  '458': 'MYR',
  '682': 'SAR',
  '764': 'THB',
};

const EMV_TAG_LABELS: Record<string, string> = {
  '00': 'Payload Format Indicator',
  '01': 'Point of Initiation Method',
  '02': 'Visa Account Info (mVisa)',
  '03': 'Visa Account Info',
  '04': 'Mastercard Account Info',
  '05': 'Mastercard Account Info',
  '06': 'NPCI / RuPay Account Info',
  '07': 'NPCI / RuPay Account Info',
  '08': 'EMVCo Network Info',
  '26': 'Merchant Account (UPI/NPCI)',
  '27': 'Merchant Account (Additional)',
  '28': 'Merchant Account Template',
  '52': 'Merchant Category Code (MCC)',
  '53': 'Transaction Currency (ISO 4217)',
  '54': 'Transaction Amount',
  '55': 'Tip / Convenience Indicator',
  '56': 'Convenience Fee (Fixed)',
  '57': 'Convenience Fee (%)',
  '58': 'Country Code',
  '59': 'Merchant Name',
  '60': 'Merchant City',
  '61': 'Postal Code',
  '62': 'Additional Data Field',
  '63': 'CRC-16 Checksum',
  '64': 'Merchant Info Language',
  '80': 'BharatQR / Unreserved Template',
  '81': 'Unreserved Template',
};

const ADDITIONAL_DATA_LABELS: Record<string, string> = {
  '01': 'Bill Number',
  '02': 'Mobile Number',
  '03': 'Store Label',
  '04': 'Loyalty Number',
  '05': 'Reference Label',
  '06': 'Customer Label',
  '07': 'Terminal Label',
  '08': 'Purpose of Transaction',
  '09': 'Additional Consumer Data',
};

const SUB_MAI_LABELS: Record<string, string> = {
  '00': 'Globally Unique Identifier (GUI)',
  '01': 'Payment Address / Merchant ID',
  '02': 'Minimum Amount / Sub-ID',
  '03': 'Callback / Reference',
};

/**
 * Computes EMVCo / BharatQR standard CRC-16/CCITT-FALSE checksum:
 * Polynomial 0x1021, initial value 0xFFFF, no reflection, no final XOR.
 * Operates on UTF-8 encoded bytes as specified by EMVCo MPM v1.1.
 */
export function computeCrc16Ccitt(payload: string): string {
  const bytes =
    typeof TextEncoder !== 'undefined'
      ? new TextEncoder().encode(payload)
      : Array.from(payload, (ch) => ch.charCodeAt(0) & 0xff);

  let crc = 0xffff;
  for (let i = 0; i < bytes.length; i += 1) {
    crc ^= bytes[i] << 8;
    for (let bit = 0; bit < 8; bit += 1) {
      if ((crc & 0x8000) !== 0) {
        crc = ((crc << 1) ^ 0x1021) & 0xffff;
      } else {
        crc = (crc << 1) & 0xffff;
      }
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

/**
 * Verifies EMVCo / BharatQR Tag 63 CRC-16/CCITT-FALSE checksum.
 * Checksum covers every character from index 0 up to and including "6304".
 */
export function verifyEmvCrc16(rawPayload: string): CrcVerificationResult {
  // Tag 63 with length 04 must be the trailing 8 characters: "6304XXXX"
  const crcIdx = rawPayload.lastIndexOf('6304');
  if (crcIdx === -1 || crcIdx + 8 !== rawPayload.length) {
    return {
      present: false,
      expected: null,
      computed: null,
      valid: false,
    };
  }

  const expectedRaw = rawPayload.slice(crcIdx + 4, crcIdx + 8).toUpperCase();
  if (!/^[0-9A-F]{4}$/.test(expectedRaw)) {
    return {
      present: true,
      expected: expectedRaw,
      computed: null,
      valid: false,
    };
  }

  const dataToHash = rawPayload.slice(0, crcIdx + 4);
  const computed = computeCrc16Ccitt(dataToHash);
  return {
    present: true,
    expected: expectedRaw,
    computed,
    valid: computed === expectedRaw,
  };
}

function getTagLabel(tag: string, parentTag?: string): string {
  if (parentTag === '62') return ADDITIONAL_DATA_LABELS[tag] || `Sub-Tag ${tag}`;
  if (parentTag && Number(parentTag) >= 26 && Number(parentTag) <= 51) {
    return SUB_MAI_LABELS[tag] || `Account Field ${tag}`;
  }
  if (parentTag && Number(parentTag) >= 80 && Number(parentTag) <= 99) {
    return SUB_MAI_LABELS[tag] || `Template Field ${tag}`;
  }
  return EMV_TAG_LABELS[tag] || (Number(tag) >= 26 && Number(tag) <= 51 ? `Merchant Account ${tag}` : `Tag ${tag}`);
}

function shouldParseChildren(tag: string): boolean {
  const num = Number(tag);
  return tag === '62' || tag === '64' || (num >= 26 && num <= 51) || (num >= 80 && num <= 99);
}

/**
 * Parses EMVCo / BharatQR TLV string into a structured array of fields.
 * Returns null if syntax is truncated or malformed.
 */
export function parseEmvTlv(raw: string, parentTag?: string): TlvField[] | null {
  const fields: TlvField[] = [];
  let cursor = 0;

  while (cursor < raw.length) {
    if (cursor + 4 > raw.length) return null;
    const tag = raw.slice(cursor, cursor + 2);
    const lenStr = raw.slice(cursor + 2, cursor + 4);
    if (!/^\d{2}$/.test(tag) || !/^\d{2}$/.test(lenStr)) return null;

    const length = Number(lenStr);
    const valueStart = cursor + 4;
    const valueEnd = valueStart + length;
    if (valueEnd > raw.length) return null;

    const value = raw.slice(valueStart, valueEnd);
    const field: TlvField = {
      tag,
      label: getTagLabel(tag, parentTag),
      length,
      value,
    };

    if (!parentTag && shouldParseChildren(tag) && value.length >= 4) {
      const nested = parseEmvTlv(value, tag);
      if (nested && nested.length > 0) {
        field.children = nested;
      }
    }

    fields.push(field);
    cursor = valueEnd;
  }

  return fields.length > 0 ? fields : null;
}

function findTagValue(fields: TlvField[], tag: string): string | undefined {
  return fields.find((f) => f.tag === tag)?.value;
}

function findSubTag(field: TlvField | undefined, subTag: string): string | undefined {
  return field?.children?.find((c) => c.tag === subTag)?.value;
}

function sanitizeAmount(raw: string | undefined): number | undefined {
  if (!raw) return undefined;
  const cleaned = raw.trim();
  if (!/^\d+(?:\.\d{1,2})?$/.test(cleaned)) return undefined;
  const num = Number(cleaned);
  if (!Number.isFinite(num) || num <= 0 || num > 10000000) return undefined;
  return Math.round(num * 100) / 100;
}

function maskCardIdentifier(raw: string): string {
  const digits = raw.replace(/\s+/g, '');
  if (digits.length <= 6) return digits;
  return `${digits.slice(0, 4)} •••• ${digits.slice(-4)}`;
}

export type UpiAppChoice = 'phonepe' | 'gpay' | 'paytm' | 'other_upi';

export interface UpiIntentPayload {
  pa: string;
  pn: string;
  am?: number;
  cu?: string;
  tn?: string;
  tr?: string;
  mc?: string;
}

const SAFE_UPI_DEEP_LINK_RE = /^(upi|tez|phonepe|paytmmp):\/\/(upi\/)?pay\?/i;

export function isAllowedUpiDeepLink(uri: string): boolean {
  return SAFE_UPI_DEEP_LINK_RE.test(uri.trim());
}

function buildUpiQueryString(params: UpiIntentPayload): string {
  const qs = new URLSearchParams();
  qs.set('pa', params.pa.trim());
  if (params.pn.trim()) qs.set('pn', params.pn.trim().slice(0, 80));
  if (typeof params.am === 'number' && Number.isFinite(params.am) && params.am > 0) {
    qs.set('am', params.am.toFixed(2));
  }
  qs.set('cu', (params.cu || 'INR').toUpperCase().slice(0, 3));
  if (params.tn?.trim()) qs.set('tn', params.tn.trim().slice(0, 80));
  if (params.tr?.trim()) qs.set('tr', params.tr.trim().slice(0, 50));
  if (params.mc?.trim() && /^\d{4}$/.test(params.mc.trim())) qs.set('mc', params.mc.trim());
  return qs.toString();
}

/**
 * Builds a sanitized NPCI-compliant upi://pay intent URI for PSP routing.
 */
export function buildUpiIntentUri(params: UpiIntentPayload): string {
  return `upi://pay?${buildUpiQueryString(params)}`;
}

/**
 * Builds an app-targeted UPI deep-link URI for PhonePe, Google Pay, Paytm,
 * or the system generic UPI chooser.
 */
export function buildUpiAppIntentUri(
  app: UpiAppChoice,
  params: UpiIntentPayload
): string {
  const query = buildUpiQueryString(params);
  switch (app) {
    case 'phonepe':
      return `phonepe://pay?${query}`;
    case 'gpay':
      return `tez://upi/pay?${query}`;
    case 'paytm':
      return `paytmmp://pay?${query}`;
    case 'other_upi':
    default:
      return `upi://pay?${query}`;
  }
}

export const UPI_PHONE_HANDLE_OPTIONS = [
  { suffix: '@upi', label: 'Universal UPI (@upi)' },
  { suffix: '@ybl', label: 'PhonePe (@ybl)' },
  { suffix: '@okicici', label: 'Google Pay · ICICI (@okicici)' },
  { suffix: '@okaxis', label: 'Google Pay · Axis (@okaxis)' },
  { suffix: '@oksbi', label: 'Google Pay · SBI (@oksbi)' },
  { suffix: '@paytm', label: 'Paytm (@paytm)' },
  { suffix: '@ibl', label: 'PhonePe · IndusInd (@ibl)' },
  { suffix: '@axl', label: 'PhonePe · Axis (@axl)' },
] as const;

export interface ResolvedPhoneUpiTarget {
  vpa: string;
  pspSuffix: string;
  nationalNumber: string;
  e164: string;
  displayPhone: string;
  upiIntentUri: string;
}

const VALID_PSP_SUFFIX_RE = /^@[a-zA-Z]{2,32}$/;

/**
 * Resolves a validated 10-digit Indian mobile number to an NPCI-compliant
 * UPI VPA and sanitized upi://pay intent URI.
 */
export function resolvePhoneToUpiVpa(
  rawPhone: string,
  pspSuffix = '@upi',
  options?: {
    payeeName?: string;
    amount?: number;
    note?: string;
    transactionRef?: string;
  }
): ResolvedPhoneUpiTarget | null {
  const parsed = normalizePhoneNumber(rawPhone);
  if (!parsed.valid) return null;
  if (!parsed.e164.startsWith('+91') || !/^\d{10}$/.test(parsed.nationalNumber)) {
    return null;
  }
  const cleanSuffix = VALID_PSP_SUFFIX_RE.test(pspSuffix.trim())
    ? pspSuffix.trim().toLowerCase()
    : '@upi';
  const vpa = `${parsed.nationalNumber}${cleanSuffix}`;
  const pn = (options?.payeeName?.trim() || parsed.displayPhone).slice(0, 80);
  const upiIntentUri = buildUpiIntentUri({
    pa: vpa,
    pn,
    am: options?.amount,
    cu: 'INR',
    tn: options?.note?.trim() || undefined,
    tr: options?.transactionRef?.trim() || undefined,
  });

  return {
    vpa,
    pspSuffix: cleanSuffix,
    nationalNumber: parsed.nationalNumber,
    e164: parsed.e164,
    displayPhone: parsed.displayPhone,
    upiIntentUri,
  };
}

function parseUpiDeepLink(trimmed: string): ParsedUniversalQr | null {
  const lower = trimmed.toLowerCase();
  if (!lower.startsWith('upi://pay?') && !lower.startsWith('upi://mandate?')) {
    return null;
  }

  const queryStart = trimmed.indexOf('?');
  if (queryStart === -1) return null;

  let params: URLSearchParams;
  try {
    params = new URLSearchParams(trimmed.slice(queryStart + 1));
  } catch {
    return null;
  }

  const pa = params.get('pa')?.trim() || '';
  if (!VALID_VPA_RE.test(pa)) return null;

  const pn = params.get('pn')?.trim().slice(0, 80) || pa.split('@')[0];
  const rawCu = (params.get('cu')?.trim() || 'INR').toUpperCase();
  const currencyCode = VALID_CURRENCY_ALPHA_RE.test(rawCu) ? rawCu : 'INR';
  const amount = sanitizeAmount(params.get('am') || undefined);
  const tn = params.get('tn')?.trim().slice(0, 80) || undefined;
  const tr = params.get('tr')?.trim().slice(0, 50) || undefined;
  const mc = params.get('mc')?.trim().slice(0, 4) || undefined;
  const warnings: string[] = [];

  if (params.get('am') && amount === undefined) {
    warnings.push('Embedded UPI amount was invalid and ignored; please enter amount manually.');
  }

  const upiIntentUri = buildUpiIntentUri({
    pa,
    pn,
    am: amount,
    cu: currencyCode,
    tn,
    tr,
    mc,
  });

  return {
    standard: 'UPI',
    route: 'upi_intent',
    routeLabel: 'U2Pay Wallet · UPI QR',
    raw: trimmed,
    initiationType: amount ? 'DYNAMIC' : 'STATIC',
    isAmountLocked: Boolean(amount),
    payeeName: pn,
    payeeVpa: pa,
    merchantCategoryCode: mc && /^\d{4}$/.test(mc) ? mc : undefined,
    currencyCode,
    amount,
    note: tn,
    transactionRef: tr,
    upiIntentUri,
    networks: [{ tag: 'UPI', scheme: 'UPI', identifier: pa, vpa: pa }],
    crc: { present: false, expected: null, computed: null, valid: false },
    tlvFields: [],
    warnings,
  };
}

function parseEmvOrBharatQr(trimmed: string): ParsedUniversalQr | null {
  // EMVCo MPM QR payloads begin with Tag 00, Length 02, Format "01" (or "02")
  if (!/^0002\d{2}/.test(trimmed)) return null;

  const tlvFields = parseEmvTlv(trimmed);
  if (!tlvFields) return null;

  const formatIndicator = findTagValue(tlvFields, '00');
  if (!formatIndicator) return null;

  const crc = verifyEmvCrc16(trimmed);
  const warnings: string[] = [];
  if (!crc.present) {
    warnings.push('CRC-16 checksum (Tag 63) is missing from this EMVCo payload.');
  } else if (!crc.valid) {
    warnings.push(
      `CRC-16 mismatch: expected ${crc.expected ?? 'invalid'}, computed ${crc.computed ?? 'error'}. Payment blocked for safety.`
    );
  }

  const poiMethod = findTagValue(tlvFields, '01');
  const initiationType: 'STATIC' | 'DYNAMIC' = poiMethod === '12' ? 'DYNAMIC' : 'STATIC';
  const mcc = findTagValue(tlvFields, '52');
  const currencyNumeric = findTagValue(tlvFields, '53');
  const currencyCode = (currencyNumeric && ISO_4217_MAP[currencyNumeric]) || 'INR';
  const amount = sanitizeAmount(findTagValue(tlvFields, '54'));
  const tipIndicator = findTagValue(tlvFields, '55');
  const convenienceFee = findTagValue(tlvFields, '56') || findTagValue(tlvFields, '57');
  const countryCode = findTagValue(tlvFields, '58')?.toUpperCase();
  const merchantName = findTagValue(tlvFields, '59')?.trim() || 'Merchant';
  const merchantCity = findTagValue(tlvFields, '60')?.trim();
  const postalCode = findTagValue(tlvFields, '61')?.trim();

  const addlData = tlvFields.find((f) => f.tag === '62');
  const billNumber = findSubTag(addlData, '01');
  const mobileNumber = findSubTag(addlData, '02');
  const storeLabel = findSubTag(addlData, '03');
  const transactionRef = findSubTag(addlData, '05');
  const terminalLabel = findSubTag(addlData, '07');
  const purpose = findSubTag(addlData, '08');

  // Inspect Merchant Account Information tags (02–08 card schemes, 26–51 UPI/acquirers)
  const networks: MerchantAccountNetwork[] = [];
  let embeddedVpa: string | undefined;
  let primaryMerchantId: string | undefined;
  let hasBharatQrMarker = countryCode === 'IN' || currencyNumeric === '356';

  for (const field of tlvFields) {
    const num = Number(field.tag);
    if (num >= 2 && num <= 3 && field.value) {
      hasBharatQrMarker = true;
      networks.push({
        tag: field.tag,
        scheme: 'VISA',
        identifier: maskCardIdentifier(field.value),
      });
      primaryMerchantId ||= maskCardIdentifier(field.value);
    } else if (num >= 4 && num <= 5 && field.value) {
      hasBharatQrMarker = true;
      networks.push({
        tag: field.tag,
        scheme: 'MASTERCARD',
        identifier: maskCardIdentifier(field.value),
      });
      primaryMerchantId ||= maskCardIdentifier(field.value);
    } else if (num >= 6 && num <= 8 && field.value) {
      hasBharatQrMarker = true;
      networks.push({
        tag: field.tag,
        scheme: 'RUPAY',
        identifier: maskCardIdentifier(field.value),
      });
      primaryMerchantId ||= maskCardIdentifier(field.value);
    } else if (num >= 26 && num <= 51) {
      const gui = findSubTag(field, '00');
      const addr = findSubTag(field, '01') || field.value;
      const guiLower = (gui || '').toLowerCase();
      const isUpiScheme =
        guiLower.includes('npci') ||
        guiLower.includes('upi') ||
        guiLower.includes('in.gov') ||
        VALID_VPA_RE.test(addr);

      if (isUpiScheme) {
        hasBharatQrMarker = true;
        if (VALID_VPA_RE.test(addr)) {
          embeddedVpa ||= addr;
        }
        networks.push({
          tag: field.tag,
          scheme: 'UPI',
          identifier: addr,
          gui,
          vpa: VALID_VPA_RE.test(addr) ? addr : undefined,
        });
      } else if (addr) {
        networks.push({
          tag: field.tag,
          scheme: 'OTHER',
          identifier: addr.slice(0, 48),
          gui,
        });
        primaryMerchantId ||= addr.slice(0, 48);
      }
    }
  }

  const standard: PaymentQrStandard = hasBharatQrMarker ? 'BHARATQR' : 'EMVCO';
  let route: PaymentQrRoute;
  let routeLabel: string;
  let upiIntentUri: string | undefined;

  if (standard === 'BHARATQR' && embeddedVpa) {
    route = 'bharatqr_upi';
    routeLabel = 'BharatQR · U2Pay Wallet';
    upiIntentUri = buildUpiIntentUri({
      pa: embeddedVpa,
      pn: merchantName,
      am: amount,
      cu: currencyCode,
      tn: purpose || billNumber || storeLabel,
      tr: transactionRef || billNumber,
      mc: mcc,
    });
  } else if (standard === 'BHARATQR') {
    route = 'bharatqr_card';
    routeLabel = 'BharatQR · U2Pay Wallet';
  } else {
    route = 'emvco_merchant';
    routeLabel = 'EMVCo · U2Pay Wallet';
  }

  return {
    standard,
    route,
    routeLabel,
    raw: trimmed,
    initiationType,
    isAmountLocked: initiationType === 'DYNAMIC' && Boolean(amount),
    payeeName: merchantName,
    payeeVpa: embeddedVpa,
    merchantId: primaryMerchantId,
    merchantCategoryCode: mcc,
    merchantCity,
    countryCode,
    postalCode,
    currencyNumeric,
    currencyCode,
    amount,
    tipIndicator,
    convenienceFee,
    note: purpose,
    transactionRef: transactionRef || billNumber,
    billNumber,
    storeLabel,
    terminalLabel,
    mobileNumber,
    upiIntentUri,
    networks,
    crc,
    tlvFields,
    warnings,
  };
}

/**
 * Universal entry point for parsing U2Pay personal QRs, UPI deep links/VPAs,
 * BharatQR payloads, and EMVCo Merchant-Presented QR TLV strings.
 */
export function parseUniversalQrPayload(rawText: string): ParsedUniversalQr | null {
  const trimmed = rawText.trim();
  if (!trimmed || trimmed.length > MAX_QR_PAYLOAD_LENGTH) return null;

  // 1. U2Pay closed-loop personal QR / @handle.u2pay
  const personal = parsePersonalQrPayload(trimmed);
  if (personal) {
    return {
      standard: 'U2PAY',
      route: 'u2pay_wallet',
      routeLabel: 'U2Pay Closed-Loop Wallet',
      raw: trimmed,
      initiationType: personal.amount ? 'DYNAMIC' : 'STATIC',
      isAmountLocked: false,
      payeeName: personal.name || personal.handle,
      payeeVpa: personal.handle,
      currencyCode: 'INR',
      amount: personal.amount,
      note: personal.note,
      networks: [{ tag: 'U2PAY', scheme: 'OTHER', identifier: personal.handle }],
      crc: { present: false, expected: null, computed: null, valid: false },
      tlvFields: [],
      personalQr: personal,
      warnings: [],
    };
  }

  // 2. UPI deep-link URI (upi://pay?... / upi://mandate?...)
  const upi = parseUpiDeepLink(trimmed);
  if (upi) return upi;

  // 3. EMVCo / BharatQR TLV payload (starts with 0002xx)
  const emv = parseEmvOrBharatQr(trimmed);
  if (emv) return emv;

  // 4. Bare UPI VPA pasted manually (e.g., store@icici)
  if (!trimmed.toLowerCase().endsWith('.u2pay') && VALID_VPA_RE.test(trimmed)) {
    const merchantAlias = trimmed.split('@')[0];
    return {
      standard: 'UPI',
      route: 'upi_intent',
      routeLabel: 'U2Pay Wallet · UPI QR',
      raw: trimmed,
      initiationType: 'STATIC',
      isAmountLocked: false,
      payeeName: merchantAlias,
      payeeVpa: trimmed,
      currencyCode: 'INR',
      upiIntentUri: buildUpiIntentUri({ pa: trimmed, pn: merchantAlias, cu: 'INR' }),
      networks: [{ tag: 'UPI', scheme: 'UPI', identifier: trimmed, vpa: trimmed }],
      crc: { present: false, expected: null, computed: null, valid: false },
      tlvFields: [],
      warnings: [],
    };
  }

  return null;
}
