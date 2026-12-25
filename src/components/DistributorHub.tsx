import { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  BarChart3,
  CheckCircle2,
  FileText,
  Network,
  RefreshCw,
  Send,
  Store,
  UserPlus,
  Wallet,
  X,
} from 'lucide-react';
import { rbacRepository } from '../repositories/rbacRepository';
import type {
  DistributorOverviewMetrics,
  FundRequestRecord,
  HierarchyUserRecord,
} from '../types/wallet';
import {
  formatINR,
  formatTimestampIST,
  validateEmailAddress,
  validateIndianPhone,
  validatePositiveAmount,
  validateRequiredText,
} from '../utils/enterpriseFormat';
import { ConfirmActionDialog } from './ConfirmActionDialog';
import { DoubleEntryLedger } from './DoubleEntryLedger';

interface DistributorHubProps {
  authToken: string;
  distributorBalance: number;
  onRefreshBalance: () => void;
  onNotify: (text: string, tone?: 'success' | 'error' | 'info') => void;
}

type DistributorTab = 'overview' | 'retailers' | 'requests' | 'ledger';

export function DistributorHub({
  authToken,
  distributorBalance,
  onRefreshBalance,
  onNotify,
}: DistributorHubProps) {
  const [activeTab, setActiveTab] = useState<DistributorTab>('overview');
  const [overview, setOverview] = useState<DistributorOverviewMetrics | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [ledgerRefresh, setLedgerRefresh] = useState(0);

  // Allocate Float Modal + confirmation
  const [allocRetailer, setAllocRetailer] = useState<HierarchyUserRecord | null>(null);
  const [allocAmount, setAllocAmount] = useState('');
  const [allocNote, setAllocNote] = useState('');
  const [allocError, setAllocError] = useState<string | null>(null);
  const [confirmAllocOpen, setConfirmAllocOpen] = useState(false);
  const [submittingAlloc, setSubmittingAlloc] = useState(false);

  // Onboard Retailer Modal
  const [showOnboard, setShowOnboard] = useState(false);
  const [newName, setNewName] = useState('');
  const [newBusiness, setNewBusiness] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [newHandle, setNewHandle] = useState('');
  const [newInitialFloat, setNewInitialFloat] = useState('');
  const [onboardError, setOnboardError] = useState<string | null>(null);
  const [onboarding, setOnboarding] = useState(false);

  // Fund Request decision confirmation
  const [requestDecision, setRequestDecision] = useState<{
    request: FundRequestRecord;
    decision: 'APPROVED' | 'REJECTED';
  } | null>(null);
  const [decidingRequest, setDecidingRequest] = useState(false);

  const loadData = useCallback(async () => {
    if (!authToken) return;
    setLoading(true);
    setError(null);
    try {
      const ov = await rbacRepository.getDistributorOverview();
      setOverview(ov);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load distributor dashboard.');
    } finally {
      setLoading(false);
    }
  }, [authToken]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const effectiveBalance = overview?.walletBalance ?? distributorBalance;
  const maxTrendVolume = Math.max(1, ...(overview?.territoryTrends.map((t) => t.volume) || [1]));

  const handleOpenAlloc = (r: HierarchyUserRecord) => {
    setAllocRetailer(r);
    setAllocAmount('');
    setAllocNote('');
    setAllocError(null);
  };

  const handleValidateAlloc = (e: React.FormEvent) => {
    e.preventDefault();
    const err = validatePositiveAmount(allocAmount, 1, Math.max(1, effectiveBalance));
    if (err) {
      setAllocError(
        Number(allocAmount) > effectiveBalance
          ? `Insufficient balance. Available float: ${formatINR(effectiveBalance, { decimals: 2 })}.`
          : err
      );
      return;
    }
    setAllocError(null);
    setConfirmAllocOpen(true);
  };

  const handleConfirmAlloc = async () => {
    if (!allocRetailer) return;
    setSubmittingAlloc(true);
    try {
      const amount = Number(allocAmount);
      const res = await rbacRepository.allocateFloat(allocRetailer.userId, amount, allocNote.trim() || undefined);
      onNotify(`Transferred ${formatINR(amount)} to ${allocRetailer.fullName} (Ref: ${res.referenceId}).`, 'success');
      setConfirmAllocOpen(false);
      setAllocRetailer(null);
      setLedgerRefresh((n) => n + 1);
      onRefreshBalance();
      await loadData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Float allocation failed.', 'error');
    } finally {
      setSubmittingAlloc(false);
    }
  };

  const handleOnboard = async (e: React.FormEvent) => {
    e.preventDefault();
    const nameErr = validateRequiredText(newName, 'Retailer name');
    const bizErr = validateRequiredText(newBusiness, 'Business name');
    const emailErr = validateEmailAddress(newEmail);
    const phoneErr = validateIndianPhone(newPhone);
    const floatErr = newInitialFloat.trim()
      ? validatePositiveAmount(newInitialFloat, 0, Math.max(0, effectiveBalance))
      : null;

    if (nameErr || bizErr || emailErr || phoneErr || floatErr) {
      setOnboardError(nameErr || bizErr || emailErr || phoneErr || floatErr);
      return;
    }
    setOnboardError(null);
    setOnboarding(true);
    try {
      await rbacRepository.onboardRetailer({
        fullName: newName.trim(),
        businessName: newBusiness.trim(),
        email: newEmail.trim(),
        phone: newPhone.trim(),
        handle: newHandle.trim(),
        initialFloat: newInitialFloat.trim() ? Number(newInitialFloat) : 0,
      });
      onNotify(`Onboarded retailer ${newName.trim()}.`, 'success');
      setShowOnboard(false);
      setNewName('');
      setNewBusiness('');
      setNewEmail('');
      setNewPhone('');
      setNewHandle('');
      setNewInitialFloat('');
      setLedgerRefresh((n) => n + 1);
      onRefreshBalance();
      await loadData();
    } catch (err) {
      setOnboardError(err instanceof Error ? err.message : 'Failed to onboard retailer.');
    } finally {
      setOnboarding(false);
    }
  };

  const confirmRequestDecision = async (reason: string) => {
    if (!requestDecision) return;
    setDecidingRequest(true);
    try {
      await rbacRepository.decideFundRequest(
        requestDecision.request.requestId,
        requestDecision.decision,
        reason || 'Processed by Distributor.'
      );
      onNotify(
        `Fund request ${requestDecision.decision} for ${requestDecision.request.retailerName}.`,
        requestDecision.decision === 'APPROVED' ? 'success' : 'info'
      );
      setRequestDecision(null);
      setLedgerRefresh((n) => n + 1);
      onRefreshBalance();
      await loadData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to process request.', 'error');
    } finally {
      setDecidingRequest(false);
    }
  };

  const tabs: Array<{ id: DistributorTab; label: string; icon: React.ReactNode }> = [
    { id: 'overview', label: 'Overview & Trends', icon: <BarChart3 className="w-3.5 h-3.5" /> },
    { id: 'retailers', label: `Retailers (${overview?.totalRetailersManaged ?? 0})`, icon: <Store className="w-3.5 h-3.5" /> },
    { id: 'requests', label: `Fund Requests (${overview?.pendingFundRequests ?? 0})`, icon: <Wallet className="w-3.5 h-3.5" /> },
    { id: 'ledger', label: 'Territory Ledger', icon: <FileText className="w-3.5 h-3.5" /> },
  ];

  return (
    <div className="space-y-5 pb-12">
      {/* Header Banner */}
      <div className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-emerald-950 via-teal-900 to-slate-900 p-5 sm:p-6 text-white shadow-xl border border-emerald-500/20">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="w-11 h-11 rounded-2xl bg-emerald-500/20 border border-emerald-400/30 flex items-center justify-center shrink-0">
              <Network className="w-6 h-6 text-emerald-300" />
            </div>
            <div>
              <h2 className="text-lg sm:text-xl font-black tracking-tight">Distributor Network Console</h2>
              <p className="text-xs text-emerald-100/80 mt-0.5">
                Working float balance, retailer performance, fund requests & territory analytics
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={() => {
                setOnboardError(null);
                setShowOnboard(true);
              }}
              className="px-3.5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <UserPlus className="w-3.5 h-3.5" />
              Onboard Retailer
            </button>
            <button
              type="button"
              onClick={() => {
                void loadData();
                setLedgerRefresh((n) => n + 1);
              }}
              className="px-3 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveTab(tab.id)}
            className={`px-3.5 py-2 rounded-xl text-xs font-bold whitespace-nowrap flex items-center gap-1.5 cursor-pointer transition-all ${
              activeTab === tab.id
                ? 'bg-[var(--y2p-accent)] text-white shadow-sm'
                : 'y2p-card text-[var(--y2p-muted)] hover:text-[var(--y2p-text)]'
            }`}
          >
            {tab.icon}
            {tab.label}
          </button>
        ))}
      </div>

      {/* Error Banner */}
      {error && (
        <div className="p-3.5 rounded-2xl bg-rose-500/10 border border-rose-500/25 flex items-center justify-between gap-3 text-xs text-rose-600 dark:text-rose-400">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
          <button type="button" onClick={() => void loadData()} className="px-3 py-1 rounded-lg bg-rose-500/20 font-semibold cursor-pointer">
            Retry
          </button>
        </div>
      )}

      {/* KPI Row */}
      {loading && !overview ? (
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
          {[1, 2, 3, 4, 5].map((n) => (
            <div key={n} className="h-24 rounded-2xl y2p-card animate-pulse" />
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
          <div className="y2p-card rounded-2xl p-4">
            <div className="text-[10px] font-semibold uppercase text-[var(--y2p-muted)]">Wallet Balance (Float)</div>
            <div className="text-lg font-black text-[var(--y2p-text)] mt-1 tabular-nums">
              {formatINR(effectiveBalance, { decimals: 2 })}
            </div>
          </div>
          <div className="y2p-card rounded-2xl p-4">
            <div className="text-[10px] font-semibold uppercase text-[var(--y2p-muted)]">Retailers Managed</div>
            <div className="text-lg font-black text-[var(--y2p-text)] mt-1 tabular-nums">
              {overview?.totalRetailersManaged ?? 0}
            </div>
            <div className="text-[10px] text-[var(--y2p-muted)]">{overview?.activeRetailers ?? 0} active</div>
          </div>
          <div className="y2p-card rounded-2xl p-4">
            <div className="text-[10px] font-semibold uppercase text-[var(--y2p-muted)]">Daily Network Volume</div>
            <div className="text-lg font-black text-[var(--y2p-text)] mt-1 tabular-nums">
              {formatINR(overview?.dailyNetworkVolume ?? 0)}
            </div>
          </div>
          <div className="y2p-card rounded-2xl p-4">
            <div className="text-[10px] font-semibold uppercase text-[var(--y2p-muted)]">Commission Earned</div>
            <div className="text-lg font-black text-emerald-600 dark:text-emerald-400 mt-1 tabular-nums">
              {formatINR(overview?.commissionEarned ?? 0, { decimals: 2 })}
            </div>
          </div>
          <div className="y2p-card rounded-2xl p-4 col-span-2 lg:col-span-1">
            <div className="text-[10px] font-semibold uppercase text-[var(--y2p-muted)]">Pending Fund Requests</div>
            <div className="text-lg font-black text-amber-500 mt-1 tabular-nums">
              {overview?.pendingFundRequests ?? 0}
            </div>
          </div>
        </div>
      )}

      {/* TAB: OVERVIEW & TERRITORY TRENDS */}
      {activeTab === 'overview' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="y2p-card rounded-2xl p-4 sm:p-5 space-y-4">
            <div>
              <h3 className="text-sm font-bold">7-Day Territory Transaction Volume</h3>
              <p className="text-[11px] text-[var(--y2p-muted)]">Aggregated directly from verified ledger entries</p>
            </div>
            {overview && overview.territoryTrends.some((t) => t.volume > 0) ? (
              <div className="flex items-end gap-2 h-40 pt-2">
                {overview.territoryTrends.map((pt) => {
                  const pct = Math.max(4, Math.round((pt.volume / maxTrendVolume) * 100));
                  return (
                    <div key={pt.dateKey} className="flex-1 flex flex-col items-center justify-end h-full gap-1.5">
                      <div className="text-[9px] font-semibold text-[var(--y2p-muted)] tabular-nums">
                        {pt.volume > 0 ? formatINR(pt.volume) : '₹0'}
                      </div>
                      <div className="w-full rounded-t-lg bg-[var(--y2p-accent)]/85 transition-all" style={{ height: `${pct}%` }} />
                      <div className="text-[10px] text-[var(--y2p-muted)]">{pt.dateLabel}</div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="h-40 rounded-xl y2p-soft flex flex-col items-center justify-center text-center px-4">
                <BarChart3 className="w-7 h-7 text-[var(--y2p-muted)] opacity-50 mb-1.5" />
                <p className="text-xs font-semibold">No territory transactions recorded yet</p>
                <p className="text-[11px] text-[var(--y2p-muted)]">Daily volume bars populate automatically from live activity.</p>
              </div>
            )}
          </div>

          <div className="y2p-card rounded-2xl p-4 sm:p-5 space-y-3">
            <h3 className="text-sm font-bold">Retailer Performance Summary</h3>
            {!overview || overview.retailers.length === 0 ? (
              <div className="py-10 text-center rounded-xl y2p-soft text-xs text-[var(--y2p-muted)] space-y-2">
                <p className="font-semibold text-[var(--y2p-text)]">No retailers onboarded yet</p>
                <p>Use &ldquo;Onboard Retailer&rdquo; to register your first retail partner.</p>
              </div>
            ) : (
              <div className="space-y-2">
                {overview.retailers.slice(0, 6).map((r) => (
                  <div key={r.userId} className="p-3 rounded-xl y2p-soft flex items-center justify-between gap-3 text-xs">
                    <div className="min-w-0">
                      <div className="font-bold truncate">{r.businessName || r.fullName}</div>
                      <div className="text-[10px] text-[var(--y2p-muted)]">
                        {r.fullName} · KYC: {r.kycStatus}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="font-bold tabular-nums">{formatINR(r.walletBalance, { decimals: 2 })}</div>
                      <button
                        type="button"
                        onClick={() => handleOpenAlloc(r)}
                        className="text-[10px] font-semibold text-[var(--y2p-accent)] hover:underline cursor-pointer"
                      >
                        Transfer Float
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB: RETAILERS */}
      {activeTab === 'retailers' && (
        <div className="y2p-card rounded-2xl p-4 sm:p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-sm font-bold">Assigned Retailers</h3>
              <p className="text-[11px] text-[var(--y2p-muted)]">
                Total downline float: {formatINR(overview?.totalDownlineFloat ?? 0, { decimals: 2 })}
              </p>
            </div>
          </div>
          {!overview || overview.retailers.length === 0 ? (
            <div className="py-12 text-center rounded-xl y2p-soft text-xs text-[var(--y2p-muted)]">
              No retailers assigned to your network yet.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {overview.retailers.map((r) => (
                <div key={r.userId} className="p-4 rounded-2xl y2p-soft space-y-3 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="font-bold text-sm">{r.businessName || r.fullName}</div>
                      <div className="text-[11px] text-[var(--y2p-muted)]">{r.fullName} · {r.phone || r.email}</div>
                    </div>
                    <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded y2p-card">
                      {r.accountStatus}
                    </span>
                  </div>
                  <div className="flex items-center justify-between pt-2 border-t border-[var(--y2p-border)]">
                    <div>
                      <div className="text-[10px] text-[var(--y2p-muted)]">Current Float</div>
                      <div className="font-black text-sm tabular-nums">{formatINR(r.walletBalance, { decimals: 2 })}</div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleOpenAlloc(r)}
                      className="px-3 py-2 rounded-xl bg-[var(--y2p-accent)] text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                    >
                      <Send className="w-3.5 h-3.5" />
                      Send Float
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB: FUND REQUESTS */}
      {activeTab === 'requests' && (
        <div className="y2p-card rounded-2xl p-4 sm:p-5 space-y-4">
          <h3 className="text-sm font-bold">Retailer Fund Transfer / Load Queue</h3>
          {!overview || overview.fundRequests.length === 0 ? (
            <div className="py-12 text-center rounded-xl y2p-soft space-y-1 text-xs text-[var(--y2p-muted)]">
              <CheckCircle2 className="w-8 h-8 text-emerald-500 mx-auto opacity-60" />
              <p className="font-semibold text-[var(--y2p-text)]">No fund requests queued</p>
              <p>Requests submitted by your retailers appear here for approval.</p>
            </div>
          ) : (
            <div className="space-y-2.5">
              {overview.fundRequests.map((req) => (
                <div key={req.requestId} className="p-3.5 rounded-xl y2p-soft flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                  <div>
                    <div className="font-bold">
                      {req.retailerName} <span className="font-normal text-[var(--y2p-muted)]">({req.businessName})</span>
                    </div>
                    <div className="text-[11px] font-mono text-[var(--y2p-muted)]">
                      {req.paymentMode} · UTR/Ref: {req.referenceNumber}
                    </div>
                    <div className="text-[10px] text-[var(--y2p-muted)]">{formatTimestampIST(req.createdAt)}</div>
                  </div>
                  <div className="flex items-center gap-3">
                    <div className="font-black text-sm tabular-nums">{formatINR(req.amount, { decimals: 2 })}</div>
                    {req.status === 'PENDING' ? (
                      <div className="flex gap-1.5">
                        <button
                          type="button"
                          onClick={() => setRequestDecision({ request: req, decision: 'APPROVED' })}
                          className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white font-bold cursor-pointer"
                        >
                          Approve
                        </button>
                        <button
                          type="button"
                          onClick={() => setRequestDecision({ request: req, decision: 'REJECTED' })}
                          className="px-3 py-1.5 rounded-lg bg-rose-600 text-white font-bold cursor-pointer"
                        >
                          Reject
                        </button>
                      </div>
                    ) : (
                      <span className="text-[10px] font-bold uppercase px-2 py-1 rounded y2p-card">{req.status}</span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB: LEDGER */}
      {activeTab === 'ledger' && (
        <DoubleEntryLedger
          role="distributor"
          title="Territory Double-Entry Ledger"
          subtitle="Scoped strictly to your distributor hub and assigned retail network"
          refreshSignal={ledgerRefresh}
          onNotify={(text, tone) => onNotify(text, tone)}
        />
      )}

      {/* ALLOCATE FLOAT MODAL */}
      {allocRetailer && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 p-4">
          <div className="y2p-card w-full max-w-md rounded-2xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold">Transfer Working Float</h3>
                <p className="text-[11px] text-[var(--y2p-muted)]">To {allocRetailer.businessName || allocRetailer.fullName}</p>
              </div>
              <button type="button" onClick={() => setAllocRetailer(null)} className="w-8 h-8 rounded-full y2p-soft flex items-center justify-center cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleValidateAlloc} className="space-y-3 text-xs">
              <div className="p-3 rounded-xl y2p-soft flex justify-between">
                <span className="text-[var(--y2p-muted)]">Available Float</span>
                <span className="font-bold tabular-nums">{formatINR(effectiveBalance, { decimals: 2 })}</span>
              </div>
              <label className="block">
                <span className="text-[10px] font-semibold uppercase text-[var(--y2p-muted)]">Transfer Amount (₹) *</span>
                <input
                  type="number"
                  min={1}
                  step="0.01"
                  value={allocAmount}
                  onChange={(e) => setAllocAmount(e.target.value)}
                  placeholder="Enter amount"
                  className="y2p-input w-full mt-1 px-3 py-2 rounded-xl"
                  required
                />
              </label>
              <label className="block">
                <span className="text-[10px] font-semibold uppercase text-[var(--y2p-muted)]">Remarks (Optional)</span>
                <input
                  value={allocNote}
                  onChange={(e) => setAllocNote(e.target.value)}
                  placeholder="e.g., Working capital refill"
                  className="y2p-input w-full mt-1 px-3 py-2 rounded-xl"
                />
              </label>
              {allocError && <p className="text-[11px] text-rose-500 font-medium">{allocError}</p>}
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setAllocRetailer(null)} className="px-4 py-2 rounded-xl y2p-soft font-semibold cursor-pointer">
                  Cancel
                </button>
                <button type="submit" className="px-4 py-2 rounded-xl bg-[var(--y2p-accent)] text-white font-bold cursor-pointer">
                  Review Transfer
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ONBOARD RETAILER MODAL */}
      {showOnboard && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 p-4">
          <div className="y2p-card w-full max-w-md rounded-2xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold">Onboard New Retailer</h3>
              <button type="button" onClick={() => setShowOnboard(false)} className="w-8 h-8 rounded-full y2p-soft flex items-center justify-center cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleOnboard} className="space-y-3 text-xs">
              <label className="block">
                <span className="text-[10px] font-semibold uppercase text-[var(--y2p-muted)]">Owner Full Name *</span>
                <input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="Owner legal name" className="y2p-input w-full mt-1 px-3 py-2 rounded-xl" required />
              </label>
              <label className="block">
                <span className="text-[10px] font-semibold uppercase text-[var(--y2p-muted)]">Business / Store Name *</span>
                <input value={newBusiness} onChange={(e) => setNewBusiness(e.target.value)} placeholder="Registered shop name" className="y2p-input w-full mt-1 px-3 py-2 rounded-xl" required />
              </label>
              <div className="grid grid-cols-2 gap-2.5">
                <label className="block">
                  <span className="text-[10px] font-semibold uppercase text-[var(--y2p-muted)]">Email Address *</span>
                  <input type="email" value={newEmail} onChange={(e) => setNewEmail(e.target.value)} placeholder="owner@domain.com" className="y2p-input w-full mt-1 px-3 py-2 rounded-xl" required />
                </label>
                <label className="block">
                  <span className="text-[10px] font-semibold uppercase text-[var(--y2p-muted)]">Mobile (10 digits) *</span>
                  <input value={newPhone} onChange={(e) => setNewPhone(e.target.value)} placeholder="10-digit mobile" className="y2p-input w-full mt-1 px-3 py-2 rounded-xl" required />
                </label>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <label className="block">
                  <span className="text-[10px] font-semibold uppercase text-[var(--y2p-muted)]">Handle (Optional)</span>
                  <input value={newHandle} onChange={(e) => setNewHandle(e.target.value)} placeholder="@store.u2pay" className="y2p-input w-full mt-1 px-3 py-2 rounded-xl" />
                </label>
                <label className="block">
                  <span className="text-[10px] font-semibold uppercase text-[var(--y2p-muted)]">Opening Float (₹)</span>
                  <input type="number" min={0} value={newInitialFloat} onChange={(e) => setNewInitialFloat(e.target.value)} placeholder="0" className="y2p-input w-full mt-1 px-3 py-2 rounded-xl" />
                </label>
              </div>
              {onboardError && <p className="text-[11px] text-rose-500 font-medium">{onboardError}</p>}
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setShowOnboard(false)} className="px-4 py-2 rounded-xl y2p-soft font-semibold cursor-pointer">
                  Cancel
                </button>
                <button type="submit" disabled={onboarding} className="px-4 py-2 rounded-xl bg-[var(--y2p-accent)] text-white font-bold cursor-pointer disabled:opacity-60">
                  {onboarding ? 'Onboarding...' : 'Onboard Retailer'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* CONFIRMATION DIALOGS */}
      <ConfirmActionDialog
        open={confirmAllocOpen}
        title="Confirm Float Transfer"
        description="This immediately deducts from your distributor wallet and credits the selected retailer."
        confirmLabel="Transfer Float"
        tone="warning"
        busy={submittingAlloc}
        details={
          allocRetailer
            ? [
                { label: 'Retailer', value: allocRetailer.fullName },
                { label: 'Amount', value: formatINR(Number(allocAmount) || 0, { decimals: 2 }) },
                { label: 'Remaining Balance', value: formatINR(Math.max(0, effectiveBalance - (Number(allocAmount) || 0)), { decimals: 2 }) },
              ]
            : undefined
        }
        onConfirm={handleConfirmAlloc}
        onCancel={() => setConfirmAllocOpen(false)}
      />

      <ConfirmActionDialog
        open={Boolean(requestDecision)}
        title={requestDecision?.decision === 'APPROVED' ? 'Approve Fund Request' : 'Reject Fund Request'}
        description={
          requestDecision?.decision === 'APPROVED'
            ? 'Approving transfers float immediately from your distributor balance.'
            : 'Provide clear notes explaining why this request is rejected.'
        }
        confirmLabel={requestDecision?.decision === 'APPROVED' ? 'Approve & Transfer' : 'Reject Request'}
        tone={requestDecision?.decision === 'APPROVED' ? 'primary' : 'danger'}
        showReasonField
        requireReason={requestDecision?.decision === 'REJECTED'}
        busy={decidingRequest}
        details={
          requestDecision
            ? [
                { label: 'Retailer', value: requestDecision.request.retailerName },
                { label: 'UTR/Ref', value: requestDecision.request.referenceNumber },
                { label: 'Amount', value: formatINR(requestDecision.request.amount, { decimals: 2 }) },
              ]
            : undefined
        }
        onConfirm={confirmRequestDecision}
        onCancel={() => setRequestDecision(null)}
      />
    </div>
  );
}
