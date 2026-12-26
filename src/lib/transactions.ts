import type {
  PublicTransactionTableName,
  ReceiptStatus,
  TableTransactionRecord,
  TransactionHistoryResponse,
  TransactionTableName,
  WalletActionType,
} from '../types/wallet';

export function resolveTransactionTable(
  type: WalletActionType
): PublicTransactionTableName {
  if (type === 'recharge') return 'mobile_recharges';
  if (type === 'bill') return 'bill_payments';
  return 'wallet_transactions';
}

export async function fetchTransactionHistory(
  token: string,
  table?: TransactionTableName,
  limit = 100
): Promise<TransactionHistoryResponse> {
  const qs = new URLSearchParams({ limit: String(limit) });
  if (table) qs.set('table', table);
  const res = await fetch(`/api/transactions/history?${qs.toString()}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = (await res.json()) as TransactionHistoryResponse & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || 'Unable to load transaction history.');
  }
  return data;
}

export async function fetchTransactionTable(
  token: string,
  table: TransactionTableName,
  limit = 100
): Promise<{ table: TransactionTableName; transactions: TableTransactionRecord[] }> {
  const qs = new URLSearchParams({ limit: String(limit) });
  const res = await fetch(`/api/transactions/${table}?${qs.toString()}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = (await res.json()) as {
    table: TransactionTableName;
    transactions: TableTransactionRecord[];
    error?: string;
  };
  if (!res.ok) {
    throw new Error(data.error || `Unable to load ${table}.`);
  }
  return data;
}

export async function recordTransactionInTable(
  token: string,
  table: TransactionTableName,
  payload: {
    referenceId: string;
    type: WalletActionType | 'rental';
    title: string;
    counterparty: string;
    subtitle: string;
    amount: number;
    direction: 'credit' | 'debit' | 'info';
    status: ReceiptStatus;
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
  }
): Promise<TableTransactionRecord | null> {
  const res = await fetch(`/api/transactions/${table}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });
  if (!res.ok) return null;
  const data = (await res.json()) as { transaction?: TableTransactionRecord };
  return data.transaction || null;
}

export interface ProcessRechargePayload {
  referenceId: string;
  mobileNumber: string;
  operator: string;
  circle: string;
  planLabel: string;
  amount: number;
  walletBalance: number;
  walletDebited?: boolean;
  simulateTechnicalError?: boolean;
}

export interface ProcessRechargeResult {
  status: 'Success' | 'Pending' | 'Failed';
  message: string;
  reevaluationWindowMs: number;
  transaction: TableTransactionRecord;
  reason?: string;
}

export async function processMobileRecharge(
  token: string,
  payload: ProcessRechargePayload
): Promise<ProcessRechargeResult> {
  const res = await fetch('/api/recharge/process', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });
  const data = (await res.json()) as ProcessRechargeResult & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || 'Failed to process mobile recharge.');
  }
  return data;
}

export interface ReevaluateRechargesResult {
  evaluatedAtMs: number;
  reevaluationWindowMs: number;
  transitioned: TableTransactionRecord[];
  stillPending: Array<TableTransactionRecord & { remainingMs: number }>;
}

export async function reevaluatePendingRecharges(
  token: string,
  pendingRecharges?: Array<{
    referenceId: string;
    mobileNumber?: string;
    operator?: string;
    circle?: string;
    planLabel?: string;
    amount: number;
    createdAtMs: number;
    reevaluateAtMs?: number;
    technicalErrorCode?: string;
  }>
): Promise<ReevaluateRechargesResult> {
  const res = await fetch('/api/recharge/reevaluate', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ pendingRecharges }),
  });
  const data = (await res.json()) as ReevaluateRechargesResult & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || 'Failed to re-evaluate pending recharges.');
  }
  return data;
}

export async function fetchRechargeStatus(
  token: string,
  referenceId: string
): Promise<{
  transaction: TableTransactionRecord;
  reevaluationWindowMs: number;
  remainingMs: number;
}> {
  const res = await fetch(`/api/recharge/status/${encodeURIComponent(referenceId)}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = (await res.json()) as {
    transaction: TableTransactionRecord;
    reevaluationWindowMs: number;
    remainingMs: number;
    error?: string;
  };
  if (!res.ok) {
    throw new Error(data.error || 'Unable to check recharge status.');
  }
  return data;
}

export const TABLE_DISPLAY_LABELS: Record<TransactionTableName, string> = {
  wallet_transactions: 'Wallet',
  mobile_recharges: 'Recharge',
  bill_payments: 'Bill',
  rental_transactions: 'Rental',
};
