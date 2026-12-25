import { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Calendar,
  ChevronRight,
  Clock,
  Droplets,
  Flame,
  Info,
  Loader2,
  MapPin,
  Plus,
  RefreshCw,
  Search,
  ServerCrash,
  ShieldCheck,
  Smartphone,
  Tv,
  Wifi,
  Zap,
} from 'lucide-react';
import {
  BbpsApiError,
  fetchBbpsBill,
  fetchBbpsBillers,
  payBbpsBill,
  type BbpsPayBillResponse,
} from '../lib/bbps';
import type {
  BbpsFetchedBill,
  BbpsResolutionLevel,
  BillerMatchTier,
  CurrencyConfig,
  DetectedLocation,
  RankedBbpsBiller,
  UtilityCategoryId,
} from '../types/wallet';
import type { TransactionAuthRequest } from '../lib/deviceAuth';
import { formatMoney } from '../utils/format';
import { SheetContainer } from './SheetContainer';

export interface BbpsOutcomePayload {
  outcome: BbpsPayBillResponse;
  bill: BbpsFetchedBill;
}

interface UtilityBillsProps {
  isOpen: boolean;
  onClose: () => void;
  initialCategory?: UtilityCategoryId | null;
  balance: number;
  currency: CurrencyConfig;
  detectedLocation: DetectedLocation | null;
  detectingLocation?: boolean;
  onOpenLocationPicker: () => void;
  onAuthorizePayment?: (req: TransactionAuthRequest) => Promise<boolean>;
  onBbpsOutcome: (payload: BbpsOutcomePayload) => Promise<boolean>;
  onOpenAddMoney: () => void;
}

const CATEGORIES: Array<{
  id: UtilityCategoryId;
  label: string;
  icon: typeof Zap;
  tint: string;
}> = [
  {
    id: 'electricity',
    label: 'Electricity',
    icon: Zap,
    tint: 'bg-amber-50 text-amber-600 dark:bg-amber-500/15 dark:text-amber-300 special:bg-amber-100/70',
  },
  {
    id: 'water',
    label: 'Water',
    icon: Droplets,
    tint: 'bg-sky-50 text-sky-600 dark:bg-sky-500/15 dark:text-sky-300 special:bg-sky-100/70',
  },
  {
    id: 'gas',
    label: 'Piped Gas',
    icon: Flame,
    tint: 'bg-orange-50 text-orange-600 dark:bg-orange-500/15 dark:text-orange-300 special:bg-orange-100/70',
  },
  {
    id: 'dth',
    label: 'DTH',
    icon: Tv,
    tint: 'bg-purple-50 text-purple-600 dark:bg-purple-500/15 dark:text-purple-300 special:bg-purple-100/70',
  },
  {
    id: 'broadband',
    label: 'Broadband',
    icon: Wifi,
    tint: 'bg-indigo-50 text-indigo-600 dark:bg-indigo-500/15 dark:text-indigo-300 special:bg-indigo-100/70',
  },
  {
    id: 'postpaid',
    label: 'Postpaid',
    icon: Smartphone,
    tint: 'bg-emerald-50 text-emerald-600 dark:bg-emerald-500/15 dark:text-emerald-300 special:bg-emerald-100/70',
  },
];

const RESOLUTION_LABELS: Record<BbpsResolutionLevel, string> = {
  city: 'Live city match',
  state_discom: 'Serving state DISCOMs',
  national: 'Live nationwide registry',
  search: 'Live registry search',
};

function formatShortDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

function getDueUrgency(iso: string): { label: string; className: string } {
  const due = new Date(iso);
  if (Number.isNaN(due.getTime())) {
    return { label: 'Due soon', className: 'y2p-muted' };
  }
  const msDiff = due.getTime() - Date.now();
  const days = Math.ceil(msDiff / (1000 * 60 * 60 * 24));
  if (days < 0) {
    return {
      label: `Overdue by ${Math.abs(days)}d`,
      className: 'text-rose-600 dark:text-rose-300',
    };
  }
  if (days === 0) {
    return {
      label: 'Due today',
      className: 'text-rose-600 dark:text-rose-300',
    };
  }
  if (days <= 3) {
    return {
      label: `Due in ${days}d`,
      className: 'text-amber-600 dark:text-amber-300',
    };
  }
  return {
    label: `Due in ${days}d`,
    className: 'text-[#059669] dark:text-emerald-400',
  };
}

