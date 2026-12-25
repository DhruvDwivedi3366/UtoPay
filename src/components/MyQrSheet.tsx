import { useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import {
  Check,
  Copy,
  Download,
  Loader2,
  ScanLine,
  Share2,
  ShieldCheck,
} from 'lucide-react';
import { buildPersonalQrPayload } from '../lib/walletQr';
import type { CurrencyConfig, UserProfile } from '../types/wallet';
import { formatMoney } from '../utils/format';
import { SheetContainer } from './SheetContainer';

interface MyQrSheetProps {
  isOpen: boolean;
  onClose: () => void;
  userProfile: UserProfile;
  currency: CurrencyConfig;
  onCopy: (value: string, label: string) => void;
  onOpenScanner: () => void;
}

export function MyQrSheet({
  isOpen,
  onClose,
  userProfile,
  currency,
  onCopy,
  onOpenScanner,
}: MyQrSheetProps) {
  const [amountInput, setAmountInput] = useState('');
  const [note, setNote] = useState('');
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [qrError, setQrError] = useState<string | null>(null);
  const [generating, setGenerating] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  const parsedAmount = useMemo(() => {
    const trimmed = amountInput.trim();
    if (!trimmed) return undefined;
    const n = Number(trimmed);
    if (!Number.isFinite(n) || n <= 0 || n > 100000) return undefined;
    return Math.round(n * 100) / 100;
  }, [amountInput]);

  const qrPayload = useMemo(
    () =>
      buildPersonalQrPayload({
        uid: userProfile.uid,
        handle: userProfile.handle,
        displayName: userProfile.displayName,
        amount: parsedAmount,
        note: note.trim() || undefined,
      }),
    [userProfile.uid, userProfile.handle, userProfile.displayName, parsedAmount, note]
  );

  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    setGenerating(true);
    setQrError(null);

    QRCode.toDataURL(qrPayload, {
      width: 320,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: {
        dark: '#0B1120',
        light: '#FFFFFF',
      },
    })
      .then((url) => {
        if (!active) return;
        setQrDataUrl(url);
      })
      .catch(() => {
        if (!active) return;
        setQrError('Could not generate your QR code. Please try again.');
      })
      .finally(() => {
        if (active) setGenerating(false);
      });

    return () => {
      active = false;
    };
  }, [isOpen, qrPayload]);

  const handleDownload = () => {
    if (!qrDataUrl) return;
    const link = document.createElement('a');
    link.href = qrDataUrl;
    link.download = `u2pay-${userProfile.handle.replace(/[^a-z0-9]/gi, '_')}.png`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handleShare = async () => {
    const text = parsedAmount
      ? `Pay ${formatMoney(parsedAmount, currency)} to ${userProfile.displayName} (${userProfile.handle}) on U2Pay:\n${qrPayload}`
      : `Pay ${userProfile.displayName} (${userProfile.handle}) on U2Pay:\n${qrPayload}`;
    if (navigator.share) {
      try {
        await navigator.share({
          title: `U2Pay QR — ${userProfile.displayName}`,
          text,
        });
        return;
      } catch {
        // User cancelled or share unsupported; fall back to copy
      }
    }
    onCopy(qrPayload, 'Payment QR link');
    setCopiedLink(true);
    window.setTimeout(() => setCopiedLink(false), 2000);
  };

  return (
    <SheetContainer
      isOpen={isOpen}
      onClose={onClose}
      title="My Personal QR"
      subtitle="Payments to this QR credit your wallet directly"
      fullHeight
      footer={
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => {
              onClose();
              onOpenScanner();
            }}
            className="flex-1 min-h-[48px] rounded-2xl bg-[#0B1120] hover:bg-slate-800 dark:bg-[#4F46E5] dark:hover:bg-indigo-500 active:scale-[0.99] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-all"
          >
            <ScanLine className="w-4 h-4" />
            Scan Another QR
          </button>
          <button
            type="button"
            onClick={handleDownload}
            disabled={!qrDataUrl}
            aria-label="Download QR image"
            className="min-h-[48px] min-w-[48px] rounded-2xl y2p-soft border y2p-text hover:opacity-85 disabled:opacity-50 inline-flex items-center justify-center transition-all"
          >
            <Download className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => void handleShare()}
            aria-label="Share payment QR"
            className="min-h-[48px] min-w-[48px] rounded-2xl bg-[#4F46E5] hover:bg-indigo-500 text-white inline-flex items-center justify-center transition-all"
          >
            {copiedLink ? <Check className="w-4 h-4" /> : <Share2 className="w-4 h-4" />}
          </button>
        </div>
      }
    >
      <div className="space-y-4">
        {/* Crisp QR Display Card */}
        <div className="y2p-card rounded-[28px] p-5 flex flex-col items-center text-center">
          <div className="flex items-center gap-2.5">
            {userProfile.photoURL ? (
              <img
                src={userProfile.photoURL}
                alt={userProfile.displayName}
                referrerPolicy="no-referrer"
                className="w-10 h-10 rounded-2xl object-cover border y2p-divider"
              />
            ) : (
              <div className="w-10 h-10 rounded-2xl bg-[#0B1120] dark:bg-[#4F46E5] text-white font-bold text-xs flex items-center justify-center">
                {userProfile.initials}
              </div>
            )}
            <div className="text-left min-w-0">
              <p className="text-sm font-bold y2p-text truncate">
                {userProfile.displayName}
              </p>
              <p className="text-[11px] font-medium text-[#4F46E5] dark:text-indigo-300 truncate tabular-nums">
                {userProfile.handle}
              </p>
            </div>
          </div>

          {/* Pure white quiet-zone container guarantees scannability across all themes */}
          <div className="mt-4 w-[240px] h-[240px] rounded-3xl bg-white p-3 shadow-inner border border-slate-200 flex items-center justify-center">
            {generating && !qrDataUrl ? (
              <Loader2 className="w-8 h-8 text-[#4F46E5] animate-spin" />
            ) : qrError ? (
              <p className="text-xs text-rose-600 px-4">{qrError}</p>
            ) : qrDataUrl ? (
              <img
                src={qrDataUrl}
                alt={`Personal U2Pay QR code for ${userProfile.displayName}`}
                className="w-full h-full object-contain rounded-xl"
              />
            ) : null}
          </div>

          {parsedAmount && (
            <p className="mt-3 text-lg font-extrabold text-[#059669] dark:text-emerald-400 tabular-nums">
              Requesting {formatMoney(parsedAmount, currency)}
            </p>
          )}

          <div className="mt-3 flex items-center gap-2">
            <button
              type="button"
              onClick={() => onCopy(userProfile.handle, 'Handle')}
              className="min-h-[38px] px-3.5 rounded-xl y2p-soft border text-xs font-semibold y2p-text inline-flex items-center gap-1.5 hover:opacity-85 transition-opacity"
            >
              <Copy className="w-3.5 h-3.5" />
              Copy Handle
            </button>
            <button
              type="button"
              onClick={() => {
                onCopy(qrPayload, 'QR payment link');
                setCopiedLink(true);
                window.setTimeout(() => setCopiedLink(false), 2000);
              }}
              className="min-h-[38px] px-3.5 rounded-xl y2p-soft border text-xs font-semibold y2p-text inline-flex items-center gap-1.5 hover:opacity-85 transition-opacity"
            >
              {copiedLink ? <Check className="w-3.5 h-3.5 text-[#10B981]" /> : <Copy className="w-3.5 h-3.5" />}
              Copy QR Link
            </button>
          </div>
        </div>

        {/* Optional Dynamic Amount & Note */}
        <div className="y2p-card rounded-3xl p-4 space-y-3">
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label
                htmlFor="my-qr-amount"
                className="text-xs font-semibold y2p-text-secondary"
              >
                Optional Fixed Amount
              </label>
              {amountInput && (
                <button
                  type="button"
                  onClick={() => {
                    setAmountInput('');
                    setNote('');
                  }}
                  className="text-[11px] font-semibold text-[#4F46E5] dark:text-indigo-300"
                >
                  Clear
                </button>
              )}
            </div>
            <div className="flex items-center gap-2 px-3.5 min-h-[48px] rounded-2xl y2p-input">
              <span className="text-lg font-bold y2p-muted">{currency.symbol}</span>
              <input
                id="my-qr-amount"
                type="number"
                inputMode="decimal"
                min="1"
                max="100000"
                step="any"
                placeholder="Let payer choose"
                value={amountInput}
                onChange={(e) => setAmountInput(e.target.value)}
                className="flex-1 bg-transparent outline-none text-base font-bold y2p-text placeholder:text-slate-400 dark:placeholder:text-slate-500 placeholder:font-normal tabular-nums"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="my-qr-note"
              className="block text-xs font-semibold y2p-text-secondary mb-1.5"
            >
              Payment Note (Optional)
            </label>
            <input
              id="my-qr-note"
              type="text"
              maxLength={40}
              placeholder="Dinner split, invoice, rent…"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              className="w-full min-h-[44px] px-3.5 rounded-2xl y2p-input outline-none text-sm y2p-text placeholder:text-slate-400 dark:placeholder:text-slate-500"
            />
          </div>
        </div>

        <div className="rounded-2xl bg-emerald-50/70 dark:bg-emerald-500/12 special:bg-white/55 border border-emerald-200/80 dark:border-emerald-400/20 special:border-white/75 p-3.5 flex items-start gap-2.5">
          <ShieldCheck className="w-4 h-4 text-[#10B981] shrink-0 mt-0.5" />
          <p className="text-[11px] leading-relaxed y2p-text-secondary">
            This QR code is uniquely linked to your U2Pay account (<span className="font-semibold y2p-text">{userProfile.handle}</span>). When someone scans and pays it, the amount is credited straight to your wallet balance.
          </p>
        </div>
      </div>
    </SheetContainer>
  );
}
