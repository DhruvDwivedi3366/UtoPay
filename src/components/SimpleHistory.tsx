import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowDownLeft,
  ArrowUpRight,
  Building2,
  Clock,
  Gift,
  GraduationCap,
  Loader2,
  Plane,
  QrCode,
  ReceiptText,
  RotateCcw,
  Send,
  Smartphone,
  Users,
  Zap,
} from 'lucide-react';
import {
  TABLE_DISPLAY_LABELS,
  fetchTransactionHistory,
  resolveTransactionTable,
} from '../lib/transactions';
import type {
  CurrencyConfig,
  ReceiptRecord,
  TableTransactionRecord,
  TransactionTableName,
  UserRole,
  WalletActionType,
} from '../types/wallet';
import { formatMoney, formatRelativeDate } from '../utils/format';
import { SheetContainer } from './SheetContainer';

interface SimpleHistoryProps {
  isOpen: boolean;
  onClose: () => void;
  receipts: ReceiptRecord[];
  currency: CurrencyConfig;
  activeRole: UserRole;
  authToken: string | null;
  onSelectReceipt: (receipt: ReceiptRecord) => void;
}

type HistoryTab = 'all' | TransactionTableName;

const ICON_MAP: Record<WalletActionType, { icon: typeof Zap; className: string }> = {
  topup: {
    icon: ArrowDownLeft,
    className:
      'bg-emerald-50 text-[#10B981] dark:bg-emerald-500/15 dark:text-emerald-300 special:bg-emerald-100/75',
  },
  transfer_in: {
    icon: ArrowDownLeft,
    className:
      'bg-emerald-50 text-[#10B981] dark:bg-emerald-500/15 dark:text-emerald-300 special:bg-emerald-100/75',
  },
  transfer_out: {
    icon: ArrowUpRight,
    className:
      'bg-indigo-50 text-[#4F46E5] dark:bg-indigo-500/15 dark:text-indigo-300 special:bg-indigo-100/75',
  },
  recharge: {
    icon: Smartphone,
    className:
      'bg-indigo-50 text-[#4F46E5] dark:bg-indigo-500/15 dark:text-indigo-300 special:bg-indigo-100/75',
  },
  bill: {
    icon: Zap,
    className:
      'bg-amber-50 text-amber-600 dark:bg-amber-500/15 dark:text-amber-300 special:bg-amber-100/75',
  },
  qr: {
    icon: QrCode,
    className:
      'bg-slate-100 text-slate-800 dark:bg-white/10 dark:text-slate-200 special:bg-white/70 special:text-slate-800',
  },
  travel: {
    icon: Plane,
    className:
      'bg-sky-50 text-sky-600 dark:bg-sky-500/15 dark:text-sky-300 special:bg-sky-100/75',
  },
  fee: {
    icon: GraduationCap,
    className:
      'bg-purple-50 text-purple-600 dark:bg-purple-500/15 dark:text-purple-300 special:bg-purple-100/75',
  },
  request_sent: {
    icon: Send,
    className:
      'bg-indigo-50 text-[#4F46E5] dark:bg-indigo-500/15 dark:text-indigo-300 special:bg-indigo-100/75',
  },
  request_paid: {
    icon: ArrowUpRight,
    className:
      'bg-emerald-50 text-[#10B981] dark:bg-emerald-500/15 dark:text-emerald-300 special:bg-emerald-100/75',
  },
  promo_credit: {
    icon: Gift,
    className:
      'bg-emerald-50 text-[#10B981] dark:bg-emerald-500/15 dark:text-emerald-300 special:bg-emerald-100/75',
  },
  promo_deduction: {
    icon: RotateCcw,
    className:
      'bg-amber-50 text-amber-600 dark:bg-amber-500/15 dark:text-amber-300 special:bg-amber-100/75',
  },
  community_contribute: {
    icon: Users,
    className:
      'bg-emerald-50 text-[#10B981] dark:bg-emerald-500/15 dark:text-emerald-300 special:bg-emerald-100/75',
  },
  community_spend: {
    icon: Users,
    className:
      'bg-indigo-50 text-[#4F46E5] dark:bg-indigo-500/15 dark:text-indigo-300 special:bg-indigo-100/75',
  },
};

const TABLE_BADGE_STYLES: Record<TransactionTableName, string> = {
  wallet_transactions:
    'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300',
  mobile_recharges:
    'bg-indigo-50 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300',
  bill_payments:
    'bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300',
  rental_transactions:
    'bg-rose-50 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300',
};

