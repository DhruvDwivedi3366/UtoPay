import { useEffect, useState } from 'react';
import { getRedirectResult, signInWithPopup, signInWithRedirect } from 'firebase/auth';
import {
  AlertCircle,
  Building2,
  Check,
  Copy,
  Loader2,
  ShieldCheck,
  Store,
  UserCheck,
  Zap,
} from 'lucide-react';
import { auth, googleProvider } from '../lib/firebase';
import type { UserRole } from '../types/wallet';
import { PWAInstallBanner } from './PWAInstallBanner';

interface AuthGateProps {
  onRoleSelectedAndSignedIn: (role: UserRole) => Promise<void> | void;
  onAuthFlowChange?: (inProgress: boolean, pendingRole?: UserRole) => void;
}

const STORAGE_ROLE_KEY = 'u2pay_pending_role';
const REDIRECT_PENDING_KEY = 'u2pay_redirect_pending';

function isEmbeddedWebView(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  const isAndroid = /Android/i.test(ua);
  const isAndroidWebView =
    isAndroid &&
    (/\bwv\b/i.test(ua) ||
      (/Version\/[\d.]+/i.test(ua) && !/Chrome\/[\d.]+\s+(Mobile\s+)?Safari/i.test(ua)));
  const isIos = /iPhone|iPad|iPod/i.test(ua);
  const isIosInApp = isIos && !/Safari/i.test(ua);
  const isKnownInApp = /FBAN|FBAV|Instagram|Line\/|Twitter|MicroMessenger|Crosswalk/i.test(ua);
  return Boolean(isAndroidWebView || isIosInApp || isKnownInApp);
}

function readStoredRole(): UserRole {
  try {
    const stored =
      sessionStorage.getItem(STORAGE_ROLE_KEY) ||
      localStorage.getItem(STORAGE_ROLE_KEY);
    if (
      stored === 'admin' ||
      stored === 'distributor' ||
      stored === 'retailer' ||
      stored === 'user'
    ) {
      return stored;
    }
  } catch {}
  return 'user';
}

function persistPendingRole(role: UserRole) {
  try {
    sessionStorage.setItem(STORAGE_ROLE_KEY, role);
    localStorage.setItem(STORAGE_ROLE_KEY, role);
  } catch {}
}

function clearPendingRole() {
  try {
    sessionStorage.removeItem(STORAGE_ROLE_KEY);
    localStorage.removeItem(STORAGE_ROLE_KEY);
  } catch {}
}

