import type {
  BbpsBiller,
  BillerCoverageScope,
  UtilityCategoryId,
} from '../types/wallet.ts';

const CATEGORY_MAP: Record<string, UtilityCategoryId> = {
  electricity: 'electricity',
  power: 'electricity',
  'electricity postpaid': 'electricity',
  water: 'water',
  'water supply': 'water',
  'municipal water': 'water',
  gas: 'gas',
  'piped gas': 'gas',
  png: 'gas',
  'lpg gas': 'gas',
  lpg: 'gas',
  broadband: 'broadband',
  'broadband postpaid': 'broadband',
  internet: 'broadband',
  dth: 'dth',
  cable: 'dth',
  postpaid: 'postpaid',
  'mobile postpaid': 'postpaid',
  telecom: 'postpaid',
};

const UPSTREAM_CATEGORY_LABELS: Record<UtilityCategoryId, string> = {
  electricity: 'Electricity',
  water: 'Water',
  gas: 'Gas',
  broadband: 'Broadband Postpaid',
  dth: 'DTH',
  postpaid: 'Mobile Postpaid',
};

/**
 * State-level serving DISCOM / utility board hints used solely to recognize
 * and rank real-time billers returned by the live Bharat Connect (BBPS) registry
 * when a provider's registry record omits granular city/district tags.
 */
const STATE_DISCOM_KEYWORDS: Record<string, string[]> = {
  maharashtra: ['msedcl', 'mahavitaran', 'adani', 'best', 'tata power', 'torrent', 'bmc', 'pmc', 'mahanagar gas', 'mgl'],
  delhi: ['bses', 'rajdhani', 'yamuna', 'tpddl', 'tata power ddl', 'ndmc', 'delhi jal', 'djb', 'igl', 'indraprastha'],
  karnataka: ['bescom', 'hescom', 'mescom', 'gescom', 'cescom', 'chamundeshwari', 'bwssb', 'gail gas'],
  telangana: ['tgspdcl', 'tsspdcl', 'tgnpdcl', 'tsnpdcl', 'hmwssb', 'bhagyanagar gas'],
  'tamil nadu': ['tangedco', 'tneb', 'cmwssb', 'chennai metro water', 'sun direct'],
  'west bengal': ['cesc', 'wbsedcl', 'kmc', 'bengal gas'],
  'uttar pradesh': ['uppcl', 'pvvnl', 'mvvnl', 'dvvnl', 'puvvnl', 'keco', 'kesco', 'npcl', 'torrent power agra', 'jal sansthan', 'igl', 'green gas'],
  haryana: ['dhbvn', 'uhbvn', 'hvpnl', 'hsvp', 'igl', 'haryana city gas'],
  gujarat: ['ugvcl', 'mgvcl', 'dgvcl', 'pgvcl', 'torrent', 'gujarat gas', 'adani total gas', 'sabarmati gas', 'amc', 'smc'],
  rajasthan: ['jvvnl', 'avvnl', 'jdvvnl', 'phed', 'rajasthan gas', 'torrent'],
  kerala: ['kseb', 'kerala water', 'kwa'],
  'madhya pradesh': ['mpmk', 'mppk', 'mpez', 'mpwz', 'mpcz', 'avantika gas'],
  punjab: ['pspcl', 'punjab water'],
  bihar: ['nbpdcl', 'sbpdcl'],
  odisha: ['tpcodl', 'tpwodl', 'tpnodl', 'tpsodl', 'watco'],
  assam: ['apdcl', 'assam gas'],
  jharkhand: ['jbvnl', 'tata steel uisl', 'jusco'],
  chhattisgarh: ['cspdcl'],
  uttarakhand: ['upcl', 'uttarakhand jal'],
  'himachal pradesh': ['hpsebl'],
  'andhra pradesh': ['apspdcl', 'apepdcl', 'apcpdcl'],
  goa: ['goa electricity', 'ged'],
  chandigarh: ['chandigarh electricity', 'ced'],
};

const KNOWN_INDIAN_STATES = Object.keys(STATE_DISCOM_KEYWORDS);

export function toUpstreamCategoryName(category: UtilityCategoryId): string {
  return UPSTREAM_CATEGORY_LABELS[category];
}

