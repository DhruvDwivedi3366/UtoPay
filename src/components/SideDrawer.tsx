import { useEffect, useState } from 'react';
import {
  Bookmark,
  Check,
  ChevronRight,
  Download,
  ExternalLink,
  Headphones,
  History,
  LogOut,
  MessageSquareHeart,
  Moon,
  Pencil,
  Phone,
  Share2,
  ShieldCheck,
  Sparkles,
  Sun,
  Users,
  X,
} from 'lucide-react';
import { formatPhoneDisplay, normalizePhoneNumber } from '../lib/walletQr';
import type { AppTheme, UserProfile, UserRole } from '../types/wallet';

export const DEFAULT_CONTACT_US_URL =
  (import.meta.env.VITE_CONTACT_US_URL as string | undefined)?.trim() ||
  'https://wa.me/919644569309';

interface SideDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  userProfile: UserProfile;
  activeRole: UserRole;
  onChangeRole: (role: UserRole) => void;
  theme: AppTheme;
  onChangeTheme: (theme: AppTheme) => void;
  onUpdatePhone?: (phone: string) => Promise<boolean>;
  onOpenCommunityPocket: () => void;
  onOpenSavedItems: () => void;
  onOpenShareApp: () => void;
  onOpenInstallApp?: () => void;
  onOpenHistory: () => void;
  onOpenFeedback: () => void;
  onOpenSecurity: () => void;
  securitySubtitle?: string;
  contactUrl?: string;
  onSignOut: () => void;
}

const THEME_OPTIONS: Array<{
  id: AppTheme;
  label: string;
  hint: string;
  icon: typeof Sun;
  swatchClass: string;
}> = [
  {
    id: 'bright',
    label: 'Bright',
    hint: 'Clean alabaster',
    icon: Sun,
    swatchClass: 'bg-gradient-to-br from-white to-slate-200 text-amber-500 border-slate-200',
  },
  {
    id: 'black',
    label: 'Black',
    hint: 'Deep OLED dark',
    icon: Moon,
    swatchClass: 'bg-gradient-to-br from-slate-800 to-[#05070C] text-indigo-300 border-slate-700',
  },
  {
    id: 'special',
    label: 'Special',
    hint: 'Frosted glass',
    icon: Sparkles,
    swatchClass: 'bg-gradient-to-br from-sky-200 via-violet-200 to-emerald-200 text-[#4F46E5] border-white/80',
  },
];

