import React, { useEffect, useState } from 'react';
import { AlertTriangle, ShieldAlert, CheckCircle2, X, Loader2 } from 'lucide-react';

export interface ConfirmActionDetail {
  label: string;
  value: string;
}

export interface ConfirmActionDialogProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'danger' | 'warning' | 'primary';
  details?: ConfirmActionDetail[];
  showReasonField?: boolean;
  requireReason?: boolean;
  reasonLabel?: string;
  reasonPlaceholder?: string;
  minReasonLength?: number;
  busy?: boolean;
  onConfirm: (reason: string) => void | Promise<void>;
  onCancel: () => void;
}

export function ConfirmActionDialog({
  open,
  title,
  description,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  tone = 'warning',
  details,
  showReasonField = false,
  requireReason = false,
  reasonLabel = 'Reviewer notes / reason',
  reasonPlaceholder = 'Enter a clear reason for this action...',
  minReasonLength = 5,
  busy = false,
  onConfirm,
  onCancel,
}: ConfirmActionDialogProps) {
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setReason('');
      setError(null);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) {
        onCancel();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, busy, onCancel]);

  if (!open) return null;

  const needsReason = showReasonField || requireReason;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = reason.trim();
    if (requireReason && trimmed.length < minReasonLength) {
      setError(`Please provide at least ${minReasonLength} characters.`);
      return;
    }
    setError(null);
    await onConfirm(trimmed);
  };

  const iconBg =
    tone === 'danger'
      ? 'bg-rose-500/15 text-rose-500'
      : tone === 'warning'
        ? 'bg-amber-500/15 text-amber-500'
        : 'bg-[var(--y2p-accent)]/15 text-[var(--y2p-accent)]';

  const confirmBtn =
    tone === 'danger'
      ? 'bg-rose-600 hover:bg-rose-700 text-white'
      : tone === 'warning'
        ? 'bg-amber-500 hover:bg-amber-600 text-white'
        : 'bg-[var(--y2p-accent)] hover:opacity-90 text-white';

  return (
    <div
      className="fixed inset-0 z-[120] flex items-center justify-center bg-black/60 backdrop-blur-xs p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-action-title"
    >
      <div className="y2p-card w-full max-w-md rounded-2xl p-5 shadow-2xl border border-[var(--y2p-border)] animate-in fade-in zoom-in-95 duration-150">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${iconBg}`}>
              {tone === 'danger' ? (
                <ShieldAlert className="w-5 h-5" />
              ) : tone === 'warning' ? (
                <AlertTriangle className="w-5 h-5" />
              ) : (
                <CheckCircle2 className="w-5 h-5" />
              )}
            </div>
            <div>
              <h3 id="confirm-action-title" className="text-base font-bold text-[var(--y2p-text)]">
                {title}
              </h3>
              <p className="text-xs text-[var(--y2p-muted)] mt-1 leading-relaxed">
                {description}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            className="w-8 h-8 rounded-full y2p-soft flex items-center justify-center text-[var(--y2p-muted)] hover:text-[var(--y2p-text)] cursor-pointer disabled:opacity-50"
            aria-label="Close confirmation dialog"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-3">
          {details && details.length > 0 && (
            <div className="rounded-xl y2p-soft p-3 space-y-1.5 text-xs">
              {details.map((d) => (
                <div key={d.label} className="flex items-center justify-between gap-3">
                  <span className="text-[var(--y2p-muted)]">{d.label}</span>
                  <span className="font-semibold text-[var(--y2p-text)] text-right truncate">
                    {d.value}
                  </span>
                </div>
              ))}
            </div>
          )}

          {needsReason && (
            <div>
              <label className="text-[11px] font-semibold text-[var(--y2p-muted)] uppercase tracking-wider">
                {reasonLabel}
                {requireReason && <span className="text-rose-500 ml-0.5">*</span>}
              </label>
              <textarea
                value={reason}
                onChange={(e) => {
                  setReason(e.target.value);
                  if (error) setError(null);
                }}
                rows={3}
                placeholder={reasonPlaceholder}
                className="y2p-input w-full mt-1.5 px-3 py-2 rounded-xl text-xs resize-none"
                disabled={busy}
                maxLength={400}
              />
              {error && (
                <p className="text-[11px] text-rose-500 font-medium mt-1">{error}</p>
              )}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onCancel}
              disabled={busy}
              className="px-4 py-2 rounded-xl y2p-soft text-xs font-semibold text-[var(--y2p-text)] hover:opacity-90 cursor-pointer disabled:opacity-50"
            >
              {cancelLabel}
            </button>
            <button
              type="submit"
              disabled={busy}
              className={`px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-opacity disabled:opacity-60 ${confirmBtn}`}
            >
              {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              {confirmLabel}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
