import type { OperatorInfo } from '../types/wallet';

export interface CanonicalOperatorSpec {
  code: 'AIRTEL' | 'JIO' | 'VI' | 'BSNL' | 'MTNL' | 'OTHER';
  name: string;
  shortCode: string;
  accentColor: string;
}

export const CANONICAL_OPERATORS: CanonicalOperatorSpec[] = [
  {
    code: 'AIRTEL',
    name: 'Airtel Prepaid',
    shortCode: 'AR',
    accentColor: 'bg-rose-600',
  },
  {
    code: 'JIO',
    name: 'Jio Prepaid',
    shortCode: 'JO',
    accentColor: 'bg-indigo-600',
  },
  {
    code: 'VI',
    name: 'Vi Prepaid',
    shortCode: 'VI',
    accentColor: 'bg-amber-500',
  },
  {
    code: 'BSNL',
    name: 'BSNL Mobile',
    shortCode: 'BS',
    accentColor: 'bg-sky-600',
  },
  {
    code: 'MTNL',
    name: 'MTNL Dolphin',
    shortCode: 'MT',
    accentColor: 'bg-teal-600',
  },
];

export const INDIAN_TELECOM_CIRCLES: string[] = [
  'Andhra Pradesh & Telangana',
  'Assam',
  'Bihar & Jharkhand',
  'Chennai',
  'Delhi NCR',
  'Gujarat',
  'Haryana',
  'Himachal Pradesh',
  'Jammu & Kashmir',
  'Karnataka',
  'Kerala',
  'Kolkata',
  'Madhya Pradesh & Chhattisgarh',
  'Maharashtra & Goa',
  'Mumbai',
  'North East',
  'Odisha',
  'Punjab',
  'Rajasthan',
  'Tamil Nadu',
  'UP East',
  'UP West',
  'West Bengal',
];

export interface ParsedPhoneNumber {
  valid: boolean;
  e164: string;
  nationalNumber: string;
  countryCode: string;
  isIndianMobile: boolean;
  error?: string;
}

export interface MnpLookupResult {
  mode: 'live';
  normalizedPhone: string;
  nationalNumber: string;
  countryCode: string;
  operatorCode: string;
  operatorName: string;
  shortCode: string;
  accentColor: string;
  circle: string;
  isPorted: boolean;
  originalOperator?: string;
  originalCircle?: string;
  numberType?: string;
  providerSource: string;
  fetchedAt: string;
  cached: boolean;
}

/**
 * Normalizes any Indian (10-digit / 91 / +91 / 0-prefixed) or E.164 international
 * phone number into a strict canonical format before hitting any upstream MNP API.
 */
export function parsePhoneForMnp(rawInput: string): ParsedPhoneNumber {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return {
      valid: false,
      e164: '',
      nationalNumber: '',
      countryCode: '',
      isIndianMobile: false,
      error: 'Phone number is required.',
    };
  }

  // Handle explicit international prefix (+ or 00)
  const hasPlus = trimmed.startsWith('+');
  const hasDoubleZero = !hasPlus && trimmed.startsWith('00');
  const digitsOnly = trimmed.replace(/\D/g, '');

  if (hasPlus || hasDoubleZero) {
    const intlDigits = hasDoubleZero ? digitsOnly.slice(2) : digitsOnly;
    if (intlDigits.startsWith('91') && intlDigits.length === 12) {
      const nat = intlDigits.slice(2);
      if (/^[6-9]\d{9}$/.test(nat)) {
        return {
          valid: true,
          e164: `+91${nat}`,
          nationalNumber: nat,
          countryCode: 'IN',
          isIndianMobile: true,
        };
      }
    }
    if (!/^[1-9]\d{6,14}$/.test(intlDigits)) {
      return {
        valid: false,
        e164: '',
        nationalNumber: '',
        countryCode: '',
        isIndianMobile: false,
        error: 'Enter a valid international phone number (7 to 15 digits with country code).',
      };
    }
    return {
      valid: true,
      e164: `+${intlDigits}`,
      nationalNumber: intlDigits,
      countryCode: intlDigits.startsWith('91') ? 'IN' : 'INTL',
      isIndianMobile: false,
    };
  }

  // Domestic Indian mobile variations: 9876543210, 09876543210, 919876543210
  let nat = digitsOnly;
  if (nat.length === 11 && nat.startsWith('0')) {
    nat = nat.slice(1);
  } else if (nat.length === 12 && nat.startsWith('91')) {
    nat = nat.slice(2);
  }

  if (/^[6-9]\d{9}$/.test(nat)) {
    return {
      valid: true,
      e164: `+91${nat}`,
      nationalNumber: nat,
      countryCode: 'IN',
      isIndianMobile: true,
    };
  }

  if (digitsOnly.length >= 7 && digitsOnly.length <= 15 && /^[1-9]/.test(digitsOnly)) {
    return {
      valid: true,
      e164: `+${digitsOnly}`,
      nationalNumber: digitsOnly,
      countryCode: 'INTL',
      isIndianMobile: false,
    };
  }

  return {
    valid: false,
    e164: '',
    nationalNumber: '',
    countryCode: '',
    isIndianMobile: false,
    error: 'Enter a valid 10-digit Indian mobile number (starting 6–9) or full E.164 number.',
  };
}

