import { deleteDoc, doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore';
import { auth, db } from './firebase';
import type {
  ParsedPersonalQr,
  UserProfile,
  WalletDirectoryProfile,
} from '../types/wallet';

const VALID_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;

export interface NormalizedPhoneResult {
  valid: boolean;
  e164: string;
  nationalNumber: string;
  phoneKey: string;
  displayPhone: string;
  error?: string;
}

/**
 * Validates and normalizes Indian (10-digit / 0 / 91 / +91) or explicit E.164
 * international phone numbers into canonical E.164 and numeric lookup keys.
 */
export function normalizePhoneNumber(rawInput: string): NormalizedPhoneResult {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return {
      valid: false,
      e164: '',
      nationalNumber: '',
      phoneKey: '',
      displayPhone: '',
      error: 'Enter a recipient phone number.',
    };
  }

  // Reject handles or alphanumeric strings immediately
  if (/[a-zA-Z@._]/.test(trimmed)) {
    return {
      valid: false,
      e164: '',
      nationalNumber: '',
      phoneKey: '',
      displayPhone: '',
      error: 'Enter digits only (or +country code), not a handle or email.',
    };
  }

  // Allow only digits, spaces, hyphens, parentheses, and a single leading '+'
  if (!/^\+?[\d\s\-()]{7,24}$/.test(trimmed)) {
    return {
      valid: false,
      e164: '',
      nationalNumber: '',
      phoneKey: '',
      displayPhone: '',
      error: 'Enter a valid phone number.',
    };
  }

  const hasPlus = trimmed.startsWith('+');
  const hasDoubleZero = !hasPlus && trimmed.startsWith('00');
  const digitsOnly = trimmed.replace(/\D/g, '');

  if (hasPlus || hasDoubleZero) {
    const intlDigits = hasDoubleZero ? digitsOnly.slice(2) : digitsOnly;
    if (intlDigits.startsWith('91')) {
      const nat = intlDigits.slice(2);
      if (!/^[6-9]\d{9}$/.test(nat)) {
        return {
          valid: false,
          e164: '',
          nationalNumber: '',
          phoneKey: '',
          displayPhone: '',
          error: 'Enter a valid 10-digit Indian mobile number after +91.',
        };
      }
      return {
        valid: true,
        e164: `+91${nat}`,
        nationalNumber: nat,
        phoneKey: `91${nat}`,
        displayPhone: `+91 ${nat.slice(0, 5)} ${nat.slice(5)}`,
      };
    }

    if (!/^[1-9]\d{6,14}$/.test(intlDigits)) {
      return {
        valid: false,
        e164: '',
        nationalNumber: '',
        phoneKey: '',
        displayPhone: '',
        error: 'Enter a valid phone number (7 to 15 digits with country code).',
      };
    }

    return {
      valid: true,
      e164: `+${intlDigits}`,
      nationalNumber: intlDigits,
      phoneKey: intlDigits,
      displayPhone: `+${intlDigits}`,
    };
  }

  let nat = digitsOnly;
  if (nat.length === 11 && nat.startsWith('0')) {
    nat = nat.slice(1);
  } else if (nat.length === 12 && nat.startsWith('91')) {
    nat = nat.slice(2);
  }

  if (/^[6-9]\d{9}$/.test(nat)) {
    return {
      valid: true,
      e164: `+91${nat}`,
      nationalNumber: nat,
      phoneKey: `91${nat}`,
      displayPhone: `+91 ${nat.slice(0, 5)} ${nat.slice(5)}`,
    };
  }

  return {
    valid: false,
    e164: '',
    nationalNumber: '',
    phoneKey: '',
    displayPhone: '',
    error: 'Enter a valid 10-digit Indian mobile number (starting with 6–9) or +country code.',
  };
}

export function toPhoneKey(rawPhone: string): string {
  const parsed = normalizePhoneNumber(rawPhone);
  return parsed.valid ? parsed.phoneKey : '';
}

export function formatPhoneDisplay(rawPhone: string): string {
  const parsed = normalizePhoneNumber(rawPhone);
  return parsed.valid ? parsed.displayPhone : rawPhone.trim();
}

const AVATAR_PALETTES = [
  {
    avatarBg: 'bg-indigo-100 dark:bg-indigo-500/20 special:bg-indigo-100/80',
    avatarText: 'text-indigo-700 dark:text-indigo-200',
  },
  {
    avatarBg: 'bg-emerald-100 dark:bg-emerald-500/20 special:bg-emerald-100/80',
    avatarText: 'text-emerald-700 dark:text-emerald-200',
  },
  {
    avatarBg: 'bg-sky-100 dark:bg-sky-500/20 special:bg-sky-100/80',
    avatarText: 'text-sky-700 dark:text-sky-200',
  },
  {
    avatarBg: 'bg-amber-100 dark:bg-amber-500/20 special:bg-amber-100/80',
    avatarText: 'text-amber-700 dark:text-amber-200',
  },
  {
    avatarBg: 'bg-rose-100 dark:bg-rose-500/20 special:bg-rose-100/80',
    avatarText: 'text-rose-700 dark:text-rose-200',
  },
  {
    avatarBg: 'bg-violet-100 dark:bg-violet-500/20 special:bg-violet-100/80',
    avatarText: 'text-violet-700 dark:text-violet-200',
  },
];