const MATCH_TIER_STYLES: Record<BillerMatchTier, string> = {
  local_city:
    'bg-emerald-50 text-emerald-700 border-emerald-200/70 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-400/25 special:bg-emerald-100/80',
  state:
    'bg-indigo-50 text-[#4F46E5] border-indigo-200/70 dark:bg-indigo-500/15 dark:text-indigo-300 dark:border-indigo-400/25 special:bg-indigo-100/80',
  regional:
    'bg-sky-50 text-sky-700 border-sky-200/70 dark:bg-sky-500/15 dark:text-sky-300 dark:border-sky-400/25 special:bg-sky-100/80',
  national:
    'bg-slate-100 text-slate-700 border-slate-200/80 dark:bg-white/10 dark:text-slate-300 dark:border-white/15 special:bg-white/75',
  other_region:
    'bg-amber-50 text-amber-700 border-amber-200/70 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-400/25 special:bg-amber-100/75',
};

export function UtilityBills({
  isOpen,
  onClose,
  initialCategory = null,
  balance,
  currency,
  detectedLocation,
  detectingLocation = false,
  onOpenLocationPicker,
  onAuthorizePayment,
  onBbpsOutcome,
  onOpenAddMoney,
}: UtilityBillsProps) {
  const [selectedCategory, setSelectedCategory] = useState<UtilityCategoryId | null>(
    initialCategory
  );
  const [billers, setBillers] = useState<RankedBbpsBiller[]>([]);
  const [localCount, setLocalCount] = useState(0);
  const [nationalCount, setNationalCount] = useState(0);
  const [otherCount, setOtherCount] = useState(0);
  const [resolutionLevel, setResolutionLevel] = useState<BbpsResolutionLevel>('city');
  const [fallbackReason, setFallbackReason] = useState<string | null>(null);
  const [includeOtherRegions, setIncludeOtherRegions] = useState(false);

  const [loadingBillers, setLoadingBillers] = useState(false);
  const [registryError, setRegistryError] = useState<{
    message: string;
    code?: string;
    requiredSecrets?: string[];
  } | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);

  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');

  const [selectedBiller, setSelectedBiller] = useState<RankedBbpsBiller | null>(null);
  const [accountId, setAccountId] = useState('');
  const [fetchingBill, setFetchingBill] = useState(false);
  const [fetchedBill, setFetchedBill] = useState<BbpsFetchedBill | null>(null);

  const [payingBill, setPayingBill] = useState(false);
  const [paymentState, setPaymentState] = useState<'idle' | 'pending' | 'failed'>('idle');
  const [statusMessage, setStatusMessage] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setSelectedCategory(initialCategory);
      setSelectedBiller(null);
      setAccountId('');
      setFetchedBill(null);
      setSearchQuery('');
      setDebouncedQuery('');
      setIncludeOtherRegions(false);
      setFallbackReason(null);
      setRegistryError(null);
      setBillers([]);
      setFetchingBill(false);
      setPayingBill(false);
      setPaymentState('idle');
      setStatusMessage('');
      setError(null);
    }
  }, [isOpen, initialCategory]);

  // Debounce live search queries before hitting the real-time Bharat Connect registry
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(searchQuery.trim());
    }, 280);
    return () => window.clearTimeout(timer);
  }, [searchQuery]);

  // Mandatory real-time Bharat Connect (BBPS) registry query
  useEffect(() => {
    if (!isOpen || !selectedCategory) return;
    let active = true;
    setLoadingBillers(true);
    setRegistryError(null);
    setError(null);

    fetchBbpsBillers({
      category: selectedCategory,
      city: detectedLocation?.city,
      state: detectedLocation?.state,
      lat: detectedLocation?.lat,
      lng: detectedLocation?.lng,
      query: debouncedQuery || undefined,
      includeOther: includeOtherRegions,
    })
      .then((res) => {
        if (!active) return;
        setBillers(res.billers);
        setLocalCount(res.localCount ?? 0);
        setNationalCount(res.nationalCount ?? 0);
        setOtherCount(res.otherCount ?? 0);
        setResolutionLevel(res.resolutionLevel || 'city');
        setFallbackReason(res.fallbackApplied ? res.fallbackReason || null : null);
        setRegistryError(null);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setBillers([]);
        setLocalCount(0);
        setNationalCount(0);
        setOtherCount(0);
        setFallbackReason(null);
        if (err instanceof BbpsApiError) {
          setRegistryError({
            message: err.message,
            code: err.code,
            requiredSecrets: err.requiredSecrets,
          });
        } else {
          setRegistryError({
            message:
              err instanceof Error
                ? err.message
                : 'Could not query the live Bharat Connect biller registry.',
          });
        }
      })
      .finally(() => {
        if (active) setLoadingBillers(false);
      });

    return () => {
      active = false;
    };
  }, [
    isOpen,
    selectedCategory,
    detectedLocation?.city,
    detectedLocation?.state,
    detectedLocation?.lat,
    detectedLocation?.lng,
    debouncedQuery,
    includeOtherRegions,
    reloadNonce,
  ]);

  const handleRetryRegistry = useCallback(() => {
    setReloadNonce((n) => n + 1);
  }, []);

  const resetAndClose = () => {
    setSelectedCategory(null);
    setSelectedBiller(null);
    setAccountId('');
    setFetchedBill(null);
    setSearchQuery('');
    setDebouncedQuery('');
    setRegistryError(null);
    setFetchingBill(false);
    setPayingBill(false);
    setPaymentState('idle');
    setStatusMessage('');
    setError(null);
    onClose();
  };

  const handleFetchBill = async () => {
    if (!selectedBiller) return;
    const trimmed = accountId.trim();
    if (!trimmed) {
      setError(`Enter your ${selectedBiller.idLabel} to fetch the bill.`);
      return;
    }

    setError(null);
    setPaymentState('idle');
    setStatusMessage('');
    setFetchingBill(true);

    try {
      const bill = await fetchBbpsBill({
        billerId: selectedBiller.id,
        consumerId: trimmed,
      });
      setFetchedBill(bill);
    } catch (err) {
      setFetchedBill(null);
      setError(
        err instanceof Error
          ? err.message
          : 'Could not fetch bill from Bharat Connect. Please check the account ID.'
      );
    } finally {
      setFetchingBill(false);
    }
  };

  const handlePay = async () => {
    if (!fetchedBill || payingBill) return;
    if (fetchedBill.totalPayable > balance) {
      setError(
        `Insufficient wallet balance. Available: ${formatMoney(balance, currency)}.`
      );
      return;
    }

    setError(null);
    setPayingBill(true);
    setPaymentState('idle');

    try {
      if (onAuthorizePayment) {
        const authorized = await onAuthorizePayment({
          title: fetchedBill.billerName,
          subtitle: `${fetchedBill.bbpsBillerId} · ${fetchedBill.consumerId}`,
          amount: fetchedBill.totalPayable,
          currency,
          category: 'bill',
        });
        if (!authorized) {
          return;
        }
      }

      const outcome = await payBbpsBill({
        fetchToken: fetchedBill.fetchToken,
      });

      const saved = await onBbpsOutcome({ outcome, bill: fetchedBill });
      if (outcome.status === 'Completed' && saved) {
        resetAndClose();
        return;
      }
      if (outcome.status === 'Pending') {
        setPaymentState('pending');
        setStatusMessage(outcome.message);
        return;
      }
      setPaymentState('failed');
      setStatusMessage(outcome.message);
    } catch (err) {
      setPaymentState('failed');
      setStatusMessage(
        err instanceof Error
          ? err.message
          : 'Bharat Connect payment request failed. Your wallet was not charged.'
      );
    } finally {
      setPayingBill(false);
    }
  };

  const categoryMeta = CATEGORIES.find((c) => c.id === selectedCategory);
  const insufficientBalance = Boolean(
    fetchedBill && fetchedBill.totalPayable > balance
  );
  const dueUrgency = fetchedBill ? getDueUrgency(fetchedBill.dueDate) : null;

  return (
    <SheetContainer
      isOpen={isOpen}
      onClose={resetAndClose}
      title={
        selectedBiller
          ? selectedBiller.name
          : categoryMeta
            ? `${categoryMeta.label} Bills`
            : 'Bharat Connect Bills'
      }
      subtitle={
        selectedBiller
          ? `Bharat Connect · ${selectedBiller.bbpsBillerId}`
          : 'Real-time BBPS Registry · Instant Wallet Pay'
      }
      fullHeight
      footer={
        paymentState === 'pending' || paymentState === 'failed' ? (
          <div className="flex items-center gap-2.5">
            {paymentState === 'failed' && (
              <button
                type="button"
                onClick={() => {
                  setPaymentState('idle');
                  setStatusMessage('');
                }}
                className="flex-1 min-h-[46px] rounded-2xl bg-[#4F46E5] hover:bg-indigo-500 text-white text-sm font-semibold transition-all"
              >
                Try Again
              </button>
            )}
            <button
              type="button"
              onClick={resetAndClose}
              className={`min-h-[46px] px-5 rounded-2xl y2p-soft border hover:opacity-85 y2p-text text-sm font-semibold transition-colors ${
                paymentState === 'pending' ? 'w-full' : ''
              }`}
            >
              Done
            </button>
          </div>
        ) : fetchedBill ? (
          <div className="space-y-2">
            {error && (
              <p className="text-xs font-medium text-rose-600 dark:text-rose-400 text-center">
                {error}
              </p>
            )}
            {insufficientBalance ? (
              <button
                type="button"
                onClick={() => {
                  resetAndClose();
                  onOpenAddMoney();
                }}
                className="w-full min-h-[48px] rounded-2xl bg-[#4F46E5] hover:bg-indigo-500 active:scale-[0.99] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 shadow-lg shadow-indigo-600/20 transition-all"
              >
                <Plus className="w-4 h-4" />
                Add Money to Pay {formatMoney(fetchedBill.totalPayable, currency)}
              </button>
            ) : (
              <button
                type="button"
                disabled={payingBill}
                onClick={() => void handlePay()}
                className="w-full min-h-[48px] rounded-2xl bg-[#10B981] hover:bg-emerald-500 disabled:opacity-60 active:scale-[0.99] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 shadow-lg shadow-emerald-600/20 transition-all"
              >
                {payingBill ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Processing securely…
                  </>
                ) : (
                  <>
                    <ShieldCheck className="w-4 h-4" />
                    Pay {formatMoney(fetchedBill.totalPayable, currency)} from Wallet
                  </>
                )}
              </button>
            )}
          </div>
        ) : (
          <div className="flex items-center justify-between text-xs y2p-muted">
            <span className="inline-flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-[#10B981]" />
              Wallet Balance
            </span>
            <span className="font-bold y2p-text tabular-nums">
              {formatMoney(balance, currency)}
            </span>
          </div>
        )
      }
    >
      {/* Active Device Location Bar */}
      {paymentState === 'idle' && !selectedBiller && (
        <button
          type="button"
          onClick={onOpenLocationPicker}
          className="mb-3 w-full rounded-2xl y2p-card y2p-card-interactive px-3.5 py-2.5 flex items-center justify-between gap-2.5 text-left transition-all active:scale-[0.99]"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-emerald-50 dark:bg-emerald-500/15 special:bg-emerald-100/80 text-[#10B981] flex items-center justify-center shrink-0">
              {detectingLocation ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <MapPin className="w-4 h-4" />
              )}
            </div>
            <div className="min-w-0">
              <p className="text-xs font-bold y2p-text truncate">
                {detectedLocation
                  ? `${detectedLocation.city}, ${detectedLocation.state}`
                  : detectingLocation
                    ? 'Detecting your city…'
                    : 'Set your city for live DISCOM lookup'}
              </p>
              <p className="text-[10px] y2p-muted truncate">
                {detectedLocation
                  ? `${
                      detectedLocation.source === 'gps'
                        ? 'Live GPS'
                        : detectedLocation.source === 'ip'
                          ? 'IP detected'
                          : 'Manual city'
                    } · Queries live Bharat Connect registry`
                  : 'Tap to detect via GPS or choose city'}
              </p>
            </div>
          </div>
          <span className="text-[11px] font-semibold text-[#4F46E5] dark:text-indigo-300 shrink-0">
            Change
          </span>
        </button>
      )}

      {/* Back navigation bar when inside category or biller */}
      {(selectedCategory || selectedBiller) && paymentState === 'idle' && (
        <button
          type="button"
          onClick={() => {
            if (selectedBiller) {
              setSelectedBiller(null);
              setAccountId('');
              setFetchedBill(null);
              setError(null);
            } else {
              setSelectedCategory(null);
              setSearchQuery('');
              setDebouncedQuery('');
              setIncludeOtherRegions(false);
              setRegistryError(null);
              setError(null);
            }
          }}
          className="mb-3 inline-flex items-center gap-1.5 text-xs font-semibold text-[#4F46E5] dark:text-indigo-300 hover:text-indigo-500 min-h-[36px] px-1"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>{selectedBiller ? 'All billers' : 'All categories'}</span>
        </button>
      )}

      {/* Pending / Failed Settlement Cards */}
      {paymentState === 'pending' && (
        <div className="y2p-card rounded-3xl p-7 border-amber-200! dark:border-amber-400/30! text-center animate-fade-in">
          <div className="mx-auto w-14 h-14 rounded-full bg-amber-50 dark:bg-amber-500/20 text-amber-600 dark:text-amber-300 flex items-center justify-center">
            <Clock className="w-8 h-8" />
          </div>
          <p className="mt-4 text-base font-bold y2p-text">
            BBPS Payment Pending
          </p>
          <p className="mt-1.5 text-xs y2p-text-secondary leading-relaxed">
            {statusMessage}
          </p>
          <p className="mt-3 text-[11px] text-amber-700 dark:text-amber-300 font-medium">
            Your wallet balance was not deducted. A pending receipt is saved in History.
          </p>
        </div>
      )}

      {paymentState === 'failed' && (
        <div className="y2p-card rounded-3xl p-7 border-rose-200! dark:border-rose-400/30! text-center animate-fade-in">
          <div className="mx-auto w-14 h-14 rounded-full bg-rose-50 dark:bg-rose-500/20 text-rose-600 dark:text-rose-300 flex items-center justify-center">
            <AlertCircle className="w-8 h-8" />
          </div>
          <p className="mt-4 text-base font-bold y2p-text">
            BBPS Payment Failed
          </p>
          <p className="mt-1.5 text-xs y2p-text-secondary leading-relaxed">
            {statusMessage}
          </p>
          <p className="mt-3 text-[11px] text-rose-600 dark:text-rose-300 font-medium">
            No amount was charged from your wallet.
          </p>
        </div>
      )}

      {/* Step 1: Category Grid */}
      {paymentState === 'idle' && !selectedCategory && !selectedBiller && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            {CATEGORIES.map((cat) => {
              const Icon = cat.icon;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setSelectedCategory(cat.id)}
                  className="y2p-card y2p-card-interactive rounded-3xl p-4 active:scale-[0.98] text-left transition-all flex flex-col gap-3 min-h-[108px]"
                >
                  <div
                    className={`w-11 h-11 rounded-2xl flex items-center justify-center ${cat.tint}`}
                  >
                    <Icon className="w-5 h-5" />
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-bold y2p-text">
                      {cat.label}
                    </span>
                    <ChevronRight className="w-4 h-4 y2p-muted" />
                  </div>
                </button>
              );
            })}
          </div>

          <div className="rounded-2xl bg-indigo-50/70 dark:bg-indigo-500/12 special:bg-white/55 border border-indigo-100 dark:border-indigo-400/20 special:border-white/75 p-4 flex items-start gap-3">
            <ShieldCheck className="w-5 h-5 text-[#4F46E5] dark:text-indigo-300 shrink-0 mt-0.5" />
            <div className="text-xs leading-relaxed y2p-text-secondary">
              <p className="font-semibold y2p-text">Live Bharat Connect Registry</p>
              <p className="mt-0.5">
                Every biller, serving DISCOM, bill quote, and due date is resolved directly from the real-time Bharat Connect (BBPS) API — no static dummy catalogs.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Step 2: Live Biller Registry Search & DISCOM List */}
      {paymentState === 'idle' && selectedCategory && !selectedBiller && (
        <div className="space-y-3">
          <div className="flex items-center gap-2.5 px-3.5 min-h-[46px] rounded-2xl y2p-input">
            <Search className="w-4 h-4 y2p-muted shrink-0" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={`Search live ${categoryMeta?.label.toLowerCase() ?? ''} billers or DISCOMs…`}
              aria-label="Search live Bharat Connect billers"
              className="flex-1 bg-transparent outline-none text-sm y2p-text placeholder:text-slate-400 dark:placeholder:text-slate-500"
            />
          </div>

          {!loadingBillers && !registryError && (
            <div className="flex items-center justify-between gap-2 px-1">
              <p className="text-[11px] font-medium y2p-muted tabular-nums truncate">
                {RESOLUTION_LABELS[resolutionLevel]} · {localCount} local · {nationalCount} national
              </p>
              {otherCount > 0 && !debouncedQuery && (
                <button
                  type="button"
                  onClick={() => setIncludeOtherRegions((v) => !v)}
                  className="text-[11px] font-semibold text-[#4F46E5] dark:text-indigo-300 hover:underline whitespace-nowrap"
                >
                  {includeOtherRegions
                    ? 'Focus near me'
                    : `Show all regions (+${otherCount})`}
                </button>
              )}
            </div>
          )}

          {fallbackReason && !registryError && (
            <div className="rounded-2xl bg-sky-50/80 dark:bg-sky-500/12 special:bg-sky-50/75 border border-sky-200/80 dark:border-sky-400/25 px-3.5 py-2.5 flex items-start gap-2">
              <Info className="w-3.5 h-3.5 text-sky-700 dark:text-sky-300 shrink-0 mt-0.5" />
              <p className="text-[11px] leading-snug text-sky-900 dark:text-sky-100">
                {fallbackReason}
              </p>
            </div>
          )}

          {loadingBillers ? (
            <div className="y2p-card rounded-3xl p-8 flex flex-col items-center gap-2.5">
              <Loader2 className="w-6 h-6 text-[#4F46E5] animate-spin" />
              <p className="text-xs font-medium y2p-muted text-center">
                Querying live Bharat Connect registry near {detectedLocation?.city || 'you'}…
              </p>
            </div>
          ) : registryError ? (
            <div className="y2p-card rounded-3xl p-6 text-center space-y-3 border-amber-200! dark:border-amber-400/30!">
              <div className="mx-auto w-12 h-12 rounded-2xl bg-amber-50 dark:bg-amber-500/15 text-amber-600 dark:text-amber-300 flex items-center justify-center">
                <ServerCrash className="w-6 h-6" />
              </div>
              <div>
                <p className="text-sm font-bold y2p-text">
                  {registryError.code === 'BBPS_REGISTRY_NOT_CONFIGURED'
                    ? 'Live Bharat Connect Registry Not Connected'
                    : 'Live Registry Temporarily Unavailable'}
                </p>
                <p className="mt-1 text-xs y2p-text-secondary leading-relaxed">
                  {registryError.message}
                </p>
              </div>

              {registryError.requiredSecrets && registryError.requiredSecrets.length > 0 && (
                <div className="rounded-2xl y2p-soft border px-3.5 py-3 text-left">
                  <p className="text-[10px] font-bold uppercase tracking-wide y2p-muted mb-1.5">
                    Required Server Secrets
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {registryError.requiredSecrets.map((name) => (
                      <code
                        key={name}
                        className="px-2 py-1 rounded-lg bg-white dark:bg-white/10 border y2p-divider text-[11px] font-semibold y2p-text"
                      >
                        {name}
                      </code>
                    ))}
                  </div>
                </div>
              )}

              <button
                type="button"
                onClick={handleRetryRegistry}
                className="min-h-[42px] px-5 rounded-xl bg-[#0B1120] hover:bg-slate-800 dark:bg-[#4F46E5] dark:hover:bg-indigo-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Retry Live Sync
              </button>
            </div>
          ) : billers.length === 0 ? (
            <div className="y2p-card rounded-3xl p-6 text-center space-y-2">
              <p className="text-sm font-bold y2p-text">No live billers returned</p>
              <p className="text-xs y2p-muted">
                The live Bharat Connect registry did not return providers for this query. Try switching your city or refreshing.
              </p>
            </div>
          ) : (
            <div className="y2p-card rounded-3xl y2p-divide overflow-hidden">
              {billers.map((biller) => (
                <button
                  key={biller.id}
                  type="button"
                  onClick={() => {
                    setSelectedBiller(biller);
                    setAccountId('');
                    setFetchedBill(null);
                    setError(null);
                  }}
                  className="w-full min-h-[76px] px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-slate-50/70 dark:hover:bg-white/5 special:hover:bg-white/40 transition-colors"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 min-w-0">
                      <p className="text-sm font-bold y2p-text truncate">
                        {biller.name}
                      </p>
                      <span
                        className={`px-1.5 py-0.5 text-[10px] font-bold rounded-md border shrink-0 whitespace-nowrap ${MATCH_TIER_STYLES[biller.matchTier]}`}
                      >
                        {biller.matchLabel}
                      </span>
                    </div>
                    <p className="text-xs y2p-muted mt-0.5 truncate">
                      {biller.coverage || biller.region} · {biller.idLabel}
                    </p>
                    <p className="text-[10px] font-medium text-[#4F46E5] dark:text-indigo-300 mt-0.5 tabular-nums">
                      {biller.bbpsBillerId} · Live registry
                    </p>
                  </div>
                  <ChevronRight className="w-4 h-4 y2p-muted shrink-0" />
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Step 3: Consumer ID Entry & Live Server Bill Fetch */}
      {paymentState === 'idle' && selectedBiller && (
        <div className="space-y-4">
          <div className="y2p-card rounded-3xl p-4">
            <label
              htmlFor="bill-account-id"
              className="block text-xs font-semibold y2p-text-secondary mb-1.5"
            >
              {selectedBiller.idLabel}
            </label>
            <input
              id="bill-account-id"
              type="text"
              value={accountId}
              placeholder={selectedBiller.idPlaceholder}
              onChange={(e) => {
                setAccountId(e.target.value);
                setFetchedBill(null);
                setError(null);
              }}
              className="w-full min-h-[48px] px-3.5 rounded-2xl y2p-input outline-none text-sm font-semibold y2p-text placeholder:text-slate-400 dark:placeholder:text-slate-500 placeholder:font-normal tabular-nums transition-colors"
            />
            <p className="mt-1.5 text-[11px] y2p-muted">
              Format: {selectedBiller.idHint}
            </p>

            <div className="mt-3 flex items-center justify-between gap-2">
              {selectedBiller.sampleId ? (
                <button
                  type="button"
                  onClick={() => {
                    setAccountId(selectedBiller.sampleId);
                    setFetchedBill(null);
                    setError(null);
                  }}
                  className="text-xs font-semibold text-[#4F46E5] dark:text-indigo-300 hover:text-indigo-500 min-h-[32px] tabular-nums"
                >
                  Example: {selectedBiller.sampleId}
                </button>
              ) : (
                <span className="text-[11px] y2p-muted">
                  Live fetch via Bharat Connect
                </span>
              )}

              <button
                type="button"
                disabled={fetchingBill}
                onClick={() => void handleFetchBill()}
                className="min-h-[42px] px-4 rounded-xl bg-[#0B1120] hover:bg-slate-800 dark:bg-[#4F46E5] dark:hover:bg-indigo-500 disabled:opacity-60 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
              >
                {fetchingBill ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    Fetching…
                  </>
                ) : fetchedBill ? (
                  <>
                    <RefreshCw className="w-3.5 h-3.5" />
                    Re-fetch
                  </>
                ) : (
                  'Fetch Live Bill'
                )}
              </button>
            </div>

            {error && !fetchedBill && (
              <p className="mt-2.5 text-xs font-medium text-rose-600 dark:text-rose-400">
                {error}
              </p>
            )}
          </div>

          {fetchedBill && (
            <div className="y2p-card rounded-3xl p-5 border-emerald-200! dark:border-emerald-400/30! animate-fade-in">
              <div className="flex items-start justify-between gap-3 pb-4 border-b y2p-divider">
                <div>
                  <p className="text-xs font-medium y2p-muted">Total Payable</p>
                  <p className="mt-1 text-3xl font-extrabold y2p-text tabular-nums">
                    {formatMoney(fetchedBill.totalPayable, currency)}
                  </p>
                  {dueUrgency && (
                    <p className={`mt-1 text-[11px] font-semibold ${dueUrgency.className}`}>
                      {dueUrgency.label}
                    </p>
                  )}
                </div>
                <div className="text-right shrink-0">
                  <p className="text-xs font-medium y2p-muted inline-flex items-center gap-1">
                    <Calendar className="w-3.5 h-3.5" />
                    Due date
                  </p>
                  <p className="mt-1 text-sm font-bold y2p-text tabular-nums">
                    {formatShortDate(fetchedBill.dueDate)}
                  </p>
                  <p className="mt-0.5 text-[10px] font-semibold text-[#059669] dark:text-emerald-400 inline-flex items-center gap-1">
                    <ShieldCheck className="w-3 h-3" />
                    Live verified quote
                  </p>
                </div>
              </div>

              <div className="mt-3.5 space-y-2.5 text-xs">
                <div className="flex items-center justify-between gap-3">
                  <span className="y2p-muted">Account Holder</span>
                  <span className="font-semibold y2p-text text-right truncate">
                    {fetchedBill.customerName}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <span className="y2p-muted">{selectedBiller.idLabel}</span>
                  <span className="font-semibold y2p-text tabular-nums">
                    {fetchedBill.consumerId}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <span className="y2p-muted">Bill Number</span>
                  <span className="font-semibold y2p-text tabular-nums">
                    {fetchedBill.billNumber}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <span className="y2p-muted">Billing Period</span>
                  <span className="font-semibold y2p-text tabular-nums">
                    {fetchedBill.billPeriod}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <span className="y2p-muted">Bill Date</span>
                  <span className="font-medium y2p-text-secondary tabular-nums">
                    {formatShortDate(fetchedBill.billDate)}
                  </span>
                </div>
                {fetchedBill.lateFee > 0 && (
                  <div className="flex items-center justify-between gap-3 pt-2 border-t y2p-divider">
                    <span className="y2p-muted">
                      Bill {formatMoney(fetchedBill.amount, currency)} + Late fee
                    </span>
                    <span className="font-semibold text-amber-600 dark:text-amber-300 tabular-nums">
                      +{formatMoney(fetchedBill.lateFee, currency)}
                    </span>
                  </div>
                )}
              </div>

              {insufficientBalance && (
                <p className="mt-3 text-xs font-medium text-rose-600 dark:text-rose-400">
                  Wallet balance ({formatMoney(balance, currency)}) is lower than this bill amount.
                </p>
              )}
            </div>
          )}
        </div>
      )}
    </SheetContainer>
  );
}
