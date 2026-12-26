import { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  Laptop,
  QrCode,
  Share2,
  Smartphone,
} from 'lucide-react';
import QRCode from 'qrcode';
import { SheetContainer } from './SheetContainer';

interface InstallAppModalProps {
  isOpen: boolean;
  onClose: () => void;
  onNotify: (text: string, tone?: 'success' | 'error' | 'info') => void;
}

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export function InstallAppModal({ isOpen, onClose, onNotify }: InstallAppModalProps) {
  const [activeTab, setActiveTab] = useState<'pwa' | 'apk' | 'scan'>('pwa');
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState(false);
  const [qrCodeDataUrl, setQrCodeDataUrl] = useState<string>('');
  const [copied, setCopied] = useState(false);

  const appUrl =
    typeof window !== 'undefined' && window.location.origin
      ? window.location.origin
      : 'https://ais-pre-ffmdeuw2eij3jv5hp5qth3-1047084175833.asia-southeast1.run.app';

  // Check if standalone or beforeinstallprompt is available
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const standalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true;
    setIsInstalled(standalone);

    const handleBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };

    const handleAppInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
      onNotify('U2Pay installed to home screen successfully!', 'success');
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstall);
    window.addEventListener('appinstalled', handleAppInstalled);

    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstall);
      window.removeEventListener('appinstalled', handleAppInstalled);
    };
  }, [onNotify]);

  // Generate QR Code of app URL for scanning with phone
  useEffect(() => {
    if (!isOpen) return;
    QRCode.toDataURL(appUrl, {
      width: 280,
      margin: 1.5,
      color: {
        dark: '#0B1120',
        light: '#FFFFFF',
      },
    })
      .then(setQrCodeDataUrl)
      .catch((err) => console.error('Failed to generate app QR code:', err));
  }, [appUrl, isOpen]);

  const handleNativeInstall = async () => {
    if (!deferredPrompt) {
      onNotify('Use the browser menu to install: tap ⋮ and choose "Install app"', 'info');
      return;
    }
    await deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === 'accepted') {
      setIsInstalled(true);
      setDeferredPrompt(null);
      onNotify('U2Pay installed to home screen!', 'success');
    }
  };

  const handleCopyLink = async () => {
    try {
      await navigator.clipboard.writeText(appUrl);
      setCopied(true);
      onNotify('App link copied! Open it in your phone browser', 'success');
      setTimeout(() => setCopied(false), 2000);
    } catch {
      onNotify('Could not copy link automatically.', 'error');
    }
  };

  return (
    <SheetContainer
      isOpen={isOpen}
      onClose={onClose}
      title="Download App to Phone"
      subtitle="Install U2Pay on your Android or iPhone device"
    >
      <div className="space-y-4 pb-2">
        {/* Navigation Tabs */}
        <div className="grid grid-cols-3 gap-1.5 p-1 rounded-2xl bg-slate-100 dark:bg-white/5 border border-slate-200 dark:border-white/10 text-xs font-semibold">
          <button
            type="button"
            onClick={() => setActiveTab('pwa')}
            className={`py-2 px-1 rounded-xl transition-all ${
              activeTab === 'pwa'
                ? 'bg-white dark:bg-[#4F46E5] text-slate-900 dark:text-white shadow-sm font-bold'
                : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-white'
            }`}
          >
            Direct Install
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('scan')}
            className={`py-2 px-1 rounded-xl transition-all ${
              activeTab === 'scan'
                ? 'bg-white dark:bg-[#4F46E5] text-slate-900 dark:text-white shadow-sm font-bold'
                : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-white'
            }`}
          >
            Scan on Phone
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('apk')}
            className={`py-2 px-1 rounded-xl transition-all ${
              activeTab === 'apk'
                ? 'bg-white dark:bg-[#4F46E5] text-slate-900 dark:text-white shadow-sm font-bold'
                : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-white'
            }`}
          >
            Android APK
          </button>
        </div>

        {/* Tab 1: Direct PWA Install */}
        {activeTab === 'pwa' && (
          <div className="space-y-3.5">
            {isInstalled ? (
              <div className="p-4 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-800 dark:text-emerald-200 flex items-center gap-3">
                <Check className="w-5 h-5 text-emerald-500 shrink-0" />
                <div className="text-xs">
                  <p className="font-bold">U2Pay is already installed</p>
                  <p className="text-[11px] opacity-80">You are running the standalone application.</p>
                </div>
              </div>
            ) : deferredPrompt ? (
              <button
                type="button"
                onClick={() => void handleNativeInstall()}
                className="w-full min-h-[50px] px-4 rounded-2xl bg-[#4F46E5] hover:bg-indigo-500 active:scale-[0.99] text-white text-sm font-bold flex items-center justify-center gap-2 shadow-lg shadow-indigo-500/25 transition-all"
              >
                <Download className="w-4 h-4" />
                <span>1-Tap Install to Home Screen</span>
              </button>
            ) : null}

            {/* Android Instructions */}
            <div className="y2p-card rounded-2xl p-3.5 space-y-2 border">
              <div className="flex items-center gap-2">
                <div className="w-6 h-6 rounded-lg bg-emerald-500/15 text-emerald-500 flex items-center justify-center text-xs font-bold">
                  1
                </div>
                <h4 className="text-xs font-bold y2p-text">Android (Google Chrome)</h4>
              </div>
              <ol className="text-xs y2p-muted space-y-1.5 list-decimal list-inside pl-1 leading-relaxed">
                <li>Open this app in Chrome on your Android phone.</li>
                <li>Tap the <strong>three dots (⋮)</strong> at top right.</li>
                <li>
                  Tap <strong>Install app</strong> (or <strong>Add to Home screen</strong>).
                </li>
                <li>The U2Pay icon appears on your home screen like any Play Store app!</li>
              </ol>
            </div>

            {/* iPhone / iOS Instructions */}
            <div className="y2p-card rounded-2xl p-3.5 space-y-2 border">
              <div className="flex items-center gap-2">
                <div className="w-6 h-6 rounded-lg bg-indigo-500/15 text-indigo-500 flex items-center justify-center text-xs font-bold">
                  2
                </div>
                <h4 className="text-xs font-bold y2p-text">iPhone (Apple Safari)</h4>
              </div>
              <ol className="text-xs y2p-muted space-y-1.5 list-decimal list-inside pl-1 leading-relaxed">
                <li>Open this app in Safari on your iPhone.</li>
                <li>
                  Tap the <strong>Share</strong> button (square with arrow up at the bottom).
                </li>
                <li>
                  Scroll down and tap <strong>Add to Home Screen</strong>.
                </li>
                <li>Tap <strong>Add</strong> at top right. Done!</li>
              </ol>
            </div>
          </div>
        )}

        {/* Tab 2: Scan with Phone Camera */}
        {activeTab === 'scan' && (
          <div className="space-y-3.5 text-center">
            <p className="text-xs y2p-muted">
              Scan this QR code with your phone camera or QR scanner to open U2Pay on your mobile device instantly:
            </p>

            <div className="mx-auto w-fit p-3.5 rounded-3xl bg-white shadow-xl shadow-slate-900/10 border">
              {qrCodeDataUrl ? (
                <img
                  src={qrCodeDataUrl}
                  alt="U2Pay App QR Code"
                  className="w-48 h-48 rounded-2xl"
                />
              ) : (
                <div className="w-48 h-48 flex items-center justify-center text-xs text-slate-400">
                  Generating QR…
                </div>
              )}
            </div>

            <div className="flex items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => void handleCopyLink()}
                className="min-h-[42px] px-4 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-white/10 dark:hover:bg-white/15 text-xs font-semibold y2p-text inline-flex items-center gap-2 transition-colors"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                {copied ? 'Link Copied!' : 'Copy App Link'}
              </button>
            </div>
          </div>
        )}

        {/* Tab 3: Native Android APK */}
        {activeTab === 'apk' && (
          <div className="space-y-3">
            <div className="y2p-card rounded-2xl p-3.5 space-y-2 border">
              <div className="flex items-center gap-2">
                <Smartphone className="w-4 h-4 text-emerald-500" />
                <h4 className="text-xs font-bold y2p-text">Download Android APK (.apk file)</h4>
              </div>
              <p className="text-xs y2p-muted leading-relaxed">
                A pre-configured GitHub Actions workflow <code>build-android-apk.yml</code> is ready in the repository to build a standalone debug APK.
              </p>
            </div>

            <div className="y2p-soft rounded-2xl p-3 space-y-2 text-xs y2p-text">
              <p className="font-bold text-indigo-400">How to get your APK:</p>
              <ol className="space-y-1.5 list-decimal list-inside pl-1 y2p-muted text-[11px] leading-relaxed">
                <li>Export or push your project to your GitHub repository.</li>
                <li>Go to the <strong>Actions</strong> tab on your GitHub repository.</li>
                <li>Select <strong>Build Android APK from Web App</strong> on the left.</li>
                <li>Click <strong>Run workflow</strong>.</li>
                <li>
                  Once complete, click the workflow run and download the <strong>Generated-Android-APK</strong> artifact zip.
                </li>
                <li>Unzip to get <code>app-debug.apk</code> and install it on your phone!</li>
              </ol>
            </div>
          </div>
        )}
      </div>
    </SheetContainer>
  );
}
