import { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  Droplets,
  FileText,
  Flame,
  GraduationCap,
  QrCode,
  Receipt,
  RefreshCw,
  SendHorizontal,
  ShieldCheck,
  Smartphone,
  Store,
  Tv,
  Upload,
  Wallet,
  Wifi,
  X,
  Zap,
} from 'lucide-react';
import { rbacRepository } from '../repositories/rbacRepository';
import type {
  ActiveModal,
  CurrencyConfig,
  KycDocumentMeta,
  RetailerOverviewMetrics,
  UserProfile,
  UtilityCategoryId,
} from '../types/wallet';
import {
  formatINR,
  formatTimestampIST,
  validateIndianPhone,
  validatePositiveAmount,
  validateRequiredText,
} from '../utils/enterpriseFormat';
import { DoubleEntryLedger } from './DoubleEntryLedger';

interface RetailerTerminalProps {
  authToken: string;
  userProfile: UserProfile;
  balance: number;
  currency: CurrencyConfig;
  onOpenModal: (modal: ActiveModal) => void;
  onOpenBillCategory: (category: UtilityCategoryId) => void;
  onRefreshBalance: () => void;
  onNotify: (text: string, tone?: 'success' | 'error' | 'info') => void;
}

type RetailerTab = 'services' | 'ledger' | 'dayend';

