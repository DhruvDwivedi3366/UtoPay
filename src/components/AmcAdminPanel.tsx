import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  PauseCircle,
  Play,
  RefreshCw,
} from 'lucide-react';
import { rbacRepository } from '../repositories/rbacRepository';
import type {
  AmcAdminOverview,
  AmcDeductionStatus,
  AmcMandateStatus,
} from '../types/wallet';
import { formatINR } from '../utils/enterpriseFormat';

interface AmcAdminPanelProps {
  onNotify: (text: string, tone?: 'success' | 'error' | 'info') => void;
  onChanged?: () => void;
}

type AmcView = 'config' | 'records';

const MANDATE_LABEL: Record<AmcMandateStatus, { text: string; className: string }> = {
  ACTIVE: { text: 'Active', className: 'text-emerald-600 dark:text-emerald-400' },
  PENDING_AUTH: { text: 'Pending', className: 'text-amber-600 dark:text-amber-400' },
  REVOKED: { text: 'Cancelled', className: 'text-[var(--y2p-muted)]' },
  FAILED: { text: 'Failed', className: 'text-rose-600 dark:text-rose-400' },
  NOT_AUTHORIZED: { text: 'Not Set', className: 'text-[var(--y2p-muted)]' },
};

const DEDUCTION_LABEL: Record<AmcDeductionStatus, { text: string; className: string }> = {
  SUCCESS: { text: 'Paid', className: 'text-emerald-600 dark:text-emerald-400' },
  PRE_DEBIT_NOTIFIED: { text: 'Scheduled', className: 'text-sky-600 dark:text-sky-400' },
  INITIATED: { text: 'Processing', className: 'text-amber-600 dark:text-amber-400' },
  FAILED: { text: 'Failed', className: 'text-rose-600 dark:text-rose-400' },
  SKIPPED_NO_MANDATE: { text: 'Skipped', className: 'text-[var(--y2p-muted)]' },
  SKIPPED_GATEWAY_UNCONFIGURED: { text: 'Pending Setup', className: 'text-amber-600 dark:text-amber-400' },
};