export function normalizeOperatorName(rawOperator: string): CanonicalOperatorSpec {
  const clean = rawOperator.trim();
  const upper = clean.toUpperCase();

  if (
    upper.includes('AIRTEL') ||
    upper.includes('BHARTI') ||
    upper === 'AR' ||
    upper === 'AT'
  ) {
    return CANONICAL_OPERATORS[0];
  }
  if (
    upper.includes('JIO') ||
    upper.includes('RJIL') ||
    upper.includes('RELIANCE JIO') ||
    upper === 'JO'
  ) {
    return CANONICAL_OPERATORS[1];
  }
  if (
    upper === 'VI' ||
    upper.startsWith('VI ') ||
    upper.includes('VODAFONE') ||
    upper.includes('IDEA') ||
    upper.includes('VIL')
  ) {
    return CANONICAL_OPERATORS[2];
  }
  if (upper.includes('BSNL') || upper.includes('BHARAT SANCHAR') || upper === 'BS') {
    return CANONICAL_OPERATORS[3];
  }
  if (upper.includes('MTNL') || upper.includes('DOLPHIN') || upper === 'MT') {
    return CANONICAL_OPERATORS[4];
  }

  const letters = clean.replace(/[^A-Za-z]/g, '').toUpperCase();
  const shortCode = letters.slice(0, 2) || 'OP';
  return {
    code: 'OTHER',
    name: clean || 'Detected Carrier',
    shortCode,
    accentColor: 'bg-slate-700',
  };
}

const CIRCLE_ALIAS_MAP: Array<[RegExp, string]> = [
  [/^(AP|ANDHRA|TELANGANA|HYDERABAD)/i, 'Andhra Pradesh & Telangana'],
  [/^(AS|ASSAM)/i, 'Assam'],
  [/^(BR|BIHAR|JHARKHAND)/i, 'Bihar & Jharkhand'],
  [/^(CH|CHENNAI)/i, 'Chennai'],
  [/^(DL|DELHI|NCR)/i, 'Delhi NCR'],
  [/^(GJ|GUJARAT|AHMEDABAD)/i, 'Gujarat'],
  [/^(HR|HARYANA)/i, 'Haryana'],
  [/^(HP|HIMACHAL)/i, 'Himachal Pradesh'],
  [/^(JK|JAMMU|KASHMIR)/i, 'Jammu & Kashmir'],
  [/^(KA|KARNATAKA|BENGALURU|BANGALORE)/i, 'Karnataka'],
  [/^(KL|KERALA|KOCHI)/i, 'Kerala'],
  [/^(KO|KOLKATA|CALCUTTA)/i, 'Kolkata'],
  [/^(MP|MADHYA|CHHATTISGARH)/i, 'Madhya Pradesh & Chhattisgarh'],
  [/^(MH|MAHARASHTRA|GOA|PUNE)/i, 'Maharashtra & Goa'],
  [/^(MU|MUMBAI)/i, 'Mumbai'],
  [/^(NE|NORTH\s*EAST)/i, 'North East'],
  [/^(OR|OD|ODISHA|ORISSA)/i, 'Odisha'],
  [/^(PB|PUNJAB|CHANDIGARH)/i, 'Punjab'],
  [/^(RJ|RAJASTHAN|JAIPUR)/i, 'Rajasthan'],
  [/^(TN|TAMIL\s*NADU)/i, 'Tamil Nadu'],
  [/^(UE|UPE|UP\s*EAST|UP\s*\(E\)|UTTAR\s*PRADESH\s*EAST)/i, 'UP East'],
  [/^(UW|UPW|UP\s*WEST|UP\s*\(W\)|UTTAR\s*PRADESH\s*WEST|UTTARAKHAND)/i, 'UP West'],
  [/^(WB|WEST\s*BENGAL)/i, 'West Bengal'],
];

export function normalizeCircleName(rawCircle: string): string {
  const clean = rawCircle.trim();
  if (!clean) return 'All India';
  for (const [pattern, canonical] of CIRCLE_ALIAS_MAP) {
    if (pattern.test(clean)) return canonical;
  }
  return clean.slice(0, 80);
}

function readNestedString(obj: Record<string, unknown>, keys: string[]): string {
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === 'string' && val.trim()) return val.trim();
  }
  return '';
}

