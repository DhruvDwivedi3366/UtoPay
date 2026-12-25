import { useState } from 'react';
import { signInWithPopup } from 'firebase/auth';
import { AlertCircle, Building2, ShieldCheck, Store, UserCheck, Zap } from 'lucide-react';
import { auth, googleProvider } from '../lib/firebase';
import type { UserRole } from '../types/wallet';

interface AuthGateProps {
  onRoleSelectedAndSignedIn: (role: UserRole) => Promise<void> | void;
  onAuthFlowChange?: (inProgress: boolean, pendingRole?: UserRole) => void;
}

export function AuthGate({ onRoleSelectedAndSignedIn, onAuthFlowChange }: AuthGateProps) {
  const [selectedRole, setSelectedRole] = useState<UserRole>('user');
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleGoogleSignIn = async () => {
    setError(null);
    setIsSigningIn(true);
    onAuthFlowChange?.(true, selectedRole);
    try {
      googleProvider.setCustomParameters({ prompt: 'select_account' });
      await signInWithPopup(auth, googleProvider);
      try {
        await onRoleSelectedAndSignedIn(selectedRole);
        onAuthFlowChange?.(false, selectedRole);
      } catch (roleErr: unknown) {
        await auth.signOut().catch(() => {});
        throw roleErr;
      }
    } catch (err: unknown) {
      onAuthFlowChange?.(false);
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code: unknown }).code)
          : '';
      if (code === 'auth/popup-closed-by-user') {
        setError('Sign-in popup was closed before completing. Please try again.');
      } else if (code === 'auth/popup-blocked') {
        setError('Your browser blocked the sign-in popup. Allow popups for this site and retry.');
      } else {
        setError(err instanceof Error ? err.message : 'Could not sign in with Google. Please try again.');
      }
    } finally {
      setIsSigningIn(false);
    }
  };

  return (
    <div className="min-h-screen w-full y2p-backdrop flex justify-center">
      <div className="relative w-full max-w-md min-h-screen bg-[#0B1120] text-white shadow-2xl shadow-slate-950/30 flex flex-col justify-between overflow-hidden px-6 py-8">
        {/* Ambient architectural glow */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-24 -right-24 w-72 h-72 rounded-full bg-[#4F46E5]/35 blur-3xl"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-24 -left-24 w-72 h-72 rounded-full bg-[#10B981]/20 blur-3xl"
        />

        {/* Brand Header */}
        <div className="relative z-10 flex items-center justify-between">
          <span className="text-2xl font-extrabold tracking-tight">
            U<span className="text-emerald-400">2</span>Pay
          </span>
          <ShieldCheck className="w-5 h-5 text-emerald-400" />
        </div>

        {/* Role Selection Screen Content */}
        <div className="relative z-10 my-auto py-4 space-y-5">
          <div>
            <p className="text-xs font-semibold tracking-wide text-indigo-300 uppercase">
              Role-Based Access Portal
            </p>
            <h1 className="mt-2 text-2xl font-extrabold tracking-tight text-balance">
              Select your role before signing in with Google
            </h1>
            <p className="mt-1 text-xs text-slate-300 leading-relaxed">
              Choose your operating interface. Admin access allows one active account at a time.
            </p>
          </div>

          <div
            role="radiogroup"
            aria-label="Role selection"
            className="space-y-2.5"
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
                subtitle: 'Single active admin session · Platform governance & RBAC',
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
                  className={`w-full p-3.5 rounded-2xl border text-left flex items-center gap-3.5 transition-all active:scale-[0.99] ${
                    isSelected
                      ? 'border-emerald-400 bg-emerald-500/15 ring-2 ring-emerald-400/20'
                      : 'bg-white/5 border-white/10 hover:bg-white/10'
                  }`}
                >
                  <div
                    className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 ${opt.color}`}
                  >
                    <Icon className="w-5 h-5" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between">
                      <p className="text-xs font-bold text-white">{opt.title}</p>
                      {isSelected && (
                        <span className="text-[10px] font-extrabold px-1.5 py-0.5 rounded bg-emerald-400 text-slate-950">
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

        {/* Auth Action Footer */}
        <div className="relative z-10 space-y-3">
          {error && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-2xl bg-rose-500/15 border border-rose-400/30 px-4 py-3 text-xs text-rose-100 leading-snug"
            >
              <AlertCircle className="w-4 h-4 text-rose-300 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          <button
            type="button"
            onClick={handleGoogleSignIn}
            disabled={isSigningIn}
            className="w-full min-h-[52px] px-5 rounded-2xl bg-white hover:bg-slate-100 active:scale-[0.99] disabled:opacity-70 text-[#0B1120] text-sm font-bold flex items-center justify-center gap-3 shadow-xl shadow-slate-950/30 transition-all"
          >
            {/* Clean official-style Google 'G' mark */}
            <svg
              width="20"
              height="20"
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
            <span>
              {isSigningIn ? 'Authenticating…' : `Sign in as ${selectedRole.toUpperCase()}`}
            </span>
          </button>

          <p className="text-[11px] text-center text-slate-400">
            Locked role interface · Verified Google secure login
          </p>
        </div>
      </div>
    </div>
  );
}
