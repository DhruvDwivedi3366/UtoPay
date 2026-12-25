import { getDiscomKeywordsForState } from './bharatConnectRegistry.ts';
import type {
  BbpsBiller,
  BillerMatchTier,
  RankedBbpsBiller,
  UtilityCategoryId,
} from '../types/wallet.ts';

const CITY_ALIASES: Record<string, string> = {
  bangalore: 'bengaluru',
  bombay: 'mumbai',
  calcutta: 'kolkata',
  madras: 'chennai',
  gurgaon: 'gurugram',
  delhi: 'new delhi',
  'delhi nct': 'new delhi',
  'delhi ncr': 'new delhi',
  'nct of delhi': 'new delhi',
  poona: 'pune',
  mysore: 'mysuru',
  trivandrum: 'thiruvananthapuram',
  cochin: 'kochi',
  baroda: 'vadodara',
  vizag: 'visakhapatnam',
  banaras: 'varanasi',
  benares: 'varanasi',
  panjim: 'goa (panaji)',
  panaji: 'goa (panaji)',
  goa: 'goa (panaji)',
  'greater mumbai': 'mumbai',
};

const STATE_ALIASES: Record<string, string> = {
  'nct of delhi': 'delhi',
  'national capital territory of delhi': 'delhi',
  'delhi nct': 'delhi',
  'delhi ncr': 'delhi',
  orissa: 'odisha',
  uttaranchal: 'uttarakhand',
  pondicherry: 'puducherry',
  'j&k': 'jammu and kashmir',
};

