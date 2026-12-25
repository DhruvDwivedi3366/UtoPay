import React, { useCallback, useEffect, useState } from 'react';
import {
  Search,
  Download,
  RefreshCw,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  ChevronUp,
  ArrowUpDown,
  AlertCircle,
  FileText,
  Share2,
  RotateCcw,
  Clock,
  CheckCircle2,
  XCircle,
  Filter,
} from 'lucide-react';
import type {
  LedgerStatus,
  LedgerTransactionRecord,
  ServiceCategory,
  UserRole,
} from '../types/wallet';
import { rbacRepository } from '../repositories/rbacRepository';
import {
  downloadCsvFile,
  formatINR,
  formatTimestampIST,
} from '../utils/enterpriseFormat';
import { ConfirmActionDialog } from './ConfirmActionDialog';

export interface DoubleEntryLedgerProps {
  role: 'admin' | 'distributor' | 'retailer';
  title?: string;
  subtitle?: string;
  refreshSignal?: number;
  onNotify?: (text: string, tone: 'success' | 'error' | 'info') => void;
  onChanged?: () => void;
}

const STATUS_OPTIONS: Array<LedgerStatus | 'ALL'> = [
  'ALL',
  'INITIATED',
  'PENDING',
  'SUCCESS',
  'FAILED',
  'REVERSED',
];

const BASE_CATEGORIES: Array<ServiceCategory | 'ALL'> = [
  'ALL',
  'WALLET',
  'TRANSFER',
  'QR',
  'RECHARGE',
  'BBPS',
  'TRAVEL',
  'FEE',
  'FLOAT',
];

const STATUS_BADGE_MAP: Record<LedgerStatus, string> = {
  INITIATED: 'bg-sky-500/15 text-sky-600 dark:text-sky-400',
  PENDING: 'bg-amber-500/15 text-amber-600 dark:text-amber-400',
  SUCCESS: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400',
  FAILED: 'bg-rose-500/15 text-rose-600 dark:text-rose-400',
  REVERSED: 'bg-slate-500/15 text-slate-600 dark:text-slate-300',
};

const SETTLEMENT_BADGE_MAP: Record<LedgerTransactionRecord['settlementStatus'], string> = {
  SETTLED: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400',
  PENDING: 'bg-amber-500/10 text-amber-600 dark:text-amber-400',
  UNSETTLED: 'bg-slate-500/10 text-slate-600 dark:text-slate-300',
  FAILED: 'bg-rose-500/10 text-rose-600 dark:text-rose-400',
};

