export type CameraPermissionState =
  | 'checking'
  | 'prompt'
  | 'granted'
  | 'denied'
  | 'unsupported';

export type CameraErrorCode =
  | 'permission_denied'
  | 'no_camera'
  | 'camera_in_use'
  | 'overconstrained'
  | 'insecure_context'
  | 'unsupported'
  | 'unknown';

export interface CameraErrorInfo {
  code: CameraErrorCode;
  title: string;
  message: string;
  hint: string;
  canRetry: boolean;
}

export function isCameraApiSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices?.getUserMedia)
  );
}

export function isSecureCameraContext(): boolean {
  if (typeof window === 'undefined') return false;
  if (window.isSecureContext) return true;
  const host = window.location.hostname;
  return host === 'localhost' || host === '127.0.0.1' || host === '::1';
}

export const CAMERA_PERMISSION_CACHE_KEY = 'u2pay_camera_permission_granted_v1';

export function getStoredCameraPermissionGranted(): boolean {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage.getItem(CAMERA_PERMISSION_CACHE_KEY) === 'true';
    }
  } catch {
    // ignore
  }
  return false;
}

export function setStoredCameraPermissionGranted(granted: boolean): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(CAMERA_PERMISSION_CACHE_KEY, granted ? 'true' : 'false');
    }
  } catch {
    // ignore
  }
}

/**
 * Checks runtime camera permission via the Permissions API when available.
 * Falls back to 'prompt' on browsers/WebViews that do not expose camera status
 * (e.g., iOS Safari), where getUserMedia() itself triggers the runtime dialog.
 */
export async function queryCameraPermission(): Promise<CameraPermissionState> {
  if (!isCameraApiSupported()) {
    return 'unsupported';
  }
  if (!isSecureCameraContext()) {
    return 'denied';
  }

  // If already persisted as granted locally, treat as granted
  if (getStoredCameraPermissionGranted()) {
    return 'granted';
  }

  const permissionsApi = navigator.permissions;
  if (!permissionsApi?.query) {
    return 'prompt';
  }

  try {
    const status = await permissionsApi.query({
      name: 'camera' as PermissionName,
    });
    if (status.state === 'granted') {
      setStoredCameraPermissionGranted(true);
      return 'granted';
    }
    if (status.state === 'denied' || status.state === 'prompt') {
      return status.state;
    }
    return 'prompt';
  } catch {
    return 'prompt';
  }
}

/**
 * Subscribes to live camera permission changes (e.g., when a user enables
 * camera access in browser/OS settings and returns to the app).
 */
export function watchCameraPermission(
  onChange: (state: CameraPermissionState) => void
): () => void {
  if (typeof navigator === 'undefined' || !navigator.permissions?.query) {
    return () => {};
  }

  let disposed = false;
  let statusRef: PermissionStatus | null = null;

  const handleChange = () => {
    if (!disposed && statusRef) {
      const next = statusRef.state;
      if (next === 'granted' || next === 'denied' || next === 'prompt') {
        onChange(next);
      }
    }
  };

  navigator.permissions
    .query({ name: 'camera' as PermissionName })
    .then((status) => {
      if (disposed) return;
      statusRef = status;
      if (typeof status.addEventListener === 'function') {
        status.addEventListener('change', handleChange);
      }
    })
    .catch(() => {
      // Permissions API unsupported for 'camera' on this platform.
    });

  return () => {
    disposed = true;
    if (statusRef && typeof statusRef.removeEventListener === 'function') {
      statusRef.removeEventListener('change', handleChange);
    }
  };
}