function readNestedBoolean(obj: Record<string, unknown>, keys: string[]): boolean | null {
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === 'boolean') return val;
    if (typeof val === 'number') return val === 1;
    if (typeof val === 'string') {
      const lower = val.trim().toLowerCase();
      if (lower === 'true' || lower === 'yes' || lower === '1' || lower === 'ported') {
        return true;
      }
      if (lower === 'false' || lower === 'no' || lower === '0' || lower === 'not ported') {
        return false;
      }
    }
  }
  return null;
}

/**
 * Normalizes heterogeneous JSON responses from real-time MNP/HLR telecom APIs
 * (PlanAPI, Paysprint, Instantpay, Cyrus, NumVerify, Twilio, or custom gateways).
 */
export function normalizeUpstreamMnpPayload(params: {
  payload: unknown;
  parsedPhone: ParsedPhoneNumber;
  providerSource: string;
}): MnpLookupResult | null {
  if (!params.payload || typeof params.payload !== 'object') return null;

  const root = params.payload as Record<string, unknown>;
  const nestedData =
    root.data && typeof root.data === 'object' && !Array.isArray(root.data)
      ? (root.data as Record<string, unknown>)
      : root.result && typeof root.result === 'object' && !Array.isArray(root.result)
        ? (root.result as Record<string, unknown>)
        : root.records && typeof root.records === 'object' && !Array.isArray(root.records)
          ? (root.records as Record<string, unknown>)
          : null;

  const carrierObj =
    (nestedData?.carrier && typeof nestedData.carrier === 'object'
      ? (nestedData.carrier as Record<string, unknown>)
      : null) ||
    (root.carrier && typeof root.carrier === 'object'
      ? (root.carrier as Record<string, unknown>)
      : null);

  const primary = nestedData || root;

  const rawOperator =
    readNestedString(primary, [
      'operator',
      'Operator',
      'operator_name',
      'operatorName',
      'current_operator',
      'currentOperator',
      'telecom',
      'company',
      'carrier',
      'network',
      'telco',
    ]) ||
    (carrierObj ? readNestedString(carrierObj, ['name', 'operator']) : '') ||
    readNestedString(root, ['operator', 'Operator', 'carrier', 'company']);

  if (!rawOperator) {
    return null;
  }

  const rawCircle =
    readNestedString(primary, [
      'circle',
      'Circle',
      'circle_name',
      'circleName',
      'current_circle',
      'currentCircle',
      'region',
      'state',
      'location',
      'area',
    ]) ||
    readNestedString(root, ['circle', 'Circle', 'location', 'country_name']) ||
    (params.parsedPhone.isIndianMobile ? 'All India' : 'International');

  const portedFlag =
    readNestedBoolean(primary, [
      'isPorted',
      'is_ported',
      'ported',
      'Ported',
      'mnp',
      'MNP',
      'mnp_status',
      'mnpStatus',
    ]) ??
    readNestedBoolean(root, ['isPorted', 'is_ported', 'ported', 'mnp']);

  const originalOperatorRaw = readNestedString(primary, [
    'originalOperator',
    'original_operator',
    'oldOperator',
    'old_operator',
    'previousOperator',
    'previous_operator',
    'donorOperator',
    'donor_operator',
  ]);

  const originalCircleRaw = readNestedString(primary, [
    'originalCircle',
    'original_circle',
    'oldCircle',
    'old_circle',
    'previousCircle',
    'previous_circle',
  ]);

  const numberType = readNestedString(primary, [
    'numberType',
    'number_type',
    'line_type',
    'lineType',
    'type',
    'serviceType',
  ]);

  const canonicalOp = normalizeOperatorName(rawOperator);
  const canonicalCircle = normalizeCircleName(rawCircle);
  const isPorted = Boolean(portedFlag || originalOperatorRaw || originalCircleRaw);

  return {
    mode: 'live',
    normalizedPhone: params.parsedPhone.e164,
    nationalNumber: params.parsedPhone.nationalNumber,
    countryCode:
      readNestedString(primary, ['country_code', 'countryCode']) ||
      params.parsedPhone.countryCode,
    operatorCode: canonicalOp.code,
    operatorName: canonicalOp.name,
    shortCode: canonicalOp.shortCode,
    accentColor: canonicalOp.accentColor,
    circle: canonicalCircle,
    isPorted,
    originalOperator: originalOperatorRaw
      ? normalizeOperatorName(originalOperatorRaw).name
      : undefined,
    originalCircle: originalCircleRaw
      ? normalizeCircleName(originalCircleRaw)
      : undefined,
    numberType: numberType || undefined,
    providerSource: params.providerSource,
    fetchedAt: new Date().toISOString(),
    cached: false,
  };
}

export function mnpResultToOperatorInfo(mnp: MnpLookupResult): OperatorInfo {
  return {
    name: mnp.operatorName,
    circle: mnp.circle,
    shortCode: mnp.shortCode,
    accentColor: mnp.accentColor,
  };
}
