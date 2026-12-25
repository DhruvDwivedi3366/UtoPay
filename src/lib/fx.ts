import type { CurrencyCode } from '../types/wallet';

export interface LiveExchangeRates {
  base: CurrencyCode;
  rates: Record<CurrencyCode, number>;
  provider: string;
  updatedAt: string;
  cached?: boolean;
}

export async function fetchLiveExchangeRates(
  base: CurrencyCode = 'INR',
  fresh = false
): Promise<LiveExchangeRates> {
  const params = new URLSearchParams({ base });
  if (fresh) params.set('fresh', '1');

  const res = await fetch(`/api/fx/rates?${params.toString()}`, {
    method: 'GET',
    headers: { Accept: 'application/json' },
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(
      (err as { error?: string }).error || 'Could not fetch live exchange rates.'
    );
  }

  return res.json() as Promise<LiveExchangeRates>;
}

export function convertFromBaseCurrency(
  baseAmount: number,
  targetCurrency: CurrencyCode,
  rates: Partial<Record<CurrencyCode, number>>
): number | null {
  if (!Number.isFinite(baseAmount)) return 0;
  if (targetCurrency === 'INR') {
    return Math.round(baseAmount * 100) / 100;
  }
  const rate = rates[targetCurrency];
  if (typeof rate !== 'number' || !Number.isFinite(rate) || rate <= 0) {
    return null;
  }
  return Math.round(baseAmount * rate * 100) / 100;
}
