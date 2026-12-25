import { useState } from 'react';
import { Check, Copy, MessageCircle, Share2 } from 'lucide-react';
import { SheetContainer } from './SheetContainer';

interface ShareAppModalProps {
  isOpen: boolean;
  onClose: () => void;
  onNotify: (text: string, tone?: 'success' | 'error' | 'info') => void;
}

export function ShareAppModal({ isOpen, onClose, onNotify }: ShareAppModalProps) {
  const [copied, setCopied] = useState(false);

  const appUrl =
    typeof window !== 'undefined' && window.location.origin
      ? window.location.origin
      : 'https://u2pay.app';

  const shareText = `Check out U2Pay Wallet for instant transfers, bills, and shared Community Pockets: ${appUrl}`;
  const whatsappUrl = `https://wa.me/?text=${encodeURIComponent(shareText)}`;

  const handleCopyLink = async () => {
    try {
      await navigator.clipboard.writeText(appUrl);
      setCopied(true);
      onNotify('App link copied to clipboard', 'success');
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      onNotify('Could not copy link automatically.', 'error');
    }
  };

  return (
    <SheetContainer
      isOpen={isOpen}
      onClose={onClose}
      title="Share App"
      subtitle="Invite friends and family to U2Pay Wallet"
    >
      <div className="space-y-4 pb-2">
        <div className="y2p-card rounded-3xl p-4 space-y-2.5">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-sky-50 dark:bg-sky-500/15 text-sky-600 dark:text-sky-300 flex items-center justify-center shrink-0">
              <Share2 className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <p className="text-sm font-bold y2p-text">U2Pay App Link</p>
              <p className="text-xs y2p-muted truncate">{appUrl}</p>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-2.5">
          <button
            type="button"
            onClick={() => void handleCopyLink()}
            className="w-full min-h-[50px] px-4 rounded-2xl bg-[#4F46E5] hover:bg-indigo-500 active:scale-[0.99] text-white text-sm font-bold flex items-center justify-center gap-2 transition-all"
          >
            {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
            {copied ? 'App Link Copied' : 'Copy App Link'}
          </button>

          <a
            href={whatsappUrl}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => onNotify('Opening WhatsApp share…', 'info')}
            className="w-full min-h-[50px] px-4 rounded-2xl bg-[#10B981] hover:bg-emerald-500 active:scale-[0.99] text-white text-sm font-bold flex items-center justify-center gap-2 transition-all"
          >
            <MessageCircle className="w-4 h-4" />
            Share via WhatsApp
          </a>
        </div>
      </div>
    </SheetContainer>
  );
}
