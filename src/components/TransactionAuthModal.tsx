import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Delete,
  Fingerprint,
  KeyRound,
  Loader2,
  Lock,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import {
  clearBiometricCredential,
  enrollBiometricCredential,
  getPinLockoutState,
  getStoredBiometricCredentialId,
  isBiometricHardwareAvailable,
  loadStoredPinRecord,
  saveUserTransactionPin,
  verifyBiometricCredential,
  verifyPinAgainstRecord,
  type PinLength,
  type StoredPinRecord,
  type TransactionAuthRequest,
} from '../lib/deviceAuth';
import { formatMoney } from '../utils/format';

export type TransactionAuthModalMode = 'verify' | 'setup' | 'manage';

interface TransactionAuthModalProps {
  isOpen: boolean;
  mode: TransactionAuthModalMode;
  uid: string;
  displayName: string;
  email: string;
  request: TransactionAuthRequest | null;
  onSuccess: () => void;
  onCancel: () => void;
  onSecurityUpdated?: (summary: { hasPin: boolean; pinLength?: PinLength; biometricEnrolled: boolean }) => void;
}

const KEYPAD_KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'CLEAR', '0', 'BACK'] as const;

export function TransactionAuthModal({
  isOpen,
  mode,
  uid,
  displayName,
  email,
  request,
  onSuccess,
  onCancel,
  onSecurityUpdated,
}: TransactionAuthModalProps) {
  const [loadingConfig, setLoadingConfig] = useState(true);
  const [pinRecord, setPinRecord] = useState<StoredPinRecord | null>(null);
  const [hardwareAvailable, setHardwareAvailable] = useState(false);
  const [biometricEnrolled, setBiometricEnrolled] = useState(false);

  // Active sub-flow inside the modal
  const [screen, setScreen] = useState<
    | 'verify_bio'
    | 'verify_pin'
    | 'setup_new_pin'
    | 'setup_confirm_pin'
    | 'manage_home'
    | 'manage_verify_old_pin'
  >('verify_pin');

  const [pinLengthChoice, setPinLengthChoice] = useState<PinLength>(4);
  const [pinDigits, setPinDigits] = useState('');
  const [firstSetupPin, setFirstSetupPin] = useState('');
  const [alsoEnrollBio, setAlsoEnrollBio] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [lockSeconds, setLockSeconds] = useState(0);

  const verifyingRef = useRef(false);

  const syncLockCountdown = useCallback(() => {
    if (!uid) return 0;
    const lock = getPinLockoutState(uid);
    const secs = lock.locked ? Math.max(1, Math.ceil(lock.remainingMs / 1000)) : 0;
    setLockSeconds((prev) => (prev !== secs ? secs : prev));
    return secs;
  }, [uid]);

  useEffect(() => {
    if (!isOpen || lockSeconds <= 0) return;
    const timer = window.setInterval(() => {
      const next = syncLockCountdown();
      if (next <= 0) {
        setError(null);
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, [isOpen, lockSeconds, syncLockCountdown]);

  const handleTriggerBiometric = useCallback(async () => {
    if (!uid || busy) return;
    setBusy(true);
    setError(null);
    setStatusNotice(null);
    try {
      const res = await verifyBiometricCredential(uid);
      if (res.ok) {
        try {
          navigator.vibrate?.([30, 40, 30]);
        } catch {
          // ignore
        }
        setStatusNotice('Biometric verified');
        window.setTimeout(() => {
          onSuccess();
        }, 120);
        return;
      }
      setError(res.error || 'Biometric verification failed. Use your Device PIN.');
    } finally {
      setBusy(false);
    }
  }, [busy, onSuccess, uid]);

  // Initialize config whenever modal opens
  useEffect(() => {
    if (!isOpen || !uid) {
      verifyingRef.current = false;
      return;
    }

    let active = true;
    setLoadingConfig(true);
    setPinDigits('');
    setFirstSetupPin('');
    setError(null);
    setStatusNotice(null);
    setBusy(false);
    verifyingRef.current = false;
    syncLockCountdown();

    Promise.all([loadStoredPinRecord(uid), isBiometricHardwareAvailable()])
      .then(([record, hwAvail]) => {
        if (!active) return;
        const bioId = getStoredBiometricCredentialId(uid);
        const isBioEnrolled = Boolean(hwAvail && bioId);

        setPinRecord(record);
        setHardwareAvailable(hwAvail);
        setBiometricEnrolled(isBioEnrolled);
        setPinLengthChoice(record?.pinLength ?? 4);
        setAlsoEnrollBio(hwAvail && !isBioEnrolled);

        onSecurityUpdated?.({
          hasPin: Boolean(record),
          pinLength: record?.pinLength,
          biometricEnrolled: isBioEnrolled,
        });

        if (mode === 'manage') {
          setScreen('manage_home');
        } else if (mode === 'setup' || !record) {
          setScreen('setup_new_pin');
        } else if (isBioEnrolled) {
          setScreen('verify_bio');
        } else {
          setScreen('verify_pin');
        }
      })
      .finally(() => {
        if (active) setLoadingConfig(false);
      });

    return () => {
      active = false;
    };
  }, [isOpen, mode, onSecurityUpdated, syncLockCountdown, uid]);

  // Capture-phase Escape handler so underlying SheetContainer stays open
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onCancel();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [isOpen, onCancel]);

  const activePinTargetLength: PinLength =
    screen === 'verify_pin' || screen === 'manage_verify_old_pin'
      ? pinRecord?.pinLength ?? 4
      : pinLengthChoice;

  const submitPinDigits = useCallback(
    async (digits: string) => {
      if (!uid || verifyingRef.current) return;

      if (screen === 'verify_pin' || screen === 'manage_verify_old_pin') {
        if (!pinRecord) {
          setScreen('setup_new_pin');
          setPinDigits('');
          return;
        }
        if (lockSeconds > 0) return;

        verifyingRef.current = true;
        setBusy(true);
        setError(null);
        try {
          const res = await verifyPinAgainstRecord(uid, digits, pinRecord);
          if (res.ok) {
            if (screen === 'manage_verify_old_pin') {
              setPinDigits('');
              setFirstSetupPin('');
              setError(null);
              setScreen('setup_new_pin');
            } else {
              onSuccess();
            }
            return;
          }
          setPinDigits('');
          syncLockCountdown();
          setError(res.error || 'Incorrect device passcode.');
        } finally {
          setBusy(false);
          verifyingRef.current = false;
        }
        return;
      }

      if (screen === 'setup_new_pin') {
        setFirstSetupPin(digits);
        setPinDigits('');
        setError(null);
        setScreen('setup_confirm_pin');
        return;
      }

      if (screen === 'setup_confirm_pin') {
        if (digits !== firstSetupPin) {
          setPinDigits('');
          setFirstSetupPin('');
          setScreen('setup_new_pin');
          setError('Passcodes did not match. Enter your new passcode again.');
          return;
        }

        verifyingRef.current = true;
        setBusy(true);
        setError(null);
        try {
          const saved = await saveUserTransactionPin(uid, digits, pinLengthChoice);
          setPinRecord(saved);

          let bioReady = biometricEnrolled;
          if (alsoEnrollBio && hardwareAvailable && !bioReady) {
            const enrollRes = await enrollBiometricCredential({
              uid,
              displayName,
              email,
            });
            if (enrollRes.ok) {
              bioReady = true;
              setBiometricEnrolled(true);
            } else if (enrollRes.error) {
              setStatusNotice(`Passcode saved. Fingerprint skipped: ${enrollRes.error}`);
            }
          }

          onSecurityUpdated?.({
            hasPin: true,
            pinLength: saved.pinLength,
            biometricEnrolled: bioReady,
          });

          if (mode === 'manage') {
            setPinDigits('');
            setFirstSetupPin('');
            setStatusNotice('Transaction passcode updated successfully.');
            setScreen('manage_home');
          } else {
            onSuccess();
          }
        } catch (err) {
          setPinDigits('');
          setError(
            err instanceof Error
              ? err.message
              : 'Could not save passcode right now. Please try again.'
          );
        } finally {
          setBusy(false);
          verifyingRef.current = false;
        }
      }
    },
    [
      alsoEnrollBio,
      biometricEnrolled,
      displayName,
      email,
      firstSetupPin,
      hardwareAvailable,
      lockSeconds,
      mode,
      onSecurityUpdated,
      onSuccess,
      pinLengthChoice,
      pinRecord,
      screen,
      syncLockCountdown,
      uid,
    ]
  );

  const handleDigitPress = useCallback(
    (digit: string) => {
      if (busy || verifyingRef.current || loadingConfig) return;
      if ((screen === 'verify_pin' || screen === 'manage_verify_old_pin') && lockSeconds > 0) {
        return;
      }
      try {
        navigator.vibrate?.(10);
      } catch {
        // ignore
      }
      setError(null);
      setPinDigits((prev) => (prev.length < activePinTargetLength ? prev + digit : prev));
    },
    [activePinTargetLength, busy, loadingConfig, lockSeconds, screen]
  );

  const handleBackspace = useCallback(() => {
    if (busy || verifyingRef.current || loadingConfig) return;
    try {
      navigator.vibrate?.(8);
    } catch {
      // ignore
    }
    setError(null);
    setPinDigits((prev) => prev.slice(0, -1));
  }, [busy, loadingConfig]);

  const handleClearDigits = useCallback(() => {
    if (busy || verifyingRef.current || loadingConfig) return;
    try {
      navigator.vibrate?.(12);
    } catch {
      // ignore
    }
    setError(null);
    setPinDigits('');
  }, [busy, loadingConfig]);

  // Submit PIN automatically after the last digit is painted to the DOM
  useEffect(() => {
    if (
      !isOpen ||
      busy ||
      verifyingRef.current ||
      loadingConfig ||
      pinDigits.length !== activePinTargetLength
    ) {
      return;
    }

    // Give browser 40ms to paint the final active dot visually before heavy hashing begins
    const timer = window.setTimeout(() => {
      void submitPinDigits(pinDigits);
    }, 40);

    return () => window.clearTimeout(timer);
  }, [activePinTargetLength, busy, isOpen, loadingConfig, pinDigits, submitPinDigits]);

  // Support physical keyboard digits when a PIN entry screen is active
  useEffect(() => {
    if (
      !isOpen ||
      loadingConfig ||
      busy ||
      verifyingRef.current ||
      (screen !== 'verify_pin' &&
        screen !== 'setup_new_pin' &&
        screen !== 'setup_confirm_pin' &&
        screen !== 'manage_verify_old_pin')
    ) {
      return;
    }

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (/^[0-9]$/.test(e.key)) {
        e.preventDefault();
        handleDigitPress(e.key);
      } else if (e.key === 'Backspace') {
        e.preventDefault();
        handleBackspace();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    busy,
    handleBackspace,
    handleDigitPress,
    isOpen,
    loadingConfig,
    screen,
  ]);

  const handleToggleBiometricInManage = async () => {
    if (!uid || busy) return;
    setBusy(true);
    setError(null);
    setStatusNotice(null);
    try {
      if (biometricEnrolled) {
        clearBiometricCredential(uid);
        setBiometricEnrolled(false);
        setStatusNotice('Fingerprint authentication removed from this device.');
        onSecurityUpdated?.({
          hasPin: Boolean(pinRecord),
          pinLength: pinRecord?.pinLength,
          biometricEnrolled: false,
        });
      } else {
        const res = await enrollBiometricCredential({ uid, displayName, email });
        if (res.ok) {
          setBiometricEnrolled(true);
          setStatusNotice('Fingerprint enabled for instant transaction confirmation.');
          onSecurityUpdated?.({
            hasPin: Boolean(pinRecord),
            pinLength: pinRecord?.pinLength,
            biometricEnrolled: true,
          });
        } else {
          setError(res.error || 'Could not enable fingerprint on this device.');
        }
      }
    } finally {
      setBusy(false);
    }
  };

  if (!isOpen) return null;

  const isPinEntryScreen =
    screen === 'verify_pin' ||
    screen === 'setup_new_pin' ||
    screen === 'setup_confirm_pin' ||
    screen === 'manage_verify_old_pin';

  const headerTitle =
    screen === 'manage_home'
      ? 'Transaction Security'
      : screen === 'setup_new_pin' || screen === 'setup_confirm_pin'
        ? pinRecord
          ? 'Update Device Passcode'
          : 'Set Device Passcode'
        : 'Authorize Transaction';

  const headerSubtitle =
    screen === 'manage_home'
      ? 'Device PIN & biometric protection'
      : screen === 'setup_new_pin'
        ? 'Required to confirm transfers, bills & recharges'
        : screen === 'setup_confirm_pin'
          ? 'Re-enter passcode to confirm'
          : screen === 'manage_verify_old_pin'
            ? 'Verify current passcode before changing'
            : 'Verify with fingerprint or device passcode';

  return (
    <div
      className="fixed inset-0 z-[95] flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={headerTitle}
    >
      <div
        onClick={onCancel}
        className="absolute inset-0 bg-[#0B1120]/70 backdrop-blur-[4px] animate-fade-in"
      />

      <div className="relative z-10 w-full max-w-md y2p-sheet rounded-t-[28px] sm:rounded-[28px] border-t sm:border y2p-divider shadow-2xl shadow-slate-950/50 overflow-hidden animate-sheet-up">
        {/* Header */}
        <div className="y2p-sheet-chrome border-b y2p-divider px-5 py-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-2xl bg-indigo-500/15 text-[#4F46E5] dark:text-indigo-300 flex items-center justify-center shrink-0">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-bold y2p-text truncate">{headerTitle}</h2>
              <p className="text-[11px] y2p-muted truncate">{headerSubtitle}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Cancel authentication"
            className="min-h-[44px] min-w-[44px] -mr-2 rounded-full flex items-center justify-center y2p-muted hover:y2p-text hover:bg-black/5 dark:hover:bg-white/10 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="px-5 py-4 space-y-4 max-h-[82vh] overflow-y-auto">
          {/* Transaction Context Summary */}
          {request && (
            <div className="y2p-card rounded-2xl px-4 py-3 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-xs font-bold y2p-text truncate">{request.title}</p>
                <p className="text-[11px] y2p-muted truncate">{request.subtitle}</p>
              </div>
              {typeof request.amount === 'number' && request.amount > 0 && request.currency && (
                <p className="text-lg font-extrabold y2p-text tabular-nums shrink-0">
                  {formatMoney(request.amount, request.currency, {
                    decimals: request.amount % 1 === 0 ? 0 : 2,
                  })}
                </p>
              )}
            </div>
          )}

          {loadingConfig ? (
            <div className="py-12 flex flex-col items-center justify-center gap-2.5">
              <Loader2 className="w-7 h-7 text-[#4F46E5] animate-spin" />
              <p className="text-xs font-medium y2p-muted">Checking device security…</p>
            </div>
          ) : (
            <>
              {/* Auth Method Switcher (Verify Mode when biometric is enrolled) */}
              {(screen === 'verify_bio' || screen === 'verify_pin') && biometricEnrolled && (
                <div className="grid grid-cols-2 gap-1 p-1 rounded-2xl bg-slate-200/70 dark:bg-white/10 special:bg-white/45">
                  <button
                    type="button"
                    onClick={() => {
                      setError(null);
                      setPinDigits('');
                      setScreen('verify_bio');
                    }}
                    className={`min-h-[42px] rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                      screen === 'verify_bio'
                        ? 'bg-white dark:bg-[#1E2638] special:bg-white/90 y2p-text shadow-sm'
                        : 'y2p-text-secondary hover:y2p-text'
                    }`}
                  >
                    <Fingerprint className="w-4 h-4" />
                    Fingerprint
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setError(null);
                      setPinDigits('');
                      setScreen('verify_pin');
                    }}
                    className={`min-h-[42px] rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                      screen === 'verify_pin'
                        ? 'bg-white dark:bg-[#1E2638] special:bg-white/90 y2p-text shadow-sm'
                        : 'y2p-text-secondary hover:y2p-text'
                    }`}
                  >
                    <KeyRound className="w-4 h-4" />
                    Device PIN
                  </button>
                </div>
              )}

              {/* Biometric Prompt View */}
              {screen === 'verify_bio' && (
                <div className="py-4 flex flex-col items-center text-center space-y-4">
                  <div className="relative flex items-center justify-center">
                    {!busy && (
                      <div className="absolute inset-0 rounded-full bg-[#4F46E5]/20 animate-ping opacity-60 pointer-events-none" />
                    )}
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleTriggerBiometric()}
                      className="relative w-24 h-24 rounded-full bg-indigo-500/15 hover:bg-indigo-500/25 border-2 border-[#4F46E5] flex items-center justify-center text-[#4F46E5] dark:text-indigo-300 active:scale-95 transition-transform duration-75 cursor-pointer disabled:opacity-60 shadow-lg shadow-indigo-500/10 focus:outline-none"
                      aria-label="Verify with fingerprint sensor"
                    >
                      {busy ? (
                        <Loader2 className="w-10 h-10 animate-spin text-[#4F46E5]" />
                      ) : (
                        <Fingerprint className="w-11 h-11 text-[#4F46E5]" />
                      )}
                    </button>
                  </div>

                  <div>
                    <p className="text-sm font-bold y2p-text">
                      {busy ? 'Scanning fingerprint…' : 'Touch sensor to verify'}
                    </p>
                    <p className="mt-1 text-xs y2p-muted max-w-[260px]">
                      {busy
                        ? 'Validating device biometric credentials…'
                        : 'Tap the sensor or button below to authorize payment.'}
                    </p>
                  </div>

                  {statusNotice && (
                    <div className="w-full rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-3 flex items-center justify-center gap-2 text-xs font-semibold text-emerald-600 dark:text-emerald-300">
                      <CheckCircle2 className="w-4 h-4 shrink-0" />
                      <span>{statusNotice}</span>
                    </div>
                  )}

                  {error && (
                    <div className="w-full rounded-2xl border border-amber-300/60 dark:border-amber-500/30 bg-amber-50/70 dark:bg-amber-500/10 p-3 flex items-start gap-2 text-left text-xs text-amber-900 dark:text-amber-200">
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-300" />
                      <span>{error}</span>
                    </div>
                  )}

                  <div className="w-full flex items-center gap-2 pt-1">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleTriggerBiometric()}
                      className="flex-1 min-h-[46px] rounded-2xl bg-[#4F46E5] hover:bg-indigo-500 active:scale-95 disabled:opacity-60 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-transform duration-75 select-none touch-manipulation focus:outline-none shadow-sm"
                    >
                      <Fingerprint className="w-4 h-4" />
                      {error ? 'Retry Biometric' : 'Verify Biometric'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setError(null);
                        setPinDigits('');
                        setScreen('verify_pin');
                      }}
                      className="flex-1 min-h-[46px] rounded-2xl y2p-soft border y2p-text active:scale-95 text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-transform duration-75 select-none touch-manipulation focus:outline-none"
                    >
                      <KeyRound className="w-4 h-4" />
                      Use Device PIN
                    </button>
                  </div>
                </div>
              )}

              {/* PIN Entry / Setup View */}
              {isPinEntryScreen && (
                <div className="space-y-4">
                  {/* PIN Length selector during fresh setup */}
                  {screen === 'setup_new_pin' && (
                    <div className="flex items-center justify-between gap-2 px-1">
                      <span className="text-xs font-semibold y2p-text-secondary">
                        Passcode length
                      </span>
                      <div className="flex items-center gap-1.5">
                        {([4, 6] as PinLength[]).map((len) => (
                          <button
                            key={len}
                            type="button"
                            onClick={() => {
                              setPinLengthChoice(len);
                              setPinDigits('');
                              setError(null);
                            }}
                            className={`min-h-[34px] px-3 rounded-xl text-xs font-bold border transition-colors cursor-pointer ${
                              pinLengthChoice === len
                                ? 'bg-[#4F46E5] border-[#4F46E5] text-white'
                                : 'y2p-soft y2p-text-secondary'
                            }`}
                          >
                            {len}-Digit
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* PIN Label & Dot Indicator */}
                  <div className="text-center space-y-3 py-1">
                    <div className="inline-flex items-center gap-1.5 text-xs font-semibold y2p-text-secondary">
                      <Lock className="w-3.5 h-3.5 text-[#4F46E5] dark:text-indigo-300" />
                      <span>
                        {screen === 'setup_new_pin'
                          ? `Create a ${activePinTargetLength}-digit transaction passcode`
                          : screen === 'setup_confirm_pin'
                            ? `Re-enter your ${activePinTargetLength}-digit passcode`
                            : screen === 'manage_verify_old_pin'
                              ? `Enter current ${activePinTargetLength}-digit passcode`
                              : `Enter your ${activePinTargetLength}-digit device passcode`}
                      </span>
                    </div>

                    <div
                      className="flex items-center justify-center gap-3 py-1"
                      aria-label={`${pinDigits.length} of ${activePinTargetLength} digits entered`}
                    >
                      {Array.from({ length: activePinTargetLength }).map((_, idx) => {
                        const filled = idx < pinDigits.length;
                        return (
                          <span
                            key={idx}
                            className={`w-4 h-4 rounded-full border-2 transition-all ${
                              filled
                                ? 'bg-[#4F46E5] border-[#4F46E5] scale-110'
                                : 'border-slate-300 dark:border-white/25 bg-transparent'
                            }`}
                          />
                        );
                      })}
                    </div>

                    {busy && (
                      <div className="inline-flex items-center gap-1.5 text-xs font-medium text-[#4F46E5] dark:text-indigo-300">
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>Verifying securely…</span>
                      </div>
                    )}

                    {error && (
                      <p className="text-xs font-semibold text-rose-600 dark:text-rose-400 px-2">
                        {error}
                        {lockSeconds > 0 ? ` (${lockSeconds}s)` : ''}
                      </p>
                    )}

                    {!error && lockSeconds > 0 && (
                      <p className="text-xs font-semibold text-amber-600 dark:text-amber-300 tabular-nums">
                        Passcode temporarily locked. Try again in {lockSeconds}s.
                      </p>
                    )}
                  </div>

                  {/* Optional Fingerprint Opt-in during PIN Setup */}
                  {(screen === 'setup_new_pin' || screen === 'setup_confirm_pin') &&
                    hardwareAvailable &&
                    !biometricEnrolled && (
                      <label className="flex items-center gap-2.5 p-3 rounded-2xl y2p-soft border cursor-pointer text-xs">
                        <input
                          type="checkbox"
                          checked={alsoEnrollBio}
                          onChange={(e) => setAlsoEnrollBio(e.target.checked)}
                          className="w-4 h-4 rounded accent-[#4F46E5]"
                        />
                        <Fingerprint className="w-4 h-4 text-[#4F46E5] dark:text-indigo-300 shrink-0" />
                        <span className="font-medium y2p-text">
                          Also enable device fingerprint for future payments
                        </span>
                      </label>
                    )}

                  {/* Interactive 3x4 Touch Keypad */}
                  <div className="grid grid-cols-3 gap-2 select-none touch-manipulation">
                    {KEYPAD_KEYS.map((key) => {
                      if (key === 'CLEAR') {
                        return (
                          <button
                            key={key}
                            type="button"
                            disabled={busy || pinDigits.length === 0}
                            onClick={handleClearDigits}
                            className="min-h-[52px] rounded-2xl y2p-soft border text-xs font-semibold y2p-text-secondary hover:opacity-85 disabled:opacity-30 transition-transform duration-75 active:scale-95 cursor-pointer select-none touch-manipulation focus:outline-none"
                          >
                            Clear
                          </button>
                        );
                      }
                      if (key === 'BACK') {
                        return (
                          <button
                            key={key}
                            type="button"
                            disabled={busy || pinDigits.length === 0}
                            onClick={handleBackspace}
                            aria-label="Delete last digit"
                            className="min-h-[52px] rounded-2xl y2p-soft border y2p-text-secondary hover:opacity-85 disabled:opacity-30 flex items-center justify-center transition-transform duration-75 active:scale-95 cursor-pointer select-none touch-manipulation focus:outline-none"
                          >
                            <Delete className="w-5 h-5" />
                          </button>
                        );
                      }
                      return (
                        <button
                          key={key}
                          type="button"
                          disabled={busy || lockSeconds > 0}
                          onClick={() => handleDigitPress(key)}
                          className="min-h-[52px] rounded-2xl y2p-card y2p-card-interactive text-2xl font-bold y2p-text tabular-nums flex items-center justify-center transition-transform duration-75 active:scale-95 disabled:opacity-40 cursor-pointer select-none touch-manipulation focus:outline-none"
                        >
                          {key}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Manage Security Settings Screen (from SideDrawer) */}
              {screen === 'manage_home' && (
                <div className="space-y-3">
                  {statusNotice && (
                    <div className="rounded-2xl bg-emerald-500/12 border border-emerald-500/25 p-3 flex items-start gap-2 text-xs text-emerald-700 dark:text-emerald-300">
                      <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                      <span>{statusNotice}</span>
                    </div>
                  )}

                  {error && (
                    <div className="rounded-2xl bg-rose-500/12 border border-rose-500/25 p-3 flex items-start gap-2 text-xs text-rose-600 dark:text-rose-300">
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                      <span>{error}</span>
                    </div>
                  )}

                  <div className="y2p-card rounded-2xl p-4 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-10 h-10 rounded-xl bg-indigo-500/15 text-[#4F46E5] dark:text-indigo-300 flex items-center justify-center shrink-0">
                        <KeyRound className="w-5 h-5" />
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm font-bold y2p-text">Device Passcode (PIN)</p>
                        <p className="text-xs y2p-muted truncate">
                          {pinRecord
                            ? `Configured (${pinRecord.pinLength}-digit PBKDF2-protected)`
                            : 'Not configured yet'}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setPinDigits('');
                        setFirstSetupPin('');
                        setError(null);
                        setStatusNotice(null);
                        setScreen(pinRecord ? 'manage_verify_old_pin' : 'setup_new_pin');
                      }}
                      className="min-h-[42px] px-3.5 rounded-xl bg-[#4F46E5] hover:bg-indigo-500 text-white text-xs font-semibold shrink-0 cursor-pointer"
                    >
                      {pinRecord ? 'Change PIN' : 'Set PIN'}
                    </button>
                  </div>

                  <div className="y2p-card rounded-2xl p-4 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-10 h-10 rounded-xl bg-emerald-500/15 text-[#10B981] dark:text-emerald-300 flex items-center justify-center shrink-0">
                        <Fingerprint className="w-5 h-5" />
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm font-bold y2p-text">Fingerprint / Biometrics</p>
                        <p className="text-xs y2p-muted truncate">
                          {!hardwareAvailable
                            ? 'Unavailable in this browser context'
                            : biometricEnrolled
                              ? 'Enabled for instant payment approval'
                              : 'Hardware ready · Not enabled'}
                        </p>
                      </div>
                    </div>
                    {hardwareAvailable && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleToggleBiometricInManage()}
                        className={`min-h-[42px] px-3.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 cursor-pointer disabled:opacity-60 ${
                          biometricEnrolled
                            ? 'bg-rose-500/15 text-rose-600 dark:text-rose-300 hover:bg-rose-500/25'
                            : 'bg-[#10B981] hover:bg-emerald-500 text-white'
                        }`}
                      >
                        {busy ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : biometricEnrolled ? (
                          <>
                            <Trash2 className="w-3.5 h-3.5" />
                            Remove
                          </>
                        ) : (
                          'Enable'
                        )}
                      </button>
                    )}
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        {/* Footer action */}
        <div className="y2p-sheet-chrome border-t y2p-divider px-5 py-3 flex items-center justify-between gap-3">
          <span className="text-[11px] y2p-muted">
            Required before confirming payments
          </span>
          <button
            type="button"
            onClick={onCancel}
            className="min-h-[40px] px-4 rounded-xl y2p-soft border text-xs font-semibold y2p-text hover:opacity-85 cursor-pointer"
          >
            {screen === 'manage_home' ? 'Done' : 'Cancel'}
          </button>
        </div>
      </div>
    </div>
  );
}