export function SideDrawer({
  isOpen,
  onClose,
  userProfile,
  activeRole,
  theme,
  onChangeTheme,
  onUpdatePhone,
  onOpenCommunityPocket,
  onOpenSavedItems,
  onOpenShareApp,
  onOpenInstallApp,
  onOpenHistory,
  onOpenFeedback,
  onOpenSecurity,
  securitySubtitle = 'PIN & fingerprint lock',
  contactUrl = DEFAULT_CONTACT_US_URL,
  onSignOut,
}: SideDrawerProps) {
  const [editingPhone, setEditingPhone] = useState(false);
  const [phoneDraft, setPhoneDraft] = useState('');
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const [savingPhone, setSavingPhone] = useState(false);

  useEffect(() => {
    if (!isOpen) {
      setEditingPhone(false);
      setPhoneError(null);
      return;
    }
    setPhoneDraft(userProfile.phone || '');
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
  }, [isOpen, onClose, userProfile.phone]);

  const handleSavePhone = async () => {
    if (!onUpdatePhone || savingPhone) return;
    const parsed = normalizePhoneNumber(phoneDraft);
    if (!parsed.valid) {
      setPhoneError(parsed.error || 'Enter a valid phone number.');
      return;
    }
    setSavingPhone(true);
    setPhoneError(null);
    const ok = await onUpdatePhone(parsed.e164);
    setSavingPhone(false);
    if (ok) {
      setEditingPhone(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-[60] flex justify-center"
      role="dialog"
      aria-modal="true"
      aria-label="U2Pay Menu"
    >
      <div className="relative w-full max-w-md h-full flex">
        {/* Backdrop */}
        <div
          onClick={onClose}
          className="absolute inset-0 bg-[#0B1120]/55 backdrop-blur-[3px] animate-fade-in"
        />

        {/* Slide-Out Panel */}
        <aside className="relative z-10 w-[84%] max-w-[320px] h-full y2p-drawer shadow-2xl shadow-slate-950/30 flex flex-col animate-drawer-in overflow-hidden">
          {/* Drawer Header */}
          <div className="relative bg-[#0B1120] special:bg-[#0B1120]/82 special:backdrop-blur-2xl text-white px-5 pt-6 pb-6 overflow-hidden">
            <div
              aria-hidden="true"
              className="pointer-events-none hidden special:block absolute -top-12 -right-10 w-36 h-36 rounded-full bg-sky-400/30 blur-2xl"
            />
            <div
              aria-hidden="true"
              className="pointer-events-none hidden special:block absolute -bottom-12 -left-8 w-36 h-36 rounded-full bg-fuchsia-400/25 blur-2xl"
            />

            <div className="relative z-10 flex items-center justify-between gap-2">
              <span className="text-lg font-extrabold tracking-tight">
                U<span className="text-emerald-400">2</span>Pay
              </span>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close navigation menu"
                className="min-h-[44px] min-w-[44px] -mr-2 rounded-full flex items-center justify-center text-slate-300 hover:text-white hover:bg-white/10 transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="relative z-10 mt-5 flex items-center gap-3">
              {userProfile.photoURL ? (
                <img
                  src={userProfile.photoURL}
                  alt={userProfile.displayName}
                  referrerPolicy="no-referrer"
                  className="w-12 h-12 rounded-2xl object-cover shrink-0 border border-white/15"
                />
              ) : (
                <div className="w-12 h-12 rounded-2xl bg-[#4F46E5] text-white font-bold text-sm flex items-center justify-center shrink-0">
                  {userProfile.initials}
                </div>
              )}
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <p className="text-sm font-bold truncate">
                    {userProfile.displayName}
                  </p>
                  <span className="text-[11px] font-medium text-emerald-300 capitalize shrink-0">
                    · {activeRole}
                  </span>
                </div>
                <p className="text-xs text-slate-300 truncate">
                  {userProfile.email}
                </p>
                <p className="text-[11px] text-emerald-400 truncate mt-0.5 tabular-nums">
                  {userProfile.handle}
                </p>
                {onUpdatePhone && !editingPhone && (
                  <div className="mt-1.5 flex items-center gap-1.5 text-[11px] text-slate-300">
                    <Phone className="w-3 h-3 text-emerald-400 shrink-0" />
                    <span className="truncate tabular-nums">
                      {userProfile.phone ? formatPhoneDisplay(userProfile.phone) : 'No phone linked'}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setPhoneDraft(userProfile.phone || '');
                        setPhoneError(null);
                        setEditingPhone(true);
                      }}
                      className="text-emerald-300 hover:text-emerald-200 font-semibold inline-flex items-center gap-1 shrink-0 cursor-pointer"
                    >
                      <Pencil className="w-3 h-3" />
                      {userProfile.phone ? 'Edit' : 'Link'}
                    </button>
                  </div>
                )}
              </div>
            </div>

            {onUpdatePhone && editingPhone && (
              <div className="relative z-10 mt-3 p-2.5 rounded-2xl bg-white/10 border border-white/15 space-y-2">
                <div className="flex items-center gap-2">
                  <input
                    type="tel"
                    inputMode="tel"
                    placeholder="10-digit mobile or +91…"
                    value={phoneDraft}
                    onChange={(e) => {
                      setPhoneDraft(e.target.value);
                      setPhoneError(null);
                    }}
                    className="flex-1 min-h-[38px] px-2.5 rounded-xl bg-white/10 border border-white/20 text-xs text-white placeholder:text-slate-400 outline-none tabular-nums"
                  />
                  <button
                    type="button"
                    disabled={savingPhone}
                    onClick={() => void handleSavePhone()}
                    className="min-h-[38px] px-3 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-slate-950 text-xs font-bold cursor-pointer"
                  >
                    {savingPhone ? 'Saving…' : 'Save'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setEditingPhone(false);
                      setPhoneError(null);
                    }}
                    className="min-h-[38px] px-2.5 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-semibold text-slate-200 cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
                {phoneError && (
                  <p className="text-[11px] text-rose-300 font-medium">{phoneError}</p>
                )}
              </div>
            )}
          </div>

          {/* Navigation Order: Themes, Community Pocket, Saved Items, Share App, History, Feedback, Contact Us */}
          <nav
            aria-label="Secondary navigation"
            className="flex-1 overflow-y-auto px-4 py-4 space-y-2.5"
          >
            {/* 1. Themes */}
            <div className="rounded-2xl p-3.5 y2p-card">
              <div className="flex items-center justify-between mb-3">
                <p className="text-xs font-bold y2p-text">Themes</p>
                <span className="text-[11px] font-medium y2p-muted capitalize">
                  {theme === 'special' ? 'Special Glass' : `${theme} Theme`}
                </span>
              </div>

              <div
                role="radiogroup"
                aria-label="App theme switcher"
                className="grid grid-cols-3 gap-2"
              >
                {THEME_OPTIONS.map((opt) => {
                  const Icon = opt.icon;
                  const active = theme === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => onChangeTheme(opt.id)}
                      className={`relative min-h-[72px] p-2 rounded-2xl border flex flex-col items-center justify-center gap-1.5 text-center transition-all active:scale-95 ${
                        active
                          ? 'border-[#4F46E5] bg-indigo-50/70 dark:bg-indigo-500/20 special:bg-white/85 ring-2 ring-[#4F46E5]/20'
                          : 'y2p-soft hover:opacity-90'
                      }`}
                    >
                      <div
                        className={`w-8 h-8 rounded-xl border flex items-center justify-center shadow-xs ${opt.swatchClass}`}
                      >
                        <Icon className="w-4 h-4" />
                      </div>
                      <span className="text-[11px] font-bold y2p-text leading-none">
                        {opt.label}
                      </span>
                      {active && (
                        <span
                          aria-hidden="true"
                          className="absolute top-1.5 right-1.5 w-4 h-4 rounded-full bg-[#4F46E5] text-white flex items-center justify-center"
                        >
                          <Check className="w-2.5 h-2.5 stroke-[3]" />
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 1b. Transaction Security (PIN & Biometrics) */}
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenSecurity();
              }}
              className="w-full min-h-[60px] px-3.5 py-2.5 rounded-2xl flex items-center justify-between gap-3 text-left y2p-card y2p-card-interactive active:scale-[0.98] transition-all group cursor-pointer"
            >
              <div className="flex items-center gap-3.5 min-w-0">
                <div className="w-10 h-10 rounded-2xl bg-indigo-50 dark:bg-indigo-500/15 special:bg-white/75 text-[#4F46E5] dark:text-indigo-300 flex items-center justify-center shrink-0">
                  <ShieldCheck className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-bold y2p-text">Transaction Security</p>
                  <p className="text-xs y2p-muted truncate">{securitySubtitle}</p>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 y2p-muted group-hover:text-[#4F46E5] transition-colors shrink-0" />
            </button>

            {/* 2. Community Pocket */}
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenCommunityPocket();
              }}
              className="w-full min-h-[60px] px-3.5 py-2.5 rounded-2xl flex items-center justify-between gap-3 text-left y2p-card y2p-card-interactive active:scale-[0.98] transition-all group"
            >
              <div className="flex items-center gap-3.5 min-w-0">
                <div className="w-10 h-10 rounded-2xl bg-emerald-50 dark:bg-emerald-500/15 special:bg-white/75 text-[#10B981] dark:text-emerald-400 flex items-center justify-center shrink-0">
                  <Users className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-bold y2p-text">Community Pocket</p>
                  <p className="text-xs y2p-muted truncate">
                    Shared collective wallet
                  </p>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 y2p-muted group-hover:text-[#10B981] transition-colors shrink-0" />
            </button>

            {/* 3. Saved Items */}
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenSavedItems();
              }}
              className="w-full min-h-[60px] px-3.5 py-2.5 rounded-2xl flex items-center justify-between gap-3 text-left y2p-card y2p-card-interactive active:scale-[0.98] transition-all group"
            >
              <div className="flex items-center gap-3.5 min-w-0">
                <div className="w-10 h-10 rounded-2xl bg-amber-50 dark:bg-amber-500/15 special:bg-white/75 text-amber-600 dark:text-amber-300 flex items-center justify-center shrink-0">
                  <Bookmark className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-bold y2p-text">Saved Items</p>
                  <p className="text-xs y2p-muted truncate">
                    Pinned payees & billers
                  </p>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 y2p-muted group-hover:text-amber-600 transition-colors shrink-0" />
            </button>

            {/* 3b. Download App to Phone */}
            {onOpenInstallApp && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenInstallApp();
                }}
                className="w-full min-h-[60px] px-3.5 py-2.5 rounded-2xl flex items-center justify-between gap-3 text-left y2p-card y2p-card-interactive active:scale-[0.98] transition-all group border-emerald-500/25 bg-emerald-50/40 dark:bg-emerald-500/10"
              >
                <div className="flex items-center gap-3.5 min-w-0">
                  <div className="w-10 h-10 rounded-2xl bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
                    <Download className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-bold y2p-text flex items-center gap-1.5">
                      <span>Download App</span>
                      <span className="text-[10px] font-extrabold px-1.5 py-0.2 rounded-full bg-emerald-500/20 text-emerald-600 dark:text-emerald-400">
                        Phone
                      </span>
                    </p>
                    <p className="text-xs y2p-muted truncate">
                      Install to home screen or get Android APK
                    </p>
                  </div>
                </div>
                <ChevronRight className="w-4 h-4 y2p-muted group-hover:text-emerald-600 transition-colors shrink-0" />
              </button>
            )}

            {/* 4. Share App */}
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenShareApp();
              }}
              className="w-full min-h-[60px] px-3.5 py-2.5 rounded-2xl flex items-center justify-between gap-3 text-left y2p-card y2p-card-interactive active:scale-[0.98] transition-all group"
            >
              <div className="flex items-center gap-3.5 min-w-0">
                <div className="w-10 h-10 rounded-2xl bg-sky-50 dark:bg-sky-500/15 special:bg-white/75 text-sky-600 dark:text-sky-300 flex items-center justify-center shrink-0">
                  <Share2 className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-bold y2p-text">Share App</p>
                  <p className="text-xs y2p-muted truncate">
                    Copy link or send on WhatsApp
                  </p>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 y2p-muted group-hover:text-sky-600 transition-colors shrink-0" />
            </button>

            {/* 5. History */}
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenHistory();
              }}
              className="w-full min-h-[60px] px-3.5 py-2.5 rounded-2xl flex items-center justify-between gap-3 text-left y2p-card y2p-card-interactive active:scale-[0.98] transition-all group"
            >
              <div className="flex items-center gap-3.5 min-w-0">
                <div className="w-10 h-10 rounded-2xl bg-indigo-50 dark:bg-indigo-500/15 special:bg-white/75 text-[#4F46E5] dark:text-indigo-400 flex items-center justify-center shrink-0">
                  <History className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-bold y2p-text">History</p>
                  <p className="text-xs y2p-muted truncate">
                    Recent wallet receipts
                  </p>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 y2p-muted group-hover:text-[#4F46E5] transition-colors shrink-0" />
            </button>

            {/* 6. Feedback */}
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenFeedback();
              }}
              className="w-full min-h-[60px] px-3.5 py-2.5 rounded-2xl flex items-center justify-between gap-3 text-left y2p-card y2p-card-interactive active:scale-[0.98] transition-all group"
            >
              <div className="flex items-center gap-3.5 min-w-0">
                <div className="w-10 h-10 rounded-2xl bg-purple-50 dark:bg-purple-500/15 special:bg-white/75 text-purple-600 dark:text-purple-300 flex items-center justify-center shrink-0">
                  <MessageSquareHeart className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-bold y2p-text">Feedback</p>
                  <p className="text-xs y2p-muted truncate">
                    Rate your wallet experience
                  </p>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 y2p-muted group-hover:text-purple-600 transition-colors shrink-0" />
            </button>

            {/* 7. Contact Us — Opens specified external web URL */}
            <a
              href={contactUrl}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => onClose()}
              className="w-full min-h-[60px] px-3.5 py-2.5 rounded-2xl flex items-center justify-between gap-3 text-left y2p-card y2p-card-interactive active:scale-[0.98] transition-all group"
            >
              <div className="flex items-center gap-3.5 min-w-0">
                <div className="w-10 h-10 rounded-2xl bg-teal-50 dark:bg-teal-500/15 special:bg-white/75 text-teal-600 dark:text-teal-300 flex items-center justify-center shrink-0">
                  <Headphones className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-bold y2p-text">Contact Us</p>
                  <p className="text-xs y2p-muted truncate">
                    Chat on WhatsApp
                  </p>
                </div>
              </div>
              <ExternalLink className="w-4 h-4 y2p-muted group-hover:text-teal-600 transition-colors shrink-0" />
            </a>
          </nav>

          {/* Sign Out & Quiet Footer */}
          <div className="px-4 pb-4 pt-3 border-t y2p-divider space-y-3">
            <button
              type="button"
              onClick={() => {
                onClose();
                onSignOut();
              }}
              className="w-full min-h-[46px] px-3.5 rounded-2xl bg-rose-50 dark:bg-rose-500/15 special:bg-rose-500/12 hover:bg-rose-100 dark:hover:bg-rose-500/25 text-rose-700 dark:text-rose-300 text-xs font-bold flex items-center justify-center gap-2 transition-colors"
            >
              <LogOut className="w-4 h-4" />
              Sign Out
            </button>
            <p className="text-[11px] text-center y2p-muted">
              U2Pay Wallet · Verified Google session
            </p>
          </div>
        </aside>
      </div>
    </div>
  );
}
