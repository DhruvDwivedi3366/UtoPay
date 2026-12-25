import { useState } from 'react';
import { Bell, Check, Loader2, Plus, X } from 'lucide-react';
import type { CurrencyConfig, PaymentRequestItem } from '../types/wallet';
import { formatMoney } from '../utils/format';
import { SheetContainer } from './SheetContainer';

interface PaymentRequestsProps {
  isOpen: boolean;
  onClose: () => void;
  requests: PaymentRequestItem[];
  balance: number;
  currency: CurrencyConfig;
  onCreateRequest: (payload: {
    target: string;
    amount: number;
    reason: string;
  }) => void;
  onPayRequest: (req: PaymentRequestItem) => Promise<boolean>;
  onDeclineRequest: (id: string) => void;
  onRemindRequest: (id: string) => void;
}

export function PaymentRequests({
  isOpen,
  onClose,
  requests,
  balance,
  currency,
  onCreateRequest,
  onPayRequest,
  onDeclineRequest,
  onRemindRequest,
}: PaymentRequestsProps) {
  const [tab, setTab] = useState<'manage' | 'create'>('manage');
  const [target, setTarget] = useState('');
  const [amountInput, setAmountInput] = useState('');
  const [reason, setReason] = useState('');
  const [payingId, setPayingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const parsedAmount = Number(amountInput);

  const handleCreate = () => {
    const trimmedTarget = target.trim();
    if (!trimmedTarget) {
      setError('Enter a recipient @u2pay handle or 10-digit mobile number.');
      return;
    }
    const isHandle = trimmedTarget.startsWith('@');
    const digits = trimmedTarget.replace(/\D/g, '');
    if (!isHandle && digits.length !== 10) {
      setError('Use a valid 10-digit mobile number or @u2pay handle.');
      return;
    }
    if (!amountInput.trim() || Number.isNaN(parsedAmount) || parsedAmount <= 0) {
      setError('Enter a request amount greater than 0.');
      return;
    }
    if (!reason.trim()) {
      setError('Add a short reason for this payment request.');
      return;
    }

    onCreateRequest({
      target: trimmedTarget,
      amount: Math.round(parsedAmount * 100) / 100,
      reason: reason.trim(),
    });
    setTarget('');
    setAmountInput('');
    setReason('');
    setError(null);
    setTab('manage');
  };

  const pendingIncoming = requests.filter(
    (r) => r.direction === 'incoming' && r.status === 'pending'
  );
  const outgoing = requests.filter((r) => r.direction === 'outgoing');
  const completed = requests.filter(
    (r) => r.direction === 'incoming' && r.status !== 'pending'
  );

  return (
    <SheetContainer
      isOpen={isOpen}
      onClose={() => {
        setError(null);
        onClose();
      }}
      title="Payment Requests"
      subtitle="Request or settle strictly via U2Pay Wallet"
      fullHeight
      footer={
        tab === 'create' ? (
          <div className="space-y-2">
            {error && (
              <p className="text-xs font-medium text-rose-600 dark:text-rose-400 text-center">
                {error}
              </p>
            )}
            <button
              type="button"
              onClick={handleCreate}
              className="w-full min-h-[48px] rounded-2xl bg-[#4F46E5] hover:bg-indigo-500 active:scale-[0.99] text-white text-sm font-semibold flex items-center justify-center gap-2 transition-all"
            >
              <Plus className="w-4 h-4 stroke-[2.5]" />
              Send Payment Request
            </button>
          </div>
        ) : (
          <div className="flex items-center justify-between text-xs y2p-muted">
            <span>Wallet Balance</span>
            <span className="font-bold y2p-text tabular-nums">
              {formatMoney(balance, currency)}
            </span>
          </div>
        )
      }
    >
      {/* Switcher */}
      <div className="flex items-center gap-1 p-1 bg-slate-200/70 dark:bg-white/10 special:bg-white/45 rounded-2xl mb-4">
        <button
          type="button"
          onClick={() => {
            setTab('manage');
            setError(null);
          }}
          className={`flex-1 min-h-[40px] rounded-xl text-xs font-semibold transition-all ${
            tab === 'manage'
              ? 'bg-white dark:bg-[#1E2638] special:bg-white/90 y2p-text shadow-sm'
              : 'y2p-text-secondary hover:y2p-text'
          }`}
        >
          Activity ({requests.length})
        </button>
        <button
          type="button"
          onClick={() => {
            setTab('create');
            setError(null);
          }}
          className={`flex-1 min-h-[40px] rounded-xl text-xs font-semibold transition-all ${
            tab === 'create'
              ? 'bg-white dark:bg-[#1E2638] special:bg-white/90 y2p-text shadow-sm'
              : 'y2p-text-secondary hover:y2p-text'
          }`}
        >
          New Request
        </button>
      </div>

      {tab === 'create' ? (
        <div className="y2p-card rounded-3xl p-4 space-y-4">
          <div>
            <label
              htmlFor="req-target"
              className="block text-xs font-semibold y2p-text-secondary mb-1.5"
            >
              Recipient Handle or Mobile
            </label>
            <input
              id="req-target"
              type="text"
              placeholder="@rohan.u2pay or 9811223344"
              value={target}
              onChange={(e) => {
                setTarget(e.target.value);
                setError(null);
              }}
              className="w-full min-h-[48px] px-3.5 rounded-2xl y2p-input outline-none text-sm font-semibold y2p-text placeholder:text-slate-400 dark:placeholder:text-slate-500 placeholder:font-normal tabular-nums transition-colors"
            />
          </div>

          <div>
            <label
              htmlFor="req-amount"
              className="block text-xs font-semibold y2p-text-secondary mb-1.5"
            >
              Amount to Request
            </label>
            <div className="flex items-center gap-2 px-3.5 min-h-[54px] rounded-2xl y2p-input transition-colors">
              <span className="text-xl font-bold y2p-muted">
                {currency.symbol}
              </span>
              <input
                id="req-amount"
                type="number"
                inputMode="decimal"
                min="1"
                step="any"
                placeholder="0"
                value={amountInput}
                onChange={(e) => {
                  setAmountInput(e.target.value);
                  setError(null);
                }}
                className="flex-1 bg-transparent outline-none text-2xl font-extrabold y2p-text tabular-nums w-full"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="req-reason"
              className="block text-xs font-semibold y2p-text-secondary mb-1.5"
            >
              Reason
            </label>
            <input
              id="req-reason"
              type="text"
              maxLength={48}
              placeholder="Dinner split, shared tickets…"
              value={reason}
              onChange={(e) => {
                setReason(e.target.value);
                setError(null);
              }}
              className="w-full min-h-[46px] px-3.5 rounded-2xl y2p-input outline-none text-sm y2p-text placeholder:text-slate-400 dark:placeholder:text-slate-500 transition-colors"
            />
          </div>
        </div>
      ) : (
        <div className="space-y-5 pb-2">
          {/* Incoming Pending */}
          <section>
            <h3 className="text-xs font-semibold y2p-muted mb-2 px-1">
              Incoming Requests
            </h3>
            {pendingIncoming.length === 0 ? (
              <div className="y2p-card rounded-3xl p-5 text-center text-xs y2p-muted">
                No pending incoming requests.
              </div>
            ) : (
              <div className="space-y-2.5">
                {pendingIncoming.map((req) => (
                  <div
                    key={req.id}
                    className="y2p-card rounded-3xl p-4"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-11 h-11 rounded-2xl bg-indigo-50 dark:bg-indigo-500/20 text-[#4F46E5] dark:text-indigo-300 font-bold text-sm flex items-center justify-center shrink-0">
                          {req.initials}
                        </div>
                        <div className="min-w-0">
                          <p className="text-sm font-bold y2p-text truncate">
                            {req.name}
                          </p>
                          <p className="text-xs y2p-muted truncate">
                            {req.reason} · {req.date}
                          </p>
                        </div>
                      </div>
                      <p className="text-lg font-extrabold y2p-text tabular-nums shrink-0">
                        {formatMoney(req.amount, currency, { decimals: 0 })}
                      </p>
                    </div>

                    <div className="mt-3.5 flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => onDeclineRequest(req.id)}
                        className="min-h-[42px] px-4 rounded-xl y2p-soft border hover:opacity-85 y2p-text-secondary text-xs font-semibold inline-flex items-center gap-1 transition-colors"
                      >
                        <X className="w-3.5 h-3.5" />
                        Decline
                      </button>
                      <button
                        type="button"
                        disabled={payingId === req.id}
                        onClick={() => {
                          if (req.amount > balance) {
                            setError(
                              `Insufficient wallet balance. Available: ${formatMoney(balance, currency)}.`
                            );
                            return;
                          }
                          setError(null);
                          setPayingId(req.id);
                          void onPayRequest(req).finally(() => setPayingId(null));
                        }}
                        className="flex-1 min-h-[42px] rounded-xl bg-[#10B981] hover:bg-emerald-500 disabled:opacity-60 active:scale-[0.99] text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer"
                      >
                        {payingId === req.id ? (
                          <>
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            Authorizing…
                          </>
                        ) : (
                          <>
                            <Check className="w-3.5 h-3.5 stroke-[2.5]" />
                            Pay Now
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
            {error && (
              <p className="mt-2 text-xs font-medium text-rose-600 dark:text-rose-400 px-1">
                {error}
              </p>
            )}
          </section>

          {/* Outgoing Requests */}
          <section>
            <h3 className="text-xs font-semibold y2p-muted mb-2 px-1">
              Sent by You
            </h3>
            {outgoing.length === 0 ? (
              <div className="y2p-card rounded-3xl p-5 text-center text-xs y2p-muted">
                You haven’t sent any payment requests yet.
              </div>
            ) : (
              <div className="y2p-card rounded-3xl y2p-divide overflow-hidden">
                {outgoing.map((req) => (
                  <div
                    key={req.id}
                    className="p-4 flex items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-10 h-10 rounded-2xl y2p-soft border y2p-text-secondary font-bold text-xs flex items-center justify-center shrink-0">
                        {req.initials}
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm font-bold y2p-text truncate">
                          {req.name}
                        </p>
                        <p className="text-xs y2p-muted truncate">
                          {req.reason} · {req.date}
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-col items-end gap-1.5 shrink-0">
                      <span className="text-sm font-extrabold y2p-text tabular-nums">
                        {formatMoney(req.amount, currency, { decimals: 0 })}
                      </span>
                      <button
                        type="button"
                        onClick={() => onRemindRequest(req.id)}
                        disabled={req.reminded}
                        className={`text-[11px] font-semibold inline-flex items-center gap-1 min-h-[28px] px-2 rounded-lg transition-colors ${
                          req.reminded
                            ? 'text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-500/15 cursor-default'
                            : 'text-[#4F46E5] dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-500/15'
                        }`}
                      >
                        <Bell className="w-3 h-3" />
                        {req.reminded ? 'Reminded' : 'Remind'}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Past Settled Requests */}
          {completed.length > 0 && (
            <section>
              <h3 className="text-xs font-semibold y2p-muted mb-2 px-1">
                Earlier Requests
              </h3>
              <div className="y2p-card rounded-3xl y2p-divide overflow-hidden">
                {completed.map((req) => (
                  <div
                    key={req.id}
                    className="p-4 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-semibold y2p-text truncate">
                        {req.name}
                      </p>
                      <p className="text-xs y2p-muted truncate">
                        {req.reason} ·{' '}
                        <span
                          className={
                            req.status === 'paid'
                              ? 'text-[#059669] dark:text-emerald-400 font-medium'
                              : 'y2p-muted'
                          }
                        >
                          {req.status === 'paid' ? 'Paid' : 'Declined'}
                        </span>
                      </p>
                    </div>
                    <span className="text-sm font-bold y2p-text-secondary tabular-nums shrink-0">
                      {formatMoney(req.amount, currency, { decimals: 0 })}
                    </span>
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>
      )}
    </SheetContainer>
  );
}
