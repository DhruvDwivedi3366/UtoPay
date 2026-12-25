import { auth } from './firebase';
import type {
  BbpsFetchedBill,
  BbpsResolutionLevel,
  BbpsServiceMode,
  RankedBbpsBiller,
  UtilityCategoryId,
} from '../types/wallet';

export interface BbpsConfig {
  service: string;
  liveConfigured: boolean;
  registryConfigured: boolean;
  liveRequired: boolean;
  mode: BbpsServiceMode;
  categories: UtilityCategoryId[];
  requiredSecrets: string[];
}

export interface BbpsPayBillResponse {
  status: 'Completed' | 'Pending' | 'Failed';
  mode: 'live';
  bbpsRefId: string;
  fetchRefId: string;
  approvalRef: string;
  billerName: string;
  bbpsBillerId: string;
  consumerId: string;
  billNumber: string;
  dueDate: string;
  amount: number;
  message: string;
  processedAt: string;
}

export class BbpsApiError extends Error {
  status: number;
  code?: string;
  requiredSecrets?: string[];

  constructor(
    message: string,
    status: number,
    code?: string,
    requiredSecrets?: string[]
  ) {
    super(message);
    this.name = 'BbpsApiError';
    this.status = status;
    this.code = code;
    this.requiredSecrets = requiredSecrets;
  }
}

async function getBearerToken(): Promise<string> {
  const user = auth.currentUser;
  if (!user) {
    throw new BbpsApiError('Please sign in to access Bharat Connect bill payments.', 401);
  }
  return user.getIdToken();
}

export async function fetchBbpsConfig(): Promise<BbpsConfig> {
  const res = await fetch('/api/bbps/config');
  if (!res.ok) {
    throw new BbpsApiError('Unable to check Bharat Connect availability.', res.status);
  }
  return (await res.json()) as BbpsConfig;
}

export interface BbpsBillersResponse {
  mode: BbpsServiceMode;
  liveRequired: boolean;
  resolutionLevel: BbpsResolutionLevel;
  registrySource: 'bharat_connect_live';
  billers: RankedBbpsBiller[];
  localCount: number;
  nationalCount: number;
  otherCount: number;
  fallbackApplied: boolean;
  fallbackReason?: string;
}

export async function fetchBbpsBillers(params: {
  category?: UtilityCategoryId | null;
  query?: string;
  city?: string;
  state?: string;
  lat?: number;
  lng?: number;
  includeOther?: boolean;
}): Promise<BbpsBillersResponse> {
  const token = await getBearerToken();
  const search = new URLSearchParams();
  if (params.category) search.set('category', params.category);
  if (params.query?.trim()) search.set('q', params.query.trim());
  if (params.city?.trim()) search.set('city', params.city.trim());
  if (params.state?.trim()) search.set('state', params.state.trim());
  if (typeof params.lat === 'number' && Number.isFinite(params.lat)) {
    search.set('lat', String(params.lat));
  }
  if (typeof params.lng === 'number' && Number.isFinite(params.lng)) {
    search.set('lng', String(params.lng));
  }
  if (params.includeOther) search.set('includeOther', 'true');

  const url = search.toString()
    ? `/api/bbps/billers?${search.toString()}`
    : '/api/bbps/billers';

  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
  });

  const data = (await res.json()) as BbpsBillersResponse & {
    error?: string;
    code?: string;
    requiredSecrets?: string[];
  };
  if (!res.ok) {
    throw new BbpsApiError(
      data.error || 'Could not query the live Bharat Connect biller registry.',
      res.status,
      data.code,
      data.requiredSecrets
    );
  }
  return data;
}

export async function fetchBbpsBill(params: {
  billerId: string;
  consumerId: string;
}): Promise<BbpsFetchedBill> {
  const token = await getBearerToken();
  const res = await fetch('/api/bbps/fetch-bill', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(params),
  });

  const data = (await res.json()) as BbpsFetchedBill & {
    error?: string;
    code?: string;
    requiredSecrets?: string[];
  };
  if (!res.ok) {
    throw new BbpsApiError(
      data.error || 'Could not fetch live bill details from Bharat Connect.',
      res.status,
      data.code,
      data.requiredSecrets
    );
  }
  return data;
}

export async function payBbpsBill(params: {
  fetchToken: string;
}): Promise<BbpsPayBillResponse> {
  const token = await getBearerToken();
  const res = await fetch('/api/bbps/pay-bill', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(params),
  });

  const data = (await res.json()) as BbpsPayBillResponse & {
    error?: string;
    code?: string;
    requiredSecrets?: string[];
  };
  if (!res.ok) {
    throw new BbpsApiError(
      data.error || 'Bharat Connect bill payment failed.',
      res.status,
      data.code,
      data.requiredSecrets
    );
  }
  return data;
}
