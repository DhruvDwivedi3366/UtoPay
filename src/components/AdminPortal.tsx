import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertCircle,
  CalendarClock,
  CheckCircle2,
  ClipboardCheck,
  Database,
  FileText,
  LogOut,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Shield,
  ShieldAlert,
  Sliders,
  ToggleLeft,
  ToggleRight,
  UserCheck,
  Users,
  Wallet,
  X,
  XCircle,
} from 'lucide-react';
import { rbacRepository } from '../repositories/rbacRepository';
import type {
  AdminOverviewMetrics,
  CommissionSlab,
  DisputeRecord,
  FundRequestRecord,
  HierarchyAccountStatus,
  HierarchyUserRecord,
  KycStatus,
  ServiceAvailabilityConfig,
  SystemAuditLogItem,
  UserRole,
} from '../types/wallet';
import {
  formatINR,
  formatTimestampIST,
  validateEmailAddress,
  validateIndianPhone,
  validatePositiveAmount,
  validateRequiredText,
} from '../utils/enterpriseFormat';
import { AmcAdminPanel } from './AmcAdminPanel';
import { ConfirmActionDialog } from './ConfirmActionDialog';
import { DoubleEntryLedger } from './DoubleEntryLedger';

interface AdminPortalProps {
  authToken: string;
  roleReady?: boolean;
  onRefreshRole?: () => Promise<{ token: string; role: UserRole; error?: string }>;
  onNotify: (text: string, tone?: 'success' | 'error' | 'info') => void;
  onLogout: () => void;
}

type AdminTab = 'overview' | 'users' | 'kyc' | 'ledger' | 'amc' | 'controls' | 'audits';

const KYC_BADGE: Record<KycStatus, string> = {
  VERIFIED: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400',
  PENDING: 'bg-amber-500/15 text-amber-600 dark:text-amber-400',
  REJECTED: 'bg-rose-500/15 text-rose-600 dark:text-rose-400',
  NOT_SUBMITTED: 'bg-slate-500/15 text-slate-600 dark:text-slate-300',
};

const ACCOUNT_BADGE: Record<HierarchyAccountStatus, string> = {
  ACTIVE: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400',
  SUSPENDED: 'bg-rose-500/15 text-rose-600 dark:text-rose-400',
  INACTIVE: 'bg-slate-500/15 text-slate-600 dark:text-slate-300',
};

