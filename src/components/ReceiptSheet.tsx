import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Copy,
  Send,
} from 'lucide-react';
import type { CurrencyConfig, ReceiptRecord } from '../types/wallet';
import { formatFullDate, formatMoney } from '../utils/format';
import { SheetContainer } from './SheetContainer';

interface ReceiptSheetProps {
  receipt: ReceiptRecord | null;
  currency: CurrencyConfig;
  onClose: () => void;
  onCopyRef: (refId: string) => void;
  isNewConfirmation?: boolean;
}

export function ReceiptSheet({
  receipt,
  currency,
  onClose,
  onCopyRef,
  isNewConfirmation = false,
}: ReceiptSheetProps) {
  if (!receipt) return null;

  const isCredit = receipt.direction === 'credit';
  const isRequest = receipt.direction === 'info';
  const isPending = receipt.status === 'Pending';
  const isFailed = receipt.status === 'Failed';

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
          className="w-full min-h-[48px] rounded-2xl bg-[#0B1120] hover:bg-slate-800 dark:bg-[#4F46E5] dark:hover:bg-indigo-500 active:scale-[0.99] text-white text-sm font-semibold transition-all"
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
                    : 'y2p-text'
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

        <div className="mt-6 pt-5 border-t border-dashed border-slate-200 dark:border-white/15 special:border-slate-400/40 space-y-3 text-left">
          <div className="flex items-center justify-between gap-3 text-sm">
            <span className="y2p-muted shrink-0">Reference ID</span>
            <button
              type="button"
              onClick={() => onCopyRef(receipt.referenceId)}
              className="inline-flex items-center gap-1.5 font-semibold y2p-text tabular-nums hover:text-[#4F46E5] dark:hover:text-indigo-300 transition-colors min-h-[32px]"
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
