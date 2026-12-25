import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Copy, Eye, EyeOff, RotateCw, ShieldCheck } from 'lucide-react';
import { copyTextToClipboard, generateUserVirtualCard } from '../lib/virtualCard';

interface FlipCardProps {
  cardholderName: string;
  userId?: string;
  userEmail?: string;
  userHandle?: string;
  cardNumber?: string;
  maskedNumber?: string;
  expiry?: string;
  cvv?: string;
  onCopy?: (value: string, label: string, copied?: boolean) => void;
}

/**
 * Interactive 3D Virtual U2Pay Card.
 * Click or press Enter/Space to flip smoothly over 650ms cubic-bezier(0.34, 1.56, 0.64, 1).
 * Styled to match U2Pay's card aesthetic cleanly across Bright, Black, and Special themes.
 */
export function FlipCard({
  cardholderName,
  userId,
  userEmail,
  userHandle,
  cardNumber,
  maskedNumber,
  expiry,
  cvv,
  onCopy,
}: FlipCardProps) {
  const [isFlipped, setIsFlipped] = useState(false);
  const [showCvv, setShowCvv] = useState(false);
  const [copiedField, setCopiedField] = useState<'details' | 'cvv' | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  const generatedCard = useMemo(
    () =>
      generateUserVirtualCard({
        uid: userId,
        email: userEmail,
        handle: userHandle,
        displayName: cardholderName,
      }),
    [userId, userEmail, userHandle, cardholderName]
  );

  const resolvedFullNumber = cardNumber?.trim() || generatedCard.fullNumber;
  const resolvedMaskedNumber = maskedNumber?.trim() || generatedCard.maskedNumber;
  const resolvedExpiry = expiry?.trim() || generatedCard.expiry;
  const resolvedCvv = cvv?.trim() || generatedCard.cvv;

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const triggerCopyFeedback = async (
    field: 'details' | 'cvv',
    value: string,
    label: string
  ) => {
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }

    const copied = await copyTextToClipboard(value);
    if (onCopy) {
      onCopy(value, label, copied);
    }

    if (copied) {
      setCopiedField(field);
      copyTimerRef.current = window.setTimeout(() => {
        setCopiedField(null);
      }, 2000);
    }
  };

  const handleToggleFlip = () => {
    setIsFlipped((prev) => !prev);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      handleToggleFlip();
    }
  };

  const upperName = cardholderName.trim().toUpperCase().slice(0, 26) || 'U2PAY MEMBER';

  const fullCardDetailsText = [
    `Cardholder: ${upperName}`,
    `Card Number: ${resolvedFullNumber}`,
    `Valid Thru: ${resolvedExpiry}`,
    `CVV: ${resolvedCvv}`,
  ].join('\n');

  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between px-0.5">
        <h2 className="text-sm font-bold y2p-text">Virtual U2Pay Card</h2>
        <span className="text-[11px] font-medium y2p-muted inline-flex items-center gap-1">
          <RotateCw className="w-3 h-3" />
          Tap card to flip
        </span>
      </div>

      <div
        className="flip-card-perspective h-[196px] w-full cursor-pointer select-none rounded-[24px] focus-visible:outline-2 focus-visible:outline-[#4F46E5] focus-visible:outline-offset-2"
        role="button"
        tabIndex={0}
        aria-pressed={isFlipped}
        aria-label={
          isFlipped
            ? 'Virtual U2Pay card back face showing security code. Press Enter or Space to flip to front.'
            : 'Virtual U2Pay card front face. Press Enter or Space to flip to back.'
        }
        onClick={handleToggleFlip}
        onKeyDown={handleKeyDown}
      >
        <div className={`flip-card-inner ${isFlipped ? 'is-flipped' : ''}`}>
          {/* FRONT FACE */}
          <div
            aria-hidden={isFlipped}
            className={`flip-card-face bg-[#0B1120] dark:bg-gradient-to-br dark:from-[#121829] dark:via-[#0B1020] dark:to-[#070A12] special:bg-[#0D1428]/82 special:backdrop-blur-2xl text-white border border-white/15 special:border-white/30 shadow-xl shadow-slate-950/20 dark:shadow-black/60 p-5 flex flex-col justify-between ${
              isFlipped ? 'pointer-events-none' : 'pointer-events-auto'
            }`}
          >
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -top-16 -right-12 w-48 h-48 rounded-full bg-[#4F46E5]/30 blur-3xl"
            />
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -bottom-16 -left-12 w-44 h-44 rounded-full bg-[#10B981]/20 blur-3xl"
            />

            <div className="relative z-10 flex items-center justify-between">
              <span className="text-lg font-extrabold tracking-tight text-white">
                U<span className="text-emerald-400">2</span>Pay
              </span>
              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-300">
                <ShieldCheck className="w-3.5 h-3.5" />
                Virtual Debit
              </span>
            </div>

            {/* Metallic EMV Chip & Masked Card Number */}
            <div className="relative z-10 space-y-3">
              <div
                aria-hidden="true"
                className="w-10 h-7 rounded-lg bg-gradient-to-br from-amber-100 via-amber-300 to-amber-500/90 border border-white/50 shadow-inner flex items-center justify-center overflow-hidden relative"
              >
                <div className="w-full h-px bg-amber-900/25" />
                <div className="absolute h-full w-px bg-amber-900/25" />
              </div>

              <p className="text-[19px] font-bold tracking-[0.14em] text-white tabular-nums">
                {resolvedMaskedNumber}
              </p>
            </div>

            <div className="relative z-10 flex items-end justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[10px] font-medium tracking-wider text-slate-400 uppercase">
                  Cardholder
                </p>
                <p className="text-xs font-bold tracking-wider text-white truncate">
                  {upperName}
                </p>
              </div>
              <div className="text-right shrink-0">
                <p className="text-[10px] font-medium tracking-wider text-slate-400 uppercase">
                  Valid Thru
                </p>
                <p className="text-xs font-bold text-white tabular-nums">{resolvedExpiry}</p>
              </div>
            </div>
          </div>

          {/* BACK FACE */}
          <div
            aria-hidden={!isFlipped}
            className={`flip-card-face flip-card-back bg-gradient-to-bl from-[#111827] via-[#0B1120] to-[#070A12] special:bg-[#0D1428]/88 special:backdrop-blur-2xl text-white border border-white/15 special:border-white/30 shadow-xl shadow-slate-950/25 flex flex-col justify-between ${
              isFlipped ? 'pointer-events-auto' : 'pointer-events-none'
            }`}
          >
            {/* Magnetic Stripe */}
            <div className="mt-5 h-10 w-full bg-black/85 border-y border-white/10" />

            {/* Signature Panel + CVV */}
            <div className="px-5 flex items-center gap-3">
              <div className="flex-1 h-10 rounded-lg bg-gradient-to-r from-slate-100 via-white to-slate-200 border border-white/40 px-3 flex items-center justify-between text-slate-700">
                <span className="text-[11px] font-semibold italic opacity-75 truncate">
                  {cardholderName || 'Authorized Signature'}
                </span>
                <span className="text-[10px] font-medium uppercase tracking-wider text-slate-500 ml-2 shrink-0">
                  Sig
                </span>
              </div>

              <div className="flex items-center gap-1.5 rounded-lg bg-white/12 border border-white/20 px-2.5 h-10 shrink-0">
                <span className="text-[10px] font-semibold text-slate-300 uppercase">
                  CVV
                </span>
                <span className="text-sm font-bold text-white tabular-nums min-w-[28px] text-center">
                  {showCvv ? resolvedCvv : '•••'}
                </span>
                <button
                  type="button"
                  tabIndex={isFlipped ? 0 : -1}
                  onClick={(e) => {
                    e.stopPropagation();
                    setShowCvv((prev) => !prev);
                  }}
                  aria-label={showCvv ? 'Hide CVV' : 'Reveal CVV'}
                  className="w-7 h-7 rounded-md hover:bg-white/20 active:scale-95 transition-all flex items-center justify-center text-white cursor-pointer"
                >
                  {showCvv ? (
                    <EyeOff className="w-3.5 h-3.5" />
                  ) : (
                    <Eye className="w-3.5 h-3.5" />
                  )}
                </button>
              </div>
            </div>

            {/* Copy Action Row */}
            <div className="px-5 pb-4 flex items-center justify-between gap-2">
              <button
                type="button"
                tabIndex={isFlipped ? 0 : -1}
                onClick={(e) => {
                  e.stopPropagation();
                  void triggerCopyFeedback('details', fullCardDetailsText, 'Card details');
                }}
                className="flex-1 min-h-[36px] px-3 rounded-xl bg-white/12 hover:bg-white/20 active:scale-[0.97] transition-all border border-white/20 text-xs font-semibold text-white inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                {copiedField === 'details' ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                    <span className="text-emerald-300">Details Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    <span>Copy Card Details</span>
                  </>
                )}
              </button>

              <button
                type="button"
                tabIndex={isFlipped ? 0 : -1}
                onClick={(e) => {
                  e.stopPropagation();
                  void triggerCopyFeedback('cvv', resolvedCvv, 'CVV');
                }}
                className="min-h-[36px] px-3 rounded-xl bg-white/12 hover:bg-white/20 active:scale-[0.97] transition-all border border-white/20 text-xs font-semibold text-white inline-flex items-center justify-center gap-1.5 shrink-0 cursor-pointer"
              >
                {copiedField === 'cvv' ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                    <span className="text-emerald-300">Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    <span>Copy CVV</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