export function AdminPortal({
  authToken,
  roleReady = true,
  onRefreshRole,
  onNotify,
  onLogout,
}: AdminPortalProps) {
  const [activeTab, setActiveTab] = useState<AdminTab>('overview');
  const [overview, setOverview] = useState<AdminOverviewMetrics | null>(null);
  const [users, setUsers] = useState<HierarchyUserRecord[]>([]);
  const [slabs, setSlabs] = useState<CommissionSlab[]>([]);
  const [services, setServices] = useState<ServiceAvailabilityConfig[]>([]);
  const [topupRequests, setTopupRequests] = useState<FundRequestRecord[]>([]);
  const [disputes, setDisputes] = useState<DisputeRecord[]>([]);
  const [audits, setAudits] = useState<SystemAuditLogItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [retrying, setRetrying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ledgerRefresh, setLedgerRefresh] = useState(0);

  // User Directory Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [roleFilter, setRoleFilter] = useState<'all' | UserRole>('all');

  // Create User Modal
  const [showCreateUser, setShowCreateUser] = useState(false);
  const [newName, setNewName] = useState('');
  const [newBusiness, setNewBusiness] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [newRole, setNewRole] = useState<UserRole>('retailer');
  const [newParentDist, setNewParentDist] = useState('');
  const [newTier, setNewTier] = useState<HierarchyUserRecord['commissionTier']>('STANDARD');
  const [newBalance, setNewBalance] = useState('');
  const [createError, setCreateError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  // Edit User Modal
  const [editingUser, setEditingUser] = useState<HierarchyUserRecord | null>(null);
  const [editBusiness, setEditBusiness] = useState('');
  const [editRole, setEditRole] = useState<UserRole>('retailer');
  const [editStatus, setEditStatus] = useState<HierarchyAccountStatus>('ACTIVE');
  const [editParentDist, setEditParentDist] = useState('');
  const [editTier, setEditTier] = useState<HierarchyUserRecord['commissionTier']>('STANDARD');
  const [savingUser, setSavingUser] = useState(false);

  // Confirmation dialogs
  const [suspendTarget, setSuspendTarget] = useState<HierarchyUserRecord | null>(null);
  const [kycDecisionTarget, setKycDecisionTarget] = useState<{
    user: HierarchyUserRecord;
    decision: 'VERIFIED' | 'REJECTED';
  } | null>(null);
  const [topupDecisionTarget, setTopupDecisionTarget] = useState<{
    request: FundRequestRecord;
    decision: 'APPROVED' | 'REJECTED';
  } | null>(null);
  const [disputeTarget, setDisputeTarget] = useState<{
    dispute: DisputeRecord;
    status: 'RESOLVED' | 'REJECTED';
  } | null>(null);
  const [busyAction, setBusyAction] = useState(false);
  const [savingSlabs, setSavingSlabs] = useState(false);
  const [savingServices, setSavingServices] = useState(false);

  const loadData = useCallback(async () => {
    if (!authToken || !roleReady) return;
    setLoading(true);
    setError(null);
    try {
      const [ov, usr, sl, sv, tr, dp, al] = await Promise.all([
        rbacRepository.getAdminOverview(),
        rbacRepository.listHierarchyUsers(),
        rbacRepository.getCommissionSlabs(),
        rbacRepository.getServiceAvailability(),
        rbacRepository.listTopupApprovals(),
        rbacRepository.listDisputes(),
        rbacRepository.getAuditLogs(),
      ]);
      setOverview(ov);
      setUsers(usr);
      setSlabs(sl);
      setServices(sv);
      setTopupRequests(tr);
      setDisputes(dp);
      setAudits(al);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load admin console data.');
    } finally {
      setLoading(false);
    }
  }, [authToken, roleReady]);

  const handleRetry = useCallback(async () => {
    setRetrying(true);
    setError(null);
    setLoading(true);
    try {
      if (onRefreshRole) {
        const refreshed = await onRefreshRole();
        if (refreshed.error || refreshed.role !== 'admin') {
          setError(refreshed.error || 'Access denied: Admin role required.');
          setLoading(false);
          return;
        }
      }
      await loadData();
      setLedgerRefresh((n) => n + 1);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to verify admin role right now.');
      setLoading(false);
    } finally {
      setRetrying(false);
    }
  }, [loadData, onRefreshRole]);

  useEffect(() => {
    if (!roleReady || !authToken) return;
    void loadData();
  }, [authToken, loadData, roleReady]);

  const distributors = users.filter((u) => u.role === 'distributor');

  const filteredUsers = users.filter((u) => {
    if (roleFilter !== 'all' && u.role !== roleFilter) return false;
    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase();
    return (
      u.fullName.toLowerCase().includes(q) ||
      u.businessName.toLowerCase().includes(q) ||
      u.email.toLowerCase().includes(q) ||
      u.userId.toLowerCase().includes(q) ||
      u.phone.toLowerCase().includes(q)
    );
  });

  const kycQueue = users.filter((u) => u.kycStatus === 'PENDING' || u.kycStatus === 'REJECTED');

  const openEditModal = (u: HierarchyUserRecord) => {
    setEditingUser(u);
    setEditBusiness(u.businessName);
    setEditRole(u.role);
    setEditStatus(u.accountStatus);
    setEditParentDist(u.parentDistributorId || '');
    setEditTier(u.commissionTier);
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    const nameErr = validateRequiredText(newName, 'Full name');
    const bizErr = validateRequiredText(newBusiness, 'Business name');
    const emailErr = validateEmailAddress(newEmail);
    const phoneErr = newPhone.trim() ? validateIndianPhone(newPhone) : null;
    const balErr = newBalance.trim() ? validatePositiveAmount(newBalance, 0, 10000000) : null;
    if (nameErr || bizErr || emailErr || phoneErr || balErr) {
      setCreateError(nameErr || bizErr || emailErr || phoneErr || balErr);
      return;
    }

    setCreateError(null);
    setCreating(true);
    try {
      await rbacRepository.createHierarchyUser({
        fullName: newName.trim(),
        businessName: newBusiness.trim(),
        email: newEmail.trim(),
        phone: newPhone.trim(),
        role: newRole,
        parentDistributorId: newRole === 'retailer' ? newParentDist || null : null,
        commissionTier: newTier,
        initialBalance: newBalance.trim() ? Number(newBalance) : 0,
      });
      onNotify(`Created ${newRole} account for ${newName.trim()}.`, 'success');
      setShowCreateUser(false);
      setNewName('');
      setNewBusiness('');
      setNewEmail('');
      setNewPhone('');
      setNewBalance('');
      setNewParentDist('');
      await loadData();
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : 'Unable to create user.');
    } finally {
      setCreating(false);
    }
  };

  const handleSaveUser = async () => {
    if (!editingUser) return;
    if (editStatus === 'SUSPENDED' && editingUser.accountStatus !== 'SUSPENDED') {
      setSuspendTarget(editingUser);
      return;
    }
    setSavingUser(true);
    try {
      await rbacRepository.updateHierarchyUser({
        targetUid: editingUser.userId,
        businessName: editBusiness.trim(),
        role: editRole,
        accountStatus: editStatus,
        parentDistributorId: editRole === 'retailer' ? editParentDist || null : null,
        commissionTier: editTier,
      });
      onNotify(`Updated ${editingUser.fullName}.`, 'success');
      setEditingUser(null);
      await loadData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update user.', 'error');
    } finally {
      setSavingUser(false);
    }
  };

  const confirmSuspend = async (reason: string) => {
    if (!suspendTarget) return;
    setBusyAction(true);
    try {
      await rbacRepository.updateHierarchyUser({
        targetUid: suspendTarget.userId,
        accountStatus: 'SUSPENDED',
      });
      onNotify(`Suspended ${suspendTarget.fullName} (${reason}).`, 'info');
      setSuspendTarget(null);
      setEditingUser(null);
      await loadData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Suspension failed.', 'error');
    } finally {
      setBusyAction(false);
    }
  };

  const confirmKycDecision = async (reason: string) => {
    if (!kycDecisionTarget) return;
    setBusyAction(true);
    try {
      await rbacRepository.reviewKyc({
        targetUid: kycDecisionTarget.user.userId,
        decision: kycDecisionTarget.decision,
        reviewerNotes: reason || 'Documents verified.',
        verifiedDocTypes:
          kycDecisionTarget.decision === 'VERIFIED'
            ? kycDecisionTarget.user.kycDocuments.map((d) => d.docType)
            : [],
      });
      onNotify(
        `KYC ${kycDecisionTarget.decision} for ${kycDecisionTarget.user.fullName}.`,
        kycDecisionTarget.decision === 'VERIFIED' ? 'success' : 'info'
      );
      setKycDecisionTarget(null);
      await loadData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'KYC review failed.', 'error');
    } finally {
      setBusyAction(false);
    }
  };

  const confirmTopupDecision = async (reason: string) => {
    if (!topupDecisionTarget) return;
    setBusyAction(true);
    try {
      await rbacRepository.decideTopupApproval(
        topupDecisionTarget.request.requestId,
        topupDecisionTarget.decision,
        reason || 'Processed by Admin.'
      );
      onNotify(
        `Top-up ${topupDecisionTarget.decision} for ${topupDecisionTarget.request.retailerName}.`,
        topupDecisionTarget.decision === 'APPROVED' ? 'success' : 'info'
      );
      setTopupDecisionTarget(null);
      setLedgerRefresh((n) => n + 1);
      await loadData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to process request.', 'error');
    } finally {
      setBusyAction(false);
    }
  };

  const confirmDisputeResolution = async (reason: string) => {
    if (!disputeTarget) return;
    setBusyAction(true);
    try {
      await rbacRepository.resolveDispute(disputeTarget.dispute.disputeId, disputeTarget.status, reason);
      onNotify(`Dispute ${disputeTarget.dispute.disputeId} marked ${disputeTarget.status}.`, 'success');
      setDisputeTarget(null);
      await loadData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Dispute update failed.', 'error');
    } finally {
      setBusyAction(false);
    }
  };

  const handleSaveSlabs = async () => {
    setSavingSlabs(true);
    try {
      const updated = await rbacRepository.updateCommissionSlabs(slabs);
      setSlabs(updated);
      onNotify('Commission slabs saved.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save commission slabs.', 'error');
    } finally {
      setSavingSlabs(false);
    }
  };

  const handleToggleService = async (key: ServiceAvailabilityConfig['serviceKey']) => {
    const next = services.map((s) => (s.serviceKey === key ? { ...s, enabled: !s.enabled } : s));
    setServices(next);
    setSavingServices(true);
    try {
      const updated = await rbacRepository.updateServiceAvailability(next);
      setServices(updated);
      onNotify('Service availability updated.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to toggle service.', 'error');
      await loadData();
    } finally {
      setSavingServices(false);
    }
  };

  const tabs: Array<{ id: AdminTab; label: string; icon: React.ReactNode }> = [
    { id: 'overview', label: 'Overview', icon: <Activity className="w-3.5 h-3.5" /> },
    { id: 'users', label: 'Users & Hierarchy', icon: <Users className="w-3.5 h-3.5" /> },
    { id: 'kyc', label: `KYC Queue (${kycQueue.length})`, icon: <ClipboardCheck className="w-3.5 h-3.5" /> },
    { id: 'ledger', label: 'Double-Entry Ledger', icon: <FileText className="w-3.5 h-3.5" /> },
    { id: 'amc', label: 'AMC Billing', icon: <CalendarClock className="w-3.5 h-3.5" /> },
    { id: 'controls', label: 'Slabs & Services', icon: <Sliders className="w-3.5 h-3.5" /> },
    { id: 'audits', label: 'Audit Trail', icon: <Database className="w-3.5 h-3.5" /> },
  ];

  return (
    <div className="space-y-5 pb-12">
      {/* Header Banner */}
      <div className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-slate-900 via-indigo-950 to-slate-900 p-5 sm:p-6 text-white shadow-xl border border-indigo-500/20">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="w-11 h-11 rounded-2xl bg-indigo-500/20 border border-indigo-400/30 flex items-center justify-center shrink-0">
              <Shield className="w-6 h-6 text-indigo-300" />
            </div>
            <div>
              <h2 className="text-lg sm:text-xl font-black tracking-tight">Platform Administration</h2>
              <p className="text-xs text-slate-300 mt-0.5">
                RBAC hierarchy, KYC approvals, commission slabs, disputes & double-entry ledger
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={retrying}
              onClick={() => {
                void handleRetry();
              }}
              className="px-3 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading || retrying ? 'animate-spin' : ''}`} />
              Refresh
            </button>
            <button
              type="button"
              onClick={onLogout}
              className="px-3 py-2 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 border border-rose-400/30 text-rose-100 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              Sign Out
            </button>
          </div>
        </div>
      </div>

      {/* Navigation Tabs */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveTab(tab.id)}
            aria-current={activeTab === tab.id ? 'page' : undefined}
            className={`px-3.5 py-2 rounded-xl text-xs font-bold whitespace-nowrap flex items-center gap-1.5 cursor-pointer transition-all ${
              activeTab === tab.id
                ? 'bg-[var(--y2p-accent,#4F46E5)] text-white shadow-sm ring-1 ring-indigo-500/30'
                : 'y2p-card text-[var(--y2p-text-muted)] hover:text-[var(--y2p-text)]'
            }`}
          >
            {tab.icon}
            {tab.label}
          </button>
        ))}
      </div>

      {/* Error banner */}
      {error && (
        <div
          role="alert"
          className="p-3.5 rounded-2xl bg-rose-500/10 border border-rose-500/25 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-rose-600 dark:text-rose-400"
        >
          <div className="flex items-start gap-2 min-w-0">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span className="break-words">{error}</span>
          </div>
          <button
            type="button"
            disabled={retrying}
            onClick={() => void handleRetry()}
            className="px-3 py-1.5 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 font-semibold whitespace-nowrap shrink-0 self-start sm:self-auto cursor-pointer disabled:opacity-60 inline-flex items-center gap-1.5"
          >
            <RefreshCw className={`w-3 h-3 ${retrying ? 'animate-spin' : ''}`} />
            <span>{retrying ? 'Retrying...' : 'Retry'}</span>
          </button>
        </div>
      )}

      {/* TAB: OVERVIEW */}
      {activeTab === 'overview' && (
        <div className="space-y-5">
          {loading && !overview ? (
            <div className="grid grid-cols-2 lg:grid-cols-3 gap-3">
              {[1, 2, 3, 4, 5, 6].map((n) => (
                <div key={n} className="h-24 rounded-2xl y2p-card animate-pulse" />
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-2 lg:grid-cols-3 gap-3">
              <div className="y2p-card rounded-2xl p-4">
                <div className="text-[11px] font-semibold text-[var(--y2p-muted)]">Total Transaction Volume</div>
                <div className="text-xl font-black text-[var(--y2p-text)] mt-1 tabular-nums">
                  {formatINR(overview?.totalTransactionVolume ?? 0)}
                </div>
                <div className="text-[10px] text-[var(--y2p-muted)] mt-1">
                  Float circulating: {formatINR(overview?.totalFloatCirculating ?? 0)}
                </div>
              </div>
              <div className="y2p-card rounded-2xl p-4">
                <div className="text-[11px] font-semibold text-[var(--y2p-muted)]">Net Revenue / Commission</div>
                <div className="text-xl font-black text-emerald-600 dark:text-emerald-400 mt-1 tabular-nums">
                  {formatINR(overview?.netRevenueCommission ?? 0, { decimals: 2 })}
                </div>
                <div className="text-[10px] text-[var(--y2p-muted)] mt-1">Platform share + fees</div>
              </div>
              <div className="y2p-card rounded-2xl p-4">
                <div className="text-[11px] font-semibold text-[var(--y2p-muted)]">Active Distributors</div>
                <div className="text-xl font-black text-[var(--y2p-text)] mt-1 tabular-nums">
                  {overview?.activeDistributors ?? 0}
                </div>
                <div className="text-[10px] text-[var(--y2p-muted)] mt-1">Active partner hubs</div>
              </div>
              <div className="y2p-card rounded-2xl p-4">
                <div className="text-[11px] font-semibold text-[var(--y2p-muted)]">Active Retailers</div>
                <div className="text-xl font-black text-[var(--y2p-text)] mt-1 tabular-nums">
                  {overview?.activeRetailers ?? 0}
                </div>
                <div className="text-[10px] text-[var(--y2p-muted)] mt-1">Verified field counters</div>
              </div>
              <div className="y2p-card rounded-2xl p-4">
                <div className="text-[11px] font-semibold text-[var(--y2p-muted)]">Pending KYC Approvals</div>
                <div className="text-xl font-black text-amber-500 mt-1 tabular-nums">
                  {overview?.pendingKycApprovals ?? 0}
                </div>
                <button
                  type="button"
                  onClick={() => setActiveTab('kyc')}
                  className="text-[10px] font-semibold text-[var(--y2p-accent)] mt-1 cursor-pointer hover:underline"
                >
                  Open review queue →
                </button>
              </div>
              <div className="y2p-card rounded-2xl p-4">
                <div className="text-[11px] font-semibold text-[var(--y2p-muted)]">Open Disputes / Settlements</div>
                <div className="text-xl font-black text-rose-500 mt-1 tabular-nums">
                  {overview?.openDisputesSettlements ?? 0}
                </div>
                <div className="text-[10px] text-[var(--y2p-muted)] mt-1">Requires attention</div>
              </div>
            </div>
          )}

          {/* Real-time Feeds */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            {/* Onboarding Requests */}
            <div className="y2p-card rounded-2xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--y2p-muted)]">
                  Onboarding & KYC Requests
                </h3>
                <UserCheck className="w-4 h-4 text-amber-500" />
              </div>
              {overview && overview.recentOnboardingRequests.length > 0 ? (
                <div className="space-y-2">
                  {overview.recentOnboardingRequests.map((u) => (
                    <div key={u.userId} className="p-2.5 rounded-xl y2p-soft flex items-center justify-between gap-2 text-xs">
                      <div className="min-w-0">
                        <div className="font-semibold text-[var(--y2p-text)] truncate">{u.fullName}</div>
                        <div className="text-[10px] text-[var(--y2p-muted)] truncate">{u.businessName || u.email}</div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setActiveTab('kyc')}
                        className="px-2 py-1 rounded-lg bg-[var(--y2p-accent)] text-white text-[10px] font-semibold cursor-pointer shrink-0"
                      >
                        Review
                      </button>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-[var(--y2p-muted)] py-6 text-center rounded-xl y2p-soft">
                  No pending KYC requests
                </p>
              )}
            </div>

            {/* Flagged / Failed Transactions */}
            <div className="y2p-card rounded-2xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--y2p-muted)]">
                  Flagged / Failed Transactions
                </h3>
                <ShieldAlert className="w-4 h-4 text-rose-500" />
              </div>
              {overview && overview.flaggedTransactions.length > 0 ? (
                <div className="space-y-2">
                  {overview.flaggedTransactions.map((tx) => (
                    <div key={tx.transactionId} className="p-2.5 rounded-xl y2p-soft space-y-0.5 text-xs">
                      <div className="flex justify-between gap-2">
                        <span className="font-mono font-bold text-[11px] truncate">{tx.transactionId}</span>
                        <span className="font-bold text-rose-500 tabular-nums">{formatINR(tx.grossAmount)}</span>
                      </div>
                      <div className="text-[10px] text-[var(--y2p-muted)] truncate">
                        {tx.flagReason || tx.status} · {formatTimestampIST(tx.createdAt)}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-[var(--y2p-muted)] py-6 text-center rounded-xl y2p-soft">
                  No flagged transactions recorded
                </p>
              )}
            </div>

            {/* Wallet Top-Up Approvals */}
            <div className="y2p-card rounded-2xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--y2p-muted)]">
                  Wallet Top-Up Approvals
                </h3>
                <Wallet className="w-4 h-4 text-emerald-500" />
              </div>
              {topupRequests.filter((r) => r.status === 'PENDING').length > 0 ? (
                <div className="space-y-2">
                  {topupRequests
                    .filter((r) => r.status === 'PENDING')
                    .map((req) => (
                      <div key={req.requestId} className="p-2.5 rounded-xl y2p-soft space-y-2 text-xs">
                        <div className="flex justify-between gap-2">
                          <div className="min-w-0">
                            <div className="font-semibold truncate">{req.retailerName}</div>
                            <div className="text-[10px] font-mono text-[var(--y2p-muted)] truncate">
                              {req.paymentMode} · {req.referenceNumber}
                            </div>
                          </div>
                          <span className="font-bold tabular-nums">{formatINR(req.amount)}</span>
                        </div>
                        <div className="flex gap-1.5">
                          <button
                            type="button"
                            onClick={() => setTopupDecisionTarget({ request: req, decision: 'APPROVED' })}
                            className="flex-1 py-1 rounded-lg bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 text-[10px] font-bold cursor-pointer"
                          >
                            Approve
                          </button>
                          <button
                            type="button"
                            onClick={() => setTopupDecisionTarget({ request: req, decision: 'REJECTED' })}
                            className="flex-1 py-1 rounded-lg bg-rose-500/15 text-rose-600 dark:text-rose-400 text-[10px] font-bold cursor-pointer"
                          >
                            Reject
                          </button>
                        </div>
                      </div>
                    ))}
                </div>
              ) : (
                <p className="text-xs text-[var(--y2p-muted)] py-6 text-center rounded-xl y2p-soft">
                  No pending top-up approvals
                </p>
              )}
            </div>
          </div>

          {/* Disputes Queue */}
          <div className="y2p-card rounded-2xl p-4 space-y-3">
            <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--y2p-muted)]">
              Open Disputes
            </h3>
            {disputes.length === 0 ? (
              <p className="text-xs text-[var(--y2p-muted)] py-6 text-center rounded-xl y2p-soft">
                No disputes raised yet
              </p>
            ) : (
              <div className="space-y-2">
                {disputes.map((d) => (
                  <div key={d.disputeId} className="p-3 rounded-xl y2p-soft flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                    <div>
                      <div className="font-semibold">
                        {d.disputeId} · {d.referenceNumber} ({formatINR(d.amount)})
                      </div>
                      <div className="text-[11px] text-[var(--y2p-muted)]">{d.reason}</div>
                      <div className="text-[10px] text-[var(--y2p-muted)]">{formatTimestampIST(d.createdAt)}</div>
                    </div>
                    {d.status === 'OPEN' || d.status === 'IN_REVIEW' ? (
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => setDisputeTarget({ dispute: d, status: 'RESOLVED' })}
                          className="px-3 py-1.5 rounded-lg bg-emerald-500/15 text-emerald-600 text-[11px] font-semibold cursor-pointer"
                        >
                          Resolve
                        </button>
                        <button
                          type="button"
                          onClick={() => setDisputeTarget({ dispute: d, status: 'REJECTED' })}
                          className="px-3 py-1.5 rounded-lg bg-rose-500/15 text-rose-600 text-[11px] font-semibold cursor-pointer"
                        >
                          Reject
                        </button>
                      </div>
                    ) : (
                      <span className="text-[10px] font-bold uppercase px-2 py-1 rounded y2p-card">{d.status}</span>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB: USERS & HIERARCHY */}
      {activeTab === 'users' && (
        <div className="y2p-card rounded-2xl p-4 sm:p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-[var(--y2p-text)]">Hierarchy Directory (Admin → Distributor → Retailer)</h3>
              <p className="text-[11px] text-[var(--y2p-muted)]">
                Create accounts, assign parent distributors, configure tiers, or suspend accounts
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setCreateError(null);
                setShowCreateUser(true);
              }}
              className="px-3.5 py-2 rounded-xl bg-[var(--y2p-accent)] text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer self-start"
            >
              <Plus className="w-3.5 h-3.5" />
              Create User
            </button>
          </div>

          <div className="flex flex-col sm:flex-row gap-2">
            <div className="relative flex-1">
              <Search className="w-3.5 h-3.5 text-[var(--y2p-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search by name, business, email, phone, or user ID..."
                className="y2p-input w-full pl-9 pr-3 py-2 rounded-xl text-xs"
              />
            </div>
            <select
              value={roleFilter}
              onChange={(e) => setRoleFilter(e.target.value as 'all' | UserRole)}
              className="y2p-input px-3 py-2 rounded-xl text-xs"
            >
              <option value="all">All roles</option>
              <option value="admin">Admin</option>
              <option value="distributor">Distributor</option>
              <option value="retailer">Retailer</option>
              <option value="user">End User</option>
            </select>
          </div>

          {filteredUsers.length === 0 ? (
            <div className="py-10 text-center rounded-xl y2p-soft text-xs text-[var(--y2p-muted)]">
              No matching users found in the hierarchy.
            </div>
          ) : (
            <div className="overflow-x-auto -mx-4 px-4 sm:mx-0 sm:px-0">
              <table className="w-full text-left border-collapse min-w-[820px] text-xs">
                <thead>
                  <tr className="border-b border-[var(--y2p-border)] text-[10px] uppercase tracking-wider text-[var(--y2p-muted)]">
                    <th className="py-2 pr-3">User / Business</th>
                    <th className="py-2 pr-3">Role / Parent</th>
                    <th className="py-2 pr-3">Contact</th>
                    <th className="py-2 pr-3">KYC / Status</th>
                    <th className="py-2 pr-3 text-right">Balance</th>
                    <th className="py-2 pr-3">Last Login</th>
                    <th className="py-2 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--y2p-border)]">
                  {filteredUsers.map((u) => (
                    <tr key={u.userId} className="hover:bg-black/[0.02] dark:hover:bg-white/[0.02]">
                      <td className="py-3 pr-3">
                        <div className="font-bold text-[var(--y2p-text)]">{u.fullName}</div>
                        <div className="text-[10px] text-[var(--y2p-muted)]">{u.businessName || '—'}</div>
                        <div className="text-[10px] font-mono text-[var(--y2p-muted)] opacity-75">{u.userId}</div>
                      </td>
                      <td className="py-3 pr-3">
                        <span className="uppercase text-[10px] font-bold px-2 py-0.5 rounded y2p-soft">
                          {u.role} · {u.commissionTier}
                        </span>
                        {u.parentDistributorName && (
                          <div className="text-[10px] text-[var(--y2p-muted)] mt-1">
                            Parent: {u.parentDistributorName}
                          </div>
                        )}
                      </td>
                      <td className="py-3 pr-3">
                        <div>{u.email}</div>
                        <div className="text-[10px] text-[var(--y2p-muted)]">{u.phone || 'Not provided'}</div>
                      </td>
                      <td className="py-3 pr-3 space-y-1">
                        <div>
                          <span className={`text-[10px] font-bold px-2 py-0.5 rounded ${KYC_BADGE[u.kycStatus]}`}>
                            {u.kycStatus}
                          </span>
                        </div>
                        <div>
                          <span className={`text-[10px] font-bold px-2 py-0.5 rounded ${ACCOUNT_BADGE[u.accountStatus]}`}>
                            {u.accountStatus}
                          </span>
                        </div>
                      </td>
                      <td className="py-3 pr-3 text-right font-bold tabular-nums">
                        {formatINR(u.walletBalance, { decimals: 2 })}
                      </td>
                      <td className="py-3 pr-3 text-[10px] text-[var(--y2p-muted)] whitespace-nowrap">
                        {formatTimestampIST(u.lastLoginAt)}
                      </td>
                      <td className="py-3 text-right">
                        <button
                          type="button"
                          onClick={() => openEditModal(u)}
                          className="px-2.5 py-1 rounded-lg y2p-soft font-semibold hover:opacity-80 cursor-pointer"
                        >
                          Manage
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* TAB: KYC QUEUE */}
      {activeTab === 'kyc' && (
        <div className="y2p-card rounded-2xl p-4 sm:p-5 space-y-4">
          <div>
            <h3 className="text-sm font-bold text-[var(--y2p-text)]">Onboarding & KYC Verification Queue</h3>
            <p className="text-[11px] text-[var(--y2p-muted)]">
              Review submitted document metadata slots. Rejecting requires mandatory reviewer notes.
            </p>
          </div>
          {kycQueue.length === 0 ? (
            <div className="py-12 text-center rounded-xl y2p-soft space-y-1">
              <CheckCircle2 className="w-8 h-8 text-emerald-500 mx-auto opacity-70" />
              <p className="text-sm font-semibold">No pending KYC requests</p>
              <p className="text-xs text-[var(--y2p-muted)]">Submitted retailer/distributor KYC packages will appear here.</p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {kycQueue.map((u) => (
                <div key={u.userId} className="rounded-2xl y2p-soft p-4 space-y-3 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="font-bold text-sm">{u.fullName}</div>
                      <div className="text-[11px] text-[var(--y2p-muted)]">{u.businessName || u.email}</div>
                    </div>
                    <span className={`text-[10px] font-bold px-2 py-0.5 rounded ${KYC_BADGE[u.kycStatus]}`}>
                      {u.kycStatus}
                    </span>
                  </div>
                  <div className="space-y-1.5">
                    {u.kycDocuments.length === 0 ? (
                      <p className="text-[11px] text-[var(--y2p-muted)]">No document slots uploaded.</p>
                    ) : (
                      u.kycDocuments.map((doc) => (
                        <div key={`${u.userId}-${doc.docType}`} className="flex items-center justify-between p-2 rounded-lg y2p-card">
                          <div>
                            <span className="font-bold">{doc.docType}</span>{' '}
                            <span className="font-mono text-[10px] text-[var(--y2p-muted)]">{doc.documentNumberMasked}</span>
                            <div className="text-[10px] text-[var(--y2p-muted)]">{doc.fileName}</div>
                          </div>
                          {doc.verified ? (
                            <CheckCircle2 className="w-4 h-4 text-emerald-500" />
                          ) : (
                            <XCircle className="w-4 h-4 text-[var(--y2p-muted)]" />
                          )}
                        </div>
                      ))
                    )}
                  </div>
                  {u.kycReviewerNotes && (
                    <p className="text-[11px] text-rose-500">Previous notes: {u.kycReviewerNotes}</p>
                  )}
                  <div className="flex gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setKycDecisionTarget({ user: u, decision: 'VERIFIED' })}
                      className="flex-1 py-2 rounded-xl bg-emerald-600 text-white font-bold cursor-pointer hover:bg-emerald-700"
                    >
                      Approve KYC
                    </button>
                    <button
                      type="button"
                      onClick={() => setKycDecisionTarget({ user: u, decision: 'REJECTED' })}
                      className="flex-1 py-2 rounded-xl bg-rose-600 text-white font-bold cursor-pointer hover:bg-rose-700"
                    >
                      Reject KYC
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB: DOUBLE-ENTRY LEDGER */}
      {activeTab === 'ledger' && (
        <DoubleEntryLedger
          role="admin"
          title="Global Double-Entry Ledger"
          subtitle="Includes all roles, RENTAL entries, settlement states, and commission splits"
          refreshSignal={ledgerRefresh}
          onNotify={(text, tone) => onNotify(text, tone)}
          onChanged={() => void loadData()}
        />
      )}

      {/* TAB: AMC BILLING */}
      {activeTab === 'amc' && (
        <AmcAdminPanel
          onNotify={(text, tone) => onNotify(text, tone)}
          onChanged={() => {
            void loadData();
            setLedgerRefresh((n) => n + 1);
          }}
        />
      )}

      {/* TAB: COMMISSION SLABS & SERVICE AVAILABILITY */}
      {activeTab === 'controls' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Commission Slabs */}
          <div className="y2p-card rounded-2xl p-4 sm:p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold flex items-center gap-1.5">
                  <Settings className="w-4 h-4 text-[var(--y2p-accent)]" />
                  Commission Slabs
                </h3>
                <p className="text-[11px] text-[var(--y2p-muted)]">Configure Admin / Distributor / Retailer split</p>
              </div>
              <button
                type="button"
                disabled={savingSlabs}
                onClick={() => void handleSaveSlabs()}
                className="px-3 py-1.5 rounded-xl bg-[var(--y2p-accent)] text-white text-xs font-bold cursor-pointer disabled:opacity-60"
              >
                {savingSlabs ? 'Saving...' : 'Save Slabs'}
              </button>
            </div>
            <div className="space-y-2.5">
              {slabs.map((slab, idx) => (
                <div key={slab.slabId} className="p-3 rounded-xl y2p-soft space-y-2 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-bold">{slab.label}</span>
                    <span className="text-[10px] font-semibold uppercase text-[var(--y2p-muted)]">
                      {slab.mode === 'FLAT' ? '₹ Flat' : '% Rate'}
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    {(['adminShare', 'distributorShare', 'retailerShare'] as const).map((field) => (
                      <label key={field} className="block">
                        <span className="text-[10px] text-[var(--y2p-muted)]">
                          {field === 'adminShare' ? 'Admin' : field === 'distributorShare' ? 'Distributor' : 'Retailer'}
                        </span>
                        <input
                          type="number"
                          min={0}
                          step="0.05"
                          value={slab[field]}
                          onChange={(e) => {
                            const val = Math.max(0, Number(e.target.value) || 0);
                            setSlabs((prev) =>
                              prev.map((item, i) => (i === idx ? { ...item, [field]: val } : item))
                            );
                          }}
                          className="y2p-input w-full mt-0.5 px-2 py-1 rounded-lg text-xs tabular-nums"
                        />
                      </label>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Global Service Availability */}
          <div className="y2p-card rounded-2xl p-4 sm:p-5 space-y-4">
            <div>
              <h3 className="text-sm font-bold">Global Service Availability</h3>
              <p className="text-[11px] text-[var(--y2p-muted)]">
                Enable or place platform modules under maintenance in real time
              </p>
            </div>
            <div className="space-y-2.5">
              {services.map((svc) => (
                <div key={svc.serviceKey} className="p-3 rounded-xl y2p-soft flex items-center justify-between gap-3 text-xs">
                  <div>
                    <div className="font-bold">{svc.label}</div>
                    <div className="text-[10px] text-[var(--y2p-muted)]">
                      Updated: {formatTimestampIST(svc.updatedAt)}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={savingServices}
                    onClick={() => void handleToggleService(svc.serviceKey)}
                    className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl font-bold text-[11px] cursor-pointer disabled:opacity-50 ${
                      svc.enabled
                        ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                        : 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
                    }`}
                  >
                    {svc.enabled ? <ToggleRight className="w-4 h-4" /> : <ToggleLeft className="w-4 h-4" />}
                    {svc.enabled ? 'Enabled' : 'Paused'}
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* TAB: AUDIT TRAIL */}
      {activeTab === 'audits' && (
        <div className="y2p-card rounded-2xl p-4 sm:p-5 space-y-3">
          <h3 className="text-sm font-bold">System Audit Trail</h3>
          {audits.length === 0 ? (
            <p className="text-xs text-[var(--y2p-muted)] py-10 text-center rounded-xl y2p-soft">
              No audit events recorded yet.
            </p>
          ) : (
            <div className="space-y-2">
              {audits.map((log) => (
                <div key={log.logId} className="p-3 rounded-xl y2p-soft text-xs space-y-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono text-[10px] font-bold px-2 py-0.5 rounded y2p-card uppercase">
                      {log.actionType}
                    </span>
                    <span className="text-[10px] text-[var(--y2p-muted)]">
                      {formatTimestampIST(log.timestamp)}
                    </span>
                  </div>
                  <p className="text-[var(--y2p-text)]">{log.details}</p>
                  <p className="text-[10px] text-[var(--y2p-muted)]">
                    Actor: {log.actorEmail || log.actorUid} ({log.actorRole})
                  </p>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* CREATE USER MODAL */}
      {showCreateUser && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 p-4">
          <div className="y2p-card w-full max-w-md rounded-2xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold">Create Hierarchy User</h3>
              <button
                type="button"
                onClick={() => setShowCreateUser(false)}
                className="w-8 h-8 rounded-full y2p-soft flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleCreateUser} className="space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-2.5">
                <label className="block">
                  <span className="text-[10px] font-semibold text-[var(--y2p-muted)] uppercase">Full Name *</span>
                  <input value={newName} onChange={(e) => setNewName(e.target.value)} className="y2p-input w-full mt-1 px-3 py-2 rounded-xl" required />
                </label>
                <label className="block">
                  <span className="text-[10px] font-semibold text-[var(--y2p-muted)] uppercase">Business Name *</span>
                  <input value={newBusiness} onChange={(e) => setNewBusiness(e.target.value)} className="y2p-input w-full mt-1 px-3 py-2 rounded-xl" required />
                </label>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <label className="block">
                  <span className="text-[10px] font-semibold text-[var(--y2p-muted)] uppercase">Email *</span>
                  <input type="email" value={newEmail} onChange={(e) => setNewEmail(e.target.value)} className="y2p-input w-full mt-1 px-3 py-2 rounded-xl" required />
                </label>
                <label className="block">
                  <span className="text-[10px] font-semibold text-[var(--y2p-muted)] uppercase">Mobile (10 digits)</span>
                  <input value={newPhone} onChange={(e) => setNewPhone(e.target.value)} placeholder="10-digit mobile" className="y2p-input w-full mt-1 px-3 py-2 rounded-xl" />
                </label>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <label className="block">
                  <span className="text-[10px] font-semibold text-[var(--y2p-muted)] uppercase">Role</span>
                  <select value={newRole} onChange={(e) => setNewRole(e.target.value as UserRole)} className="y2p-input w-full mt-1 px-3 py-2 rounded-xl">
                    <option value="retailer">Retailer</option>
                    <option value="distributor">Distributor</option>
                    <option value="user">End User</option>
                  </select>
                </label>
                <label className="block">
                  <span className="text-[10px] font-semibold text-[var(--y2p-muted)] uppercase">Commission Tier</span>
                  <select value={newTier} onChange={(e) => setNewTier(e.target.value as HierarchyUserRecord['commissionTier'])} className="y2p-input w-full mt-1 px-3 py-2 rounded-xl">
                    <option value="STANDARD">STANDARD</option>
                    <option value="SILVER">SILVER</option>
                    <option value="GOLD">GOLD</option>
                    <option value="PLATINUM">PLATINUM</option>
                  </select>
                </label>
              </div>
              {newRole === 'retailer' && (
                <label className="block">
                  <span className="text-[10px] font-semibold text-[var(--y2p-muted)] uppercase">Assign Distributor</span>
                  <select value={newParentDist} onChange={(e) => setNewParentDist(e.target.value)} className="y2p-input w-full mt-1 px-3 py-2 rounded-xl">
                    <option value="">Unassigned</option>
                    {distributors.map((d) => (
                      <option key={d.userId} value={d.userId}>
                        {d.businessName || d.fullName}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <label className="block">
                <span className="text-[10px] font-semibold text-[var(--y2p-muted)] uppercase">Opening Wallet Balance (₹)</span>
                <input type="number" min={0} value={newBalance} onChange={(e) => setNewBalance(e.target.value)} placeholder="0" className="y2p-input w-full mt-1 px-3 py-2 rounded-xl" />
              </label>
              {createError && <p className="text-[11px] text-rose-500 font-medium">{createError}</p>}
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setShowCreateUser(false)} className="px-4 py-2 rounded-xl y2p-soft font-semibold cursor-pointer">
                  Cancel
                </button>
                <button type="submit" disabled={creating} className="px-4 py-2 rounded-xl bg-[var(--y2p-accent)] text-white font-bold cursor-pointer disabled:opacity-60">
                  {creating ? 'Creating...' : 'Create Account'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* EDIT USER MODAL */}
      {editingUser && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 p-4">
          <div className="y2p-card w-full max-w-md rounded-2xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold">Manage {editingUser.fullName}</h3>
                <p className="text-[11px] text-[var(--y2p-muted)]">{editingUser.email}</p>
              </div>
              <button type="button" onClick={() => setEditingUser(null)} className="w-8 h-8 rounded-full y2p-soft flex items-center justify-center cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-3 text-xs">
              <label className="block">
                <span className="text-[10px] font-semibold text-[var(--y2p-muted)] uppercase">Business Name</span>
                <input value={editBusiness} onChange={(e) => setEditBusiness(e.target.value)} className="y2p-input w-full mt-1 px-3 py-2 rounded-xl" />
              </label>
              <div className="grid grid-cols-2 gap-2.5">
                <label className="block">
                  <span className="text-[10px] font-semibold text-[var(--y2p-muted)] uppercase">Role</span>
                  <select value={editRole} onChange={(e) => setEditRole(e.target.value as UserRole)} className="y2p-input w-full mt-1 px-3 py-2 rounded-xl">
                    <option value="user">End User</option>
                    <option value="retailer">Retailer</option>
                    <option value="distributor">Distributor</option>
                    <option value="admin">Admin</option>
                  </select>
                </label>
                <label className="block">
                  <span className="text-[10px] font-semibold text-[var(--y2p-muted)] uppercase">Account Status</span>
                  <select value={editStatus} onChange={(e) => setEditStatus(e.target.value as HierarchyAccountStatus)} className="y2p-input w-full mt-1 px-3 py-2 rounded-xl">
                    <option value="ACTIVE">ACTIVE</option>
                    <option value="INACTIVE">INACTIVE</option>
                    <option value="SUSPENDED">SUSPENDED</option>
                  </select>
                </label>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <label className="block">
                  <span className="text-[10px] font-semibold text-[var(--y2p-muted)] uppercase">Commission Tier</span>
                  <select value={editTier} onChange={(e) => setEditTier(e.target.value as HierarchyUserRecord['commissionTier'])} className="y2p-input w-full mt-1 px-3 py-2 rounded-xl">
                    <option value="STANDARD">STANDARD</option>
                    <option value="SILVER">SILVER</option>
                    <option value="GOLD">GOLD</option>
                    <option value="PLATINUM">PLATINUM</option>
                  </select>
                </label>
                {editRole === 'retailer' && (
                  <label className="block">
                    <span className="text-[10px] font-semibold text-[var(--y2p-muted)] uppercase">Parent Distributor</span>
                    <select value={editParentDist} onChange={(e) => setEditParentDist(e.target.value)} className="y2p-input w-full mt-1 px-3 py-2 rounded-xl">
                      <option value="">Unassigned</option>
                      {distributors.map((d) => (
                        <option key={d.userId} value={d.userId}>
                          {d.businessName || d.fullName}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setEditingUser(null)} className="px-4 py-2 rounded-xl y2p-soft font-semibold cursor-pointer">
                  Cancel
                </button>
                <button type="button" disabled={savingUser} onClick={() => void handleSaveUser()} className="px-4 py-2 rounded-xl bg-[var(--y2p-accent)] text-white font-bold cursor-pointer disabled:opacity-60">
                  {savingUser ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* CONFIRMATION DIALOGS */}
      <ConfirmActionDialog
        open={Boolean(suspendTarget)}
        title="Suspend User Account"
        description="Suspending prevents access to wallet transfers and service operations until reactivated."
        confirmLabel="Suspend Account"
        tone="danger"
        requireReason
        reasonLabel="Suspension Reason"
        busy={busyAction}
        details={
          suspendTarget
            ? [
                { label: 'User', value: suspendTarget.fullName },
                { label: 'Role', value: suspendTarget.role.toUpperCase() },
                { label: 'Balance', value: formatINR(suspendTarget.walletBalance, { decimals: 2 }) },
              ]
            : undefined
        }
        onConfirm={confirmSuspend}
        onCancel={() => setSuspendTarget(null)}
      />

      <ConfirmActionDialog
        open={Boolean(kycDecisionTarget)}
        title={kycDecisionTarget?.decision === 'VERIFIED' ? 'Approve KYC Package' : 'Reject KYC Package'}
        description={
          kycDecisionTarget?.decision === 'VERIFIED'
            ? 'All submitted document metadata slots will be marked as verified.'
            : 'Provide clear reviewer notes so the user can re-submit corrected documents.'
        }
        confirmLabel={kycDecisionTarget?.decision === 'VERIFIED' ? 'Approve KYC' : 'Reject KYC'}
        tone={kycDecisionTarget?.decision === 'VERIFIED' ? 'primary' : 'danger'}
        showReasonField
        requireReason={kycDecisionTarget?.decision === 'REJECTED'}
        reasonLabel={kycDecisionTarget?.decision === 'REJECTED' ? 'Rejection Reason (Mandatory)' : 'Verification Notes (Optional)'}
        busy={busyAction}
        onConfirm={confirmKycDecision}
        onCancel={() => setKycDecisionTarget(null)}
      />

      <ConfirmActionDialog
        open={Boolean(topupDecisionTarget)}
        title={topupDecisionTarget?.decision === 'APPROVED' ? 'Approve Wallet Top-Up' : 'Reject Wallet Top-Up'}
        description={
          topupDecisionTarget?.decision === 'APPROVED'
            ? 'Approving credits the user wallet immediately and posts a double-entry FLOAT ledger record.'
            : 'Provide a reason for rejecting this fund load request.'
        }
        confirmLabel={topupDecisionTarget?.decision === 'APPROVED' ? 'Approve & Credit' : 'Reject Request'}
        tone={topupDecisionTarget?.decision === 'APPROVED' ? 'primary' : 'danger'}
        showReasonField
        requireReason={topupDecisionTarget?.decision === 'REJECTED'}
        busy={busyAction}
        details={
          topupDecisionTarget
            ? [
                { label: 'Requester', value: topupDecisionTarget.request.retailerName },
                { label: 'Reference', value: topupDecisionTarget.request.referenceNumber },
                { label: 'Amount', value: formatINR(topupDecisionTarget.request.amount, { decimals: 2 }) },
              ]
            : undefined
        }
        onConfirm={confirmTopupDecision}
        onCancel={() => setTopupDecisionTarget(null)}
      />

      <ConfirmActionDialog
        open={Boolean(disputeTarget)}
        title={`Mark Dispute ${disputeTarget?.status || ''}`}
        description="Record your resolution summary for the audit trail."
        confirmLabel="Submit Resolution"
        tone={disputeTarget?.status === 'RESOLVED' ? 'primary' : 'danger'}
        requireReason
        reasonLabel="Resolution Notes (Mandatory)"
        busy={busyAction}
        onConfirm={confirmDisputeResolution}
        onCancel={() => setDisputeTarget(null)}
      />
    </div>
  );
}
