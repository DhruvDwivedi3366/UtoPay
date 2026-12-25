import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';
import type { ToastMessage } from '../types/wallet';

interface ToastProps {
  toast: ToastMessage | null;
  onDismiss: () => void;
}

export function Toast({ toast, onDismiss }: ToastProps) {
  if (!toast) return null;

  const toneStyles = {
    success: 'bg-[#0B1120] text-white border-emerald-500/30',
    error: 'bg-rose-600 text-white border-rose-400/40',
    info: 'bg-[#0B1120] text-white border-indigo-400/30',
  }[toast.tone];

  const Icon =
    toast.tone === 'success'
      ? CheckCircle2
      : toast.tone === 'error'
        ? AlertCircle
        : Info;

  const iconColor =
    toast.tone === 'success'
      ? 'text-emerald-400'
      : toast.tone === 'error'
        ? 'text-white'
        : 'text-indigo-300';

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed top-4 left-1/2 -translate-x-1/2 z-[100] w-[calc(100%-2rem)] max-w-[416px] pointer-events-none animate-fade-in"
    >
      <div
        className={`pointer-events-auto flex items-center gap-3 px-4 py-3 rounded-2xl border shadow-xl shadow-slate-900/20 ${toneStyles}`}
      >
        <Icon className={`w-5 h-5 shrink-0 ${iconColor}`} />
        <p className="text-sm font-medium leading-snug flex-1">{toast.text}</p>
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss notification"
          className="min-h-[32px] min-w-[32px] -mr-1.5 rounded-full flex items-center justify-center text-white/70 hover:text-white hover:bg-white/10 transition-colors"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}
