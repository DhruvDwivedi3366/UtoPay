import React, { useState } from 'react';
import { Download, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../lib/usePWAInstall';

interface PWAInstallBannerProps {
  onOpenInstallModal?: () => void;
}

export const PWAInstallBanner: React.FC<PWAInstallBannerProps> = ({ onOpenInstallModal }) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [dismissed, setDismissed] = useState(false);
  const [installing, setInstalling] = useState(false);

  // Suppress banner if already running as an installed PWA or if dismissed
  if (isInstalled || dismissed) {
    return null;
  }

  // Only show if browser provides install prompt or device is iOS Safari
  if (!isInstallable && !isIOS) {
    return null;
  }

  const handleInstallClick = async () => {
    if (isInstallable) {
      setInstalling(true);
      await install();
      setInstalling(false);
    } else if (onOpenInstallModal) {
      onOpenInstallModal();
    }
  };

  return (
    <div
      role="banner"
      aria-label="Install U2Pay App"
      className="mx-4 mt-2 mb-1 p-3 rounded-2xl bg-gradient-to-r from-[#0B1120] via-indigo-950 to-slate-900 border border-emerald-500/30 text-white shadow-lg flex items-center justify-between gap-3 animate-fade-in"
    >
      <div className="flex items-center gap-3 min-w-0">
        <div className="w-10 h-10 rounded-xl bg-emerald-500/20 border border-emerald-400/30 text-emerald-400 flex items-center justify-center shrink-0">
          <Smartphone className="w-5 h-5" />
        </div>
        <div className="min-w-0">
          <p className="text-xs font-bold truncate flex items-center gap-1.5">
            <span>Install U2Pay</span>
            <span className="text-[10px] font-extrabold px-1.5 py-0.2 rounded-full bg-emerald-400/20 text-emerald-300">
              PWA
            </span>
          </p>
          <p className="text-[11px] text-slate-300 truncate">
            {isIOS ? 'Add to Home Screen for fast access' : 'Install app for 1-tap payments'}
          </p>
        </div>
      </div>

      <div className="flex items-center gap-2 shrink-0">
        <button
          type="button"
          disabled={installing}
          onClick={() => void handleInstallClick()}
          className="min-h-[36px] px-3.5 py-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 active:scale-95 disabled:opacity-60 text-slate-950 text-xs font-bold inline-flex items-center gap-1.5 transition-all shadow-sm shadow-emerald-950/40 cursor-pointer"
        >
          <Download className="w-3.5 h-3.5 stroke-[2.5]" />
          <span>{installing ? 'Installing…' : 'Install'}</span>
        </button>

        <button
          type="button"
          onClick={() => setDismissed(true)}
          aria-label="Dismiss install banner"
          className="min-h-[36px] min-w-[36px] rounded-xl text-slate-400 hover:text-white hover:bg-white/10 flex items-center justify-center transition-colors cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
};
