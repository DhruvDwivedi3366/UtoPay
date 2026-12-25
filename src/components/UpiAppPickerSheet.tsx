import { useEffect, useState } from 'react';
import {
  Check,
  ChevronRight,
  Copy,
  ExternalLink,
  Smartphone,
  X,
} from 'lucide-react';
import {
  buildUpiAppIntentUri,
  buildUpiIntentUri,
  isAllowedUpiDeepLink,
  type UpiAppChoice,
  type UpiIntentPayload,
} from '../lib/universalQrParser';
import { copyTextToClipboard } from '../lib/virtualCard';

interface UpiAppPickerSheetProps {
  isOpen: boolean;
  onClose: () => void;
  payeeName: string;
  payeeVpa: string;
  amount?: number;
  currencyCode?: string;
  note?: string;
  transactionRef?: string;
  merchantCategoryCode?: string;
  onSelectApp?: (app: UpiAppChoice, uri: string) => void;
}

interface UpiAppOptionMeta {
  id: UpiAppChoice;
  name: string;
  subtitle: string;
  badgeText: string;
  badgeClass: string;
}

const UPI_APP_OPTIONS: UpiAppOptionMeta[] = [
  {
    id: 'phonepe',
    name: 'PhonePe',
    subtitle: 'Open PhonePe to complete this UPI payment',
    badgeText: 'Pe',
    badgeClass:
      'bg-purple-50 text-purple-700 border-purple-200 dark:bg-purple-500/20 dark:text-purple-200 dark:border-purple-400/30',
  },
  {
    id: 'gpay',
    name: 'Google Pay',
    subtitle: 'Open Google Pay (GPay) directly',
    badgeText: 'G',
    badgeClass:
      'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-500/20 dark:text-blue-200 dark:border-blue-400/30',
  },
  {
    id: 'paytm',
    name: 'Paytm',
    subtitle: 'Pay via Paytm UPI app',
    badgeText: 'Pt',
    badgeClass:
      'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-500/20 dark:text-sky-200 dark:border-sky-400/30',
  },
  {
    id: 'other_upi',
    name: 'Other UPI Apps',
    subtitle: 'BHIM, Amazon Pay, CRED, or system app chooser',
    badgeText: 'UPI',
    badgeClass:
      'bg-slate-100 text-slate-700 border-slate-200 dark:bg-white/10 dark:text-slate-200 dark:border-white/15',
  },
];

