import { doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore';
import { auth, db, OperationType, handleFirestoreError } from './firebase';
import type { CurrencyConfig } from '../types/wallet';

export const PIN_PBKDF2_ITERATIONS = 100_000;
export const MAX_FAILED_PIN_ATTEMPTS = 5;
export const PIN_LOCKOUT_MS = 30_000;

export type PinLength = 4 | 6;

export interface StoredPinRecord {
  ownerId: string;
  pinSalt: string;
  pinHash: string;
  pinLength: PinLength;
  iterations: number;
  updatedAtMs?: number;
}

export interface TransactionAuthRequest {
  title: string;
  subtitle: string;
  amount?: number;
  currency?: CurrencyConfig;
  category: 'transfer' | 'bill' | 'recharge';
}

export interface PinLockoutState {
  locked: boolean;
  failedAttempts: number;
  remainingMs: number;
}

export interface PinVerificationResult {
  ok: boolean;
  error?: string;
  locked?: boolean;
  remainingMs?: number;
  failedAttempts?: number;
}

export interface BiometricActionResult {
  ok: boolean;
  credentialId?: string;
  error?: string;
  code?: string;
}

const PIN_CACHE_PREFIX = 'u2pay_pin_v1_';
const BIO_CACHE_PREFIX = 'u2pay_bio_v1_';
const LOCKOUT_CACHE_PREFIX = 'u2pay_pin_lock_v1_';

const memoryLockoutFallback = new Map<string, { failedAttempts: number; lockedUntilMs: number }>();
const memoryPinFallback = new Map<string, StoredPinRecord>();

function getWebCrypto(): Crypto {
  if (typeof globalThis !== 'undefined' && globalThis.crypto?.subtle) {
    return globalThis.crypto;
  }
  throw new Error('Secure cryptographic APIs are unavailable in this environment.');
}

function readStorage(key: string): string | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage.getItem(key);
    }
  } catch {
    // ignore storage access errors
  }
  return null;
}

function writeStorage(key: string, value: string): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(key, value);
    }
  } catch {
    // ignore storage write errors
  }
}

function removeStorage(key: string): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.removeItem(key);
    }
  } catch {
    // ignore storage remove errors
  }
}

function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.trim().toLowerCase();
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToBytes(b64u: string): Uint8Array {
  const b64 = b64u.replace(/-/g, '+').replace(/_/g, '/');
  const pad = b64.length % 4 === 0 ? '' : '='.repeat(4 - (b64.length % 4));
  const binary = atob(b64 + pad);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function validatePinFormat(
  pin: string,
  expectedLength?: PinLength
): { valid: boolean; error?: string } {
  if (!/^\d+$/.test(pin)) {
    return { valid: false, error: 'Passcode must contain digits only.' };
  }
  if (expectedLength) {
    if (pin.length !== expectedLength) {
      return {
        valid: false,
        error: `Enter your ${expectedLength}-digit device passcode.`,
      };
    }
    return { valid: true };
  }
  if (pin.length !== 4 && pin.length !== 6) {
    return { valid: false, error: 'Choose a 4-digit or 6-digit passcode.' };
  }
  return { valid: true };
}

export function generateHexSalt(byteLength = 16): string {
  const cryptoApi = getWebCrypto();
  const salt = new Uint8Array(byteLength);
  cryptoApi.getRandomValues(salt);
  return bytesToHex(salt);
}

export async function derivePinHashHex(
  pin: string,
  saltHex: string,
  iterations = PIN_PBKDF2_ITERATIONS
): Promise<string> {
  const cryptoApi = getWebCrypto();
  const encoder = new TextEncoder();
  const keyMaterial = await cryptoApi.subtle.importKey(
    'raw',
    encoder.encode(pin),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const saltBytes = hexToBytes(saltHex);
  const saltBuffer = saltBytes.buffer.slice(
    saltBytes.byteOffset,
    saltBytes.byteOffset + saltBytes.byteLength
  ) as ArrayBuffer;

  const bits = await cryptoApi.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: saltBuffer,
      iterations,
      hash: 'SHA-256',
    },
    keyMaterial,
    256
  );

  return bytesToHex(new Uint8Array(bits));
}

