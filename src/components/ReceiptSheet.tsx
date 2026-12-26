import { useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Copy,
  Loader2,
  RefreshCw,
  Send,
  ShieldAlert,
} from 'lucide-react';
import type { CurrencyConfig, ReceiptRecord } from '../types/wallet';
import { formatFullDate, formatMoney } from '../utils/format';
import { SheetContainer } from './SheetContainer';

interface ReceiptSheetProps {
  receipt: ReceiptRecord | null;
  currency: CurrencyConfig;
  onClose: () => void;
  onCopyRef: (refId: string) => void;
  onReevaluateRecharge?: (refId: string) => Promise<void>;
  isNewConfirmation?: boolean;
}

export function ReceiptSheet({
  receipt,
  currency,
  onClose,
  onCopyRef,
  onReevaluateRecharge,
  isNewConfirmation = false,
}: ReceiptSheetProps) {
  const [reevaluating, setReevaluating] = useState(false);
  if (!receipt) return null;

  const isCredit = receipt.direction === 'credit';
  const isRequest = receipt.direction === 'info';
  const isPending = receipt.status === 'Pending';
  const isFailed = receipt.status === 'Failed';
  const isSuccess = receipt.status === 'Success' || receipt.status === 'Completed';

  const statusColor = isFailed
    ? 'text-rose-600 dark:text-rose-300'
    : isPending
      ? 'text-amber-600 dark:text-amber-300'
      : isRequest
        ? 'text-[#4F46E5] dark:text-indigo-300'
        : 'text-[#10B981] dark:text-emerald-400';

  const badgeBg = isFailed
    ? 'bg-rose-50 text-rose-600 dark:bg-rose-500/20 dark:text-rose-300 special:bg-rose-100/75'
    : isPending
      ? 'bg-amber-50 text-amber-600 dark:bg-amber-500/20 dark:text-amber-300 special:bg-amber-100/75'
      : isRequest
        ? 'bg-indigo-50 text-[#4F46E5] dark:bg-indigo-500/20 dark:text-indigo-300 special:bg-indigo-100/75'
        : 'bg-emerald-50 text-[#10B981] dark:bg-emerald-500/20 dark:text-emerald-300 special:bg-emerald-100/75';

  const Icon = isFailed
    ? AlertCircle
    : isPending
      ? Clock
      : isRequest
        ? Send
        : CheckCircle2;

  const isRecharge = receipt.type === 'recharge';
  const reevaluateAtMs = receipt.reevaluateAtMs || 0;
  const nowMs = Date.now();
  const isOverdue = reevaluateAtMs > 0 && nowMs >= reevaluateAtMs;
  const remainingHours = reevaluateAtMs > nowMs
    ? Math.max(1, Math.round((reevaluateAtMs - nowMs) / (60 * 60 * 1000)))
    : 0;

  const handleTriggerReevaluate = async () => {
    if (!onReevaluateRecharge || reevaluating) return;
    setReevaluating(true);
    try {
      await onReevaluateRecharge(receipt.referenceId);
    } finally {
      setReevaluating(false);
    }
  };

  return (
    <SheetContainer
      isOpen={Boolean(receipt)}
      onClose={onClose}
      title={isNewConfirmation ? 'Receipt' : 'Payment Receipt'}
      subtitle="U2Pay Wallet Confirmation"
      footer={
        <button
          type="button"
          onClick={onClose}
          className="w-full min-h-[48px] rounded-2xl bg-[#0B1120] hover:bg-slate-800 dark:bg-[#4F46E5] dark:hover:bg-indigo-500 active:scale-[0.99] text-white text-sm font-semibold transition-all cursor-pointer"
        >
          Done
        </button>
      }
    >
      <div className="y2p-card rounded-3xl p-6 text-center">
        <div className="flex justify-center">
          <div
            className={`w-16 h-16 rounded-full flex items-center justify-center ${
              isNewConfirmation ? 'animate-receipt-bounce' : ''
            } ${badgeBg}`}
          >
            <Icon className="w-8 h-8" />
          </div>
        </div>

        <p className="mt-4 text-xs font-medium y2p-muted">
          {receipt.status} · {receipt.subtitle}
        </p>

        <p
          className={`mt-1.5 text-3xl font-extrabold tracking-tight tabular-nums ${
            isFailed
              ? 'y2p-muted line-through'
              : isPending
                ? 'text-amber-700 dark:text-amber-300'
                : isCredit
                  ? 'text-[#10B981] dark:text-emerald-400'
                  : isRequest
                    ? 'text-[#4F46E5] dark:text-indigo-300'
                    : 'text-[#10B981] dark:text-emerald-400'
          }`}
        >
          {formatMoney(receipt.amount, currency, {
            signed: !isRequest && !isFailed && !isPending,
            direction: receipt.direction,
          })}
        </p>

        <p className="mt-1 text-base font-semibold y2p-text">
          {receipt.title}
        </p>
        <p className="text-xs y2p-muted mt-0.5 tabular-nums">
          {receipt.counterparty}
        </p>

        {/* 24-Hour SLA Re-evaluation Card for Pending Recharges */}
        {isRecharge && isPending && (
          <div className="mt-4 rounded-2xl border border-amber-300/70 dark:border-amber-500/30 bg-amber-50/70 dark:bg-amber-500/10 p-3.5 text-left space-y-2.5">
            <div className="flex items-start gap-2.5">
              <ShieldAlert className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              <div className="min-w-0">
                <p className="text-xs font-bold text-amber-900 dark:text-amber-200">
                  24-Hour SLA Re-evaluation Active
                </p>
                <p className="text-[11px] text-amber-800/90 dark:text-amber-300/90 leading-relaxed mt-0.5">
                  A telecom technical error occurred. Your transaction is set to <span className="font-bold">Pending</span> and will automatically re-evaluate after 24 hours. If operator confirmation succeeds, status marks <span className="font-bold">Success</span>. If failed or unconfirmed after 24 hours, status marks <span className="font-bold">Failed</span> and your {formatMoney(receipt.amount, currency)} is automatically refunded to your wallet.
                </p>
              </div>
            </div>

            <div className="flex items-center justify-between pt-1 border-t border-amber-200/80 dark:border-amber-500/20 text-xs">
              <span className="text-[11px] font-medium text-amber-800 dark:text-amber-300">
                {isOverdue
                  ? 'Eligible for 24h re-evaluation now'
                  : `Re-evaluates in ~${remainingHours} hours`}
              </span>
              {onReevaluateRecharge && (
                <button
                  type="button"
                  disabled={reevaluating}
                  onClick={handleTriggerReevaluate}
                  className="px-2.5 py-1 rounded-xl bg-amber-600 hover:bg-amber-700 disabled:opacity-60 text-white font-semibold text-[11px] inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  {reevaluating ? (
                    <>
                      <Loader2 className="w-3 h-3 animate-spin" />
                      <span>Checking…</span>
                    </>
                  ) : (
                    <>
                      <RefreshCw className="w-3 h-3" />
                      <span>Re-evaluate Now</span>
                    </>
                  )}
                </button>
              )}
            </div>
          </div>
        )}

        {/* Refund Notification for Failed Recharges */}
        {isRecharge && isFailed && receipt.refunded && (
          <div className="mt-4 rounded-2xl border border-emerald-300/70 dark:border-emerald-500/30 bg-emerald-50/70 dark:bg-emerald-500/10 p-3 text-left flex items-start gap-2.5">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
            <div className="min-w-0">
              <p className="text-xs font-bold text-emerald-900 dark:text-emerald-200">
                Full Wallet Refund Issued
              </p>
              <p className="text-[11px] text-emerald-800/90 dark:text-emerald-300/90 mt-0.5">
                {formatMoney(receipt.amount, currency)} was credited back to your U2Pay wallet balance following the 24-hour operator settlement failure.
              </p>
            </div>
          </div>
        )}

        <div className="mt-6 pt-5 border-t border-dashed border-slate-200 dark:border-white/15 special:border-slate-400/40 space-y-3 text-left">
          <div className="flex items-center justify-between gap-3 text-sm">
            <span className="y2p-muted shrink-0">Reference ID</span>
            <button
              type="button"
              onClick={() => onCopyRef(receipt.referenceId)}
              className="inline-flex items-center gap-1.5 font-semibold y2p-text tabular-nums hover:text-[#4F46E5] dark:hover:text-indigo-300 transition-colors min-h-[32px] cursor-pointer"
            >
              <span>{receipt.referenceId}</span>
              <Copy className="w-3.5 h-3.5 y2p-muted" />
            </button>
          </div>

          <div className="flex items-center justify-between gap-3 text-sm">
            <span className="y2p-muted shrink-0">Date & Time</span>
            <span className="font-medium y2p-text tabular-nums text-right">
              {formatFullDate(receipt.timestamp)}
            </span>
          </div>

          <div className="flex items-center justify-between gap-3 text-sm">
            <span className="y2p-muted shrink-0">Status</span>
            <span className={`font-semibold ${statusColor}`}>
              {receipt.status}
            </span>
          </div>

          {receipt.paymentMethod && (
            <div className="flex items-center justify-between gap-3 text-sm">
              <span className="y2p-muted shrink-0">Method</span>
              <span className="font-medium y2p-text text-right">
                {receipt.paymentMethod}
              </span>
            </div>
          )}

          {receipt.gatewayOrderId && (
            <div className="flex items-center justify-between gap-3 text-sm">
              <span className="y2p-muted shrink-0">Order ID</span>
              <span className="font-medium y2p-text text-right tabular-nums truncate">
                {receipt.gatewayOrderId}
              </span>
            </div>
          )}

          {receipt.gatewayPaymentId && (
            <div className="flex items-center justify-between gap-3 text-sm">
              <span className="y2p-muted shrink-0">Payment ID</span>
              <span className="font-medium y2p-text text-right tabular-nums truncate">
                {receipt.gatewayPaymentId}
              </span>
            </div>
          )}

          {receipt.technicalErrorCode && (
            <div className="flex items-center justify-between gap-3 text-sm">
              <span className="y2p-muted shrink-0">Error Code</span>
              <span className="font-mono text-xs font-semibold text-amber-700 dark:text-amber-300 text-right truncate">
                {receipt.technicalErrorCode}
              </span>
            </div>
          )}

          {receipt.meta?.map((row) => (
            <div
              key={row.label}
              className="flex items-center justify-between gap-3 text-sm"
            >
              <span className="y2p-muted shrink-0">{row.label}</span>
              <span className="font-medium y2p-text text-right tabular-nums truncate">
                {row.value}
              </span>
            </div>
          ))}
        </div>
      </div>
    </SheetContainer>
  );
}