export function classifyCameraError(err: unknown): CameraErrorInfo {
  if (!isCameraApiSupported()) {
    return {
      code: 'unsupported',
      title: 'Camera not supported',
      message: 'This browser or device does not expose camera access.',
      hint: 'Upload a QR image from your gallery or paste the payment link instead.',
      canRetry: false,
    };
  }

  if (!isSecureCameraContext()) {
    return {
      code: 'insecure_context',
      title: 'Secure connection required',
      message: 'Camera access requires HTTPS.',
      hint: 'Open U2Pay over HTTPS, or upload a QR image from your device.',
      canRetry: false,
    };
  }

  const name =
    err instanceof DOMException || err instanceof Error ? err.name : '';

  switch (name) {
    case 'NotAllowedError':
    case 'PermissionDeniedError':
      return {
        code: 'permission_denied',
        title: 'Camera permission denied',
        message: 'U2Pay needs camera permission to scan QR codes in real time.',
        hint: 'Allow camera access in your browser/site settings (lock icon or App Info → Permissions → Camera), then tap Retry.',
        canRetry: true,
      };
    case 'NotFoundError':
    case 'DevicesNotFoundError':
      return {
        code: 'no_camera',
        title: 'No camera detected',
        message: 'We could not find an available camera on this device.',
        hint: 'Connect a camera or upload a QR image from your gallery.',
        canRetry: true,
      };
    case 'NotReadableError':
    case 'TrackStartError':
      return {
        code: 'camera_in_use',
        title: 'Camera is busy',
        message: 'Another app or tab is currently using the camera.',
        hint: 'Close other camera apps, then tap Retry.',
        canRetry: true,
      };
    case 'OverconstrainedError':
    case 'ConstraintNotSatisfiedError':
      return {
        code: 'overconstrained',
        title: 'Camera lens unavailable',
        message: 'The selected camera lens is not available on this device.',
        hint: 'Tap Retry to initialize with the default camera.',
        canRetry: true,
      };
    case 'SecurityError':
      return {
        code: 'insecure_context',
        title: 'Camera blocked by browser policy',
        message: 'This frame or browser policy blocked camera initialization.',
        hint: 'Open the app directly in a full tab or upload a QR code image.',
        canRetry: false,
      };
    default:
      return {
        code: 'unknown',
        title: 'Unable to start camera',
        message: 'Camera initialization was interrupted.',
        hint: 'Tap Retry, or upload a QR image from your gallery.',
        canRetry: true,
      };
  }
}

export function stopMediaStream(stream: MediaStream | null): void {
  if (!stream) return;
  try {
    stream.getTracks().forEach((track) => {
      try {
        track.stop();
      } catch {
        // Track already stopped
      }
    });
  } catch {
    // Ignore track teardown errors
  }
}

/**
 * Enumerates available hardware video input devices (after permission is granted
 * labels become populated by the browser).
 */
export async function listVideoInputDevices(): Promise<MediaDeviceInfo[]> {
  if (!navigator.mediaDevices?.enumerateDevices) return [];
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    return devices.filter((d) => d.kind === 'videoinput');
  } catch {
    return [];
  }
}

/**
 * Opens the hardware camera stream with progressive constraint fallbacks so
 * rear-facing HD works on phones while laptops/older devices still initialize cleanly.
 * Never requests microphone/audio permission.
 */
export async function acquireCameraStream(opts?: {
  facingMode?: 'environment' | 'user';
  deviceId?: string;
}): Promise<MediaStream> {
  if (!isCameraApiSupported()) {
    throw new DOMException('Camera API unsupported', 'NotSupportedError');
  }
  if (!isSecureCameraContext()) {
    throw new DOMException('Camera requires HTTPS', 'SecurityError');
  }

  const facingMode = opts?.facingMode ?? 'environment';
  const attempts: MediaStreamConstraints[] = [];

  if (opts?.deviceId) {
    attempts.push({
      video: {
        deviceId: { exact: opts.deviceId },
        width: { ideal: 1280 },
        height: { ideal: 720 },
      },
      audio: false,
    });
    attempts.push({
      video: { deviceId: { exact: opts.deviceId } },
      audio: false,
    });
  }

  attempts.push({
    video: {
      facingMode: { ideal: facingMode },
      width: { ideal: 1280 },
      height: { ideal: 720 },
    },
    audio: false,
  });

  attempts.push({
    video: { facingMode },
    audio: false,
  });

  attempts.push({
    video: true,
    audio: false,
  });

  let lastError: unknown = null;
  for (const constraints of attempts) {
    try {
      return await navigator.mediaDevices.getUserMedia(constraints);
    } catch (err) {
      lastError = err;
      const name =
        err instanceof DOMException || err instanceof Error ? err.name : '';
      // If user explicitly denied permission or policy blocked access,
      // stop immediately rather than re-prompting with weaker constraints.
      if (
        name === 'NotAllowedError' ||
        name === 'PermissionDeniedError' ||
        name === 'SecurityError' ||
        name === 'NotReadableError' ||
        name === 'TrackStartError'
      ) {
        throw err;
      }
    }
  }

  throw lastError ?? new Error('Unable to open camera stream.');
}

export function isTorchSupported(track?: MediaStreamTrack | null): boolean {
  if (!track || typeof track.getCapabilities !== 'function') return false;
  try {
    const caps = track.getCapabilities() as { torch?: boolean } | undefined;
    return Boolean(caps?.torch);
  } catch {
    return false;
  }
}

export async function setTrackTorch(
  track: MediaStreamTrack | null | undefined,
  enabled: boolean
): Promise<boolean> {
  if (!track || !isTorchSupported(track)) return false;
  try {
    await track.applyConstraints({
      advanced: [{ torch: enabled } as MediaTrackConstraintSet],
    });
    return true;
  } catch {
    return false;
  }
}
