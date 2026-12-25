import { auth } from './firebase';
import type { MnpLookupResult } from './mnpNormalizer';

export interface MnpServiceConfig {
  service: 'mnp';
  liveConfigured: boolean;
  provider: string;
  requiredSecrets: string[];
}

export class MnpApiError extends Error {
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
    this.name = 'MnpApiError';
    this.status = status;
    this.code = code;
    this.requiredSecrets = requiredSecrets;
  }
}

async function getBearerToken(): Promise<string> {
  const user = auth.currentUser;
  if (!user) {
    throw new MnpApiError('Please sign in to look up live MNP operator data.', 401);
  }
  return user.getIdToken();
}

export async function fetchMnpConfig(): Promise<MnpServiceConfig> {
  const res = await fetch('/api/recharge/mnp/config', {
    method: 'GET',
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) {
    throw new MnpApiError('Unable to check live MNP service status.', res.status);
  }
  return (await res.json()) as MnpServiceConfig;
}

export async function lookupMnpNumber(params: {
  phone: string;
  forceRefresh?: boolean;
  signal?: AbortSignal;
}): Promise<MnpLookupResult> {
  const token = await getBearerToken();

  const res = await fetch('/api/recharge/mnp/lookup', {
    method: 'POST',
    signal: params.signal,
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      phone: params.phone,
      forceRefresh: Boolean(params.forceRefresh),
    }),
  });

  const data = (await res.json().catch(() => ({}))) as Partial<MnpLookupResult> & {
    error?: string;
    code?: string;
    requiredSecrets?: string[];
  };

  if (!res.ok) {
    throw new MnpApiError(
      data.error || 'Could not resolve live operator and circle via MNP.',
      res.status,
      data.code,
      data.requiredSecrets
    );
  }

  return data as MnpLookupResult;
}