function normCity(value?: string): string {
  const clean = (value || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
  return CITY_ALIASES[clean] || clean;
}

function normState(value?: string): string {
  const clean = (value || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
  return STATE_ALIASES[clean] || clean;
}

function scoreBillerForLocation(
  biller: BbpsBiller,
  cityNorm: string,
  stateNorm: string
): { tier: BillerMatchTier; score: number; label: string } {
  const billerCities = (biller.cities || []).map(normCity);
  const billerStates = (biller.states || []).map(normState);
  const hay = `${biller.name} ${biller.region} ${biller.coverage}`.toLowerCase();
  const scope = biller.coverageScope || 'national';

  const matchesCity = Boolean(
    cityNorm &&
      (billerCities.some((c) => c === cityNorm || c.includes(cityNorm) || cityNorm.includes(c)) ||
        hay.includes(cityNorm))
  );
  const discomKeywords = getDiscomKeywordsForState(stateNorm);
  const matchesDiscom = Boolean(
    discomKeywords.length > 0 && discomKeywords.some((kw) => hay.includes(kw))
  );
  const matchesState = Boolean(
    stateNorm &&
      (billerStates.some((s) => s === stateNorm || s.includes(stateNorm) || stateNorm.includes(s)) ||
        hay.includes(stateNorm) ||
        matchesDiscom)
  );

  if (scope === 'national') {
    return { tier: 'national', score: 48, label: 'National' };
  }

  if (matchesCity && scope === 'city') {
    return { tier: 'local_city', score: 100, label: 'Local City' };
  }

  if (matchesCity && scope === 'regional') {
    return { tier: 'local_city', score: 92, label: 'Local Regional' };
  }

  if (matchesCity && scope === 'state') {
    return { tier: 'state', score: 86, label: 'Serving Your City' };
  }

  if (matchesState && scope === 'state') {
    return { tier: 'state', score: 80, label: 'State Utility' };
  }

  if (matchesState && scope === 'regional') {
    return { tier: 'regional', score: 70, label: 'Regional' };
  }

  if (matchesState && scope === 'city') {
    return { tier: 'regional', score: 62, label: 'Same State' };
  }

  return { tier: 'other_region', score: 15, label: 'Other Region' };
}

function matchesSearchQuery(biller: BbpsBiller, qNorm: string): boolean {
  if (!qNorm) return true;
  const hay = [
    biller.name,
    biller.region,
    biller.coverage,
    biller.bbpsBillerId,
    biller.category,
    ...(biller.cities || []),
    ...(biller.states || []),
  ]
    .join(' ')
    .toLowerCase();
  return hay.includes(qNorm);
}

export interface RankBillersInput {
  catalog: BbpsBiller[];
  category?: UtilityCategoryId | null;
  city?: string;
  state?: string;
  query?: string;
  includeOther?: boolean;
}

export interface RankBillersResult {
  billers: RankedBbpsBiller[];
  localCount: number;
  nationalCount: number;
  otherCount: number;
  fallbackApplied: boolean;
  fallbackReason?: string;
}

export function filterAndRankBbpsBillers(input: RankBillersInput): RankBillersResult {
  const cityNorm = normCity(input.city);
  const stateNorm = normState(input.state);
  const qNorm = (input.query || '').trim().toLowerCase();
  const hasLocation = Boolean(cityNorm || stateNorm);

  // 1. Scope by category if provided
  const categoryPool = input.category
    ? input.catalog.filter((b) => b.category === input.category)
    : input.catalog;

  // 2. Score and sort deterministically (highest location relevance first, then alphabetical)
  const scoredAll: RankedBbpsBiller[] = categoryPool
    .map((biller) => {
      const { tier, score, label } = hasLocation
        ? scoreBillerForLocation(biller, cityNorm, stateNorm)
        : biller.coverageScope === 'national'
          ? { tier: 'national' as const, score: 50, label: 'National' }
          : { tier: 'regional' as const, score: 65, label: 'Regional' };
      return {
        ...biller,
        matchTier: tier,
        matchScore: score,
        matchLabel: label,
      };
    })
    .sort((a, b) => {
      if (b.matchScore !== a.matchScore) return b.matchScore - a.matchScore;
      return a.name.localeCompare(b.name);
    });

  const localCount = scoredAll.filter(
    (b) => b.matchTier === 'local_city' || b.matchTier === 'state' || b.matchTier === 'regional'
  ).length;
  const nationalCount = scoredAll.filter((b) => b.matchTier === 'national').length;
  const otherCount = scoredAll.filter((b) => b.matchTier === 'other_region').length;

  // 3. Apply search query across full pool first so regional billers from other cities remain findable
  if (qNorm) {
    const queryMatches = scoredAll.filter((b) => matchesSearchQuery(b, qNorm));
    if (queryMatches.length > 0) {
      return {
        billers: queryMatches,
        localCount,
        nationalCount,
        otherCount,
        fallbackApplied: false,
      };
    }

    // Never-empty fallback when a search yields zero matches: return top local + national options
    const fallbackList = scoredAll.filter((b) => b.matchTier !== 'other_region');
    const chosen = fallbackList.length > 0 ? fallbackList : scoredAll;
    const locLabel = input.city?.trim() || input.state?.trim() || 'your area';
    return {
      billers: chosen.slice(0, 6),
      localCount,
      nationalCount,
      otherCount,
      fallbackApplied: true,
      fallbackReason: `No exact match for "${input.query?.trim()}" — showing top providers near ${locLabel}.`,
    };
  }

  // 4. Without search: prioritize local/state/regional + national; include other regions when requested or sparse
  const relevant = scoredAll.filter((b) => b.matchTier !== 'other_region');
  if (input.includeOther) {
    return {
      billers: scoredAll,
      localCount,
      nationalCount,
      otherCount,
      fallbackApplied: false,
    };
  }

  if (relevant.length === 0) {
    // Guaranteed non-empty category fallback
    return {
      billers: scoredAll,
      localCount,
      nationalCount,
      otherCount,
      fallbackApplied: true,
      fallbackReason: `Showing available providers across India for ${input.city || 'your area'}.`,
    };
  }

  return {
    billers: relevant,
    localCount,
    nationalCount,
    otherCount,
    fallbackApplied: false,
  };
}