export function normalizeCategory(
  raw: unknown,
  fallback?: UtilityCategoryId | null
): UtilityCategoryId | null {
  if (typeof raw === 'string') {
    const key = raw.trim().toLowerCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ');
    if (CATEGORY_MAP[key]) return CATEGORY_MAP[key];
    for (const [alias, cat] of Object.entries(CATEGORY_MAP)) {
      if (key.includes(alias)) return cat;
    }
  }
  return fallback ?? null;
}

function asStringArray(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value
      .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
      .map((v) => v.trim().slice(0, 80));
  }
  if (typeof value === 'string' && value.trim()) {
    return value
      .split(/[,;|]/)
      .map((s) => s.trim().slice(0, 80))
      .filter(Boolean);
  }
  return [];
}

function inferScopeAndRegions(raw: Record<string, unknown>, name: string): {
  coverageScope: BillerCoverageScope;
  coverage: string;
  region: string;
  cities: string[];
  states: string[];
} {
  const rawCoverage = String(
    raw.billerCoverage || raw.coverage || raw.scope || raw.region || ''
  ).trim();
  const covLower = rawCoverage.toLowerCase();
  const nameLower = name.toLowerCase();

  const cities = asStringArray(raw.cities || raw.serviceCities || raw.city);
  const states = asStringArray(raw.states || raw.serviceStates || raw.state);

  // Detect state names inside coverage or biller name if upstream omitted structured arrays
  if (states.length === 0) {
    for (const st of KNOWN_INDIAN_STATES) {
      if (covLower.includes(st) || nameLower.includes(st)) {
        states.push(st.replace(/\b\w/g, (c) => c.toUpperCase()));
      }
    }
  }

  // Match known DISCOM keywords against the live biller name to enrich state association
  if (states.length === 0) {
    for (const [st, keywords] of Object.entries(STATE_DISCOM_KEYWORDS)) {
      if (keywords.some((kw) => nameLower.includes(kw))) {
        states.push(st.replace(/\b\w/g, (c) => c.toUpperCase()));
      }
    }
  }

  let coverageScope: BillerCoverageScope = 'national';
  const rawScope = String(raw.coverageScope || '').toLowerCase();
  if (rawScope === 'city' || rawScope === 'state' || rawScope === 'regional' || rawScope === 'national') {
    coverageScope = rawScope;
  } else if (
    covLower === 'ind' ||
    covLower === 'india' ||
    covLower === 'pan india' ||
    covLower === 'national' ||
    covLower === 'all india'
  ) {
    coverageScope = 'national';
  } else if (cities.length > 0 && cities.length <= 4) {
    coverageScope = 'city';
  } else if (states.length === 1 || covLower.includes('state')) {
    coverageScope = 'state';
  } else if (states.length > 1 || cities.length > 4) {
    coverageScope = 'regional';
  }

  const coverage =
    rawCoverage ||
    (coverageScope === 'national'
      ? 'Pan India'
      : cities.length > 0
        ? cities.slice(0, 3).join(', ')
        : states.slice(0, 2).join(', ') || 'Regional');

  const region =
    String(raw.region || '').trim() ||
    (cities[0] || states[0] || (coverageScope === 'national' ? 'Pan India' : 'India'));

  return {
    coverageScope,
    coverage: coverage.slice(0, 120),
    region: region.slice(0, 80),
    cities,
    states,
  };
}

function extractCustomerParamMeta(raw: Record<string, unknown>): {
  idLabel: string;
  idPlaceholder: string;
  idPattern: string;
  idHint: string;
  sampleId: string;
} {
  const params = Array.isArray(raw.customerParams)
    ? (raw.customerParams as Array<Record<string, unknown>>)
    : Array.isArray(raw.billerInputParams)
      ? (raw.billerInputParams as Array<Record<string, unknown>>)
      : [];
  const first = params[0] || {};

  const idLabel = String(
    first.paramName || first.name || raw.idLabel || 'Consumer Number'
  )
    .trim()
    .slice(0, 60);
  const rawPattern = String(first.regEx || first.regex || raw.idPattern || '').trim();
  const minLen = Number(first.minLength || 0);
  const maxLen = Number(first.maxLength || 0);

  const idPattern = rawPattern
    ? rawPattern.slice(0, 140)
    : minLen > 0 && maxLen >= minLen && maxLen <= 40
      ? `^[A-Za-z0-9\\-/]{${minLen},${maxLen}}$`
      : '^[A-Za-z0-9\\-/]{4,32}$';

  const idHint = String(
    raw.idHint ||
      (minLen > 0 && maxLen >= minLen
        ? `${minLen}–${maxLen} characters`
        : 'Enter your registered account or consumer ID')
  )
    .trim()
    .slice(0, 80);

  return {
    idLabel,
    idPlaceholder: String(raw.idPlaceholder || `Enter ${idLabel.toLowerCase()}`)
      .trim()
      .slice(0, 80),
    idPattern,
    idHint,
    sampleId: String(raw.sampleId || '').trim().slice(0, 40),
  };
}

