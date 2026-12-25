import type { PromoStatus, UserRole } from '../types/wallet';

export interface PromoPendingDeduction {
  promoId: string;
  bonusAmount: number;
  reason: 'expired' | 'transaction_processed';
}

export interface PromoCheckResponse {
  checkedAtMs: number;
  status: 'none' | 'active' | 'pending_deduction' | 'deducted';
  promoId: string;
  bonusAmount: number;
  expiresAtMs: number;
  expiryDurationMs: number;
  checkIntervalMs: number;
  pendingDeduction: PromoPendingDeduction | null;
}

export interface PromoGrantResponse {
  promoId: string;
  bonusAmount: number;
  grantedAtMs: number;
  expiresAtMs: number;
  expiryDurationMs: number;
  checkIntervalMs: number;
  source: 'welcome' | 'topup';
}

export async function syncPromoWalletState(
  token: string,
  payload: {
    role: UserRole;
    balance: number;
    promoBalance: number;
    promoId?: string;
    promoStatus?: PromoStatus;
    promoExpiresAtMs?: number;
  }
): Promise<PromoCheckResponse> {
  const res = await fetch('/api/wallet/promo/sync', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    throw new Error('Failed to sync promotional wallet state');
  }
  return res.json() as Promise<PromoCheckResponse>;
}

export async function grantEndUserPromo(
  token: string,
  payload: {
    source: 'welcome' | 'topup';
    balance: number;
    currentPromoBalance?: number;
    currentPromoStatus?: PromoStatus;
  }
): Promise<PromoGrantResponse> {
  const res = await fetch('/api/wallet/promo/grant', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error((err as { error?: string }).error || 'Could not grant promotional credit');
  }
  return res.json() as Promise<PromoGrantResponse>;
}

export async function checkPromoWallet(
  token: string,
  payload: {
    role: UserRole;
    balance: number;
    promoBalance: number;
    promoId?: string;
    promoStatus?: PromoStatus;
    promoExpiresAtMs?: number;
  }
): Promise<PromoCheckResponse> {
  const res = await fetch('/api/wallet/promo/check', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    throw new Error('Promotional wallet check failed');
  }
  return res.json() as Promise<PromoCheckResponse>;
}

export async function notifyPromoTransactionProcessed(
  token: string,
  payload: {
    referenceId: string;
    promoBalance: number;
    promoId?: string;
    balanceAfterTx: number;
  }
): Promise<{
  shouldDeduct: boolean;
  promoId?: string;
  bonusAmount?: number;
  reason?: 'transaction_processed';
}> {
  const res = await fetch('/api/wallet/promo/transaction-processed', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    return { shouldDeduct: false };
  }
  return res.json() as Promise<{
    shouldDeduct: boolean;
    promoId?: string;
    bonusAmount?: number;
    reason?: 'transaction_processed';
  }>;
}

export async function ackPromoDeduction(
  token: string,
  payload: {
    promoId: string;
    deductedAmount: number;
    newNetBalance: number;
    reason: 'expired' | 'transaction_processed';
  }
): Promise<void> {
  await fetch('/api/wallet/promo/ack-deduction', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });
}