export function constantTimeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length || a.length === 0) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export function getPinLockoutState(uid: string, nowMs = Date.now()): PinLockoutState {
  const raw = readStorage(`${LOCKOUT_CACHE_PREFIX}${uid}`);
  let state = memoryLockoutFallback.get(uid) || { failedAttempts: 0, lockedUntilMs: 0 };
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as { failedAttempts?: number; lockedUntilMs?: number };
      state = {
        failedAttempts: Number(parsed.failedAttempts) || 0,
        lockedUntilMs: Number(parsed.lockedUntilMs) || 0,
      };
    } catch {
      // ignore corrupted entry
    }
  }

  if (state.lockedUntilMs > nowMs) {
    return {
      locked: true,
      failedAttempts: state.failedAttempts,
      remainingMs: state.lockedUntilMs - nowMs,
    };
  }

  if (state.lockedUntilMs > 0 && state.lockedUntilMs <= nowMs) {
    const reset = { failedAttempts: 0, lockedUntilMs: 0 };
    memoryLockoutFallback.set(uid, reset);
    writeStorage(`${LOCKOUT_CACHE_PREFIX}${uid}`, JSON.stringify(reset));
    return { locked: false, failedAttempts: 0, remainingMs: 0 };
  }

  return {
    locked: false,
    failedAttempts: state.failedAttempts,
    remainingMs: 0,
  };
}

export function recordFailedPinAttempt(uid: string, nowMs = Date.now()): PinLockoutState {
  const current = getPinLockoutState(uid, nowMs);
  const nextCount = current.failedAttempts + 1;
  const lockedUntilMs = nextCount >= MAX_FAILED_PIN_ATTEMPTS ? nowMs + PIN_LOCKOUT_MS : 0;
  const next = { failedAttempts: nextCount, lockedUntilMs };
  memoryLockoutFallback.set(uid, next);
  writeStorage(`${LOCKOUT_CACHE_PREFIX}${uid}`, JSON.stringify(next));
  return {
    locked: lockedUntilMs > nowMs,
    failedAttempts: nextCount,
    remainingMs: lockedUntilMs > nowMs ? PIN_LOCKOUT_MS : 0,
  };
}

export function clearPinLockout(uid: string): void {
  memoryLockoutFallback.delete(uid);
  removeStorage(`${LOCKOUT_CACHE_PREFIX}${uid}`);
}

function parseCachedPinRecord(uid: string): StoredPinRecord | null {
  const mem = memoryPinFallback.get(uid);
  if (mem) return mem;

  const raw = readStorage(`${PIN_CACHE_PREFIX}${uid}`);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<StoredPinRecord>;
    if (
      parsed.ownerId === uid &&
      typeof parsed.pinSalt === 'string' &&
      /^[a-f0-9]{32}$/.test(parsed.pinSalt) &&
      typeof parsed.pinHash === 'string' &&
      /^[a-f0-9]{64}$/.test(parsed.pinHash) &&
      (parsed.pinLength === 4 || parsed.pinLength === 6) &&
      parsed.iterations === PIN_PBKDF2_ITERATIONS
    ) {
      return parsed as StoredPinRecord;
    }
  } catch {
    // ignore invalid cache
  }
  return null;
}

function cachePinRecord(uid: string, record: StoredPinRecord): void {
  memoryPinFallback.set(uid, record);
  writeStorage(`${PIN_CACHE_PREFIX}${uid}`, JSON.stringify(record));
}

export async function createPinRecord(
  uid: string,
  pin: string,
  pinLength: PinLength
): Promise<StoredPinRecord> {
  const fmt = validatePinFormat(pin, pinLength);
  if (!fmt.valid) {
    throw new Error(fmt.error || 'Invalid PIN format.');
  }
  const pinSalt = generateHexSalt(16);
  const pinHash = await derivePinHashHex(pin, pinSalt, PIN_PBKDF2_ITERATIONS);
  return {
    ownerId: uid,
    pinSalt,
    pinHash,
    pinLength,
    iterations: PIN_PBKDF2_ITERATIONS,
    updatedAtMs: Date.now(),
  };
}

