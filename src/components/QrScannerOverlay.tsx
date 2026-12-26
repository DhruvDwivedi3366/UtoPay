import { useCallback, useEffect, useRef, useState, type ChangeEvent } from 'react';
import jsQR from 'jsqr';
import {
  AlertCircle,
  Camera,
  CameraOff,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Flashlight,
  FlashlightOff,
  ImagePlus,
  Link2,
  Loader2,
  QrCode,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  SwitchCamera,
  Wallet,
  X,
} from 'lucide-react';
import {
  acquireCameraStream,
  classifyCameraError,
  isTorchSupported,
  listVideoInputDevices,
  queryCameraPermission,
  setTrackTorch,
  stopMediaStream,
  watchCameraPermission,
  type CameraErrorInfo,
  type CameraPermissionState,
  setStoredCameraPermissionGranted,
} from '../lib/cameraPermissions';
import {
  parseUniversalQrPayload,
  type ParsedUniversalQr,
  type PaymentQrStandard,
} from '../lib/universalQrParser';
import { copyTextToClipboard } from '../lib/virtualCard';
import {
  lookupWalletByHandle,
  lookupWalletByPhone,
  normalizePhoneNumber,
} from '../lib/walletQr';
import type {
  CurrencyConfig,
  WalletDirectoryProfile,
} from '../types/wallet';
import { formatMoney } from '../utils/format';

interface QrScannerOverlayProps {
  isOpen: boolean;
  onClose: () => void;
  balance: number;
  currency: CurrencyConfig;
  currentUid: string;
  onOpenMyQr: () => void;
  onConfirmQrPay: (payload: {
    recipientUid: string;
    recipientName: string;
    recipientHandle: string;
    recipientPhone?: string;
    amount: number;
    note: string;
  }) => Promise<boolean>;
  onConfirmUniversalWalletPay: (payload: {
    standard: PaymentQrStandard;
    payeeName: string;
    payeeVpa?: string;
    merchantId?: string;
    transactionRef?: string;
    amount: number;
    note: string;
  }) => Promise<boolean>;
}

const SCAN_INTERVAL_MS = 120;
const MAX_DECODE_WIDTH = 640;

