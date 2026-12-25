import { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  BellRing,
  CalendarClock,
  CheckCircle2,
  CreditCard,
  Loader2,
  ShieldCheck,
} from 'lucide-react';
import { rbacRepository } from '../repositories/rbacRepository';
import type { AmcUserStatusResponse, PayUAmcCheckoutPayload } from '../types/wallet';
import { formatINR, formatTimestampIST } from '../utils/enterpriseFormat';

function submitPayUPostForm(payload: PayUAmcCheckoutPayload): void {
  const form = document.createElement('form');
  form.method = 'POST';
  form.action = payload.actionUrl;
  form.style.display = 'none';
  for (const [key, value] of Object.entries(payload.fields)) {
    const input = document.createElement('input');
    input.type = 'hidden';
    input.name = key;
    input.value = value;
    form.appendChild(input);
  }
  document.body.appendChild(form);
  form.submit();
}

export function AmcUserCard() {
  const [data, setData] = useState<AmcUserStatusResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [consentChecked, setConsentChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ text: string; tone: 'success' | 'error' } | null>(null);

  const loadStatus = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await rbacRepository.getAmcUserStatus();
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load AMC billing status.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  const handleAuthorize = async () => {
    if (!consentChecked) {
      setFeedback({ text: 'Please confirm recurring billing consent first.', tone: 'error' });
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      const payload = await rbacRepository.initiateAmcMandate({ consentAccepted: true });
      submitPayUPostForm(payload);
    } catch (err) {
      setFeedback({
        text: err instanceof Error ? err.message : 'Could not start PayU mandate authorization.',
        tone: 'error',
      });
      setBusy(false);
    }
  };

  const handleRevoke = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      await rbacRepository.revokeAmcMandate();
      setFeedback({ text: 'Your PayU AMC auto-debit mandate has been cancelled.', tone: 'success' });
      await loadStatus();
    } catch (err) {
      setFeedback({
        text: err instanceof Error ? err.message : 'Could not cancel AMC mandate.',
        tone: 'error',
      });
    } finally {
      setBusy(false);
    }
  };

  if (loading && !data) {
    return (
      <div className="y2p-card rounded-3xl p-6 flex items-center justify-center gap-2 text-xs y2p-muted">
        <Loader2 className="w-4 h-4 animate-spin" />
        Loading AMC plan...
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="y2p-card rounded-3xl p-4 text-xs flex items-center justify-between gap-3">
        <span className="text-rose-500 flex items-center gap-1.5">
          <AlertCircle className="w-4 h-4 shrink-0" />
          {error || 'AMC details unavailable.'}
        </span>
        <button
          type="button"
          onClick={() => void loadStatus()}
          className="px-3 py-1.5 rounded-xl y2p-soft font-semibold cursor-pointer"
        >
          Retry
        </button>
      </div>
    );
  }

  const { config, mandate, deductions, notifications } = data;

  return (
    <div className="space-y-3 mt-4 animate-fade-in">
      {/* Plan Summary */}
      <div className="y2p-card rounded-3xl p-4 space-y-3">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <div className="w-9 h-9 rounded-2xl bg-indigo-500/15 text-indigo-500 flex items-center justify-center shrink-0">
              <CalendarClock className="w-4 h-4" />
            </div>
            <div>
              <h4 className="text-sm font-bold y2p-text">Annual Maintenance Charge (AMC)</h4>
              <p className="text-[11px] y2p-muted">
                {config.enabled
                  ? `Billed monthly via PayU Standing Instruction on day ${config.deductionDay}`
                  : 'Currently paused by administrator'}
              </p>
            </div>
          </div>
          <span
            className={`px-2 py-0.5 rounded-lg text-[10px] font-bold uppercase ${
              config.enabled
                ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                : 'bg-slate-500/15 text-slate-600 dark:text-slate-300'
            }`}
          >
            {config.enabled ? 'Active' : 'Paused'}
          </span>
        </div>

        <div className="grid grid-cols-3 gap-2 text-xs">
          <div className="p-2.5 rounded-2xl y2p-soft">
            <p className="text-[10px] y2p-muted">Annual</p>
            <p className="font-bold tabular-nums mt-0.5">{formatINR(config.annualAmount)}</p>
          </div>
          <div className="p-2.5 rounded-2xl y2p-soft">
            <p className="text-[10px] y2p-muted">Monthly (÷ 12)</p>
            <p className="font-black tabular-nums mt-0.5 text-[var(--y2p-accent)]">
              {formatINR(config.monthlyAmount)}
            </p>
          </div>
          <div className="p-2.5 rounded-2xl y2p-soft">
            <p className="text-[10px] y2p-muted">Next Date</p>
            <p className="font-bold tabular-nums mt-0.5">{config.nextBillingDateIst || '—'}</p>
          </div>
        </div>

        {/* Mandate Authorization / Status */}
        <div className="p-3 rounded-2xl y2p-soft space-y-2.5 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold flex items-center gap-1.5">
              <CreditCard className="w-3.5 h-3.5 text-[var(--y2p-accent)]" />
              PayU Auto-Debit Mandate
            </span>
            <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded y2p-card">
              {mandate?.status || 'NOT AUTHORIZED'}
            </span>
          </div>

          {mandate?.status === 'ACTIVE' ? (
            <div className="space-y-2">
              <p className="text-[11px] y2p-muted flex items-start gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0 mt-0.5" />
                Authorized for {formatINR(mandate.maxMonthlyAmount)}/month via PayU (Ref:{' '}
                {mandate.authMihpayid || mandate.mandateId}). You will receive a{' '}
                {config.preDebitNoticeHours}-hour notice before every debit.
              </p>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleRevoke()}
                className="w-full py-2 rounded-xl bg-rose-500/15 text-rose-600 dark:text-rose-400 text-xs font-bold cursor-pointer disabled:opacity-50"
              >
                {busy ? 'Cancelling...' : 'Cancel Auto-Debit Mandate'}
              </button>
            </div>
          ) : config.enabled ? (
            <div className="space-y-2.5">
              <label className="flex items-start gap-2 text-[11px] y2p-muted cursor-pointer">
                <input
                  type="checkbox"
                  checked={consentChecked}
                  onChange={(e) => setConsentChecked(e.target.checked)}
                  className="mt-0.5"
                />
                <span>
                  I authorize PayU Standing Instructions to debit {formatINR(config.monthlyAmount)}/month on day{' '}
                  {config.deductionDay} with prior debit notice and itemized receipts.
                </span>
              </label>
              <button
                type="button"
                disabled={busy || !config.payuConfigured}
                onClick={() => void handleAuthorize()}
                className="w-full min-h-[42px] rounded-xl bg-[var(--y2p-accent)] text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <ShieldCheck className="w-4 h-4" />
                {busy
                  ? 'Redirecting to PayU...'
                  : config.payuConfigured
                    ? `Authorize via PayU (${config.payuEnvironment.toUpperCase()})`
                    : 'PayU Keys Required on Server'}
              </button>
            </div>
          ) : (
            <p className="text-[11px] y2p-muted">
              No automatic charges are active while AMC billing is disabled.
            </p>
          )}
        </div>

        {feedback && (
          <p
            className={`text-[11px] font-medium ${
              feedback.tone === 'error' ? 'text-rose-500' : 'text-emerald-500'
            }`}
          >
            {feedback.text}
          </p>
        )}
      </div>

      {/* Transparent Notices */}
      {notifications.length > 0 && (
        <div className="y2p-card rounded-3xl p-4 space-y-2">
          <h4 className="text-xs font-bold uppercase tracking-wider y2p-muted flex items-center gap-1.5">
            <BellRing className="w-3.5 h-3.5 text-[var(--y2p-accent)]" />
            AMC Notices
          </h4>
          {notifications.slice(0, 5).map((n) => (
            <div key={n.notificationId} className="p-2.5 rounded-2xl y2p-soft text-xs space-y-0.5">
              <div className="flex justify-between gap-2">
                <span className="font-bold">{n.title}</span>
                <span className="text-[10px] y2p-muted">{formatTimestampIST(n.createdAt)}</span>
              </div>
              <p className="text-[11px] y2p-muted">{n.message}</p>
            </div>
          ))}
        </div>
      )}

      {/* Deduction History */}
      <div className="y2p-card rounded-3xl p-4 space-y-2">
        <h4 className="text-xs font-bold uppercase tracking-wider y2p-muted">
          AMC Deduction Receipts ({deductions.length})
        </h4>
        {deductions.length === 0 ? (
          <p className="text-xs y2p-muted py-4 text-center rounded-2xl y2p-soft">
            No AMC deductions recorded yet.
          </p>
        ) : (
          deductions.map((d) => (
            <div key={d.deductionId} className="p-2.5 rounded-2xl y2p-soft text-xs flex justify-between gap-2">
              <div>
                <div className="font-bold">{d.billingCycle} · Due {d.scheduledDateIst}</div>
                <div className="text-[10px] y2p-muted uppercase">{d.status}</div>
              </div>
              <span className="font-bold tabular-nums">{formatINR(d.monthlyAmount)}</span>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
