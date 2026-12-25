import { useEffect, type ReactNode } from 'react';
import { X } from 'lucide-react';

interface SheetContainerProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  children: ReactNode;
  footer?: ReactNode;
  fullHeight?: boolean;
}

export function SheetContainer({
  isOpen,
  onClose,
  title,
  subtitle,
  children,
  footer,
  fullHeight = false,
}: SheetContainerProps) {
  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', handleKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', handleKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center"
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div
        onClick={onClose}
        className="absolute inset-0 bg-[#0B1120]/55 backdrop-blur-[3px] animate-fade-in"
      />
      <div
        className={`relative w-full max-w-md y2p-sheet rounded-t-[28px] shadow-2xl shadow-slate-950/35 flex flex-col animate-sheet-up overflow-hidden border-t y2p-divider ${
          fullHeight ? 'h-[92vh] max-h-[820px]' : 'max-h-[90vh]'
        }`}
      >
        <div className="y2p-sheet-chrome border-b y2p-divider shrink-0">
          <div className="flex justify-center pt-2.5 pb-1">
            <span
              className="w-10 h-1 rounded-full bg-slate-300 dark:bg-slate-600 special:bg-slate-400/50"
              aria-hidden="true"
            />
          </div>
          <div className="flex items-center justify-between px-5 pb-3.5 pt-1 gap-3">
            <div className="min-w-0">
              <h2 className="text-lg font-bold tracking-tight y2p-text truncate">
                {title}
              </h2>
              {subtitle && (
                <p className="text-xs y2p-muted mt-0.5 truncate">{subtitle}</p>
              )}
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label={`Close ${title}`}
              className="min-h-[44px] min-w-[44px] -mr-2 rounded-full flex items-center justify-center y2p-muted hover:y2p-text hover:bg-black/5 dark:hover:bg-white/10 active:scale-95 transition-all"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4">{children}</div>

        {footer && (
          <div className="y2p-sheet-chrome border-t y2p-divider px-5 py-3.5 shrink-0">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}
