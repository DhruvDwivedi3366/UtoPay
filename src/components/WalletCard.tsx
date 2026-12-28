import { useEffect, useRef, useState } from 'react';
import { Copy, Eye, EyeOff, Plus, QrCode, ShieldCheck } from 'lucide-react';
import type { CurrencyCode, CurrencyConfig } from '../types/wallet';
import { CURRENCIES, formatMoney } from '../utils/format';

interface WalletCardProps {
  balance: number;
  baseBalance?: number;
  exchangeRate?: number;
  isConvertingCurrency?: boolean;
  currency: CurrencyConfig;
  isBalanceHidden: boolean;
  handle: string;
  onToggleHide: () => void;
  onAddMoney: () => void;
  onChangeCurrency: (code: CurrencyCode) => void;
  onCopyHandle: () => void;
  onOpenMyQr?: () => void;
}

const REVEAL_DURATION_MS = 5000;
const COUNT_UP_REVEAL_MS = 700;
const COUNT_UP_UPDATE_MS = 600;

export function WalletCard({
  balance,
  baseBalance,
  exchangeRate,
  isConvertingCurrency = false,
  currency,
  isBalanceHidden,
  handle,
  onToggleHide,
  onAddMoney,
  onChangeCurrency,
  onCopyHandle,
  onOpenMyQr,
}: WalletCardProps) {
  const currencyList: CurrencyCode[] = ['INR', 'USD', 'EUR'];
  const [revealCycle, setRevealCycle] = useState(0);
  const [secondsLeft, setSecondsLeft] = useState(5);
  const [displayedBalance, setDisplayedBalance] = useState(0);
  const hideTimerRef = useRef<number | null>(null);
  const tickTimerRef = useRef<number | null>(null);
  const rafRef = useRef<number | null>(null);
  const displayedValueRef = useRef(0);
  const wasHiddenRef = useRef(isBalanceHidden);
  const wasConvertingRef = useRef(isConvertingCurrency);
  const prevCurrencyRef = useRef(currency.code);

  const clearTimers = () => {
    if (hideTimerRef.current !== null) {
      window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
    if (tickTimerRef.current !== null) {
      window.clearInterval(tickTimerRef.current);
      tickTimerRef.current = null;
    }
  };

  useEffect(() => {
    clearTimers();

    if (!isBalanceHidden) {
      setRevealCycle((c) => c + 1);
      setSecondsLeft(5);

      tickTimerRef.current = window.setInterval(() => {
        setSecondsLeft((prev) => (prev > 1 ? prev - 1 : 1));
      }, 1000);

      hideTimerRef.current = window.setTimeout(() => {
        clearTimers();
        onToggleHide();
      }, REVEAL_DURATION_MS);
    }

    return clearTimers;
    // Intentionally keyed on isBalanceHidden so toggling resets the 5s timer cleanly
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isBalanceHidden]);

  useEffect(() => {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }

    if (isBalanceHidden || isConvertingCurrency) {
      wasHiddenRef.current = isBalanceHidden;
      wasConvertingRef.current = isConvertingCurrency;
      displayedValueRef.current = 0;
      setDisplayedBalance(0);
      return;
    }

    const shouldStartFromZero =
      wasHiddenRef.current ||
      wasConvertingRef.current ||
      prevCurrencyRef.current !== currency.code;
    const startValue = shouldStartFromZero ? 0 : displayedValueRef.current;

    wasHiddenRef.current = false;
    wasConvertingRef.current = false;
    prevCurrencyRef.current = currency.code;

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (
      prefersReducedMotion ||
      !Number.isFinite(balance) ||
      Math.abs(balance - startValue) < 0.005
    ) {
      displayedValueRef.current = balance;
      setDisplayedBalance(balance);
      return;
    }

    const durationMs = shouldStartFromZero ? COUNT_UP_REVEAL_MS : COUNT_UP_UPDATE_MS;
    const startTime = performance.now();
    const delta = balance - startValue;

    const tick = (now: number) => {
      const progress = Math.min((now - startTime) / durationMs, 1);
      const eased = 1 - Math.pow(1 - progress, 3);
      const next = progress >= 1 ? balance : startValue + delta * eased;

      displayedValueRef.current = next;
      setDisplayedBalance(next);

      if (progress < 1) {
        rafRef.current = window.requestAnimationFrame(tick);
      } else {
        rafRef.current = null;
      }
    };

    displayedValueRef.current = startValue;
    setDisplayedBalance(startValue);
    rafRef.current = window.requestAnimationFrame(tick);

    return () => {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [balance, isBalanceHidden, isConvertingCurrency, currency.code]);

  return (
    <section
      aria-label="U2Pay Wallet Balance"
      className="relative overflow-hidden rounded-[26px] bg-[#0B1120] dark:bg-gradient-to-br dark:from-[#121829] dark:via-[#0B1020] dark:to-[#070A12] special:bg-[#0D1428]/78 special:backdrop-blur-2xl text-white p-6 shadow-xl shadow-slate-950/20 dark:shadow-black/60 special:shadow-[0_18px_42px_-12px_rgba(79,70,229,0.42)] transition-all"
    >
      {/* Subtle architectural indigo & emerald ambient illumination */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-20 -right-16 w-56 h-56 rounded-full bg-[#4F46E5]/30 special:bg-sky-400/35 blur-3xl"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -bottom-24 -left-16 w-52 h-52 rounded-full bg-[#10B981]/20 special:bg-fuchsia-400/30 blur-3xl"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none hidden special:block -top-10 left-1/3 absolute w-40 h-40 rounded-full bg-emerald-300/25 blur-3xl"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 rounded-[26px] border border-white/10 dark:border-white/12 special:border-white/30"
      />

      <div className="relative z-10">
        {/* Top Row: Label + Currency selector */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
            <span className="text-xs font-medium text-slate-300 tracking-wide whitespace-nowrap">
              U2Pay Wallet
            </span>
          </div>

          <div
            role="group"
            aria-label="Display currency"
            className="flex items-center bg-white/8 rounded-lg p-0.5"
          >
            {currencyList.map((code) => (
              <button
                key={code}
                type="button"
                disabled={isConvertingCurrency}
                onClick={() => onChangeCurrency(code)}
                className={`px-2 py-1 text-[11px] font-semibold rounded-md transition-colors whitespace-nowrap disabled:opacity-60 ${
                  currency.code === code
                    ? 'bg-white text-[#0B1120]'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                {CURRENCIES[code].symbol}
              </button>
            ))}
          </div>
        </div>

        {/* Balance Display */}
        <div className="mt-5 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs text-slate-400 font-medium">Available Balance</p>
            <div className="mt-1 flex items-center gap-2">
              <p
                className={`text-[34px] leading-none font-bold tracking-tight tabular-nums truncate ${
                  isConvertingCurrency && !isBalanceHidden ? 'animate-pulse opacity-75' : ''
                }`}
                data-testid="wallet-balance"
              >
                {isBalanceHidden
                  ? `${currency.symbol} ••••••`
                  : isConvertingCurrency
                    ? `${currency.symbol} •••`
                    : formatMoney(displayedBalance, currency)}
              </p>
            </div>
            {!isBalanceHidden &&
              !isConvertingCurrency &&
              currency.code !== 'INR' &&
              typeof exchangeRate === 'number' &&
              exchangeRate > 0 && (
                <p className="mt-1.5 text-[11px] font-medium text-slate-300/90 tabular-nums truncate">
                  1 INR = {currency.symbol}
                  {exchangeRate.toFixed(4)}
                  {typeof baseBalance === 'number'
                    ? ` · ${formatMoney(baseBalance, CURRENCIES.INR)}`
                    : ''}
                </p>
              )}
          </div>

          <button
            type="button"
            onClick={onToggleHide}
            aria-label={
              isBalanceHidden
                ? 'Reveal wallet balance for 5 seconds'
                : 'Hide wallet balance'
            }
            className="min-h-[44px] min-w-[44px] rounded-xl bg-white/10 hover:bg-white/16 border border-white/10 flex items-center justify-center text-slate-200 active:scale-95 transition-all shrink-0"
          >
            {isBalanceHidden ? (
              <Eye className="w-5 h-5" />
            ) : (
              <EyeOff className="w-5 h-5" />
            )}
          </button>
        </div>

        {/* 5-Second Auto-Hide Colored Progress Bar */}
        <div
          aria-live="polite"
          className={`mt-3.5 transition-opacity duration-200 ${
            isBalanceHidden ? 'opacity-0 pointer-events-none' : 'opacity-100'
          }`}
        >
          <div className="h-1.5 w-full rounded-full bg-white/12 overflow-hidden">
            {!isBalanceHidden && (
              <div
                key={revealCycle}
                role="progressbar"
                aria-label="Balance auto-hide countdown"
                aria-valuemin={0}
                aria-valuemax={5}
                aria-valuenow={5 - secondsLeft}
                className="h-full w-full rounded-full bg-gradient-to-r from-amber-400 via-[#4F46E5] to-[#10B981] shadow-[0_0_10px_rgba(16,185,129,0.5)] animate-balance-reveal"
              />
            )}
          </div>
          <p className="mt-1.5 min-h-[16px] text-[11px] font-medium text-slate-300 tabular-nums">
            {isBalanceHidden ? '\u00A0' : `Hiding in ${secondsLeft}s`}
          </p>
        </div>

        {/* Bottom Row: Handle, My QR & Add Money Primary Action */}
        <div className="mt-3 pt-4 border-t border-white/10 flex items-center justify-between gap-2">
          <div className="flex items-center gap-1 min-w-0">
            <button
              type="button"
              onClick={onCopyHandle}
              className="min-h-[44px] flex items-center gap-2 text-left text-xs text-slate-300 hover:text-white transition-colors min-w-0 group"
            >
              <span className="truncate font-medium tabular-nums">{handle}</span>
              <Copy className="w-3.5 h-3.5 text-slate-400 group-hover:text-white shrink-0 transition-colors" />
            </button>
            {onOpenMyQr && (
              <button
                type="button"
                onClick={onOpenMyQr}
                aria-label="Show my personal QR code"
                className="min-h-[38px] min-w-[38px] rounded-xl bg-white/10 hover:bg-white/18 text-emerald-300 flex items-center justify-center shrink-0 transition-colors"
              >
                <QrCode className="w-4 h-4" />
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={onAddMoney}
            className="min-h-[44px] px-4 py-2.5 rounded-xl bg-[#4F46E5] hover:bg-indigo-500 active:scale-[0.97] text-white text-sm font-semibold inline-flex items-center gap-1.5 shadow-lg shadow-indigo-950/50 transition-all whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4 stroke-[2.5]" />
            Add Money
          </button>
        </div>
      </div>
    </section>
  );
}