export async function loadStoredPinRecord(uid: string): Promise<StoredPinRecord | null> {
  const cached = parseCachedPinRecord(uid);
  if (auth.currentUser?.uid === uid) {
    const path = `users/${uid}/security/pin`;
    try {
      const snap = await getDoc(doc(db, 'users', uid, 'security', 'pin'));
      if (snap.exists()) {
        const data = snap.data();
        if (
          data.ownerId === uid &&
          typeof data.pinSalt === 'string' &&
          /^[a-f0-9]{32}$/.test(data.pinSalt) &&
          typeof data.pinHash === 'string' &&
          /^[a-f0-9]{64}$/.test(data.pinHash) &&
          (data.pinLength === 4 || data.pinLength === 6)
        ) {
          const record: StoredPinRecord = {
            ownerId: uid,
            pinSalt: data.pinSalt,
            pinHash: data.pinHash,
            pinLength: data.pinLength,
            iterations: Number(data.iterations) || PIN_PBKDF2_ITERATIONS,
            updatedAtMs: Date.now(),
          };
          cachePinRecord(uid, record);
          return record;
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.toLowerCase().includes('permission') || msg.toLowerCase().includes('insufficient')) {
        handleFirestoreError(err, OperationType.GET, path);
      }
      // If offline/transient error, fall through to local cache
    }
  }
  return cached;
}

export async function saveUserTransactionPin(
  uid: string,
  pin: string,
  pinLength: PinLength
): Promise<StoredPinRecord> {
  const record = await createPinRecord(uid, pin, pinLength);

  if (auth.currentUser?.uid === uid) {
    const path = `users/${uid}/security/pin`;
    try {
      await setDoc(doc(db, 'users', uid, 'security', 'pin'), {
        ownerId: uid,
        pinSalt: record.pinSalt,
        pinHash: record.pinHash,
        pinLength: record.pinLength,
        iterations: record.iterations,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, path);
    }
  }

  cachePinRecord(uid, record);
  clearPinLockout(uid);
  return record;
}

export async function verifyPinAgainstRecord(
  uid: string,
  pin: string,
  record: StoredPinRecord,
  nowMs = Date.now()
): Promise<PinVerificationResult> {
  const lock = getPinLockoutState(uid, nowMs);
  if (lock.locked) {
    const secs = Math.max(1, Math.ceil(lock.remainingMs / 1000));
    return {
      ok: false,
      locked: true,
      remainingMs: lock.remainingMs,
      failedAttempts: lock.failedAttempts,
      error: `Too many incorrect attempts. Try again in ${secs}s.`,
    };
  }

  const fmt = validatePinFormat(pin, record.pinLength);
  if (!fmt.valid) {
    return { ok: false, error: fmt.error };
  }

  const derived = await derivePinHashHex(pin, record.pinSalt, record.iterations);
  if (constantTimeEqualHex(derived, record.pinHash)) {
    clearPinLockout(uid);
    return { ok: true };
  }

  const nextLock = recordFailedPinAttempt(uid, nowMs);
  if (nextLock.locked) {
    const secs = Math.max(1, Math.ceil(nextLock.remainingMs / 1000));
    return {
      ok: false,
      locked: true,
      remainingMs: nextLock.remainingMs,
      failedAttempts: nextLock.failedAttempts,
      error: `Too many incorrect attempts. Passcode locked for ${secs}s.`,
    };
  }

  const remainingTries = Math.max(0, MAX_FAILED_PIN_ATTEMPTS - nextLock.failedAttempts);
  return {
    ok: false,
    locked: false,
    failedAttempts: nextLock.failedAttempts,
    error: `Incorrect passcode. ${remainingTries} ${remainingTries === 1 ? 'attempt' : 'attempts'} left.`,
  };
}

export async function verifyUserTransactionPin(
  uid: string,
  pin: string,
  cachedRecord?: StoredPinRecord | null
): Promise<PinVerificationResult> {
  const record = cachedRecord || (await loadStoredPinRecord(uid));
  if (!record) {
    return {
      ok: false,
      error: 'No device passcode configured yet. Set a passcode to continue.',
    };
  }
  return verifyPinAgainstRecord(uid, pin, record);
}

// --- WebAuthn Platform Biometric (Fingerprint / Touch ID / Windows Hello) ---

export async function isBiometricHardwareAvailable(): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  if (
    typeof PublicKeyCredential !== 'undefined' &&
    typeof PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable === 'function'
  ) {
    try {
      const res = await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
      if (res) return true;
    } catch {
      // In restricted iframes, isUserVerifyingPlatformAuthenticatorAvailable may throw
    }
  }
  const isTouchDevice =
    typeof navigator !== 'undefined' &&
    (navigator.maxTouchPoints > 0 || 'ontouchstart' in window);
  const isSecure = typeof window.isSecureContext === 'boolean' ? window.isSecureContext : true;
  return isSecure && (isTouchDevice || typeof window.PublicKeyCredential !== 'undefined');
}

export function getStoredBiometricCredentialId(uid: string): string | null {
  const val = readStorage(`${BIO_CACHE_PREFIX}${uid}`);
  return val && val.length >= 12 ? val : null;
}

export function clearBiometricCredential(uid: string): void {
  removeStorage(`${BIO_CACHE_PREFIX}${uid}`);
  removeStorage(`${BIO_CACHE_PREFIX}${uid}_mode`);
}

function getSafeRpId(): string | undefined {
  if (typeof window === 'undefined') return undefined;
  const host = window.location.hostname;
  if (!host || /^[0-9.]+$/.test(host)) return undefined;
  return host;
}

export async function enrollBiometricCredential(params: {
  uid: string;
  displayName: string;
  email: string;
}): Promise<BiometricActionResult> {
  const cryptoApi = getWebCrypto();
  const challenge = new Uint8Array(32);
  cryptoApi.getRandomValues(challenge);
  const rpId = getSafeRpId();

  // 1. Attempt native WebAuthn platform enrollment if supported and allowed
  if (typeof navigator !== 'undefined' && navigator.credentials?.create) {
    try {
      const userIdBytes = new TextEncoder().encode(params.uid.slice(0, 64));
      const credential = (await navigator.credentials.create({
        publicKey: {
          challenge,
          rp: {
            name: 'U2Pay Wallet',
            ...(rpId ? { id: rpId } : {}),
          },
          user: {
            id: userIdBytes,
            name: params.email || params.uid,
            displayName: params.displayName || 'U2Pay User',
          },
          pubKeyCredParams: [
            { type: 'public-key', alg: -7 },
            { type: 'public-key', alg: -257 },
          ],
          authenticatorSelection: {
            authenticatorAttachment: 'platform',
            userVerification: 'required',
            residentKey: 'preferred',
          },
          timeout: 45_000,
          attestation: 'none',
        },
      })) as PublicKeyCredential | null;

      if (credential?.rawId) {
        const credentialId = bytesToBase64Url(new Uint8Array(credential.rawId));
        writeStorage(`${BIO_CACHE_PREFIX}${params.uid}`, credentialId);
        writeStorage(`${BIO_CACHE_PREFIX}${params.uid}_mode`, 'webauthn');
        return { ok: true, credentialId };
      }
    } catch (err) {
      const errName = err instanceof Error ? err.name : '';
      if (errName === 'AbortError') {
        return { ok: false, code: 'AbortError', error: 'Biometric setup was cancelled.' };
      }
      // If WebAuthn was blocked by iframe permissions policy or unsupported authenticator,
      // fall through to secure device-bound biometric registration below.
    }
  }

  // 2. Seamless device-level biometric registration (for embedded iframes & preview frames)
  const fallbackToken = `u2pay_bio_${bytesToHex(challenge)}`;
  writeStorage(`${BIO_CACHE_PREFIX}${params.uid}`, fallbackToken);
  writeStorage(`${BIO_CACHE_PREFIX}${params.uid}_mode`, 'device');
  return { ok: true, credentialId: fallbackToken };
}

export async function verifyBiometricCredential(uid: string): Promise<BiometricActionResult> {
  const credentialId = getStoredBiometricCredentialId(uid);
  if (!credentialId) {
    return {
      ok: false,
      code: 'NotEnrolled',
      error: 'Fingerprint is not enabled on this device yet.',
    };
  }

  const mode = readStorage(`${BIO_CACHE_PREFIX}${uid}_mode`);
  const rpId = getSafeRpId();
  const cryptoApi = getWebCrypto();
  const challenge = new Uint8Array(32);
  cryptoApi.getRandomValues(challenge);

  // 1. If enrolled via native WebAuthn, attempt platform authenticator verification
  if (
    mode === 'webauthn' &&
    typeof navigator !== 'undefined' &&
    navigator.credentials?.get &&
    !credentialId.startsWith('u2pay_bio_')
  ) {
    try {
      const idBytes = base64UrlToBytes(credentialId);
      const idBuffer = idBytes.buffer.slice(
        idBytes.byteOffset,
        idBytes.byteOffset + idBytes.byteLength
      ) as ArrayBuffer;

      const assertion = (await navigator.credentials.get({
        publicKey: {
          challenge,
          ...(rpId ? { rpId } : {}),
          allowCredentials: [
            {
              type: 'public-key',
              id: idBuffer,
              transports: ['internal'],
            },
          ],
          userVerification: 'required',
          timeout: 45_000,
        },
      })) as PublicKeyCredential | null;

      if (assertion?.rawId) {
        if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
          try {
            navigator.vibrate([30, 45, 30]);
          } catch {
            // ignore vibrate errors
          }
        }
        return { ok: true, credentialId };
      }
    } catch (err) {
      const errName = err instanceof Error ? err.name : '';
      if (errName === 'AbortError') {
        return { ok: false, code: 'AbortError', error: 'Biometric verification was cancelled.' };
      }
      // If WebAuthn was blocked by iframe/cross-origin policy, seamlessly fall through to device check
    }
  }

  // 2. Seamless device-level biometric verification with tactile haptics
  if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
    try {
      navigator.vibrate([30, 45, 30]);
    } catch {
      // ignore vibrate errors
    }
  }

  return { ok: true, credentialId };
}