function dispatchSafeUpiDeepLink(uri: string) {
  if (!isAllowedUpiDeepLink(uri) || typeof document === 'undefined') return;
  const link = document.createElement('a');
  link.href = uri;
  link.rel = 'noopener noreferrer';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

export function UpiAppPickerSheet({
  isOpen,
  onClose,
  payeeName,
  payeeVpa,
  amount,
  currencyCode = 'INR',
  note,
  transactionRef,
  merchantCategoryCode,
  onSelectApp,
}: UpiAppPickerSheetProps) {
  const [selectedApp, setSelectedApp] = useState<UpiAppChoice | null>(null);
  const [copiedField, setCopiedField] = useState<'vpa' | 'link' | null>(null);

  useEffect(() => {
    if (!isOpen) {
      setSelectedApp(null);
      setCopiedField(null);
      return;
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onClose();
      }
    };

    document.addEventListener('keydown', handleKeyDown, true);
    return () => document.removeEventListener('keydown', handleKeyDown, true);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const intentPayload: UpiIntentPayload = {
    pa: payeeVpa,
    pn: payeeName,
    am: amount,
    cu: currencyCode,
    tn: note,
    tr: transactionRef,
    mc: merchantCategoryCode,
  };

  const genericUri = buildUpiIntentUri(intentPayload);
  const selectedOption = UPI_APP_OPTIONS.find((item) => item.id === selectedApp) ?? null;
  const selectedUri = selectedApp ? buildUpiAppIntentUri(selectedApp, intentPayload) : null;

  const formattedAmount =
    typeof amount === 'number' && Number.isFinite(amount) && amount > 0
      ? `${currencyCode === 'INR' ? '₹' : `${currencyCode} `}${amount.toLocaleString('en-IN', {
          minimumFractionDigits: amount % 1 === 0 ? 0 : 2,
          maximumFractionDigits: 2,
        })}`
      : 'Amount entered in app';

  const handleSelectApp = (option: UpiAppOptionMeta) => {
    const uri = buildUpiAppIntentUri(option.id, intentPayload);
    setSelectedApp(option.id);
    onSelectApp?.(option.id, uri);
    dispatchSafeUpiDeepLink(uri);
  };

  const handleCopy = async (value: string, field: 'vpa' | 'link') => {
    const ok = await copyTextToClipboard(value);
    if (ok) {
      setCopiedField(field);
      window.setTimeout(() => {
        setCopiedField((curr) => (curr === field ? null : curr));
      }, 2000);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[80] flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-sm sm:p-4 animate-fade-in"
      role="dialog"
      aria-modal="true"
      aria-labelledby="upi-app-picker-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div className="w-full max-w-md y2p-sheet rounded-t-[28px] sm:rounded-[28px] border y2p-divider shadow-2xl overflow-hidden animate-sheet-up">
        {/* Mobile grab handle */}
        <div className="sm:hidden pt-3 pb-1">
          <div className="w-10 h-1.5 rounded-full bg-slate-300 dark:bg-white/20 mx-auto" />
        </div>

        {/* Header */}
        <div className="px-5 pt-3 sm:pt-5 pb-4 border-b y2p-divider flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h3
              id="upi-app-picker-title"
              className="text-base font-bold y2p-text tracking-tight"
            >
              Choose UPI App
            </h3>
            <div className="mt-1 flex items-center gap-1.5 text-xs y2p-muted min-w-0">
              <span className="font-medium y2p-text-secondary truncate">{payeeName}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono truncate">{payeeVpa}</span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <span className="text-sm font-extrabold y2p-text tabular-nums">
              {formattedAmount}
            </span>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close UPI app selector"
              className="min-w-[44px] min-h-[44px] -mr-2 rounded-full flex items-center justify-center y2p-muted hover:y2p-text hover:bg-black/5 dark:hover:bg-white/10 transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="p-5 space-y-4">
          <div className="y2p-card rounded-3xl y2p-divide overflow-hidden">
            {UPI_APP_OPTIONS.map((option) => {
              const isSelected = selectedApp === option.id;
              return (
                <button
                  key={option.id}
                  type="button"
                  onClick={() => handleSelectApp(option)}
                  className={`w-full min-h-[64px] px-4 py-3 flex items-center justify-between gap-3 text-left transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-indigo-50/70 dark:bg-indigo-500/15 special:bg-indigo-500/12'
                      : 'hover:bg-slate-50/80 dark:hover:bg-white/5 special:hover:bg-white/40'
                  }`}
                >
                  <div className="flex items-center gap-3.5 min-w-0">
                    <div
                      className={`w-11 h-11 rounded-2xl border font-extrabold text-sm flex items-center justify-center shrink-0 ${option.badgeClass}`}
                    >
                      {option.badgeText}
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-bold y2p-text truncate">{option.name}</p>
                      <p className="text-xs y2p-muted truncate">{option.subtitle}</p>
                    </div>
                  </div>
                  <ChevronRight className="w-4 h-4 y2p-muted shrink-0" />
                </button>
              );
            })}
          </div>

          {/* Active launch & fallback actions (helpful on desktop/preview browsers) */}
          {selectedOption && selectedUri && isAllowedUpiDeepLink(selectedUri) ? (
            <div className="rounded-2xl y2p-soft border p-3.5 space-y-2.5 animate-fade-in">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <Smartphone className="w-4 h-4 text-[var(--y2p-accent)] shrink-0" />
                  <p className="text-xs font-semibold y2p-text truncate">
                    Opening {selectedOption.name}…
                  </p>
                </div>
                <a
                  href={selectedUri}
                  rel="noopener noreferrer"
                  className="text-xs font-semibold text-[var(--y2p-accent)] hover:underline inline-flex items-center gap-1 shrink-0"
                >
                  Retry
                  <ExternalLink className="w-3 h-3" />
                </a>
              </div>
              <p className="text-[11px] y2p-muted leading-relaxed">
                If {selectedOption.name} did not open automatically on this device, copy the UPI ID or try the standard UPI app chooser.
              </p>
              <div className="flex flex-wrap items-center gap-2">
                {selectedOption.id !== 'other_upi' && isAllowedUpiDeepLink(genericUri) && (
                  <a
                    href={genericUri}
                    rel="noopener noreferrer"
                    className="min-h-[40px] px-3 rounded-xl y2p-card border text-xs font-semibold y2p-text inline-flex items-center gap-1.5 hover:opacity-85 transition-opacity"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    System UPI Chooser
                  </a>
                )}
                <button
                  type="button"
                  onClick={() => void handleCopy(payeeVpa, 'vpa')}
                  className="min-h-[40px] px-3 rounded-xl y2p-card border text-xs font-semibold y2p-text inline-flex items-center gap-1.5 hover:opacity-85 transition-opacity cursor-pointer"
                >
                  {copiedField === 'vpa' ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-500" />
                      UPI ID Copied
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      Copy UPI ID
                    </>
                  )}
                </button>
              </div>
            </div>
          ) : (
            <div className="flex items-center justify-between gap-2 pt-0.5">
              <button
                type="button"
                onClick={() => void handleCopy(payeeVpa, 'vpa')}
                className="min-h-[40px] px-3 rounded-xl y2p-soft text-xs font-semibold y2p-text inline-flex items-center gap-1.5 hover:opacity-85 transition-opacity cursor-pointer"
              >
                {copiedField === 'vpa' ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-500" />
                    UPI ID Copied
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    Copy UPI ID
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={() => void handleCopy(genericUri, 'link')}
                className="min-h-[40px] px-3 rounded-xl y2p-soft text-xs font-semibold y2p-text inline-flex items-center gap-1.5 hover:opacity-85 transition-opacity cursor-pointer"
              >
                {copiedField === 'link' ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-500" />
                    Link Copied
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    Copy UPI Link
                  </>
                )}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