export function extractRegistryItems(payload: unknown): Record<string, unknown>[] {
  if (Array.isArray(payload)) {
    return payload.filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'));
  }
  if (!payload || typeof payload !== 'object') return [];
  const obj = payload as Record<string, unknown>;
  const candidates = [
    obj.billers,
    obj.data,
    obj.records,
    obj.result,
    obj.items,
    obj.data && typeof obj.data === 'object' ? (obj.data as Record<string, unknown>).billers : undefined,
    obj.result && typeof obj.result === 'object' ? (obj.result as Record<string, unknown>).billers : undefined,
  ];
  for (const list of candidates) {
    if (Array.isArray(list)) {
      return list.filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'));
    }
  }
  return [];
}

export function normalizeRegistryBiller(
  raw: Record<string, unknown>,
  fallbackCategory?: UtilityCategoryId | null
): BbpsBiller | null {
  const bbpsBillerId = String(
    raw.bbpsBillerId || raw.billerId || raw.id || ''
  )
    .trim()
    .slice(0, 64);
  const name = String(raw.billerName || raw.name || '')
    .trim()
    .slice(0, 120);
  if (!bbpsBillerId || !name) return null;

  const category = normalizeCategory(raw.billerCategory || raw.category, fallbackCategory);
  if (!category) return null;

  const { coverageScope, coverage, region, cities, states } = inferScopeAndRegions(raw, name);
  const paramMeta = extractCustomerParamMeta(raw);

  const fetchReq = String(raw.fetchRequirement || raw.billerFetchRequirement || '').toUpperCase();
  const supportsBillFetch =
    typeof raw.supportsBillFetch === 'boolean'
      ? raw.supportsBillFetch
      : fetchReq
        ? fetchReq !== 'NOT_SUPPORTED' && fetchReq !== 'DISABLED'
        : true;

  return {
    id: String(raw.id || bbpsBillerId).trim().slice(0, 64),
    bbpsBillerId,
    category,
    name,
    region,
    coverage,
    coverageScope,
    cities,
    states,
    idLabel: paramMeta.idLabel,
    idPlaceholder: paramMeta.idPlaceholder,
    idPattern: paramMeta.idPattern,
    idHint: paramMeta.idHint,
    sampleId: paramMeta.sampleId,
    defaultAmount: 0,
    dueDaysFromNow: 0,
    supportsBillFetch,
  };
}

/**
 * Checks whether a live Bharat Connect biller name likely represents a DISCOM
 * or utility board serving the user's state.
 */
export function getDiscomKeywordsForState(state?: string): string[] {
  const norm = (state || '').trim().toLowerCase();
  if (!norm) return [];
  if (STATE_DISCOM_KEYWORDS[norm]) return STATE_DISCOM_KEYWORDS[norm];
  for (const [key, list] of Object.entries(STATE_DISCOM_KEYWORDS)) {
    if (norm.includes(key) || key.includes(norm)) return list;
  }
  return [];
}

/**
 * Safely validates consumer IDs against upstream regex patterns while preventing
 * catastrophic backtracking from untrusted pattern strings.
 */
export function validateConsumerIdSafe(consumerId: string, pattern?: string): boolean {
  const trimmed = consumerId.trim();
  if (trimmed.length < 3 || trimmed.length > 40) return false;
  if (!/^[A-Za-z0-9\-_/. ]+$/.test(trimmed)) return false;

  if (pattern && pattern.length <= 100 && !/(\+|\*|\{[^}]*,[^}]*\})\s*\)?\s*(\+|\*|\{)/.test(pattern)) {
    try {
      const re = new RegExp(pattern);
      return re.test(trimmed);
    } catch {
      return true;
    }
  }
  return true;
}