export function DoubleEntryLedger({
  role,
  title = 'Double-Entry Ledger',
  subtitle = 'Filterable transaction records with commission split & settlement status',
  refreshSignal = 0,
  onNotify,
  onChanged,
}: DoubleEntryLedgerProps) {
  const [search, setSearch] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [statusFilter, setStatusFilter] = useState<LedgerStatus | 'ALL'>('ALL');
  const [roleFilter, setRoleFilter] = useState<UserRole | 'ALL'>('ALL');
  const [categoryFilter, setCategoryFilter] = useState<ServiceCategory | 'ALL'>('ALL');
  const [sortBy, setSortBy] = useState<'createdAt' | 'grossAmount' | 'status'>('createdAt');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [showFilters, setShowFilters] = useState(false);

  const [items, setItems] = useState<LedgerTransactionRecord[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const [reverseTarget, setReverseTarget] = useState<LedgerTransactionRecord | null>(null);
  const [reversing, setReversing] = useState(false);

  const categories: Array<ServiceCategory | 'ALL'> =
    role === 'admin' ? [...BASE_CATEGORIES, 'RENTAL'] : BASE_CATEGORIES;

  const fetchLedger = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await rbacRepository.queryLedger({
        search,
        dateFrom: dateFrom || undefined,
        dateTo: dateTo || undefined,
        status: statusFilter,
        role: role === 'admin' ? roleFilter : 'ALL',
        serviceCategory: categoryFilter,
        sortBy,
        sortDir,
        page,
        pageSize,
      });
      setItems(res.items);
      setTotal(res.total);
      setTotalPages(Math.max(1, res.totalPages));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load ledger records.');
    } finally {
      setLoading(false);
    }
  }, [search, dateFrom, dateTo, statusFilter, roleFilter, categoryFilter, sortBy, sortDir, page, pageSize, role]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void fetchLedger();
    }, 150);
    return () => clearTimeout(timer);
  }, [fetchLedger, refreshSignal]);

  const handleSort = (field: 'createdAt' | 'grossAmount' | 'status') => {
    if (sortBy === field) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortBy(field);
      setSortDir('desc');
    }
    setPage(1);
  };

  const resetFilters = () => {
    setSearch('');
    setDateFrom('');
    setDateTo('');
    setStatusFilter('ALL');
    setRoleFilter('ALL');
    setCategoryFilter('ALL');
    setPage(1);
  };

  const handleExportCsv = async () => {
    try {
      const allFiltered = await rbacRepository.queryLedger({
        search,
        dateFrom: dateFrom || undefined,
        dateTo: dateTo || undefined,
        status: statusFilter,
        role: role === 'admin' ? roleFilter : 'ALL',
        serviceCategory: categoryFilter,
        sortBy,
        sortDir,
        page: 1,
        pageSize: 500,
      });

      if (allFiltered.items.length === 0) {
        onNotify?.('No matching ledger rows available to export.', 'info');
        return;
      }

      const headers = [
        'Transaction ID',
        'Reference (UTR/RRN)',
        'Created At (IST)',
        'Updated At (IST)',
        'Initiator ID',
        'Initiator Name',
        'Initiator Role',
        'Counterparty',
        'Service Category',
        'Gross Amount (INR)',
        'Fee (INR)',
        'Commission Total (INR)',
        'Admin Split (INR)',
        'Distributor Split (INR)',
        'Retailer Split (INR)',
        'Net Amount (INR)',
        'Status',
        'Settlement Status',
      ];
      const rows = allFiltered.items.map((tx) => [
        tx.transactionId,
        tx.referenceNumber,
        formatTimestampIST(tx.createdAt),
        formatTimestampIST(tx.updatedAt),
        tx.initiatorId,
        tx.initiatorName,
        tx.initiatorRole,
        tx.counterparty,
        tx.serviceCategory,
        tx.grossAmount.toFixed(2),
        tx.fee.toFixed(2),
        tx.commission.toFixed(2),
        tx.commissionSplit.admin.toFixed(2),
        tx.commissionSplit.distributor.toFixed(2),
        tx.commissionSplit.retailer.toFixed(2),
        tx.netAmount.toFixed(2),
        tx.status,
        tx.settlementStatus,
      ]);

      const stamp = new Date().toISOString().slice(0, 10);
      downloadCsvFile(`u2pay-ledger-${role}-${stamp}.csv`, headers, rows);
      onNotify?.(`Exported ${rows.length} ledger record${rows.length === 1 ? '' : 's'} to CSV.`, 'success');
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'Failed to export CSV.', 'error');
    }
  };

  const buildReceiptText = (tx: LedgerTransactionRecord) =>
    [
      'U2Pay Transaction Receipt',
      '-------------------------',
      `Transaction ID : ${tx.transactionId}`,
      `Reference      : ${tx.referenceNumber}`,
      `Created        : ${formatTimestampIST(tx.createdAt)}`,
      `Category       : ${tx.serviceCategory}`,
      `Initiator      : ${tx.initiatorName} (${tx.initiatorRole})`,
      `Counterparty   : ${tx.counterparty}`,
      `Gross Amount   : ${formatINR(tx.grossAmount, { decimals: 2 })}`,
      `Fee            : ${formatINR(tx.fee, { decimals: 2 })}`,
      `Commission     : ${formatINR(tx.commission, { decimals: 2 })}`,
      `Net Amount     : ${formatINR(tx.netAmount, { decimals: 2 })}`,
      `Status         : ${tx.status}`,
      `Settlement     : ${tx.settlementStatus}`,
    ].join('\n');

  const handleDownloadReceipt = (tx: LedgerTransactionRecord) => {
    const blob = new Blob([buildReceiptText(tx)], { type: 'text/plain;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `receipt-${tx.transactionId}.txt`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    onNotify?.(`Receipt ${tx.transactionId} downloaded.`, 'success');
  };

  const handleShareReceipt = async (tx: LedgerTransactionRecord) => {
    const text = buildReceiptText(tx);
    try {
      if (navigator.share) {
        await navigator.share({ title: `Receipt ${tx.transactionId}`, text });
        return;
      }
      if (navigator.clipboard) {
        await navigator.clipboard.writeText(text);
        onNotify?.('Receipt copied to clipboard.', 'success');
      } else {
        onNotify?.('Sharing is unavailable on this browser.', 'info');
      }
    } catch {
      // User dismissed native share dialog
    }
  };

  const confirmReverse = async (reason: string) => {
    if (!reverseTarget) return;
    setReversing(true);
    try {
      await rbacRepository.reverseLedgerEntry(reverseTarget.transactionId, reason);
      onNotify?.(`Transaction ${reverseTarget.transactionId} reversed.`, 'success');
      setReverseTarget(null);
      await fetchLedger();
      onChanged?.();
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'Unable to reverse transaction.', 'error');
    } finally {
      setReversing(false);
    }
  };

  const activeFilterCount = [
    dateFrom,
    dateTo,
    statusFilter !== 'ALL' ? statusFilter : '',
    roleFilter !== 'ALL' ? roleFilter : '',
    categoryFilter !== 'ALL' ? categoryFilter : '',
  ].filter(Boolean).length;

  return (
    <div className="y2p-card rounded-2xl p-4 sm:p-5 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-bold text-[var(--y2p-text)]">{title}</h3>
          <p className="text-[11px] text-[var(--y2p-muted)]">{subtitle}</p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={() => setShowFilters((v) => !v)}
            className="px-3 py-1.5 rounded-xl y2p-soft text-xs font-semibold flex items-center gap-1.5 cursor-pointer hover:opacity-90"
          >
            <Filter className="w-3.5 h-3.5" />
            Filters
            {activeFilterCount > 0 && (
              <span className="px-1.5 py-0.2 rounded-full bg-[var(--y2p-accent)] text-white text-[10px]">
                {activeFilterCount}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => void handleExportCsv()}
            className="px-3 py-1.5 rounded-xl y2p-soft text-xs font-semibold flex items-center gap-1.5 cursor-pointer hover:opacity-90"
          >
            <Download className="w-3.5 h-3.5" />
            Export CSV
          </button>
          <button
            type="button"
            onClick={() => void fetchLedger()}
            className="p-1.5 rounded-xl y2p-soft cursor-pointer hover:opacity-90"
            title="Refresh ledger"
            aria-label="Refresh ledger"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Search bar */}
      <div className="flex flex-col sm:flex-row gap-2">
        <div className="relative flex-1">
          <Search className="w-3.5 h-3.5 text-[var(--y2p-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder="Search transaction ID, UTR/RRN reference, initiator, or counterparty..."
            className="y2p-input w-full pl-9 pr-3 py-2 rounded-xl text-xs"
          />
        </div>
        <select
          value={statusFilter}
          onChange={(e) => {
            setStatusFilter(e.target.value as LedgerStatus | 'ALL');
            setPage(1);
          }}
          className="y2p-input px-3 py-2 rounded-xl text-xs"
          aria-label="Filter by status"
        >
          {STATUS_OPTIONS.map((s) => (
            <option key={s} value={s}>
              {s === 'ALL' ? 'All statuses' : s}
            </option>
          ))}
        </select>
      </div>

      {/* Expandable advanced filters */}
      {showFilters && (
        <div className="p-3 rounded-xl y2p-soft grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <div>
            <label className="block text-[10px] font-semibold text-[var(--y2p-muted)] uppercase mb-1">
              From date
            </label>
            <input
              type="date"
              value={dateFrom}
              onChange={(e) => {
                setDateFrom(e.target.value);
                setPage(1);
              }}
              className="y2p-input w-full px-2.5 py-1.5 rounded-lg text-xs"
            />
          </div>
          <div>
            <label className="block text-[10px] font-semibold text-[var(--y2p-muted)] uppercase mb-1">
              To date
            </label>
            <input
              type="date"
              value={dateTo}
              onChange={(e) => {
                setDateTo(e.target.value);
                setPage(1);
              }}
              className="y2p-input w-full px-2.5 py-1.5 rounded-lg text-xs"
            />
          </div>
          <div>
            <label className="block text-[10px] font-semibold text-[var(--y2p-muted)] uppercase mb-1">
              Service category
            </label>
            <select
              value={categoryFilter}
              onChange={(e) => {
                setCategoryFilter(e.target.value as ServiceCategory | 'ALL');
                setPage(1);
              }}
              className="y2p-input w-full px-2.5 py-1.5 rounded-lg text-xs"
            >
              {categories.map((c) => (
                <option key={c} value={c}>
                  {c === 'ALL' ? 'All categories' : c}
                </option>
              ))}
            </select>
          </div>
          {role === 'admin' ? (
            <div>
              <label className="block text-[10px] font-semibold text-[var(--y2p-muted)] uppercase mb-1">
                Initiator role
              </label>
              <select
                value={roleFilter}
                onChange={(e) => {
                  setRoleFilter(e.target.value as UserRole | 'ALL');
                  setPage(1);
                }}
                className="y2p-input w-full px-2.5 py-1.5 rounded-lg text-xs"
              >
                <option value="ALL">All roles</option>
                <option value="admin">Admin</option>
                <option value="distributor">Distributor</option>
                <option value="retailer">Retailer</option>
                <option value="user">User</option>
              </select>
            </div>
          ) : (
            <div className="flex items-end">
              <button
                type="button"
                onClick={resetFilters}
                className="w-full py-1.5 rounded-lg border border-[var(--y2p-border)] text-xs font-semibold hover:opacity-80 cursor-pointer"
              >
                Clear Filters
              </button>
            </div>
          )}
          {role === 'admin' && activeFilterCount > 0 && (
            <div className="sm:col-span-2 lg:col-span-4 flex justify-end">
              <button
                type="button"
                onClick={resetFilters}
                className="text-[11px] font-semibold text-[var(--y2p-accent)] hover:underline cursor-pointer"
              >
                Clear all active filters
              </button>
            </div>
          )}
        </div>
      )}

      {/* Error banner */}
      {error && (
        <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/25 flex items-center justify-between gap-3 text-xs text-rose-600 dark:text-rose-400">
          <div className="flex items-center gap-2 min-w-0">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span className="truncate">{error}</span>
          </div>
          <button
            type="button"
            onClick={() => void fetchLedger()}
            className="px-2.5 py-1 rounded-lg bg-rose-500/15 font-semibold shrink-0 cursor-pointer hover:bg-rose-500/25"
          >
            Retry
          </button>
        </div>
      )}

      {/* Loading skeleton */}
      {loading && items.length === 0 ? (
        <div className="space-y-2 py-2">
          {[1, 2, 3, 4].map((n) => (
            <div key={n} className="h-14 rounded-xl y2p-soft animate-pulse" />
          ))}
        </div>
      ) : items.length === 0 ? (
        <div className="py-12 px-4 text-center rounded-xl y2p-soft space-y-2">
          <FileText className="w-8 h-8 text-[var(--y2p-muted)] mx-auto opacity-60" />
          <p className="text-sm font-semibold text-[var(--y2p-text)]">No transactions recorded yet</p>
          <p className="text-xs text-[var(--y2p-muted)] max-w-sm mx-auto">
            {search || activeFilterCount > 0
              ? 'No ledger entries match your active search or filters. Try adjusting or clearing filters.'
              : 'Double-entry records will appear here automatically once live wallet, BBPS, recharge, or float transactions occur.'}
          </p>
          {(search || activeFilterCount > 0) && (
            <button
              type="button"
              onClick={resetFilters}
              className="mt-2 px-3 py-1.5 rounded-lg bg-[var(--y2p-accent)] text-white text-xs font-semibold cursor-pointer"
            >
              Reset filters
            </button>
          )}
        </div>
      ) : (
        <div className="overflow-x-auto -mx-4 px-4 sm:mx-0 sm:px-0">
          <table className="w-full text-left border-collapse min-w-[780px]">
            <thead>
              <tr className="border-b border-[var(--y2p-border)] text-[10px] font-bold uppercase tracking-wider text-[var(--y2p-muted)]">
                <th className="py-2.5 pr-3">ID / Reference</th>
                <th className="py-2.5 pr-3">
                  <button
                    type="button"
                    onClick={() => handleSort('createdAt')}
                    className="flex items-center gap-1 cursor-pointer hover:text-[var(--y2p-text)]"
                  >
                    Timestamp (IST)
                    <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-2.5 pr-3">Initiator / Counterparty</th>
                <th className="py-2.5 pr-3">Category</th>
                <th className="py-2.5 pr-3 text-right">
                  <button
                    type="button"
                    onClick={() => handleSort('grossAmount')}
                    className="inline-flex items-center gap-1 cursor-pointer hover:text-[var(--y2p-text)]"
                  >
                    Gross / Net
                    <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-2.5 pr-3">
                  <button
                    type="button"
                    onClick={() => handleSort('status')}
                    className="flex items-center gap-1 cursor-pointer hover:text-[var(--y2p-text)]"
                  >
                    Status
                    <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-2.5 text-right">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--y2p-border)] text-xs">
              {items.map((tx) => {
                const isExpanded = expandedId === tx.transactionId;
                return (
                  <React.Fragment key={tx.transactionId}>
                    <tr
                      className={`hover:bg-black/[0.02] dark:hover:bg-white/[0.02] transition-colors ${
                        tx.flagged ? 'bg-rose-500/[0.04]' : ''
                      }`}
                    >
                      <td className="py-3 pr-3 align-top">
                        <div className="font-mono text-[11px] font-bold text-[var(--y2p-text)]">
                          {tx.transactionId}
                        </div>
                        <div className="text-[10px] font-mono text-[var(--y2p-muted)] mt-0.5">
                          Ref: {tx.referenceNumber}
                        </div>
                      </td>
                      <td className="py-3 pr-3 align-top text-[11px] text-[var(--y2p-muted)] whitespace-nowrap">
                        {formatTimestampIST(tx.createdAt)}
                      </td>
                      <td className="py-3 pr-3 align-top">
                        <div className="font-semibold text-[var(--y2p-text)]">
                          {tx.initiatorName}{' '}
                          <span className="text-[10px] font-medium uppercase px-1.5 py-0.5 rounded y2p-soft text-[var(--y2p-muted)]">
                            {tx.initiatorRole}
                          </span>
                        </div>
                        <div className="text-[10px] text-[var(--y2p-muted)] mt-0.5 truncate max-w-[200px]">
                          → {tx.counterparty}
                        </div>
                      </td>
                      <td className="py-3 pr-3 align-top">
                        <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-md y2p-soft text-[var(--y2p-text)]">
                          {tx.serviceCategory}
                        </span>
                      </td>
                      <td className="py-3 pr-3 align-top text-right tabular-nums whitespace-nowrap">
                        <div className="font-bold text-[var(--y2p-text)]">
                          {formatINR(tx.grossAmount, { decimals: 2 })}
                        </div>
                        <div className="text-[10px] text-[var(--y2p-muted)]">
                          Net: {formatINR(tx.netAmount, { decimals: 2 })}
                        </div>
                      </td>
                      <td className="py-3 pr-3 align-top">
                        <span className={`inline-block text-[10px] font-bold uppercase px-2 py-0.5 rounded-md ${STATUS_BADGE_MAP[tx.status]}`}>
                          {tx.status}
                        </span>
                        <div className="mt-1">
                          <span className={`inline-block text-[9px] font-semibold uppercase px-1.5 py-0.5 rounded ${SETTLEMENT_BADGE_MAP[tx.settlementStatus]}`}>
                            {tx.settlementStatus}
                          </span>
                        </div>
                      </td>
                      <td className="py-3 text-right align-top">
                        <button
                          type="button"
                          onClick={() => setExpandedId(isExpanded ? null : tx.transactionId)}
                          className="p-1.5 rounded-lg y2p-soft hover:opacity-80 cursor-pointer"
                          aria-label="Toggle transaction details"
                        >
                          {isExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                        </button>
                      </td>
                    </tr>

                    {isExpanded && (
                      <tr>
                        <td colSpan={7} className="py-3 px-2 sm:px-4 bg-black/[0.02] dark:bg-white/[0.03]">
                          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 text-xs">
                            {/* Timeline */}
                            <div className="space-y-2">
                              <h4 className="text-[10px] font-bold uppercase tracking-wider text-[var(--y2p-muted)]">
                                Status Timeline
                              </h4>
                              <div className="space-y-2 border-l-2 border-[var(--y2p-border)] pl-3">
                                {tx.statusTimeline.map((evt, idx) => (
                                  <div key={`${evt.timestamp}-${idx}`} className="space-y-0.5">
                                    <div className="flex items-center gap-1.5 font-semibold text-[var(--y2p-text)]">
                                      {evt.status === 'SUCCESS' ? (
                                        <CheckCircle2 className="w-3 h-3 text-emerald-500" />
                                      ) : evt.status === 'FAILED' || evt.status === 'REVERSED' ? (
                                        <XCircle className="w-3 h-3 text-rose-500" />
                                      ) : (
                                        <Clock className="w-3 h-3 text-amber-500" />
                                      )}
                                      <span>{evt.status}</span>
                                      <span className="text-[10px] font-normal text-[var(--y2p-muted)]">
                                        ({evt.actorRole})
                                      </span>
                                    </div>
                                    <p className="text-[11px] text-[var(--y2p-muted)]">{evt.note}</p>
                                    <p className="text-[10px] text-[var(--y2p-muted)] opacity-75">
                                      {formatTimestampIST(evt.timestamp)}
                                    </p>
                                  </div>
                                ))}
                              </div>
                            </div>

                            {/* Double-entry & commission split */}
                            <div className="space-y-2">
                              <h4 className="text-[10px] font-bold uppercase tracking-wider text-[var(--y2p-muted)]">
                                Double-Entry & Commission Split
                              </h4>
                              <div className="rounded-xl y2p-soft p-3 space-y-1.5 tabular-nums">
                                <div className="flex justify-between">
                                  <span className="text-[var(--y2p-muted)]">Gross Amount</span>
                                  <span className="font-semibold">{formatINR(tx.grossAmount, { decimals: 2 })}</span>
                                </div>
                                <div className="flex justify-between">
                                  <span className="text-[var(--y2p-muted)]">Platform Fee</span>
                                  <span className="font-semibold">{formatINR(tx.fee, { decimals: 2 })}</span>
                                </div>
                                <div className="flex justify-between">
                                  <span className="text-[var(--y2p-muted)]">Total Commission</span>
                                  <span className="font-semibold text-emerald-600 dark:text-emerald-400">
                                    {formatINR(tx.commission, { decimals: 2 })}
                                  </span>
                                </div>
                                <div className="border-t border-[var(--y2p-border)] pt-1.5 mt-1.5 flex justify-between font-bold">
                                  <span>Net Settlement</span>
                                  <span>{formatINR(tx.netAmount, { decimals: 2 })}</span>
                                </div>
                              </div>

                              <div className="grid grid-cols-3 gap-1.5 text-center tabular-nums">
                                <div className="rounded-lg y2p-soft p-2">
                                  <div className="text-[9px] uppercase text-[var(--y2p-muted)]">Admin</div>
                                  <div className="font-bold text-[11px]">{formatINR(tx.commissionSplit.admin, { decimals: 2 })}</div>
                                </div>
                                <div className="rounded-lg y2p-soft p-2">
                                  <div className="text-[9px] uppercase text-[var(--y2p-muted)]">Distributor</div>
                                  <div className="font-bold text-[11px]">{formatINR(tx.commissionSplit.distributor, { decimals: 2 })}</div>
                                </div>
                                <div className="rounded-lg y2p-soft p-2">
                                  <div className="text-[9px] uppercase text-[var(--y2p-muted)]">Retailer</div>
                                  <div className="font-bold text-[11px]">{formatINR(tx.commissionSplit.retailer, { decimals: 2 })}</div>
                                </div>
                              </div>
                            </div>

                            {/* Actions & metadata */}
                            <div className="space-y-2 flex flex-col justify-between">
                              <div className="space-y-1.5">
                                <h4 className="text-[10px] font-bold uppercase tracking-wider text-[var(--y2p-muted)]">
                                  Metadata & Actions
                                </h4>
                                <p className="text-[11px] text-[var(--y2p-muted)]">
                                  {tx.description || 'Standard ledger posting.'}
                                </p>
                                {tx.flagReason && (
                                  <p className="text-[11px] text-rose-500 font-semibold">
                                    Flag: {tx.flagReason}
                                  </p>
                                )}
                                <p className="text-[10px] text-[var(--y2p-muted)]">
                                  Last updated: {formatTimestampIST(tx.updatedAt)}
                                </p>
                              </div>

                              <div className="flex flex-wrap gap-2 pt-2">
                                <button
                                  type="button"
                                  onClick={() => handleDownloadReceipt(tx)}
                                  className="px-3 py-1.5 rounded-lg y2p-soft text-[11px] font-semibold flex items-center gap-1.5 cursor-pointer hover:opacity-85"
                                >
                                  <Download className="w-3 h-3" />
                                  Receipt
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void handleShareReceipt(tx)}
                                  className="px-3 py-1.5 rounded-lg y2p-soft text-[11px] font-semibold flex items-center gap-1.5 cursor-pointer hover:opacity-85"
                                >
                                  <Share2 className="w-3 h-3" />
                                  Share
                                </button>
                                {role === 'admin' && tx.status !== 'REVERSED' && (
                                  <button
                                    type="button"
                                    onClick={() => setReverseTarget(tx)}
                                    className="px-3 py-1.5 rounded-lg bg-rose-500/15 text-rose-600 dark:text-rose-400 text-[11px] font-semibold flex items-center gap-1.5 cursor-pointer hover:bg-rose-500/25"
                                  >
                                    <RotateCcw className="w-3 h-3" />
                                    Reverse
                                  </button>
                                )}
                              </div>
                            </div>
                          </div>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Pagination */}
      {total > 0 && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-2 border-t border-[var(--y2p-border)] text-xs text-[var(--y2p-muted)]">
          <div className="flex items-center gap-2">
            <span>
              Showing {(page - 1) * pageSize + 1}–{Math.min(page * pageSize, total)} of {total}
            </span>
            <select
              value={pageSize}
              onChange={(e) => {
                setPageSize(Number(e.target.value));
                setPage(1);
              }}
              className="y2p-input px-2 py-1 rounded-lg text-[11px]"
              aria-label="Rows per page"
            >
              <option value={10}>10 / page</option>
              <option value={25}>25 / page</option>
              <option value={50}>50 / page</option>
            </select>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="px-2.5 py-1 rounded-lg y2p-soft flex items-center gap-1 disabled:opacity-40 cursor-pointer"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
              Prev
            </button>
            <span className="font-semibold text-[var(--y2p-text)] tabular-nums">
              {page} / {totalPages}
            </span>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="px-2.5 py-1 rounded-lg y2p-soft flex items-center gap-1 disabled:opacity-40 cursor-pointer"
            >
              Next
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      <ConfirmActionDialog
        open={Boolean(reverseTarget)}
        title="Reverse Ledger Transaction"
        description="Reversing creates a permanent audit trail entry and updates the transaction settlement status to FAILED."
        confirmLabel="Confirm Reversal"
        tone="danger"
        requireReason
        reasonLabel="Reversal Reason (Mandatory)"
        reasonPlaceholder="e.g., Duplicate debit confirmed with bank UTR..."
        busy={reversing}
        details={
          reverseTarget
            ? [
                { label: 'Transaction ID', value: reverseTarget.transactionId },
                { label: 'Reference', value: reverseTarget.referenceNumber },
                { label: 'Gross Amount', value: formatINR(reverseTarget.grossAmount, { decimals: 2 }) },
              ]
            : undefined
        }
        onConfirm={confirmReverse}
        onCancel={() => setReverseTarget(null)}
      />
    </div>
  );
}
