export interface VirtualCardData {
  fullNumber: string;
  compactNumber: string;
  maskedNumber: string;
  last4: string;
  expiry: string;
  cvv: string;
}

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function sha256Bytes(input: string): Uint8Array {
  const bytes = new TextEncoder().encode(input);
  const bitLen = bytes.length * 8;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(bytes);
  padded[bytes.length] = 0x80;

  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  const out = new Uint8Array(32);
  const outView = new DataView(out.buffer);
  outView.setUint32(0, h0, false);
  outView.setUint32(4, h1, false);
  outView.setUint32(8, h2, false);
  outView.setUint32(12, h3, false);
  outView.setUint32(16, h4, false);
  outView.setUint32(20, h5, false);
  outView.setUint32(24, h6, false);
  outView.setUint32(28, h7, false);
  return out;
}

function computeLuhnCheckDigit(partialDigits: number[]): number {
  let sum = 0;
  // Total length will be 16; doubling alternates starting at index 0 (rightmost of 15 is doubled)
  for (let i = partialDigits.length - 1, pos = 0; i >= 0; i--, pos++) {
    let digit = partialDigits[i];
    if (pos % 2 === 0) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
  }
  return (10 - (sum % 10)) % 10;
}

/**
 * Generates deterministic, cryptographically derived, user-specific virtual debit card
 * credentials (Luhn-valid 16-digit number, future expiry, and 3-digit CVV).
 */
export function generateUserVirtualCard(identity: {
  uid?: string;
  email?: string;
  handle?: string;
  displayName?: string;
}): VirtualCardData {
  const seedKey = [
    identity.uid?.trim() || '',
    identity.email?.trim().toLowerCase() || '',
    identity.handle?.trim().toLowerCase() || '',
    identity.displayName?.trim() || '',
  ]
    .filter(Boolean)
    .join('|') || 'u2pay-anonymous-session';

  const panDigest = sha256Bytes(`U2PAY:VIRTUAL_CARD:PAN:v1:${seedKey}`);
  const digits: number[] = [4, 5, 3, 2]; // U2Pay Visa Virtual BIN prefix
  for (let i = 0; i < 11; i++) {
    digits.push(panDigest[i] % 10);
  }
  digits.push(computeLuhnCheckDigit(digits));

  const compactNumber = digits.join('');
  const fullNumber = `${compactNumber.slice(0, 4)} ${compactNumber.slice(4, 8)} ${compactNumber.slice(8, 12)} ${compactNumber.slice(12, 16)}`;
  const last4 = compactNumber.slice(12, 16);
  const maskedNumber = `${compactNumber.slice(0, 4)} •••• •••• ${last4}`;

  const expDigest = sha256Bytes(`U2PAY:VIRTUAL_CARD:EXP:v1:${seedKey}:${last4}`);
  const monthNum = (expDigest[0] % 12) + 1;
  const currentYearTwoDigits = new Date().getFullYear() % 100;
  const yearNum = currentYearTwoDigits + 3 + (expDigest[1] % 3); // 3 to 5 years valid
  const expiry = `${String(monthNum).padStart(2, '0')}/${String(yearNum % 100).padStart(2, '0')}`;

  const cvvDigest = sha256Bytes(`U2PAY:VIRTUAL_CARD:CVV:v1:${seedKey}:${compactNumber}:${expiry}`);
  const rawCvvInt = ((cvvDigest[0] << 8) | cvvDigest[1]) % 900 + 100; // 100..999 (never 0xx)
  const cvv = String(rawCvvInt);

  return {
    fullNumber,
    compactNumber,
    maskedNumber,
    last4,
    expiry,
    cvv,
  };
}

/**
 * Reliable clipboard copy helper that uses navigator.clipboard when available
 * and falls back to a temporary selected textarea for iframe/restricted contexts.
 */
export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (!text) return false;

  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to execCommand fallback
    }
  }

  if (typeof document === 'undefined') return false;

  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.top = '-9999px';
  textarea.style.left = '-9999px';
  textarea.style.opacity = '0';

  const activeElement = document.activeElement as HTMLElement | null;
  document.body.appendChild(textarea);

  let copied = false;
  try {
    textarea.focus({ preventScroll: true });
    textarea.select();
    textarea.setSelectionRange(0, text.length);
    copied = document.execCommand('copy');
  } catch {
    copied = false;
  } finally {
    document.body.removeChild(textarea);
    if (activeElement && typeof activeElement.focus === 'function') {
      try {
        activeElement.focus({ preventScroll: true });
      } catch {
        // ignore focus restore failure
      }
    }
  }

  return copied;
}