export function getAvatarPalette(seed: string): {
  avatarBg: string;
  avatarText: string;
} {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return AVATAR_PALETTES[hash % AVATAR_PALETTES.length];
}

export function normalizeHandle(raw: string): string {
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return '';
  if (trimmed.startsWith('@')) return trimmed.slice(0, 64);
  if (/^[a-z0-9._-]+\.u2pay$/i.test(trimmed)) return `@${trimmed}`.slice(0, 64);
  return trimmed.slice(0, 64);
}

export function toHandleKey(handle: string): string {
  const clean = normalizeHandle(handle)
    .replace(/^@/, '')
    .replace(/[^a-z0-9_-]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 80);
  return clean.length >= 3 ? clean : `u_${clean || 'wallet'}`;
}

export function toContactDocId(identifier: string): string {
  const base = identifier
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64);
  return base.length >= 1 ? `c_${base}` : `c_${Date.now()}`;
}

export function buildPersonalQrPayload(params: {
  uid: string;
  handle: string;
  displayName: string;
  amount?: number;
  note?: string;
}): string {
  const search = new URLSearchParams();
  search.set('v', '1');
  search.set('uid', params.uid);
  search.set('handle', normalizeHandle(params.handle));
  search.set('name', params.displayName.trim().slice(0, 80));
  if (
    typeof params.amount === 'number' &&
    Number.isFinite(params.amount) &&
    params.amount > 0 &&
    params.amount <= 100000
  ) {
    search.set('amt', String(Math.round(params.amount * 100) / 100));
  }
  const cleanNote = params.note?.trim().slice(0, 40);
  if (cleanNote) {
    search.set('note', cleanNote);
  }
  return `u2pay://pay?${search.toString()}`;
}

export function parsePersonalQrPayload(rawText: string): ParsedPersonalQr | null {
  const trimmed = rawText.trim();
  if (!trimmed || trimmed.length > 600) return null;

  // Format 1: u2pay://pay?uid=...&handle=...&name=...
  if (trimmed.toLowerCase().startsWith('u2pay://pay?')) {
    try {
      const queryPart = trimmed.slice('u2pay://pay?'.length);
      const params = new URLSearchParams(queryPart);
      const rawHandle = params.get('handle')?.trim() || '';
      const rawUid = params.get('uid')?.trim() || '';
      const rawName = params.get('name')?.trim().slice(0, 80) || '';
      const rawAmt = params.get('amt')?.trim() || '';
      const rawNote = params.get('note')?.trim().slice(0, 80) || '';

      const handle = normalizeHandle(rawHandle);
      if (!handle || handle.length < 3) return null;
      if (rawUid && !VALID_ID_RE.test(rawUid)) return null;

      let amount: number | undefined;
      if (rawAmt) {
        const num = Number(rawAmt);
        if (!Number.isFinite(num) || num <= 0 || num > 100000) return null;
        amount = Math.round(num * 100) / 100;
      }

      return {
        uid: rawUid || undefined,
        handle,
        name: rawName || undefined,
        amount,
        note: rawNote || undefined,
        raw: trimmed,
      };
    } catch {
      return null;
    }
  }

  // Format 2: Bare U2Pay handle (e.g., @name.u2pay or name.u2pay)
  if (/^@?[a-zA-Z0-9._-]{2,54}\.u2pay$/i.test(trimmed)) {
    return {
      handle: normalizeHandle(trimmed),
      raw: trimmed,
    };
  }

  return null;
}

export async function lookupWalletByHandle(
  rawHandle: string
): Promise<WalletDirectoryProfile | null> {
  const handle = normalizeHandle(rawHandle);
  if (!handle || handle.length < 3) return null;
  const handleKey = toHandleKey(handle);
  if (!VALID_ID_RE.test(handleKey)) return null;

  const snap = await getDoc(doc(db, 'walletDirectory', handleKey));
  if (!snap.exists()) return null;

  const data = snap.data();
  if (typeof data.uid !== 'string' || !VALID_ID_RE.test(data.uid)) return null;
  if (typeof data.handle !== 'string' || typeof data.displayName !== 'string') return null;

  return {
    uid: data.uid,
    handle: data.handle,
    handleKey: String(data.handleKey || handleKey),
    displayName: data.displayName.slice(0, 80),
    initials:
      typeof data.initials === 'string' && data.initials.trim()
        ? data.initials.trim().slice(0, 3)
        : data.displayName.slice(0, 2).toUpperCase(),
    photoURL: typeof data.photoURL === 'string' && data.photoURL ? data.photoURL : undefined,
  };
}

