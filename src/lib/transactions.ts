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

export const TABLE_DISPLAY_LABELS: Record<TransactionTableName, string> = {
  wallet_transactions: 'Wallet',
  mobile_recharges: 'Recharge',
  bill_payments: 'Bill',
  rental_transactions: 'Rental',
};