export function AuthGate({ onRoleSelectedAndSignedIn, onAuthFlowChange }: AuthGateProps) {
  const [selectedRole, setSelectedRole] = useState<UserRole>(() => readStoredRole());
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [signingInLabel, setSigningInLabel] = useState('Signing in…');
  const [isRedirectChecking, setIsRedirectChecking] = useState(() => {
    try {
      return sessionStorage.getItem(REDIRECT_PENDING_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [error, setError] = useState<string | null>(null);
  const [showCopyLink, setShowCopyLink] = useState(false);
  const [copied, setCopied] = useState(false);

  const embeddedWebView = isEmbeddedWebView();

  // Process incoming Google redirect authentication result (if returning from a redirect flow)
  useEffect(() => {
    let mounted = true;
    const hadPendingRedirect = (() => {
      try {
        return sessionStorage.getItem(REDIRECT_PENDING_KEY) === '1';
      } catch {
        return false;
      }
    })();

    const processRedirectResult = async () => {
      try {
        const result = await getRedirectResult(auth);
        try {
          sessionStorage.removeItem(REDIRECT_PENDING_KEY);
        } catch {}

        if (!mounted || !result?.user) {
          if (mounted) setIsRedirectChecking(false);
          return;
        }

        setIsSigningIn(true);
        setSigningInLabel('Completing sign-in…');
        const storedRole = readStoredRole();
        setSelectedRole(storedRole);
        onAuthFlowChange?.(true, storedRole);

        try {
          await onRoleSelectedAndSignedIn(storedRole);
          clearPendingRole();
          onAuthFlowChange?.(false, storedRole);
        } catch (roleErr: unknown) {
          await auth.signOut().catch(() => {});
          if (mounted) {
            setError(
              roleErr instanceof Error
                ? roleErr.message
                : 'Authentication succeeded, but role configuration failed. Please retry.'
            );
          }
          onAuthFlowChange?.(false);
        }
      } catch (err: unknown) {
        try {
          sessionStorage.removeItem(REDIRECT_PENDING_KEY);
        } catch {}
        if (!mounted) return;
        const code =
          typeof err === 'object' && err !== null && 'code' in err
            ? String((err as { code: unknown }).code)
            : '';
        if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
          return;
        }
        if (hadPendingRedirect) {
          setError(
            err instanceof Error
              ? err.message
              : 'Redirect sign-in could not complete. Try the main Sign in button instead.'
          );
        }
        onAuthFlowChange?.(false);
      } finally {
        if (mounted) {
          setIsSigningIn(false);
          setIsRedirectChecking(false);
        }
      }
    };

    void processRedirectResult();

    return () => {
      mounted = false;
    };
  }, [onRoleSelectedAndSignedIn, onAuthFlowChange]);

  const startRedirectSignIn = async () => {
    setSigningInLabel('Redirecting to Google…');
    try {
      sessionStorage.setItem(REDIRECT_PENDING_KEY, '1');
    } catch {}
    googleProvider.setCustomParameters({ prompt: 'select_account' });
    await signInWithRedirect(auth, googleProvider);
  };

  const handleCopyAppLink = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setError('Copy this address bar link and open it in Chrome or Safari to sign in.');
    }
  };

  const handleGoogleSignIn = async (mode: 'popup' | 'redirect' = 'popup') => {
    setError(null);
    setShowCopyLink(false);
    setIsSigningIn(true);
    persistPendingRole(selectedRole);
    onAuthFlowChange?.(true, selectedRole);

    if (mode === 'redirect') {
      try {
        await startRedirectSignIn();
      } catch (err: unknown) {
        try {
          sessionStorage.removeItem(REDIRECT_PENDING_KEY);
        } catch {}
        setIsSigningIn(false);
        onAuthFlowChange?.(false);
        setError(
          err instanceof Error
            ? err.message
            : 'Could not start Google redirect sign-in. Please use the main button.'
        );
      }
      return;
    }

    // Default: popup flow (works with allowlisted preview/browser origin and avoids cross-domain redirect 403)
    setSigningInLabel('Signing in…');
    try {
      googleProvider.setCustomParameters({ prompt: 'select_account' });
      await signInWithPopup(auth, googleProvider);
      try {
        await onRoleSelectedAndSignedIn(selectedRole);
        clearPendingRole();
        onAuthFlowChange?.(false, selectedRole);
      } catch (roleErr: unknown) {
        await auth.signOut().catch(() => {});
        throw roleErr;
      }
    } catch (err: unknown) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code: unknown }).code)
          : '';

      // User deliberately dismissed or cancelled the popup
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        setIsSigningIn(false);
        onAuthFlowChange?.(false);
        setError(null);
        return;
      }

      // If popup is blocked/unsupported in a standard browser, fall back automatically to redirect
      if (
        code === 'auth/popup-blocked' ||
        code === 'auth/operation-not-supported-in-this-environment'
      ) {
        if (embeddedWebView) {
          setIsSigningIn(false);
          onAuthFlowChange?.(false);
          setShowCopyLink(true);
          setError(
            'Google blocks sign-in inside embedded app browsers (403). Open this link in Chrome or Safari to continue.'
          );
          return;
        }
        try {
          await startRedirectSignIn();
          return;
        } catch {
          try {
            sessionStorage.removeItem(REDIRECT_PENDING_KEY);
          } catch {}
          setIsSigningIn(false);
          onAuthFlowChange?.(false);
          setError('Popup was blocked by your browser. Please allow popups and try again.');
          return;
        }
      }

      setIsSigningIn(false);
      onAuthFlowChange?.(false);

      if (code === 'auth/unauthorized-domain') {
        setError(
          'This domain is not listed under Firebase Authentication Authorized domains.'
        );
      } else if (code === 'auth/operation-not-allowed') {
        setError('Google Sign-In is disabled in Firebase Authentication settings.');
      } else {
        setError(
          err instanceof Error
            ? err.message
            : 'Could not complete Google Sign-In. Please try again.'
        );
      }
    }
  };

  return (
    <div className="w-full min-h-full y2p-backdrop flex items-stretch justify-center select-none">
      <div className="relative w-full max-w-md min-h-full bg-[#0B1120] text-white shadow-2xl shadow-slate-950/30 flex flex-col justify-between px-5 py-4 pb-[max(1.25rem,env(safe-area-inset-bottom,0px))] pt-[max(1rem,env(safe-area-inset-top,0px))]">
        {/* Ambient architectural glow */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 overflow-hidden"
        >
          <div className="absolute -top-24 -right-24 w-72 h-72 rounded-full bg-[#4F46E5]/30 blur-3xl" />
          <div className="absolute -bottom-24 -left-24 w-72 h-72 rounded-full bg-[#10B981]/15 blur-3xl" />
        </div>

        {/* Brand Header */}
        <div className="relative z-10 flex items-center justify-between shrink-0">
          <span className="text-xl font-extrabold tracking-tight">
            U<span className="text-emerald-400">2</span>Pay
          </span>
          <div className="flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-500/15 border border-emerald-500/30 text-emerald-300">
            <ShieldCheck className="w-3 h-3 text-emerald-400" />
            <span>Secure Portal</span>
          </div>
        </div>

        {/* PWA In-App Install Prompt Banner */}
        <div className="-mx-4">
          <PWAInstallBanner />
        </div>

        {/* Role Selection Screen Content */}
        <div className="relative z-10 flex-1 flex flex-col justify-center py-3 space-y-2.5">
          <h1 className="text-base sm:text-lg font-bold tracking-tight text-white leading-tight">
            Select your role before signing in with Google
          </h1>

          <div
            role="radiogroup"
            aria-label="Role selection"
            className="space-y-2"
          >
            {[
              {
                id: 'user' as UserRole,
                title: 'End User Wallet',
                subtitle: 'Personal UPI top-ups, P2P transfers & BBPS bills',
                icon: Zap,
                color: 'text-emerald-400 bg-emerald-500/15 border-emerald-500/30',
              },
              {
                id: 'retailer' as UserRole,
                title: 'Retailer POS Terminal',
                subtitle: 'Point-of-sale bill desk, recharges & commissions',
                icon: Store,
                color: 'text-sky-400 bg-sky-500/15 border-sky-500/30',
              },
              {
                id: 'distributor' as UserRole,
                title: 'Distributor Network Hub',
                subtitle: 'Working float allocation & downline management',
                icon: Building2,
                color: 'text-indigo-400 bg-indigo-500/15 border-indigo-500/30',
              },
              {
                id: 'admin' as UserRole,
                title: 'Platform Admin Center',
                subtitle: 'Single active admin session · Platform governance',
                icon: UserCheck,
                color: 'text-purple-400 bg-purple-500/15 border-purple-500/30',
              },
            ].map((opt) => {
              const Icon = opt.icon;
              const isSelected = selectedRole === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  role="radio"
                  aria-checked={isSelected}
                  onClick={() => setSelectedRole(opt.id)}
                  className={`w-full p-2.5 rounded-2xl border text-left flex items-center gap-3 transition-all active:scale-[0.99] ${
                    isSelected
                      ? 'border-emerald-400 bg-emerald-500/15 ring-2 ring-emerald-400/20'
                      : 'bg-white/5 border-white/10 hover:bg-white/10'
                  }`}
                >
                  <div
                    className={`w-8 h-8 rounded-xl border flex items-center justify-center shrink-0 ${opt.color}`}
                  >
                    <Icon className="w-4 h-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between">
                      <p className="text-xs font-bold text-white">{opt.title}</p>
                      {isSelected && (
                        <span className="text-[10px] font-extrabold px-1.5 py-0.2 rounded bg-emerald-400 text-slate-950">
                          Selected
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-300 truncate mt-0.5">{opt.subtitle}</p>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Auth Action Footer - Anchored at the bottom */}
        <div className="relative z-10 space-y-2 shrink-0 pt-1">
          {isRedirectChecking && (
            <div className="flex items-center gap-2 rounded-xl bg-indigo-500/15 border border-indigo-400/30 px-3 py-1.5 text-xs text-indigo-100">
              <Loader2 className="w-3.5 h-3.5 text-indigo-300 animate-spin shrink-0" />
              <span>Verifying Google Sign-In…</span>
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="rounded-xl bg-rose-500/15 border border-rose-400/30 px-3 py-2 text-xs text-rose-100 leading-snug space-y-2"
            >
              <div className="flex items-start gap-2">
                <AlertCircle className="w-4 h-4 text-rose-300 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
              {showCopyLink && (
                <button
                  type="button"
                  onClick={() => void handleCopyAppLink()}
                  className="w-full py-1.5 px-2.5 rounded-lg bg-white/10 hover:bg-white/20 text-white text-[11px] font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  {copied ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-300" />
                      <span>Link copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      <span>Copy link to open in Chrome / Safari</span>
                    </>
                  )}
                </button>
              )}
            </div>
          )}

          {/* Primary Sign-In button (popup-first with automatic redirect fallback) */}
          <button
            type="button"
            onClick={() => void handleGoogleSignIn('popup')}
            disabled={isSigningIn || isRedirectChecking}
            className="w-full min-h-[48px] px-4 rounded-2xl bg-white hover:bg-slate-100 active:scale-[0.99] disabled:opacity-70 text-[#0B1120] text-sm font-bold flex items-center justify-center gap-2.5 shadow-xl shadow-slate-950/30 transition-all cursor-pointer"
          >
            {isSigningIn || isRedirectChecking ? (
              <Loader2 className="w-4 h-4 text-indigo-600 animate-spin shrink-0" />
            ) : (
              <svg
                width="18"
                height="18"
                viewBox="0 0 24 24"
                aria-hidden="true"
                className="shrink-0"
              >
                <path
                  fill="#4285F4"
                  d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"
                />
                <path
                  fill="#34A853"
                  d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09C3.26 21.3 7.31 24 12 24z"
                />
                <path
                  fill="#FBBC05"
                  d="M5.27 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.98-3.09z"
                />
                <path
                  fill="#EA4335"
                  d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z"
                />
              </svg>
            )}
            <span>
              {isSigningIn || isRedirectChecking
                ? signingInLabel
                : `Sign in as ${selectedRole.toUpperCase()}`}
            </span>
          </button>

          <div className="flex items-center justify-between text-[11px] px-1 text-slate-400">
            <span className="text-[10px]">
              {embeddedWebView ? 'In-app browser detected' : 'Verified Google Sign-In'}
            </span>
            <button
              type="button"
              onClick={() => void handleGoogleSignIn('redirect')}
              disabled={isSigningIn || isRedirectChecking}
              className="text-emerald-400 hover:text-emerald-300 underline font-medium cursor-pointer"
            >
              Use redirect sign-in
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