function toReceiptRecord(row: TableTransactionRecord): ReceiptRecord {
  const safeType: WalletActionType =
    row.type === 'rental' ? 'fee' : row.type;
  return {
    id: row.id,
    referenceId: row.referenceId,
    type: safeType,
    title: row.title,
    counterparty: row.counterparty,
    subtitle: row.subtitle,
    amount: row.amount,
    direction: row.direction,
    timestamp: row.createdAt,
    status: row.status,
    paymentMethod: row.paymentMethod,
    gatewayOrderId: row.gatewayOrderId,
    gatewayPaymentId: row.gatewayPaymentId,
    tableName: row.tableName,
    ...(row.tableName === 'rental_transactions'
      ? {
          meta: [
            ...(row.propertyName ? [{ label: 'Property', value: row.propertyName }] : []),
            ...(row.tenantName ? [{ label: 'Tenant', value: row.tenantName }] : []),
            ...(row.leasePeriod ? [{ label: 'Period', value: row.leasePeriod }] : []),
          ],
        }
      : {}),
  };
}

export function SimpleHistory({
  isOpen,
  onClose,
  receipts,
  currency,
  activeRole,
  authToken,
  onSelectReceipt,
}: SimpleHistoryProps) {
  const isAdmin = activeRole === 'admin';
  const [selectedTab, setSelectedTab] = useState<HistoryTab>('all');
  const [apiRows, setApiRows] = useState<TableTransactionRecord[] | null>(null);
  const [loading, setLoading] = useState(false);

  // Never allow a non-admin session to remain on the admin-only rental_transactions tab
  useEffect(() => {
    if (!isAdmin && selectedTab === 'rental_transactions') {
      setSelectedTab('all');
    }
  }, [isAdmin, selectedTab]);

  useEffect(() => {
    if (!isOpen || !authToken) return;
    let active = true;
    setLoading(true);
    fetchTransactionHistory(
      authToken,
      selectedTab === 'all' ? undefined : selectedTab
    )
      .then((res) => {
        if (!active) return;
        // Defense-in-depth: also filter out any rental rows client-side if not admin
        const rows = isAdmin
          ? res.transactions
          : res.transactions.filter((r) => r.tableName !== 'rental_transactions');
        setApiRows(rows);
      })
      .catch(() => {
        if (active) setApiRows(null);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [authToken, isAdmin, isOpen, selectedTab]);

  const tabs: Array<{ id: HistoryTab; label: string }> = useMemo(() => {
    const base: Array<{ id: HistoryTab; label: string }> = [
      { id: 'all', label: 'All' },
      { id: 'wallet_transactions', label: 'Wallet' },
      { id: 'mobile_recharges', label: 'Recharges' },
      { id: 'bill_payments', label: 'Bills' },
    ];
    if (isAdmin) {
      base.push({ id: 'rental_transactions', label: 'Rentals' });
    }
    return base;
  }, [isAdmin]);

  const visibleItems = useMemo(() => {
    const mergedByRef = new Map<string, ReceiptRecord & { tableName: TransactionTableName }>();

    // Seed with RBAC-filtered server rows first
    if (apiRows) {
      for (const row of apiRows) {
        if (!isAdmin && row.tableName === 'rental_transactions') continue;
        mergedByRef.set(row.referenceId, {
          ...toReceiptRecord(row),
          tableName: row.tableName,
        });
      }
    }

    // Merge local Firestore receipts for wallet/recharge/bill views so offline or just-created records appear immediately
    if (selectedTab !== 'rental_transactions') {
      for (const r of receipts) {
        const tbl = r.tableName || resolveTransactionTable(r.type);
        if (tbl === 'rental_transactions' && !isAdmin) continue;
        if (selectedTab !== 'all' && tbl !== selectedTab) continue;
        if (!mergedByRef.has(r.referenceId)) {
          mergedByRef.set(r.referenceId, { ...r, tableName: tbl });
        }
      }
    }

    return Array.from(mergedByRef.values()).sort(
      (a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp)
    );
  }, [apiRows, isAdmin, receipts, selectedTab]);

  return (
    <SheetContainer
      isOpen={isOpen}
      onClose={onClose}
      title="History"
      subtitle={
        isAdmin
          ? 'Wallet, Recharges, Bills & Admin Rental Ledger'
          : 'Wallet, Mobile Recharges & Bill Payments'
      }
      fullHeight
    >
      {/* Distinct table category tabs (Rentals strictly hidden from non-admins) */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-3 -mx-1 px-1 no-scrollbar">
        {tabs.map((tab) => {
          const active = selectedTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSelectedTab(tab.id)}
              className={`shrink-0 min-h-[34px] px-3.5 rounded-xl text-xs font-semibold border transition-all whitespace-nowrap ${
                active
                  ? 'bg-[#0B1120] dark:bg-[#4F46E5] text-white border-[#0B1120] dark:border-[#4F46E5] shadow-sm'
                  : 'y2p-soft y2p-text hover:opacity-85'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {loading && visibleItems.length === 0 ? (
        <div className="y2p-card rounded-3xl p-8 text-center">
          <Loader2 className="w-6 h-6 animate-spin mx-auto text-[#4F46E5] dark:text-indigo-300" />
          <p className="mt-2.5 text-xs y2p-muted">Loading transactions…</p>
        </div>
      ) : visibleItems.length === 0 ? (
        <div className="y2p-card rounded-3xl p-8 text-center">
          <div className="mx-auto w-12 h-12 rounded-2xl y2p-soft border y2p-muted flex items-center justify-center">
            <ReceiptText className="w-6 h-6" />
          </div>
          <p className="mt-3 text-sm font-bold y2p-text">No records found</p>
          <p className="mt-1 text-xs y2p-muted">
            {selectedTab === 'rental_transactions'
              ? 'No admin rental transactions recorded yet.'
              : 'Complete a wallet action, recharge, or bill payment to see it here.'}
          </p>
        </div>
      ) : (
        <div className="space-y-2.5 pb-2">
          {visibleItems.map((item) => {
            const isPending = item.status === 'Pending';
            const isFailed = item.status === 'Failed';
            const isRental = item.tableName === 'rental_transactions';
            const visual = isFailed
              ? {
                  icon: AlertCircle,
                  className:
                    'bg-rose-50 text-rose-600 dark:bg-rose-500/15 dark:text-rose-300 special:bg-rose-100/75',
                }
              : isPending
                ? {
                    icon: Clock,
                    className:
                      'bg-amber-50 text-amber-600 dark:bg-amber-500/15 dark:text-amber-300 special:bg-amber-100/75',
                  }
                : isRental
                  ? {
                      icon: Building2,
                      className:
                        'bg-rose-50 text-rose-600 dark:bg-rose-500/15 dark:text-rose-300 special:bg-rose-100/75',
                    }
                  : (ICON_MAP[item.type] ?? {
                      icon: ReceiptText,
                      className:
                        'bg-slate-100 text-slate-700 dark:bg-white/10 dark:text-slate-200 special:bg-white/70',
                    });
            const Icon = visual.icon;
            const isCredit = item.direction === 'credit';
            const isInfo = item.direction === 'info';

            return (
              <button
                key={`${item.tableName}-${item.id}`}
                type="button"
                onClick={() => onSelectReceipt(item)}
                className="w-full y2p-card y2p-card-interactive rounded-2xl p-4 active:scale-[0.99] transition-all flex items-center gap-3.5 text-left"
              >
                <div
                  className={`w-11 h-11 rounded-2xl flex items-center justify-center shrink-0 ${visual.className}`}
                >
                  <Icon className="w-5 h-5" />
                </div>

                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 min-w-0">
                    <p className="text-sm font-bold y2p-text truncate">{item.title}</p>
                    <span
                      className={`shrink-0 text-[10px] font-bold px-1.5 py-0.5 rounded-md ${TABLE_BADGE_STYLES[item.tableName]}`}
                    >
                      {TABLE_DISPLAY_LABELS[item.tableName]}
                    </span>
                  </div>
                  <p className="text-xs y2p-muted mt-0.5 truncate">
                    {item.status} · {item.subtitle} · {formatRelativeDate(item.timestamp)}
                  </p>
                </div>

                <div className="text-right shrink-0">
                  <p
                    className={`text-sm font-extrabold tabular-nums ${
                      isFailed
                        ? 'y2p-muted line-through'
                        : isPending
                          ? 'text-amber-600 dark:text-amber-300'
                          : isCredit
                            ? 'text-[#059669] dark:text-emerald-400'
                            : isInfo
                              ? 'text-[#4F46E5] dark:text-indigo-300'
                              : 'y2p-text'
                    }`}
                  >
                    {formatMoney(item.amount, currency, {
                      signed: !isInfo && !isFailed && !isPending,
                      direction: item.direction,
                      decimals: item.amount % 1 === 0 ? 0 : 2,
                    })}
                  </p>
                  <p className="text-[11px] font-medium y2p-muted mt-0.5">Receipt</p>
                </div>
              </button>
            );
          })}
        </div>
      )}
    </SheetContainer>
  );
}