export function RetailerTerminal({
  authToken,
  userProfile,
  balance,
  onOpenModal,
  onOpenBillCategory,
  onRefreshBalance,
  onNotify,
}: RetailerTerminalProps) {
  const [activeTab, setActiveTab] = useState<RetailerTab>('services');
  const [overview, setOverview] = useState<RetailerOverviewMetrics | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [ledgerRefresh, setLedgerRefresh] = useState(0);

  // Fund Request Modal
  const [showFundReq, setShowFundReq] = useState(false);
  const [reqAmount, setReqAmount] = useState('');
  const [reqRef, setReqRef] = useState('');
  const [reqMode, setReqMode] = useState<'NEFT' | 'RTGS' | 'IMPS' | 'UPI'>('IMPS');
  const [reqNote, setReqNote] = useState('');
  const [reqError, setReqError] = useState<string | null>(null);
  const [submittingReq, setSubmittingReq] = useState(false);

  // KYC Submission Modal
  const [showKyc, setShowKyc] = useState(false);
  const [kycBusiness, setKycBusiness] = useState(userProfile.businessName || '');
  const [kycPhone, setKycPhone] = useState('');
  const [kycDocType, setKycDocType] = useState<KycDocumentMeta['docType']>('PAN');
  const [kycDocNum, setKycDocNum] = useState('');
  const [kycFileName, setKycFileName] = useState('');
  const [kycError, setKycError] = useState<string | null>(null);
  const [submittingKyc, setSubmittingKyc] = useState(false);

  const loadOverview = useCallback(async () => {
    if (!authToken) return;
    setLoading(true);
    setError(null);
    try {
      const ov = await rbacRepository.getRetailerOverview();
      setOverview(ov);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load retailer terminal metrics.');
    } finally {
      setLoading(false);
    }
  }, [authToken]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const effectiveBalance = overview?.availableWalletBalance ?? balance;
  const threshold = overview?.lowBalanceThreshold ?? 2000;
  const isLowBalance = effectiveBalance < threshold;

  const handleSubmitFundRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    const amtErr = validatePositiveAmount(reqAmount, 100, 1000000);
    const refErr = validateRequiredText(reqRef, 'Bank UTR / Reference number', 6, 64);
    if (amtErr || refErr) {
      setReqError(amtErr || refErr);
      return;
    }
    setReqError(null);
    setSubmittingReq(true);
    try {
      await rbacRepository.createFundRequest({
        amount: Number(reqAmount),
        referenceNumber: reqRef.trim(),
        paymentMode: reqMode,
        note: reqNote.trim() || undefined,
      });
      onNotify('Fund load request submitted for approval.', 'success');
      setShowFundReq(false);
      setReqAmount('');
      setReqRef('');
      setReqNote('');
      await loadOverview();
    } catch (err) {
      setReqError(err instanceof Error ? err.message : 'Failed to submit fund request.');
    } finally {
      setSubmittingReq(false);
    }
  };

  const handleSubmitKyc = async (e: React.FormEvent) => {
    e.preventDefault();
    const bizErr = validateRequiredText(kycBusiness, 'Business name', 2, 100);
    const phoneErr = kycPhone.trim() ? validateIndianPhone(kycPhone) : null;
    const docErr = validateRequiredText(kycDocNum, 'Masked document number', 4, 40);
    const fileErr = validateRequiredText(kycFileName, 'Document file name', 3, 120);
    if (bizErr || phoneErr || docErr || fileErr) {
      setKycError(bizErr || phoneErr || docErr || fileErr);
      return;
    }
    setKycError(null);
    setSubmittingKyc(true);
    try {
      await rbacRepository.submitKyc({
        businessName: kycBusiness.trim(),
        phone: kycPhone.trim() || undefined,
        documents: [
          {
            docType: kycDocType,
            documentNumberMasked: kycDocNum.trim(),
            fileName: kycFileName.trim(),
          },
        ],
      });
      onNotify('KYC document metadata submitted for Admin verification.', 'success');
      setShowKyc(false);
      await loadOverview();
    } catch (err) {
      setKycError(err instanceof Error ? err.message : 'Failed to submit KYC.');
    } finally {
      setSubmittingKyc(false);
    }
  };

  const quickServices: Array<{
    label: string;
    subtitle: string;
    icon: React.ReactNode;
    onClick: () => void;
  }> = [
    { label: 'Payments / Top-Up', subtitle: 'Add float via PayU', icon: <Wallet className="w-5 h-5" />, onClick: () => onOpenModal('add_money') },
    { label: 'Scan & Pay QR', subtitle: 'Merchant QR', icon: <QrCode className="w-5 h-5" />, onClick: () => onOpenModal('qr') },
    { label: 'Send Transfer', subtitle: 'Wallet / P2P', icon: <SendHorizontal className="w-5 h-5" />, onClick: () => onOpenModal('p2p') },
    { label: 'Mobile Recharge', subtitle: 'Prepaid & MNP', icon: <Smartphone className="w-5 h-5" />, onClick: () => onOpenModal('recharge') },
    { label: 'Electricity', subtitle: 'BBPS Utility', icon: <Zap className="w-5 h-5" />, onClick: () => onOpenBillCategory('electricity') },
    { label: 'Water Bill', subtitle: 'Municipal', icon: <Droplets className="w-5 h-5" />, onClick: () => onOpenBillCategory('water') },
    { label: 'Gas Bill', subtitle: 'Piped / Cylinder', icon: <Flame className="w-5 h-5" />, onClick: () => onOpenBillCategory('gas') },
    { label: 'Broadband', subtitle: 'Fiber / Wi-Fi', icon: <Wifi className="w-5 h-5" />, onClick: () => onOpenBillCategory('broadband') },
    { label: 'DTH', subtitle: 'TV Recharge', icon: <Tv className="w-5 h-5" />, onClick: () => onOpenBillCategory('dth') },
    { label: 'Fees', subtitle: 'School / Society', icon: <GraduationCap className="w-5 h-5" />, onClick: () => onOpenModal('fees') },
  ];

  return (
    <div className="space-y-5 pb-12">
      {/* Header Banner */}
      <div className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-blue-950 via-indigo-900 to-slate-900 p-5 sm:p-6 text-white shadow-xl border border-blue-400/20">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="w-11 h-11 rounded-2xl bg-blue-500/20 border border-blue-400/30 flex items-center justify-center shrink-0">
              <Store className="w-6 h-6 text-blue-200" />
            </div>
            <div>
              <h2 className="text-lg sm:text-xl font-black tracking-tight">
                {userProfile.businessName || `${userProfile.firstName}'s Counter`}
              </h2>
              <p className="text-xs text-blue-100/80 mt-0.5">
                Parent Distributor: {overview?.parentDistributorName || userProfile.distributorName || 'Unassigned'} · KYC:{' '}
                {overview?.kycStatus || 'NOT_SUBMITTED'}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={() => setShowFundReq(true)}
              className="px-3.5 py-2 rounded-xl bg-blue-500 hover:bg-blue-600 text-white text-xs font-bold cursor-pointer"
            >
              Request Float
            </button>
            <button
              type="button"
              onClick={() => setShowKyc(true)}
              className="px-3 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              KYC
            </button>
            <button
              type="button"
              onClick={() => {
                onRefreshBalance();
                void loadOverview();
                setLedgerRefresh((n) => n + 1);
              }}
              className="p-2 rounded-xl bg-white/10 hover:bg-white/15 cursor-pointer"
              aria-label="Refresh retailer terminal"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>
      </div>

      {/* Low Balance Alert Banner */}
      {isLowBalance && (
        <div className="p-3.5 rounded-2xl bg-amber-500/15 border border-amber-500/30 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-amber-700 dark:text-amber-300">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>
              Low wallet balance ({formatINR(effectiveBalance, { decimals: 2 })}). Keep above {formatINR(threshold)} to prevent service interruptions.
            </span>
          </div>
          <button
            type="button"
            onClick={() => setShowFundReq(true)}
            className="px-3 py-1 rounded-lg bg-amber-500 text-white font-bold cursor-pointer shrink-0 self-start"
          >
            Request Funds
          </button>
        </div>
      )}

      {/* Error Banner */}
      {error && (
        <div className="p-3.5 rounded-2xl bg-rose-500/10 border border-rose-500/25 flex items-center justify-between gap-3 text-xs text-rose-600 dark:text-rose-400">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
          <button type="button" onClick={() => void loadOverview()} className="px-3 py-1 rounded-lg bg-rose-500/20 font-semibold cursor-pointer">
            Retry
          </button>
        </div>
      )}

      {/* KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="y2p-card rounded-2xl p-4">
          <div className="text-[10px] font-semibold uppercase text-[var(--y2p-muted)]">Available Balance</div>
          <div className="text-lg font-black text-[var(--y2p-text)] mt-1 tabular-nums">
            {formatINR(effectiveBalance, { decimals: 2 })}
          </div>
        </div>
        <div className="y2p-card rounded-2xl p-4">
          <div className="text-[10px] font-semibold uppercase text-[var(--y2p-muted)]">Today&apos;s Transactions</div>
          <div className="text-lg font-black text-[var(--y2p-text)] mt-1 tabular-nums">
            {overview?.todayTransactionsCount ?? 0}
          </div>
          <div className="text-[10px] text-[var(--y2p-muted)] tabular-nums">
            Vol: {formatINR(overview?.todayTransactionsVolume ?? 0)}
          </div>
        </div>
        <div className="y2p-card rounded-2xl p-4">
          <div className="text-[10px] font-semibold uppercase text-[var(--y2p-muted)]">Today&apos;s Commission</div>
          <div className="text-lg font-black text-emerald-600 dark:text-emerald-400 mt-1 tabular-nums">
            {formatINR(overview?.todayCommission ?? 0, { decimals: 2 })}
          </div>
        </div>
        <div className="y2p-card rounded-2xl p-4">
          <div className="text-[10px] font-semibold uppercase text-[var(--y2p-muted)]">Failed / Pending Action</div>
          <div className="text-lg font-black text-rose-500 mt-1 tabular-nums">
            {overview?.failedOrPendingCount ?? 0}
          </div>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
        {[
          { id: 'services' as const, label: 'Core Services', icon: <Receipt className="w-3.5 h-3.5" /> },
          { id: 'ledger' as const, label: 'Passbook & Ledger', icon: <FileText className="w-3.5 h-3.5" /> },
          { id: 'dayend' as const, label: 'Day-End Book', icon: <BookOpen className="w-3.5 h-3.5" /> },
        ].map((tab) => (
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

      {/* TAB: CORE SERVICES & RECENT CUSTOMER TRANSACTIONS */}
      {activeTab === 'services' && (
        <div className="space-y-4">
          <div className="y2p-card rounded-2xl p-4 sm:p-5 space-y-3">
            <h3 className="text-sm font-bold">Quick Counter Services</h3>
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
              {quickServices.map((svc) => (
                <button
                  key={svc.label}
                  type="button"
                  onClick={svc.onClick}
                  className="p-3 rounded-2xl y2p-soft hover:opacity-85 transition-opacity text-left space-y-2 cursor-pointer"
                >
                  <div className="w-9 h-9 rounded-xl bg-[var(--y2p-accent)]/15 text-[var(--y2p-accent)] flex items-center justify-center">
                    {svc.icon}
                  </div>
                  <div>
                    <div className="text-xs font-bold leading-tight">{svc.label}</div>
                    <div className="text-[10px] text-[var(--y2p-muted)]">{svc.subtitle}</div>
                  </div>
                </button>
              ))}
            </div>
          </div>

          <div className="y2p-card rounded-2xl p-4 sm:p-5 space-y-3">
            <h3 className="text-sm font-bold">Recent Customer Transactions</h3>
            {!overview || overview.recentTransactions.length === 0 ? (
              <div className="py-10 text-center rounded-xl y2p-soft text-xs text-[var(--y2p-muted)]">
                No transactions recorded yet. Execute a recharge, bill payment, or transfer to see live records.
              </div>
            ) : (
              <div className="space-y-2">
                {overview.recentTransactions.map((tx) => (
                  <div key={tx.transactionId} className="p-3 rounded-xl y2p-soft flex items-center justify-between gap-3 text-xs">
                    <div className="min-w-0">
                      <div className="font-semibold truncate">{tx.counterparty}</div>
                      <div className="text-[10px] text-[var(--y2p-muted)] font-mono">
                        {tx.serviceCategory} · {tx.referenceNumber} · {formatTimestampIST(tx.createdAt)}
                      </div>
                    </div>
                    <div className="text-right shrink-0 tabular-nums">
                      <div className="font-bold">{formatINR(tx.grossAmount, { decimals: 2 })}</div>
                      <div className="text-[10px] font-semibold text-emerald-600 dark:text-emerald-400">
                        Comm: {formatINR(tx.commissionSplit.retailer, { decimals: 2 })}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB: PASSBOOK & LEDGER */}
      {activeTab === 'ledger' && (
        <DoubleEntryLedger
          role="retailer"
          title="Counter Passbook & Double-Entry Ledger"
          subtitle="All counter transactions scoped strictly to your account"
          refreshSignal={ledgerRefresh}
          onNotify={(text, tone) => onNotify(text, tone)}
        />
      )}

      {/* TAB: REAL COMPUTED DAY-END BOOK (zero fabricated multipliers) */}
      {activeTab === 'dayend' && (
        <div className="y2p-card rounded-2xl p-4 sm:p-5 space-y-4">
          <div>
            <h3 className="text-sm font-bold">Day-End Settlement Book</h3>
            <p className="text-[11px] text-[var(--y2p-muted)]">
              Calculated strictly from recorded ledger transactions — zero estimates
            </p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <div className="p-4 rounded-xl y2p-soft">
              <div className="text-[10px] uppercase font-semibold text-[var(--y2p-muted)]">Today&apos;s Volume</div>
              <div className="text-lg font-black mt-1 tabular-nums">
                {formatINR(overview?.todayTransactionsVolume ?? 0, { decimals: 2 })}
              </div>
            </div>
            <div className="p-4 rounded-xl y2p-soft">
              <div className="text-[10px] uppercase font-semibold text-[var(--y2p-muted)]">Total Settled Dispatch</div>
              <div className="text-lg font-black mt-1 tabular-nums">
                {formatINR(overview?.totalDispatchedVolume ?? 0, { decimals: 2 })}
              </div>
            </div>
            <div className="p-4 rounded-xl y2p-soft">
              <div className="text-[10px] uppercase font-semibold text-[var(--y2p-muted)]">Total Commission Earned</div>
              <div className="text-lg font-black text-emerald-600 dark:text-emerald-400 mt-1 tabular-nums">
                {formatINR(overview?.totalCommissionEarned ?? 0, { decimals: 2 })}
              </div>
            </div>
            <div className="p-4 rounded-xl y2p-soft">
              <div className="text-[10px] uppercase font-semibold text-[var(--y2p-muted)]">Closing Wallet Float</div>
              <div className="text-lg font-black mt-1 tabular-nums">
                {formatINR(effectiveBalance, { decimals: 2 })}
              </div>
            </div>
          </div>

          {overview && overview.pendingActionTransactions.length > 0 ? (
            <div className="space-y-2 pt-2">
              <h4 className="text-xs font-bold uppercase tracking-wider text-rose-500">
                Pending / Failed Transactions Requiring Action
              </h4>
              {overview.pendingActionTransactions.map((tx) => (
                <div key={tx.transactionId} className="p-3 rounded-xl bg-rose-500/10 flex items-center justify-between gap-2 text-xs">
                  <div>
                    <div className="font-mono font-bold">{tx.transactionId}</div>
                    <div className="text-[10px] text-[var(--y2p-muted)]">{tx.counterparty} · {formatTimestampIST(tx.createdAt)}</div>
                  </div>
                  <div className="text-right tabular-nums">
                    <div className="font-bold">{formatINR(tx.grossAmount, { decimals: 2 })}</div>
                    <span className="text-[10px] font-bold uppercase text-rose-500">{tx.status}</span>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="p-4 rounded-xl bg-emerald-500/10 flex items-center gap-2 text-xs text-emerald-700 dark:text-emerald-300">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>All recorded transactions are reconciled with no pending or failed items.</span>
            </div>
          )}
        </div>
      )}

      {/* FUND REQUEST MODAL */}
      {showFundReq && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 p-4">
          <div className="y2p-card w-full max-w-md rounded-2xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold">Request Working Float</h3>
              <button type="button" onClick={() => setShowFundReq(false)} className="w-8 h-8 rounded-full y2p-soft flex items-center justify-center cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSubmitFundRequest} className="space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-2.5">
                <label className="block">
                  <span className="text-[10px] font-semibold uppercase text-[var(--y2p-muted)]">Amount (₹) *</span>
                  <input type="number" min={100} value={reqAmount} onChange={(e) => setReqAmount(e.target.value)} placeholder="Min ₹100" className="y2p-input w-full mt-1 px-3 py-2 rounded-xl" required />
                </label>
                <label className="block">
                  <span className="text-[10px] font-semibold uppercase text-[var(--y2p-muted)]">Payment Mode</span>
                  <select value={reqMode} onChange={(e) => setReqMode(e.target.value as 'NEFT' | 'RTGS' | 'IMPS' | 'UPI')} className="y2p-input w-full mt-1 px-3 py-2 rounded-xl">
                    <option value="IMPS">IMPS</option>
                    <option value="NEFT">NEFT</option>
                    <option value="RTGS">RTGS</option>
                    <option value="UPI">UPI</option>
                  </select>
                </label>
              </div>
              <label className="block">
                <span className="text-[10px] font-semibold uppercase text-[var(--y2p-muted)]">Bank UTR / Reference Number *</span>
                <input value={reqRef} onChange={(e) => setReqRef(e.target.value)} placeholder="Enter bank reference ID" className="y2p-input w-full mt-1 px-3 py-2 rounded-xl font-mono" required />
              </label>
              <label className="block">
                <span className="text-[10px] font-semibold uppercase text-[var(--y2p-muted)]">Note (Optional)</span>
                <input value={reqNote} onChange={(e) => setReqNote(e.target.value)} placeholder="Payment remark" className="y2p-input w-full mt-1 px-3 py-2 rounded-xl" />
              </label>
              {reqError && <p className="text-[11px] text-rose-500 font-medium">{reqError}</p>}
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setShowFundReq(false)} className="px-4 py-2 rounded-xl y2p-soft font-semibold cursor-pointer">
                  Cancel
                </button>
                <button type="submit" disabled={submittingReq} className="px-4 py-2 rounded-xl bg-[var(--y2p-accent)] text-white font-bold cursor-pointer disabled:opacity-60">
                  {submittingReq ? 'Submitting...' : 'Submit Request'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* KYC SUBMISSION MODAL */}
      {showKyc && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 p-4">
          <div className="y2p-card w-full max-w-md rounded-2xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Upload className="w-4 h-4 text-[var(--y2p-accent)]" />
                <h3 className="text-base font-bold">Submit KYC Metadata</h3>
              </div>
              <button type="button" onClick={() => setShowKyc(false)} className="w-8 h-8 rounded-full y2p-soft flex items-center justify-center cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSubmitKyc} className="space-y-3 text-xs">
              <label className="block">
                <span className="text-[10px] font-semibold uppercase text-[var(--y2p-muted)]">Business / Store Name *</span>
                <input value={kycBusiness} onChange={(e) => setKycBusiness(e.target.value)} className="y2p-input w-full mt-1 px-3 py-2 rounded-xl" required />
              </label>
              <label className="block">
                <span className="text-[10px] font-semibold uppercase text-[var(--y2p-muted)]">Registered Mobile (10 digits)</span>
                <input value={kycPhone} onChange={(e) => setKycPhone(e.target.value)} placeholder="10-digit mobile" className="y2p-input w-full mt-1 px-3 py-2 rounded-xl" />
              </label>
              <div className="grid grid-cols-2 gap-2.5">
                <label className="block">
                  <span className="text-[10px] font-semibold uppercase text-[var(--y2p-muted)]">Document Type</span>
                  <select value={kycDocType} onChange={(e) => setKycDocType(e.target.value as KycDocumentMeta['docType'])} className="y2p-input w-full mt-1 px-3 py-2 rounded-xl">
                    <option value="PAN">PAN Card</option>
                    <option value="AADHAAR">Aadhaar (Masked)</option>
                    <option value="GST">GST Certificate</option>
                    <option value="SHOP_ACT">Shop Act License</option>
                    <option value="BANK_PROOF">Bank Proof</option>
                  </select>
                </label>
                <label className="block">
                  <span className="text-[10px] font-semibold uppercase text-[var(--y2p-muted)]">Masked Doc No. *</span>
                  <input value={kycDocNum} onChange={(e) => setKycDocNum(e.target.value)} placeholder="e.g. XXXX-XXXX-1234" className="y2p-input w-full mt-1 px-3 py-2 rounded-xl font-mono" required />
                </label>
              </div>
              <label className="block">
                <span className="text-[10px] font-semibold uppercase text-[var(--y2p-muted)]">Attachment Reference Filename *</span>
                <input value={kycFileName} onChange={(e) => setKycFileName(e.target.value)} placeholder="e.g. pan-card-front.pdf" className="y2p-input w-full mt-1 px-3 py-2 rounded-xl" required />
              </label>
              {kycError && <p className="text-[11px] text-rose-500 font-medium">{kycError}</p>}
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setShowKyc(false)} className="px-4 py-2 rounded-xl y2p-soft font-semibold cursor-pointer">
                  Cancel
                </button>
                <button type="submit" disabled={submittingKyc} className="px-4 py-2 rounded-xl bg-[var(--y2p-accent)] text-white font-bold cursor-pointer disabled:opacity-60">
                  {submittingKyc ? 'Submitting...' : 'Submit KYC'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