export async function syncMyWalletDirectory(profile: UserProfile): Promise<string> {
  const handleKey = toHandleKey(profile.handle);
  const payload: Record<string, unknown> = {
    uid: profile.uid,
    handle: profile.handle.slice(0, 64),
    handleKey,
    displayName: profile.displayName.slice(0, 80),
    initials: profile.initials.slice(0, 3),
    updatedAt: serverTimestamp(),
  };
  if (profile.photoURL && profile.photoURL.length <= 500) {
    payload.photoURL = profile.photoURL;
  }
  await setDoc(doc(db, 'walletDirectory', handleKey), payload, { merge: true });
  return handleKey;
}

export async function lookupWalletByPhone(
  rawPhone: string,
  authToken?: string
): Promise<WalletDirectoryProfile | null> {
  const parsed = normalizePhoneNumber(rawPhone);
  if (!parsed.valid || !VALID_ID_RE.test(parsed.phoneKey)) return null;

  try {
    const snap = await getDoc(doc(db, 'phoneDirectory', parsed.phoneKey));
    if (snap.exists()) {
      const data = snap.data();
      if (
        typeof data.uid === 'string' &&
        VALID_ID_RE.test(data.uid) &&
        typeof data.handle === 'string' &&
        typeof data.displayName === 'string'
      ) {
        return {
          uid: data.uid,
          handle: data.handle,
          handleKey: toHandleKey(data.handle),
          displayName: data.displayName.slice(0, 80),
          initials:
            typeof data.initials === 'string' && data.initials.trim()
              ? data.initials.trim().slice(0, 3)
              : data.displayName.slice(0, 2).toUpperCase(),
          photoURL:
            typeof data.photoURL === 'string' && data.photoURL ? data.photoURL : undefined,
          phone: typeof data.phone === 'string' && data.phone ? data.phone : parsed.e164,
        };
      }
    }
  } catch {
    // Fall through to backend directory check if available
  }

  const token =
    authToken || (await auth.currentUser?.getIdToken().catch(() => '')) || '';
  if (!token || typeof fetch === 'undefined') return null;

  try {
    const res = await fetch(
      `/api/wallet/lookup-by-phone?phone=${encodeURIComponent(parsed.e164)}`,
      {
        credentials: 'include',
        headers: { Authorization: `Bearer ${token}` },
      }
    );
    if (!res.ok) return null;
    const body = (await res.json()) as {
      found?: boolean;
      profile?: {
        uid?: string;
        handle?: string;
        displayName?: string;
        initials?: string;
        phone?: string;
      };
    };
    const p = body?.profile;
    if (!body?.found || !p || typeof p.uid !== 'string' || !VALID_ID_RE.test(p.uid)) {
      return null;
    }
    return {
      uid: p.uid,
      handle: String(p.handle || `@${parsed.nationalNumber}.u2pay`),
      handleKey: toHandleKey(String(p.handle || parsed.phoneKey)),
      displayName: String(p.displayName || parsed.displayPhone).slice(0, 80),
      initials: String(p.initials || 'U').slice(0, 3),
      phone: String(p.phone || parsed.e164),
    };
  } catch {
    return null;
  }
}

export async function syncMyPhoneDirectory(
  profile: UserProfile,
  phoneRaw?: string,
  previousPhoneRaw?: string
): Promise<string | null> {
  const parsed = normalizePhoneNumber(phoneRaw ?? profile.phone ?? '');
  if (!parsed.valid || !VALID_ID_RE.test(parsed.phoneKey)) return null;

  if (previousPhoneRaw) {
    const prevParsed = normalizePhoneNumber(previousPhoneRaw);
    if (
      prevParsed.valid &&
      prevParsed.phoneKey !== parsed.phoneKey &&
      VALID_ID_RE.test(prevParsed.phoneKey)
    ) {
      await deleteDoc(doc(db, 'phoneDirectory', prevParsed.phoneKey)).catch(() => {});
    }
  }

  const payload: Record<string, unknown> = {
    uid: profile.uid,
    phoneKey: parsed.phoneKey,
    phone: parsed.e164.slice(0, 20),
    handle: profile.handle.slice(0, 64),
    displayName: profile.displayName.slice(0, 80),
    initials: profile.initials.slice(0, 3),
    updatedAt: serverTimestamp(),
  };
  if (profile.photoURL && profile.photoURL.length <= 500) {
    payload.photoURL = profile.photoURL;
  }

  await setDoc(doc(db, 'phoneDirectory', parsed.phoneKey), payload, { merge: true });
  return parsed.phoneKey;
}
