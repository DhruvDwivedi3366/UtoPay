import React from 'react';
import { WifiOff } from 'lucide-react';
import { useOnlineStatus } from '../lib/useOnlineStatus';

export const OfflineIndicator: React.FC = () => {
  const isOnline = useOnlineStatus();

  if (isOnline) return null;

  return (
    <aside
      role="status"
      aria-live="polite"
      className="fixed bottom-4 left-4 right-4 max-w-sm mx-auto z-50 flex items-center justify-center gap-2 rounded-2xl bg-amber-500/95 backdrop-blur-md px-4 py-2 text-xs font-bold text-slate-950 shadow-xl border border-amber-300/40 animate-fade-in"
    >
      <WifiOff className="w-4 h-4 shrink-0 text-slate-950" />
      <span className="truncate">Offline Mode — Cached wallet shell is active.</span>
      <span className="h-2 w-2 rounded-full bg-slate-950 animate-pulse shrink-0" />
    </aside>
  );
};
