import { CheckCircle2 } from 'lucide-react';

interface DigitProgressBarProps {
  digitCount: number;
  maxDigits?: number;
}

export function DigitProgressBar({
  digitCount,
  maxDigits = 10,
}: DigitProgressBarProps) {
  const clamped = Math.max(0, Math.min(digitCount, maxDigits));
  const percent = Math.round((clamped / maxDigits) * 100);
  const isComplete = clamped === maxDigits;
  const isLow = percent >= 10 && percent <= 40;
  const isMid = percent >= 50 && percent <= 90;

  let fillClass = 'bg-transparent';
  let glowStyle = 'none';
  let labelColor = 'y2p-muted';
  let hintText = 'Enter 10-digit mobile number';

  if (isLow) {
    fillClass = 'bg-gradient-to-r from-amber-400 via-orange-400 to-orange-500';
    glowStyle = '0 0 12px rgba(249, 115, 22, 0.35)';
    labelColor = 'text-orange-600 dark:text-orange-400';
    hintText = 'Keep typing…';
  } else if (isMid) {
    fillClass = 'bg-gradient-to-r from-indigo-500 via-[#4F46E5] to-blue-500';
    glowStyle = '0 0 14px rgba(79, 70, 229, 0.4)';
    labelColor = 'text-[#4F46E5] dark:text-indigo-300';
    hintText = 'Almost there';
  } else if (isComplete) {
    fillClass = 'bg-[#10B981]';
    glowStyle = '0 0 14px rgba(16, 185, 129, 0.45)';
    labelColor = 'text-[#059669] dark:text-emerald-400';
    hintText = 'Ready · Valid Number';
  }

  return (
    <div className="mt-2.5" aria-live="polite">
      {/* Progress Track */}
      <div
        role="progressbar"
        aria-valuenow={clamped}
        aria-valuemin={0}
        aria-valuemax={maxDigits}
        aria-label="Mobile number digit progress"
        className="relative h-2.5 w-full rounded-full overflow-hidden bg-slate-200 dark:bg-white/15 special:bg-slate-400/30"
      >
        <div
          className={`relative h-full rounded-full transition-all duration-300 ease-out overflow-hidden ${fillClass}`}
          style={{
            width: `${percent}%`,
            boxShadow: glowStyle,
          }}
        >
          {clamped > 0 && !isComplete && (
            <span
              aria-hidden="true"
              className="absolute inset-0 bg-gradient-to-r from-transparent via-white/40 to-transparent animate-progress-shimmer"
            />
          )}
          {isComplete && (
            <span
              aria-hidden="true"
              className="absolute inset-0 bg-gradient-to-r from-emerald-400/20 via-white/35 to-emerald-400/20 animate-progress-shimmer"
            />
          )}
        </div>
      </div>

      {/* Live Feedback Label */}
      <div className="mt-2 flex items-center justify-between gap-2 text-xs">
        <div className={`flex items-center gap-1.5 font-semibold ${labelColor}`}>
          {isComplete && (
            <CheckCircle2
              className="w-3.5 h-3.5 text-[#10B981] shrink-0 animate-complete-pop"
              aria-hidden="true"
            />
          )}
          <span>{hintText}</span>
        </div>

        <span
          className={`font-semibold tabular-nums whitespace-nowrap ${
            isComplete ? 'text-[#059669] dark:text-emerald-400' : 'y2p-text-secondary'
          }`}
        >
          {clamped} / {maxDigits} digits
        </span>
      </div>
    </div>
  );
}