export function QrScannerOverlay({
  isOpen,
  onClose,
  balance,
  currency,
  currentUid,
  onOpenMyQr,
  onConfirmQrPay,
  onConfirmUniversalWalletPay,
}: QrScannerOverlayProps) {
  const [permissionState, setPermissionState] = useState<CameraPermissionState>('checking');
  const [cameraStatus, setCameraStatus] = useState<'idle' | 'initializing' | 'active' | 'error'>('idle');
  const [cameraError, setCameraError] = useState<CameraErrorInfo | null>(null);
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [videoDevices, setVideoDevices] = useState<MediaDeviceInfo[]>([]);
  const [activeDeviceId, setActiveDeviceId] = useState<string | undefined>(undefined);

  const [torchOn, setTorchOn] = useState(false);
  const [torchSupported, setTorchSupported] = useState(false);
  const [showPasteBox, setShowPasteBox] = useState(false);
  const [pasteInput, setPasteInput] = useState('');
  const [resolving, setResolving] = useState(false);

  const [scannedRecipient, setScannedRecipient] =
    useState<WalletDirectoryProfile | null>(null);
  const [scannedUniversal, setScannedUniversal] =
    useState<ParsedUniversalQr | null>(null);
  const [showRawPayload, setShowRawPayload] = useState(false);
  const [copiedLabel, setCopiedLabel] = useState<string | null>(null);
  const [amountInput, setAmountInput] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const lastScanTsRef = useRef<number>(0);
  const initAttemptRef = useRef<number>(0);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const handledScanRef = useRef(false);
  const isOpenRef = useRef(isOpen);

  useEffect(() => {
    isOpenRef.current = isOpen;
  }, [isOpen]);

  const stopCamera = useCallback(() => {
    // Invalidate any in-flight getUserMedia() promise so it releases its stream on arrival.
    initAttemptRef.current += 1;

    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }

    if (streamRef.current) {
      const activeTrack = streamRef.current.getVideoTracks?.()[0];
      if (activeTrack && isTorchSupported(activeTrack)) {
        void setTrackTorch(activeTrack, false);
      }
      stopMediaStream(streamRef.current);
      streamRef.current = null;
    }

    if (videoRef.current) {
      videoRef.current.pause();
      videoRef.current.srcObject = null;
    }

    setTorchOn(false);
    setTorchSupported(false);
    setCameraStatus((prev) => (prev === 'active' || prev === 'initializing' ? 'idle' : prev));
  }, []);

  const resolveDecodedText = useCallback(
    async (rawText: string) => {
      if (resolving) return;
      const universal = parseUniversalQrPayload(rawText);
      if (!universal) {
        setError('Unsupported QR code. Scan a U2Pay, UPI, BharatQR, or EMVCo payment QR.');
        handledScanRef.current = false;
        return;
      }

      // Route 1: U2Pay closed-loop personal wallet transfer
      if (universal.standard === 'U2PAY' && universal.personalQr) {
        setResolving(true);
        setError(null);
        try {
          const found = await lookupWalletByHandle(universal.personalQr.handle);
          if (!found) {
            setError(`No active U2Pay wallet found for ${universal.personalQr.handle}.`);
            handledScanRef.current = false;
            return;
          }
          if (found.uid === currentUid) {
            setError('You cannot pay your own QR code. Share it to receive money.');
            handledScanRef.current = false;
            return;
          }
          stopCamera();
          setScannedUniversal(null);
          setScannedRecipient(found);
          setAmountInput(universal.amount ? String(universal.amount) : '');
          setNote(universal.note || '');
          setShowPasteBox(false);
        } catch {
          setError('Could not verify this QR recipient right now. Please try again.');
          handledScanRef.current = false;
        } finally {
          setResolving(false);
        }
        return;
      }

      // Route 2/3/4: UPI, BharatQR, or EMVCo universal payment QR — resolve internally first
      setResolving(true);
      setError(null);
      try {
        let matchedInternal: WalletDirectoryProfile | null = null;
        if (universal.payeeVpa) {
          const [localPart, domainPart] = universal.payeeVpa.split('@');
          const lowerLocal = (localPart || '').toLowerCase();
          const lowerDomain = (domainPart || '').toLowerCase();
          if (lowerLocal.endsWith('.u2pay')) {
            matchedInternal = await lookupWalletByHandle(`@${lowerLocal}`).catch(() => null);
          } else if (lowerDomain === 'u2pay') {
            matchedInternal = await lookupWalletByHandle(`@${lowerLocal}.u2pay`).catch(() => null);
          } else if (localPart && normalizePhoneNumber(localPart).valid) {
            matchedInternal = await lookupWalletByPhone(localPart).catch(() => null);
          }
        }
        if (!matchedInternal && universal.mobileNumber && normalizePhoneNumber(universal.mobileNumber).valid) {
          matchedInternal = await lookupWalletByPhone(universal.mobileNumber).catch(() => null);
        }

        if (matchedInternal) {
          if (matchedInternal.uid === currentUid) {
            setError('You cannot pay your own QR code. Share it to receive money.');
            handledScanRef.current = false;
            return;
          }
          stopCamera();
          setScannedUniversal(null);
          setScannedRecipient(matchedInternal);
          setAmountInput(universal.amount ? String(universal.amount) : '');
          setNote(universal.note || '');
          setShowPasteBox(false);
          return;
        }
      } finally {
        setResolving(false);
      }

      // Open internal U2Pay wallet payment screen (never launch external UPI pop-ups)
      stopCamera();
      setError(null);
      setScannedRecipient(null);
      setScannedUniversal(universal);
      setAmountInput(universal.amount ? String(universal.amount) : '');
      setNote(universal.note || '');
      setShowRawPayload(false);
      setCopiedLabel(null);
      setShowPasteBox(false);
    },
    [currentUid, resolving, stopCamera]
  );

  const startDecodeLoop = useCallback(() => {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }

    const tick = (ts: number) => {
      if (!streamRef.current || !isOpenRef.current || handledScanRef.current) {
        return;
      }

      if (ts - lastScanTsRef.current >= SCAN_INTERVAL_MS) {
        lastScanTsRef.current = ts;
        const video = videoRef.current;
        const canvas = canvasRef.current;
        if (video && canvas && video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
          const vw = video.videoWidth;
          const vh = video.videoHeight;
          if (vw > 0 && vh > 0) {
            const scale = vw > MAX_DECODE_WIDTH ? MAX_DECODE_WIDTH / vw : 1;
            const width = Math.max(1, Math.round(vw * scale));
            const height = Math.max(1, Math.round(vh * scale));
            if (canvas.width !== width || canvas.height !== height) {
              canvas.width = width;
              canvas.height = height;
            }
            const ctx = canvas.getContext('2d', { willReadFrequently: true });
            if (ctx) {
              ctx.drawImage(video, 0, 0, width, height);
              const imageData = ctx.getImageData(0, 0, width, height);
              const code = jsQR(imageData.data, width, height, {
                inversionAttempts: 'attemptBoth',
              });
              if (code?.data) {
                handledScanRef.current = true;
                void resolveDecodedText(code.data);
                return;
              }
            }
          }
        }
      }

      rafRef.current = window.requestAnimationFrame(tick);
    };

    rafRef.current = window.requestAnimationFrame(tick);
  }, [resolveDecodedText]);

  const initCamera = useCallback(
    async (opts?: { facingMode?: 'environment' | 'user'; deviceId?: string }) => {
      stopCamera();
      const attemptId = ++initAttemptRef.current;
      handledScanRef.current = false;
      setCameraError(null);
      setError(null);
      setCameraStatus('initializing');

      const perm = await queryCameraPermission();
      if (attemptId !== initAttemptRef.current || !isOpenRef.current) return;

      setPermissionState(perm);
      if (perm === 'unsupported') {
        const info = classifyCameraError(new DOMException('Unsupported', 'NotSupportedError'));
        setCameraError(info);
        setCameraStatus('error');
        return;
      }
      if (perm === 'denied') {
        const info = classifyCameraError(new DOMException('Permission denied', 'NotAllowedError'));
        setCameraError(info);
        setCameraStatus('error');
        return;
      }

      const desiredFacing = opts?.facingMode ?? facingMode;
      const desiredDevice = opts?.deviceId;

      try {
        // Explicit runtime permission request + progressive hardware initialization
        const stream = await acquireCameraStream({
          facingMode: desiredFacing,
          deviceId: desiredDevice,
        });

        // If user closed modal or restarted camera while waiting, release immediately.
        if (attemptId !== initAttemptRef.current || !isOpenRef.current) {
          stopMediaStream(stream);
          return;
        }

        streamRef.current = stream;
        setPermissionState('granted');
        setStoredCameraPermissionGranted(true);

        const videoTrack = stream.getVideoTracks()[0];
        if (videoTrack) {
          setTorchSupported(isTorchSupported(videoTrack));
          const settings = videoTrack.getSettings?.();
          if (settings?.deviceId) {
            setActiveDeviceId(settings.deviceId);
          }
          if (settings?.facingMode === 'user' || settings?.facingMode === 'environment') {
            setFacingMode(settings.facingMode);
          }
          videoTrack.onended = () => {
            if (attemptId !== initAttemptRef.current || !isOpenRef.current) return;
            stopCamera();
            setCameraError({
              code: 'camera_in_use',
              title: 'Camera disconnected',
              message: 'The camera feed was stopped by the system or another app.',
              hint: 'Tap Retry to reopen the camera feed.',
              canRetry: true,
            });
            setCameraStatus('error');
          };
        }

        const videoEl = videoRef.current;
        if (videoEl) {
          videoEl.setAttribute('playsinline', 'true');
          videoEl.muted = true;
          videoEl.srcObject = stream;
          await videoEl.play();
        }

        if (attemptId !== initAttemptRef.current || !isOpenRef.current) {
          stopMediaStream(stream);
          streamRef.current = null;
          return;
        }

        const devices = await listVideoInputDevices();
        if (attemptId === initAttemptRef.current && isOpenRef.current) {
          setVideoDevices(devices);
        }

        setCameraStatus('active');
        lastScanTsRef.current = 0;
        startDecodeLoop();
      } catch (err) {
        if (attemptId !== initAttemptRef.current || !isOpenRef.current) return;
        const info = classifyCameraError(err);
        if (info.code === 'permission_denied' || info.code === 'insecure_context') {
          setPermissionState('denied');
        } else if (info.code === 'unsupported') {
          setPermissionState('unsupported');
        }
        setCameraError(info);
        setCameraStatus('error');
      }
    },
    [facingMode, startDecodeLoop, stopCamera]
  );

  const hasResult = Boolean(scannedRecipient || scannedUniversal);

  // Automatically check runtime permission and initialize hardware camera when triggered
  useEffect(() => {
    if (!isOpen) {
      stopCamera();
      setCameraError(null);
      setCameraStatus('idle');
      return;
    }
    if (!hasResult) {
      void initCamera();
    }
    return () => {
      stopCamera();
    };
    // Intentionally triggered on open/result reset
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, hasResult]);

  // Watch live permission changes (e.g., user enables Camera in browser/OS settings)
  useEffect(() => {
    if (!isOpen || hasResult) return;
    const unsubscribe = watchCameraPermission((nextState) => {
      setPermissionState(nextState);
      if (nextState === 'granted' && cameraStatus !== 'active') {
        void initCamera();
      } else if (nextState === 'denied') {
        stopCamera();
        setCameraError(classifyCameraError(new DOMException('Denied', 'NotAllowedError')));
        setCameraStatus('error');
      }
    });
    return unsubscribe;
  }, [isOpen, hasResult, cameraStatus, initCamera, stopCamera]);

  // Re-check camera when app returns to foreground (e.g. after visiting OS Settings)
  useEffect(() => {
    if (!isOpen || hasResult) return;
    const handleVisibility = async () => {
      if (document.visibilityState !== 'visible') return;
      if (streamRef.current) return;
      const perm = await queryCameraPermission();
      setPermissionState(perm);
      if (perm === 'granted') {
        void initCamera();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => document.removeEventListener('visibilitychange', handleVisibility);
  }, [isOpen, hasResult, initCamera]);

  // Sync hardware torch constraint
  useEffect(() => {
    const track = streamRef.current?.getVideoTracks?.()[0];
    if (!track || !torchSupported) return;
    void setTrackTorch(track, torchOn);
  }, [torchOn, torchSupported]);

  if (!isOpen) return null;

  const parsedAmount = Number(amountInput);
  const cameraActive = cameraStatus === 'active';
  const isDenied = permissionState === 'denied' || cameraError?.code === 'permission_denied';

  const handleClose = () => {
    stopCamera();
    setCameraError(null);
    setCameraStatus('idle');
    setShowPasteBox(false);
    setPasteInput('');
    setResolving(false);
    setScannedRecipient(null);
    setScannedUniversal(null);
    setShowRawPayload(false);
    setCopiedLabel(null);
    setAmountInput('');
    setNote('');
    setError(null);
    setSubmitting(false);
    handledScanRef.current = false;
    onClose();
  };

  const handleResetScan = () => {
    setScannedRecipient(null);
    setScannedUniversal(null);
    setShowRawPayload(false);
    setCopiedLabel(null);
    setAmountInput('');
    setNote('');
    setError(null);
    handledScanRef.current = false;
  };

  const handleCopyValue = async (value: string, label: string) => {
    const ok = await copyTextToClipboard(value);
    if (ok) {
      setCopiedLabel(label);
      setTimeout(() => setCopiedLabel(null), 2000);
    } else {
      setError(`Could not copy ${label.toLowerCase()}.`);
    }
  };

  const handleUniversalWalletPay = async () => {
    if (!scannedUniversal || submitting) return;
    if (scannedUniversal.crc.present && !scannedUniversal.crc.valid) {
      setError('Blocked: CRC-16 checksum verification failed.');
      return;
    }

    const finalAmount =
      scannedUniversal.isAmountLocked && scannedUniversal.amount
        ? scannedUniversal.amount
        : Math.round(parsedAmount * 100) / 100;

    if (!Number.isFinite(finalAmount) || finalAmount <= 0) {
      setError('Enter an amount greater than 0.');
      return;
    }
    if (finalAmount > 100000) {
      setError(`Maximum single QR payment is ${formatMoney(100000, currency)}.`);
      return;
    }
    if (finalAmount > balance) {
      setError(`Insufficient wallet balance. Available: ${formatMoney(balance, currency)}.`);
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const ok = await onConfirmUniversalWalletPay({
        standard: scannedUniversal.standard,
        payeeName: scannedUniversal.payeeName,
        payeeVpa: scannedUniversal.payeeVpa,
        merchantId: scannedUniversal.merchantId,
        transactionRef: scannedUniversal.transactionRef || scannedUniversal.billNumber,
        amount: finalAmount,
        note: note.trim(),
      });
      if (ok) {
        handleClose();
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'QR payment failed. Your wallet was not charged.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleSwitchCamera = () => {
    if (videoDevices.length > 1 && activeDeviceId) {
      const idx = videoDevices.findIndex((d) => d.deviceId === activeDeviceId);
      const next = videoDevices[(idx + 1) % videoDevices.length];
      void initCamera({ deviceId: next.deviceId });
      return;
    }
    const nextFacing = facingMode === 'environment' ? 'user' : 'environment';
    setFacingMode(nextFacing);
    void initCamera({ facingMode: nextFacing });
  };

  const handleUploadImage = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setError(null);
    setResolving(true);
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const canvas = canvasRef.current || document.createElement('canvas');
        canvas.width = img.width;
        canvas.height = img.height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          setResolving(false);
          setError('Could not read the selected image.');
          return;
        }
        ctx.drawImage(img, 0, 0);
        const imageData = ctx.getImageData(0, 0, img.width, img.height);
        const code = jsQR(imageData.data, img.width, img.height, {
          inversionAttempts: 'attemptBoth',
        });
        setResolving(false);
        if (!code?.data) {
          setError('No readable QR code found in that image.');
          return;
        }
        void resolveDecodedText(code.data);
      };
      img.onerror = () => {
        setResolving(false);
        setError('Could not decode the selected image file.');
      };
      if (typeof reader.result === 'string') {
        img.src = reader.result;
      } else {
        setResolving(false);
      }
    };
    reader.onerror = () => {
      setResolving(false);
      setError('Failed to open the image file.');
    };
    reader.readAsDataURL(file);
  };

  const handlePay = async () => {
    if (!scannedRecipient || submitting) return;
    if (!amountInput.trim() || Number.isNaN(parsedAmount) || parsedAmount <= 0) {
      setError('Enter an amount greater than 0.');
      return;
    }
    if (parsedAmount > 100000) {
      setError(`Maximum single QR payment is ${formatMoney(100000, currency)}.`);
      return;
    }
    if (parsedAmount > balance) {
      setError(`Insufficient wallet balance. Available: ${formatMoney(balance, currency)}.`);
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const ok = await onConfirmQrPay({
        recipientUid: scannedRecipient.uid,
        recipientName: scannedRecipient.displayName,
        recipientHandle: scannedRecipient.handle,
        recipientPhone: scannedRecipient.phone,
        amount: Math.round(parsedAmount * 100) / 100,
        note: note.trim(),
      });
      if (ok) {
        handleClose();
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'QR payment failed. Your wallet was not charged.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-[#060913]/95 animate-fade-in"
      role="dialog"
      aria-modal="true"
      aria-label="Scan Personal QR to Pay"
    >
      <canvas ref={canvasRef} className="hidden" aria-hidden="true" />
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        onChange={handleUploadImage}
        className="hidden"
        aria-label="Upload QR code image"
      />

      <div className="relative w-full max-w-md h-full flex flex-col justify-between px-5 py-6 overflow-hidden">
        {/* Torch ambient light overlay */}
        {torchOn && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-radial from-amber-100/20 via-transparent to-transparent"
          />
        )}

        {/* Top Bar */}
        <div className="relative z-10 flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={handleClose}
            aria-label="Close QR scanner"
            className="min-h-[44px] min-w-[44px] rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>

          <p className="text-sm font-semibold text-white">Scan &amp; Pay</p>

          <div className="flex items-center gap-2">
            {cameraActive && videoDevices.length > 1 && (
              <button
                type="button"
                onClick={handleSwitchCamera}
                aria-label="Switch camera lens"
                className="min-h-[44px] min-w-[44px] rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center transition-colors cursor-pointer"
              >
                <SwitchCamera className="w-5 h-5" />
              </button>
            )}
            <button
              type="button"
              onClick={() => setTorchOn((v) => !v)}
              disabled={!cameraActive || !torchSupported}
              aria-label={
                !cameraActive || !torchSupported
                  ? 'Torch unavailable on this camera'
                  : torchOn
                    ? 'Turn torch off'
                    : 'Turn torch on'
              }
              aria-pressed={torchOn}
              className={`min-h-[44px] min-w-[44px] rounded-full flex items-center justify-center transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                torchOn
                  ? 'bg-amber-400 text-[#0B1120]'
                  : 'bg-white/10 hover:bg-white/20 text-white'
              }`}
            >
              {torchOn ? <Flashlight className="w-5 h-5" /> : <FlashlightOff className="w-5 h-5" />}
            </button>
          </div>
        </div>

        {/* Center Viewfinder OR Scanned Verified Recipient / Universal Payment Card */}
        {!hasResult ? (
          <div className="relative z-10 flex flex-col items-center justify-center flex-1">
            <div className="relative w-[264px] h-[264px] rounded-3xl overflow-hidden flex items-center justify-center bg-black/60">
              <video
                ref={videoRef}
                playsInline
                autoPlay
                muted
                className={`absolute inset-0 w-full h-full object-cover transition-opacity duration-300 ${
                  cameraActive ? 'opacity-100' : 'opacity-0'
                }`}
              />

              {!cameraActive && (
                <div className="absolute inset-3 rounded-2xl border border-white/10 bg-white/[0.04] flex flex-col items-center justify-center text-center px-5 gap-2.5">
                  {resolving || cameraStatus === 'initializing' ? (
                    <>
                      <Loader2 className="w-9 h-9 text-emerald-400 animate-spin" />
                      <p className="text-xs font-semibold text-white">
                        {resolving
                          ? 'Verifying QR code…'
                          : permissionState === 'checking'
                            ? 'Checking camera permission…'
                            : 'Starting camera…'}
                      </p>
                      <p className="text-[11px] text-slate-400">
                        {permissionState === 'prompt'
                          ? 'Tap Allow when prompted to enable scanning'
                          : 'Initializing hardware camera feed'}
                      </p>
                    </>
                  ) : isDenied ? (
                    <>
                      <div className="w-11 h-11 rounded-2xl bg-amber-500/20 flex items-center justify-center">
                        <ShieldAlert className="w-6 h-6 text-amber-300" />
                      </div>
                      <p className="text-xs font-bold text-white">
                        {cameraError?.title || 'Camera permission denied'}
                      </p>
                      <p className="text-[11px] text-slate-300 leading-relaxed">
                        {cameraError?.hint ||
                          'Allow camera access in your browser or device settings, then tap Retry.'}
                      </p>
                    </>
                  ) : cameraStatus === 'error' ? (
                    <>
                      <div className="w-11 h-11 rounded-2xl bg-rose-500/20 flex items-center justify-center">
                        <CameraOff className="w-6 h-6 text-rose-300" />
                      </div>
                      <p className="text-xs font-bold text-white">
                        {cameraError?.title || 'Camera unavailable'}
                      </p>
                      <p className="text-[11px] text-slate-300 leading-relaxed">
                        {cameraError?.hint ||
                          'Tap Retry or upload a QR image from your gallery.'}
                      </p>
                    </>
                  ) : (
                    <>
                      <QrCode className="w-20 h-20 text-white/20" strokeWidth={1.25} />
                      <p className="text-[11px] text-slate-400">Ready to scan</p>
                    </>
                  )}
                </div>
              )}

              {/* Corner Brackets */}
              <span className="absolute top-0 left-0 w-10 h-10 border-t-4 border-l-4 border-[#10B981] rounded-tl-3xl pointer-events-none" />
              <span className="absolute top-0 right-0 w-10 h-10 border-t-4 border-r-4 border-[#10B981] rounded-tr-3xl pointer-events-none" />
              <span className="absolute bottom-0 left-0 w-10 h-10 border-b-4 border-l-4 border-[#10B981] rounded-bl-3xl pointer-events-none" />
              <span className="absolute bottom-0 right-0 w-10 h-10 border-b-4 border-r-4 border-[#10B981] rounded-br-3xl pointer-events-none" />

              {/* Laser Scan Line (only animates while feed is live) */}
              {cameraActive && (
                <div
                  aria-hidden="true"
                  className="absolute top-2.5 left-3 right-3 h-0.5 bg-gradient-to-r from-transparent via-[#10B981] to-transparent shadow-[0_0_16px_rgba(16,185,129,0.9)] animate-qr-scan pointer-events-none"
                />
              )}
            </div>

            <p className="mt-6 text-sm font-medium text-white text-center">
              {cameraActive
                ? 'Align QR code within the frame'
                : 'Scan U2Pay, UPI, BharatQR, or EMVCo QR'}
            </p>
            <p className="mt-1 text-xs text-slate-400 text-center max-w-[290px]">
              {cameraActive
                ? 'Auto-detects standard & CRC-16 verified payment codes'
                : 'Supports personal wallets, UPI IDs, BharatQR & EMVCo MPM'}
            </p>

            {error && (
              <div className="mt-3 flex items-center gap-1.5 text-xs font-medium text-rose-300 text-center max-w-[300px]">
                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            {/* Camera / Retry / Fallback Actions */}
            <div className="mt-5 flex items-center gap-2.5 flex-wrap justify-center">
              {cameraActive ? (
                <button
                  type="button"
                  onClick={stopCamera}
                  className="min-h-[46px] px-5 rounded-2xl bg-white/15 hover:bg-white/25 active:scale-95 text-white text-xs font-semibold inline-flex items-center gap-2 transition-all cursor-pointer"
                >
                  <CameraOff className="w-4 h-4" />
                  Stop Camera
                </button>
              ) : (
                cameraError?.canRetry !== false && (
                  <button
                    type="button"
                    disabled={cameraStatus === 'initializing'}
                    onClick={() => void initCamera()}
                    className="min-h-[46px] px-5 rounded-2xl bg-[#4F46E5] hover:bg-indigo-500 disabled:opacity-60 active:scale-95 text-white text-xs font-semibold inline-flex items-center gap-2 shadow-lg shadow-indigo-900/40 transition-all cursor-pointer"
                  >
                    {cameraStatus === 'initializing' ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : cameraStatus === 'error' ? (
                      <RefreshCw className="w-4 h-4" />
                    ) : (
                      <Camera className="w-4 h-4" />
                    )}
                    {cameraStatus === 'error' ? 'Retry Camera' : 'Open Camera'}
                  </button>
                )
              )}

              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={resolving}
                className="min-h-[46px] px-4 rounded-2xl bg-white/12 hover:bg-white/20 text-white text-xs font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer"
              >
                <ImagePlus className="w-4 h-4" />
                Upload QR
              </button>
            </div>

            {/* Optional Paste QR Link / Handle Form */}
            {showPasteBox ? (
              <div className="mt-4 w-full max-w-[320px] flex items-center gap-2 animate-fade-in">
                <input
                  type="text"
                  value={pasteInput}
                  onChange={(e) => {
                    setPasteInput(e.target.value);
                    setError(null);
                  }}
                  placeholder="Paste @handle, upi://pay, VPA, or TLV"
                  className="flex-1 min-h-[44px] px-3.5 rounded-2xl bg-white/10 border border-white/15 text-xs text-white placeholder:text-slate-400 outline-none focus:border-emerald-400"
                />
                <button
                  type="button"
                  disabled={resolving || !pasteInput.trim()}
                  onClick={() => void resolveDecodedText(pasteInput)}
                  className="min-h-[44px] px-4 rounded-2xl bg-[#10B981] hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold shrink-0 cursor-pointer"
                >
                  {resolving ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Go'}
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setShowPasteBox(true)}
                className="mt-4 text-xs font-semibold text-indigo-300 hover:text-indigo-200 inline-flex items-center gap-1.5 min-h-[36px] cursor-pointer"
              >
                <Link2 className="w-3.5 h-3.5" />
                Paste UPI link, VPA, raw QR, or @handle
              </button>
            )}
          </div>
        ) : scannedUniversal ? (
          <div className="relative z-10 my-auto max-h-[78vh] overflow-y-auto animate-sheet-up">
            <div className="y2p-sheet rounded-[28px] p-5 shadow-2xl border y2p-divider space-y-4">
              {/* Standard + CRC-16 + Route Badges */}
              <div className="flex items-center flex-wrap gap-1.5">
                <span className="px-2.5 py-1 rounded-full bg-indigo-500/15 text-indigo-600 dark:text-indigo-300 text-[10px] font-bold uppercase tracking-wider">
                  {scannedUniversal.standard} · {scannedUniversal.initiationType}
                </span>
                <span className="px-2.5 py-1 rounded-full y2p-soft y2p-muted text-[10px] font-semibold">
                  {scannedUniversal.routeLabel}
                </span>
                {scannedUniversal.crc.present ? (
                  scannedUniversal.crc.valid ? (
                    <span className="px-2.5 py-1 rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 text-[10px] font-bold inline-flex items-center gap-1">
                      <ShieldCheck className="w-3 h-3" />
                      CRC-16 OK
                    </span>
                  ) : (
                    <span className="px-2.5 py-1 rounded-full bg-rose-500/15 text-rose-600 dark:text-rose-400 text-[10px] font-bold inline-flex items-center gap-1">
                      <ShieldAlert className="w-3 h-3" />
                      CRC-16 FAIL
                    </span>
                  )
                ) : null}
              </div>

              {/* Merchant / Payee Header */}
              <div className="flex items-center gap-3 pb-3 border-b y2p-divider">
                <div className="w-12 h-12 rounded-2xl bg-[#0B1120] dark:bg-[#4F46E5] text-white font-bold text-xs flex items-center justify-center shrink-0">
                  {scannedUniversal.payeeName.slice(0, 2).toUpperCase()}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-base font-bold y2p-text truncate">
                    {scannedUniversal.payeeName}
                  </p>
                  <p className="text-xs y2p-muted truncate font-mono">
                    {scannedUniversal.payeeVpa || scannedUniversal.merchantId || 'Verified merchant payload'}
                  </p>
                  {(scannedUniversal.merchantCity || scannedUniversal.countryCode || scannedUniversal.merchantCategoryCode) && (
                    <p className="text-[10px] y2p-muted mt-0.5 truncate">
                      {[
                        scannedUniversal.merchantCity,
                        scannedUniversal.countryCode,
                        scannedUniversal.merchantCategoryCode ? `MCC ${scannedUniversal.merchantCategoryCode}` : '',
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                  )}
                </div>
              </div>

              {/* Warnings (CRC-16 mismatch, invalid embedded amount, etc.) */}
              {scannedUniversal.warnings.length > 0 && (
                <div className="p-3 rounded-2xl bg-rose-500/10 border border-rose-500/25 space-y-1 text-[11px] text-rose-600 dark:text-rose-300">
                  {scannedUniversal.warnings.map((w) => (
                    <div key={w} className="flex items-start gap-1.5">
                      <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      <span>{w}</span>
                    </div>
                  ))}
                </div>
              )}

              {/* Payment Networks & Reference Metadata */}
              {(scannedUniversal.networks.length > 0 || scannedUniversal.transactionRef || scannedUniversal.billNumber) && (
                <div className="rounded-2xl y2p-soft p-3 space-y-1.5 text-[11px]">
                  {scannedUniversal.networks.map((n) => (
                    <div key={`${n.tag}-${n.identifier}`} className="flex items-center justify-between gap-2">
                      <span className="y2p-muted font-medium">
                        {n.scheme} <span className="font-mono text-[10px] opacity-75">(Tag {n.tag})</span>
                      </span>
                      <span className="y2p-text font-mono truncate max-w-[190px]">{n.identifier}</span>
                    </div>
                  ))}
                  {scannedUniversal.billNumber && (
                    <div className="flex items-center justify-between gap-2">
                      <span className="y2p-muted">Bill No.</span>
                      <span className="y2p-text font-mono">{scannedUniversal.billNumber}</span>
                    </div>
                  )}
                  {scannedUniversal.transactionRef && scannedUniversal.transactionRef !== scannedUniversal.billNumber && (
                    <div className="flex items-center justify-between gap-2">
                      <span className="y2p-muted">Reference</span>
                      <span className="y2p-text font-mono truncate max-w-[190px]">{scannedUniversal.transactionRef}</span>
                    </div>
                  )}
                  {scannedUniversal.storeLabel && (
                    <div className="flex items-center justify-between gap-2">
                      <span className="y2p-muted">Store</span>
                      <span className="y2p-text">{scannedUniversal.storeLabel}</span>
                    </div>
                  )}
                  {scannedUniversal.terminalLabel && (
                    <div className="flex items-center justify-between gap-2">
                      <span className="y2p-muted">Terminal</span>
                      <span className="y2p-text font-mono">{scannedUniversal.terminalLabel}</span>
                    </div>
                  )}
                </div>
              )}

              {/* Internal U2Pay Wallet Amount & Note (all QR standards) */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="universal-qr-amount" className="text-xs font-semibold y2p-text-secondary">
                    {scannedUniversal.isAmountLocked ? 'Pay Amount (Fixed)' : 'Enter Amount'}
                  </label>
                  <span className="text-[11px] y2p-muted tabular-nums">
                    Wallet: <strong className="y2p-text">{formatMoney(balance, currency)}</strong>
                  </span>
                </div>
                {scannedUniversal.currencyCode !== currency.code && (
                  <p className="text-[10px] font-medium text-amber-600 dark:text-amber-400">
                    QR specifies {scannedUniversal.currencyCode}. Deduction is processed from your {currency.code} U2Pay Wallet balance.
                  </p>
                )}
                <div className="flex items-center gap-2 px-4 min-h-[56px] rounded-2xl y2p-input transition-colors">
                  <span className="text-2xl font-bold y2p-muted">
                    {currency.symbol}
                  </span>
                  <input
                    id="universal-qr-amount"
                    type="number"
                    inputMode="decimal"
                    min="1"
                    max="100000"
                    step="any"
                    readOnly={scannedUniversal.isAmountLocked}
                    value={amountInput}
                    onChange={(e) => {
                      setAmountInput(e.target.value);
                      setError(null);
                    }}
                    placeholder="0.00"
                    className="flex-1 bg-transparent outline-none text-2xl font-extrabold y2p-text placeholder:text-slate-300 dark:placeholder:text-slate-600 tabular-nums w-full read-only:opacity-80"
                  />
                </div>
                {((scannedUniversal.isAmountLocked && (scannedUniversal.amount ?? 0) > balance) ||
                  (!scannedUniversal.isAmountLocked && parsedAmount > balance)) && (
                  <p className="text-[11px] font-medium text-rose-600 dark:text-rose-400 flex items-center gap-1.5">
                    <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                    <span>Insufficient U2Pay Wallet balance. Add money to pay this QR.</span>
                  </p>
                )}
                <input
                  type="text"
                  maxLength={80}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="Add optional note…"
                  className="w-full min-h-[42px] px-3.5 rounded-2xl y2p-input outline-none text-xs y2p-text placeholder:text-slate-400 dark:placeholder:text-slate-500"
                />
              </div>

              {/* Expandable Raw Payload & TLV Inspector */}
              <div className="rounded-2xl border y2p-divider overflow-hidden">
                <button
                  type="button"
                  onClick={() => setShowRawPayload((v) => !v)}
                  className="w-full px-3.5 py-2.5 flex items-center justify-between text-[11px] font-semibold y2p-muted hover:y2p-text cursor-pointer"
                >
                  <span>
                    Inspect raw payload
                    {scannedUniversal.tlvFields.length > 0 ? ` (${scannedUniversal.tlvFields.length} TLV tags)` : ''}
                  </span>
                  {showRawPayload ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                </button>
                {showRawPayload && (
                  <div className="px-3.5 pb-3 space-y-2 border-t y2p-divider pt-2.5 text-[10px]">
                    {scannedUniversal.crc.present && (
                      <div className="flex items-center justify-between font-mono">
                        <span className="y2p-muted">CRC-16 Expected / Computed</span>
                        <span className={scannedUniversal.crc.valid ? 'text-emerald-500 font-bold' : 'text-rose-500 font-bold'}>
                          {scannedUniversal.crc.expected} / {scannedUniversal.crc.computed ?? 'ERR'}
                        </span>
                      </div>
                    )}
                    {scannedUniversal.tlvFields.length > 0 && (
                      <div className="max-h-36 overflow-y-auto space-y-1 font-mono">
                        {scannedUniversal.tlvFields.map((field) => (
                          <div key={`${field.tag}-${field.value}`} className="p-1.5 rounded-lg y2p-soft space-y-0.5">
                            <div className="flex justify-between gap-2">
                              <span className="font-bold y2p-text">
                                {field.tag} ({field.label})
                              </span>
                              <span className="y2p-muted">len {field.length}</span>
                            </div>
                            <div className="y2p-muted break-all">{field.value}</div>
                          </div>
                        ))}
                      </div>
                    )}
                    <div className="p-2 rounded-lg y2p-soft font-mono break-all y2p-muted">
                      {scannedUniversal.raw}
                    </div>
                  </div>
                )}
              </div>

              {error && (
                <p className="text-xs font-medium text-rose-600 dark:text-rose-400 text-center">
                  {error}
                </p>
              )}

              {/* Action Buttons — Strictly Routed Through U2Pay Wallet */}
              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={handleResetScan}
                  className="min-h-[48px] px-4 rounded-2xl y2p-soft border y2p-text text-xs font-semibold cursor-pointer disabled:opacity-60"
                >
                  Rescan
                </button>

                {(scannedUniversal.payeeVpa || scannedUniversal.merchantId) && (
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() =>
                      void handleCopyValue(
                        scannedUniversal.payeeVpa || scannedUniversal.merchantId || scannedUniversal.raw,
                        scannedUniversal.payeeVpa ? 'UPI ID' : 'Merchant ID'
                      )
                    }
                    className="min-h-[48px] px-3.5 rounded-2xl y2p-soft border y2p-text text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                    aria-label={scannedUniversal.payeeVpa ? 'Copy UPI ID' : 'Copy Merchant ID'}
                  >
                    <Copy className="w-3.5 h-3.5" />
                    {copiedLabel ? 'Copied' : 'ID'}
                  </button>
                )}

                <button
                  type="button"
                  disabled={
                    submitting ||
                    (scannedUniversal.crc.present && !scannedUniversal.crc.valid) ||
                    ((scannedUniversal.isAmountLocked ? scannedUniversal.amount ?? 0 : parsedAmount) > balance)
                  }
                  onClick={() => void handleUniversalWalletPay()}
                  className="flex-1 min-h-[48px] rounded-2xl bg-[#10B981] hover:bg-emerald-500 disabled:bg-rose-500/40 disabled:cursor-not-allowed active:scale-[0.99] text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 shadow-lg shadow-emerald-600/20 transition-all cursor-pointer"
                >
                  {scannedUniversal.crc.present && !scannedUniversal.crc.valid ? (
                    'Blocked (Invalid CRC-16)'
                  ) : submitting ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Paying…
                    </>
                  ) : (
                    <>
                      <Wallet className="w-3.5 h-3.5" />
                      Pay{' '}
                      {(scannedUniversal.isAmountLocked ? scannedUniversal.amount ?? 0 : parsedAmount) > 0 &&
                      !Number.isNaN(scannedUniversal.isAmountLocked ? scannedUniversal.amount ?? 0 : parsedAmount)
                        ? formatMoney(
                            scannedUniversal.isAmountLocked
                              ? scannedUniversal.amount ?? 0
                              : parsedAmount,
                            currency,
                            {
                              decimals:
                                (scannedUniversal.isAmountLocked
                                  ? scannedUniversal.amount ?? 0
                                  : parsedAmount) % 1 === 0
                                  ? 0
                                  : 2,
                            }
                          )
                        : 'from Wallet'}
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        ) : scannedRecipient ? (
          <div className="relative z-10 my-auto animate-sheet-up">
            <div className="y2p-sheet rounded-[28px] p-5 shadow-2xl border y2p-divider">
              <div className="flex items-center gap-3 pb-4 border-b y2p-divider">
                {scannedRecipient.photoURL ? (
                  <img
                    src={scannedRecipient.photoURL}
                    alt={scannedRecipient.displayName}
                    referrerPolicy="no-referrer"
                    className="w-12 h-12 rounded-2xl object-cover shrink-0 border y2p-divider"
                  />
                ) : (
                  <div className="w-12 h-12 rounded-2xl bg-[#0B1120] dark:bg-[#4F46E5] text-white font-bold text-sm flex items-center justify-center shrink-0">
                    {scannedRecipient.initials}
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <p className="text-base font-bold y2p-text truncate">
                      {scannedRecipient.displayName}
                    </p>
                    <CheckCircle2 className="w-4 h-4 text-[#10B981] shrink-0" />
                  </div>
                  <p className="text-xs y2p-muted truncate tabular-nums">
                    {scannedRecipient.handle}
                  </p>
                </div>
              </div>

              <div className="mt-4">
                <div className="flex items-center justify-between mb-1.5">
                  <label
                    htmlFor="qr-pay-amount"
                    className="text-xs font-semibold y2p-text-secondary"
                  >
                    Enter Amount
                  </label>
                  <span className="text-[11px] y2p-muted tabular-nums">
                    Wallet: <strong className="y2p-text">{formatMoney(balance, currency)}</strong>
                  </span>
                </div>
                <div className="flex items-center gap-2 px-4 min-h-[58px] rounded-2xl y2p-input transition-colors">
                  <span className="text-2xl font-bold y2p-muted">{currency.symbol}</span>
                  <input
                    id="qr-pay-amount"
                    type="number"
                    inputMode="decimal"
                    min="1"
                    max="100000"
                    step="any"
                    value={amountInput}
                    onChange={(e) => {
                      setAmountInput(e.target.value);
                      setError(null);
                    }}
                    placeholder="0"
                    className="flex-1 bg-transparent outline-none text-3xl font-extrabold y2p-text placeholder:text-slate-300 dark:placeholder:text-slate-600 tabular-nums w-full"
                  />
                </div>
              </div>

              <input
                type="text"
                maxLength={40}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Add optional note…"
                className="mt-3 w-full min-h-[44px] px-3.5 rounded-2xl y2p-input outline-none text-sm y2p-text placeholder:text-slate-400 dark:placeholder:text-slate-500 transition-colors"
              />

              {error && (
                <p className="mt-2.5 text-xs font-medium text-rose-600 dark:text-rose-400 text-center">
                  {error}
                </p>
              )}

              <div className="mt-4 flex items-center gap-2.5">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={handleResetScan}
                  className="min-h-[48px] px-4 rounded-2xl y2p-soft border hover:opacity-85 y2p-text text-sm font-semibold transition-colors cursor-pointer"
                >
                  Rescan
                </button>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => void handlePay()}
                  className="flex-1 min-h-[48px] rounded-2xl bg-[#10B981] hover:bg-emerald-500 disabled:opacity-60 active:scale-[0.99] text-white text-sm font-semibold shadow-lg shadow-emerald-600/25 inline-flex items-center justify-center gap-2 transition-all cursor-pointer"
                >
                  {submitting ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Crediting…
                    </>
                  ) : (
                    <>
                      Pay{' '}
                      {parsedAmount > 0 && !Number.isNaN(parsedAmount)
                        ? formatMoney(parsedAmount, currency, {
                            decimals: parsedAmount % 1 === 0 ? 0 : 2,
                          })
                        : 'Now'}
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        ) : null}

        {/* Bottom Action: Switch to My Personal QR */}
        <div className="relative z-10 pt-4">
          {!hasResult && (
            <button
              type="button"
              onClick={() => {
                handleClose();
                onOpenMyQr();
              }}
              className="w-full min-h-[48px] rounded-2xl bg-white/10 hover:bg-white/16 border border-white/15 text-white text-xs font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <QrCode className="w-4 h-4 text-emerald-400" />
              Show My Personal QR Code
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