function formatOrdinalDay(day: number): string {
  const mod100 = day % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${day}th`;
  switch (day % 10) {
    case 1:
      return `${day}st`;
    case 2:
      return `${day}nd`;
    case 3:
      return `${day}rd`;
    default:
      return `${day}th`;
  }
}

interface AmcSnapshot {
  enabled: boolean;
  annualAmount: number;
  deductionDay: number;
}

function formatMonthlyValue(annualAmount: number): string {
  if (!Number.isFinite(annualAmount) || annualAmount <= 0) return '';
  return (Math.round((annualAmount / 12) * 100) / 100).toFixed(2);
}

export function AmcAdminPanel({ onNotify, onChanged }: AmcAdminPanelProps) {
  const [view, setView] = useState<AmcView>('config');
  const [overview, setOverview] = useState<AmcAdminOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [savedSnapshot, setSavedSnapshot] = useState<AmcSnapshot | null>(null);
  const [enabledDraft, setEnabledDraft] = useState(false);
  const [annualDraft, setAnnualDraft] = useState('');
  const [monthlyDraft, setMonthlyDraft] = useState('');
  const [dayDraft, setDayDraft] = useState('5');
  const [validationError, setValidationError] = useState<string | null>(null);

  const [saving, setSaving] = useState(false);
  const [runningCycle, setRunningCycle] = useState(false);

  const applyConfigToForm = useCallback((cfg: AmcSnapshot) => {
    setSavedSnapshot({
      enabled: cfg.enabled,
      annualAmount: cfg.annualAmount,
      deductionDay: cfg.deductionDay,
    });
    setEnabledDraft(cfg.enabled);
    setAnnualDraft(cfg.annualAmount > 0 ? String(cfg.annualAmount) : '');
    setMonthlyDraft(formatMonthlyValue(cfg.annualAmount));
    setDayDraft(String(cfg.deductionDay));
    setValidationError(null);
  }, []);

  const loadOverview = useCallback(
    async (syncForm = true) => {
      setLoading(true);
      setError(null);
      try {
        const data = await rbacRepository.getAmcAdminOverview();
        setOverview(data);
        if (syncForm) {
          applyConfigToForm({
            enabled: data.config.enabled,
            annualAmount: data.config.annualAmount,
            deductionDay: data.config.deductionDay,
          });
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load AMC configuration.');
      } finally {
        setLoading(false);
      }
    },
    [applyConfigToForm]
  );

  useEffect(() => {
    void loadOverview(true);
  }, [loadOverview]);

  const parsedAnnual = annualDraft.trim() === '' ? 0 : Number(annualDraft);
  const parsedDay = Number(dayDraft);

  const hasValidAnnual = Number.isFinite(parsedAnnual) && parsedAnnual > 0 && parsedAnnual <= 1000000;
  const hasValidDay = Number.isInteger(parsedDay) && parsedDay >= 1 && parsedDay <= 31;
  const canRunCycle = enabledDraft && hasValidAnnual && hasValidDay && !runningCycle && !saving;

  const hasUnsavedChanges = useMemo(() => {
    if (!savedSnapshot) return false;
    const currentAnnual = Number.isFinite(parsedAnnual)
      ? Math.round(parsedAnnual * 100) / 100
      : 0;
    return (
      enabledDraft !== savedSnapshot.enabled ||
      currentAnnual !== savedSnapshot.annualAmount ||
      parsedDay !== savedSnapshot.deductionDay
    );
  }, [savedSnapshot, enabledDraft, parsedAnnual, parsedDay]);

  const handleAnnualChange = (raw: string) => {
    setAnnualDraft(raw);
    const numeric = raw.trim() === '' ? 0 : Number(raw);
    setMonthlyDraft(formatMonthlyValue(numeric));
    setValidationError(null);
  };

  const handleToggle = () => {
    setValidationError(null);
    setEnabledDraft((prev) => !prev);
  };

  const handleReset = () => {
    if (!savedSnapshot) return;
    applyConfigToForm(savedSnapshot);
  };

  const commitCurrentConfig = async () => {
    const normalizedAnnual = Math.round(parsedAnnual * 100) / 100;
    const savedConfig = await rbacRepository.updateAmcConfig({
      enabled: enabledDraft,
      annualAmount: normalizedAnnual,
      deductionDay: parsedDay,
    });
    setOverview((prev) => (prev ? { ...prev, config: savedConfig } : prev));
    applyConfigToForm({
      enabled: savedConfig.enabled,
      annualAmount: savedConfig.annualAmount,
      deductionDay: savedConfig.deductionDay,
    });
    return savedConfig;
  };

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!Number.isFinite(parsedAnnual) || parsedAnnual < 0 || parsedAnnual > 1000000) {
      setValidationError('Enter an annual amount between ₹0 and ₹10,00,000.');
      return;
    }
    if (enabledDraft && parsedAnnual <= 0) {
      setValidationError('Enter an annual amount greater than ₹0 to activate AMC.');
      return;
    }
    if (!hasValidDay) {
      setValidationError('Choose a deduction day between 1 and 31.');
      return;
    }
    setValidationError(null);
    setSaving(true);
    try {
      const savedConfig = await commitCurrentConfig();
      onNotify(
        savedConfig.enabled
          ? `AMC active: ${formatINR(savedConfig.monthlyAmount)}/month on the ${formatOrdinalDay(savedConfig.deductionDay)}.`
          : 'AMC billing has been set to inactive.',
        'success'
      );
      await loadOverview(false);
      onChanged?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not save AMC settings.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleRunCycle = async () => {
    if (!enabledDraft || !hasValidAnnual || !hasValidDay) {
      setValidationError('Enable AMC and enter a valid annual amount before running a cycle.');
      return;
    }
    setValidationError(null);
    setRunningCycle(true);
    try {
      if (hasUnsavedChanges) {
        await commitCurrentConfig();
      }
      const res = await rbacRepository.runAmcCycle();
      const s = res.summary;
      setOverview((prev) => (prev ? { ...prev, config: res.config } : prev));
      onNotify(
        `Schedule applied & cycle ${s.billingCycle} complete: ${s.debitedCount} paid, ${s.noticesSent} scheduled.`,
        'info'
      );
      await loadOverview(false);
      onChanged?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not run billing cycle.', 'error');
    } finally {
      setRunningCycle(false);
    }
  };

  if (loading && !overview) {
    return (
      <div className="y2p-card rounded-2xl p-6 sm:p-8 space-y-5 animate-pulse">
        <div className="flex items-center justify-between gap-4">
          <div className="space-y-2 flex-1 min-w-0">
            <div className="h-5 w-48 rounded-lg bg-slate-200 dark:bg-white/10" />
            <div className="h-3.5 w-72 max-w-full rounded bg-slate-200/70 dark:bg-white/5" />
          </div>
          <div className="h-8 w-28 rounded-full bg-slate-200 dark:bg-white/10 shrink-0" />
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-5 pt-4 border-t border-slate-200/70 dark:border-white/10">
          <div className="h-11 rounded-xl bg-slate-200/70 dark:bg-white/5" />
          <div className="h-11 rounded-xl bg-slate-200/70 dark:bg-white/5" />
          <div className="h-11 rounded-xl bg-slate-200/70 dark:bg-white/5" />
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="y2p-card rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="flex items-center gap-2.5 text-sm text-rose-600 dark:text-rose-400 min-w-0">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span className="break-words">{error}</span>
        </div>
        <button
          type="button"
          onClick={() => void loadOverview()}
          className="px-4 py-2 rounded-xl y2p-soft text-xs font-semibold whitespace-nowrap shrink-0 self-start sm:self-auto cursor-pointer"
        >
          Retry
        </button>
      </div>
    );
  }

  const cfg = overview?.config;
  const stats = overview?.stats;
  const mandates = overview?.mandates ?? [];
  const deductions = overview?.deductions ?? [];

  return (
    <div className="w-full min-w-0 space-y-5">
      {/* Main Configuration Card */}
      <div className="y2p-card rounded-2xl overflow-hidden min-w-0">
        {/* Top Header + Enable/Disable Switch & Prominent Active/Inactive Badge */}
        <div className="p-5 sm:p-6 flex flex-col md:flex-row md:items-center md:justify-between gap-4 border-b border-slate-200/70 dark:border-white/10 min-w-0">
          <div className="min-w-0 flex-1">
            <h3 className="text-base sm:text-lg font-bold tracking-tight text-[var(--y2p-text)] break-words">
              AMC Configuration
            </h3>
          </div>

          {/* Toggle Control & Live Status Badge */}
          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <span
              aria-live="polite"
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-bold whitespace-nowrap shrink-0 transition-colors duration-200 ${
                enabledDraft
                  ? 'bg-emerald-600 text-white shadow-sm shadow-emerald-600/25'
                  : 'bg-slate-200 text-slate-700 dark:bg-slate-700/80 dark:text-slate-200'
              }`}
            >
              {enabledDraft ? (
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              ) : (
                <PauseCircle className="w-3.5 h-3.5 shrink-0" />
              )}
              <span>{enabledDraft ? 'Active' : 'Inactive'}</span>
            </span>

            <button
              type="button"
              role="switch"
              aria-checked={enabledDraft}
              aria-label={enabledDraft ? 'Disable AMC billing' : 'Enable AMC billing'}
              onClick={handleToggle}
              className="group inline-flex items-center gap-2.5 min-h-[44px] px-1 rounded-xl focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--y2p-accent)] cursor-pointer shrink-0"
            >
              <span
                className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full p-0.5 transition-colors duration-200 ${
                  enabledDraft
                    ? 'bg-emerald-600'
                    : 'bg-slate-300 dark:bg-slate-600'
                }`}
              >
                <span
                  className={`inline-block h-6 w-6 rounded-full bg-white shadow-sm transition-transform duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] ${
                    enabledDraft ? 'translate-x-5' : 'translate-x-0'
                  }`}
                />
              </span>
              <span className="text-xs font-semibold text-[var(--y2p-text)] whitespace-nowrap">
                {enabledDraft ? 'Enabled' : 'Disabled'}
              </span>
            </button>
          </div>
        </div>

        {/* Clean View Switcher (Configuration / Billing Records) */}
        <div className="px-5 sm:px-6 pt-4 flex flex-wrap items-center justify-between gap-3">
          <div
            role="tablist"
            aria-label="AMC sections"
            className="inline-flex items-center gap-1 p-1 rounded-xl y2p-soft border border-[var(--y2p-border)]"
          >
            <button
              type="button"
              role="tab"
              aria-selected={view === 'config'}
              onClick={() => setView('config')}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                view === 'config'
                  ? 'bg-[var(--y2p-accent,#4F46E5)] text-white shadow-sm'
                  : 'text-[var(--y2p-text-muted)] hover:text-[var(--y2p-text)]'
              }`}
            >
              Schedule
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={view === 'records'}
              onClick={() => setView('records')}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                view === 'records'
                  ? 'bg-[var(--y2p-accent,#4F46E5)] text-white shadow-sm'
                  : 'text-[var(--y2p-text-muted)] hover:text-[var(--y2p-text)]'
              }`}
            >
              Records ({mandates.length + deductions.length})
            </button>
          </div>

          <button
            type="button"
            onClick={() => void loadOverview()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold text-[var(--y2p-muted)] hover:text-[var(--y2p-text)] whitespace-nowrap shrink-0 transition-colors cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>

        {view === 'config' ? (
          <form onSubmit={(e) => void handleSaveConfig(e)} className="p-5 sm:p-6 space-y-6 min-w-0">
            {/* Key Fields — Flat, Clean, Single-Elevation, Zero Overflow */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-5 min-w-0">
              {/* Annual Amount Input */}
              <div className="min-w-0 flex flex-col gap-1.5">
                <label
                  htmlFor="amc-annual-amount"
                  className="text-xs font-semibold text-[var(--y2p-text)]"
                >
                  Annual Amount
                </label>
                <div className="relative flex items-center min-w-0">
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute left-3.5 text-sm font-semibold text-[var(--y2p-muted)]"
                  >
                    ₹
                  </span>
                  <input
                    id="amc-annual-amount"
                    type="number"
                    min={0}
                    max={1000000}
                    step="0.01"
                    inputMode="decimal"
                    value={annualDraft}
                    onChange={(e) => handleAnnualChange(e.target.value)}
                    placeholder="0.00"
                    className="y2p-input w-full min-w-0 min-h-[44px] pl-8 pr-3.5 py-2.5 rounded-xl text-sm font-semibold tabular-nums focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--y2p-accent)]"
                  />
                </div>
              </div>

              {/* Monthly Amount Auto-Populated Field */}
              <div className="min-w-0 flex flex-col gap-1.5">
                <label
                  htmlFor="amc-monthly-amount"
                  className="text-xs font-semibold text-[var(--y2p-text)]"
                >
                  Monthly Amount
                </label>
                <div className="relative flex items-center min-w-0">
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute left-3.5 text-sm font-semibold text-[var(--y2p-muted)]"
                  >
                    ₹
                  </span>
                  <input
                    id="amc-monthly-amount"
                    type="text"
                    readOnly
                    aria-live="polite"
                    value={monthlyDraft}
                    placeholder="0.00"
                    className="w-full min-w-0 min-h-[44px] pl-8 pr-3.5 py-2.5 rounded-xl y2p-soft text-sm font-bold tabular-nums text-[var(--y2p-accent,#4F46E5)] focus:outline-none cursor-default"
                  />
                </div>
              </div>

              {/* Monthly Deduction Date */}
              <div className="min-w-0 flex flex-col gap-1.5">
                <label
                  htmlFor="amc-deduction-day"
                  className="text-xs font-semibold text-[var(--y2p-text)]"
                >
                  Monthly Billing Date
                </label>
                <select
                  id="amc-deduction-day"
                  value={dayDraft}
                  onChange={(e) => {
                    setDayDraft(e.target.value);
                    setValidationError(null);
                  }}
                  className="y2p-input w-full min-w-0 min-h-[44px] px-3.5 py-2.5 rounded-xl text-sm font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--y2p-accent)]"
                >
                  {Array.from({ length: 31 }, (_, i) => i + 1).map((day) => (
                    <option key={day} value={day}>
                      {formatOrdinalDay(day)} of every month
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {validationError && (
              <div
                role="alert"
                className="flex items-center gap-2 text-xs font-medium text-rose-600 dark:text-rose-400"
              >
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span className="break-words">{validationError}</span>
              </div>
            )}

            {/* Hairline Summary Row (No nested cards) */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-y-4 gap-x-6 pt-5 border-t border-slate-200/70 dark:border-white/10 min-w-0">
              <div className="min-w-0">
                <div className="text-xs text-[var(--y2p-muted)] truncate">Next Billing Date</div>
                <div className="text-sm sm:text-base font-bold tabular-nums text-[var(--y2p-text)] mt-0.5 truncate">
                  {cfg?.enabled && cfg.nextBillingDateIst ? cfg.nextBillingDateIst : 'Paused'}
                </div>
              </div>
              <div className="min-w-0">
                <div className="text-xs text-[var(--y2p-muted)] truncate">Active Mandates</div>
                <div className="text-sm sm:text-base font-bold tabular-nums text-[var(--y2p-text)] mt-0.5">
                  {stats?.activeMandates ?? 0}
                </div>
              </div>
              <div className="min-w-0">
                <div className="text-xs text-[var(--y2p-muted)] truncate">Total Collected</div>
                <div className="text-sm sm:text-base font-bold tabular-nums text-emerald-600 dark:text-emerald-400 mt-0.5 truncate">
                  {formatINR(stats?.totalCollected ?? 0)}
                </div>
              </div>
              <div className="min-w-0">
                <div className="text-xs text-[var(--y2p-muted)] truncate">Payments Completed</div>
                <div className="text-sm sm:text-base font-bold tabular-nums text-[var(--y2p-text)] mt-0.5">
                  {stats?.successfulDeductions ?? 0}
                </div>
              </div>
            </div>

            {/* Clean Footer Actions */}
            <div className="pt-5 border-t border-slate-200/70 dark:border-white/10 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div className="text-xs text-[var(--y2p-muted)] min-w-0">
                {hasUnsavedChanges ? (
                  <span className="font-semibold text-amber-600 dark:text-amber-400">
                    Unsaved changes pending
                  </span>
                ) : (
                  <span>All changes saved</span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2.5 sm:justify-end">
                {hasUnsavedChanges && (
                  <button
                    type="button"
                    onClick={handleReset}
                    className="min-h-[42px] px-4 py-2 rounded-xl y2p-soft text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Reset
                  </button>
                )}
                <button
                  type="button"
                  disabled={!canRunCycle}
                  onClick={() => void handleRunCycle()}
                  className="min-h-[42px] px-4 py-2 rounded-xl y2p-soft border border-[var(--y2p-border)] text-xs font-semibold text-[var(--y2p-text)] inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <Play className="w-3.5 h-3.5 shrink-0" />
                  <span>{runningCycle ? 'Running...' : 'Run Cycle'}</span>
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="min-h-[42px] px-5 py-2 rounded-xl bg-[var(--y2p-accent)] hover:opacity-95 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 transition-opacity cursor-pointer disabled:opacity-50"
                >
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                  <span>{saving ? 'Saving...' : 'Save Settings'}</span>
                </button>
              </div>
            </div>
          </form>
        ) : (
          <div className="p-5 sm:p-6 space-y-6 min-w-0">
            {/* Minimal Mandates Table */}
            <div className="space-y-2.5 min-w-0">
              <h4 className="text-xs font-bold text-[var(--y2p-text)]">
                Authorized Mandates
              </h4>
              {mandates.length === 0 ? (
                <p className="text-xs text-[var(--y2p-muted)] py-6 border-t border-slate-200/70 dark:border-white/10">
                  No mandates authorized yet.
                </p>
              ) : (
                <div className="overflow-x-auto border-t border-slate-200/70 dark:border-white/10">
                  <table className="w-full text-left text-xs min-w-[460px]">
                    <thead>
                      <tr className="border-b border-slate-200/70 dark:border-white/10 text-[var(--y2p-muted)]">
                        <th className="py-2.5 pr-3 font-semibold">Account</th>
                        <th className="py-2.5 px-3 font-semibold">Billing Day</th>
                        <th className="py-2.5 px-3 font-semibold text-right">Monthly</th>
                        <th className="py-2.5 pl-3 font-semibold text-right">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200/50 dark:divide-white/5">
                      {mandates.map((m) => {
                        const badge = MANDATE_LABEL[m.status];
                        return (
                          <tr key={m.mandateId}>
                            <td className="py-3 pr-3">
                              <div className="font-semibold text-[var(--y2p-text)] truncate max-w-[200px]">
                                {m.userName}
                              </div>
                              <div className="text-[11px] text-[var(--y2p-muted)] truncate max-w-[200px]">
                                {m.userEmail}
                              </div>
                            </td>
                            <td className="py-3 px-3 tabular-nums text-[var(--y2p-muted)]">
                              {formatOrdinalDay(m.deductionDay)}
                            </td>
                            <td className="py-3 px-3 text-right font-semibold tabular-nums">
                              {formatINR(m.maxMonthlyAmount)}
                            </td>
                            <td className={`py-3 pl-3 text-right font-semibold ${badge.className}`}>
                              {badge.text}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Minimal Deduction Records Table */}
            <div className="space-y-2.5 min-w-0">
              <h4 className="text-xs font-bold text-[var(--y2p-text)]">
                Billing History
              </h4>
              {deductions.length === 0 ? (
                <p className="text-xs text-[var(--y2p-muted)] py-6 border-t border-slate-200/70 dark:border-white/10">
                  No billing records yet.
                </p>
              ) : (
                <div className="overflow-x-auto border-t border-slate-200/70 dark:border-white/10">
                  <table className="w-full text-left text-xs min-w-[460px]">
                    <thead>
                      <tr className="border-b border-slate-200/70 dark:border-white/10 text-[var(--y2p-muted)]">
                        <th className="py-2.5 pr-3 font-semibold">Account</th>
                        <th className="py-2.5 px-3 font-semibold">Cycle</th>
                        <th className="py-2.5 px-3 font-semibold">Due Date</th>
                        <th className="py-2.5 px-3 font-semibold text-right">Amount</th>
                        <th className="py-2.5 pl-3 font-semibold text-right">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200/50 dark:divide-white/5">
                      {deductions.map((d) => {
                        const badge = DEDUCTION_LABEL[d.status];
                        return (
                          <tr key={d.deductionId}>
                            <td className="py-3 pr-3 font-semibold text-[var(--y2p-text)] truncate max-w-[180px]">
                              {d.userName}
                            </td>
                            <td className="py-3 px-3 tabular-nums text-[var(--y2p-muted)]">
                              {d.billingCycle}
                            </td>
                            <td className="py-3 px-3 tabular-nums text-[var(--y2p-muted)]">
                              {d.scheduledDateIst}
                            </td>
                            <td className="py-3 px-3 text-right font-semibold tabular-nums">
                              {formatINR(d.monthlyAmount)}
                            </td>
                            <td className={`py-3 pl-3 text-right font-semibold ${badge.className}`}>
                              {badge.text}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
