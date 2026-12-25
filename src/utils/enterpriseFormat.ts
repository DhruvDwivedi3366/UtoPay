export function formatINR(amount: number, opts?: { decimals?: number; signed?: boolean }): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  const decimals = opts?.decimals ?? (safe % 1 === 0 ? 0 : 2);
  const abs = Math.abs(safe).toLocaleString('en-IN', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
  if (opts?.signed) {
    if (safe > 0) return `+₹${abs}`;
    if (safe < 0) return `-₹${abs}`;
  }
  return safe < 0 ? `-₹${abs}` : `₹${abs}`;
}

const IST_MONTHS = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
] as const;

/**
 * Formats an ISO timestamp into strict "DD MMM YYYY, HH:mm IST".
 */
export function formatTimestampIST(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';

  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(d);

  const get = (type: string) => parts.find((p) => p.type === type)?.value || '';
  const day = get('day');
  const monthIdx = Math.max(0, Math.min(11, Number(get('month')) - 1));
  const year = get('year');
  const hour = get('hour') === '24' ? '00' : get('hour');
  const minute = get('minute');

  return `${day} ${IST_MONTHS[monthIdx]} ${year}, ${hour}:${minute} IST`;
}

export function escapeCsvCell(value: unknown): string {
  const str = String(value ?? '');
  // Guard against spreadsheet formula injection
  const neutralized = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  if (/[",\n\r]/.test(neutralized)) {
    return `"${neutralized.replace(/"/g, '""')}"`;
  }
  return neutralized;
}

export function downloadCsvFile(filename: string, headers: string[], rows: unknown[][]): void {
  const lines = [
    headers.map(escapeCsvCell).join(','),
    ...rows.map((row) => row.map(escapeCsvCell).join(',')),
  ];
  const blob = new Blob([lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// --- Shared Client-Side Validators ---

export function validateIndianPhone(raw: string): string | null {
  const digits = raw.replace(/\D/g, '');
  const national = digits.length === 12 && digits.startsWith('91') ? digits.slice(2) : digits;
  if (!/^[6-9]\d{9}$/.test(national)) {
    return 'Enter a valid 10-digit Indian mobile number.';
  }
  return null;
}

export function validateEmailAddress(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return 'Email address is required.';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(trimmed)) {
    return 'Enter a valid email address.';
  }
  return null;
}

export function validatePositiveAmount(raw: string | number, min = 1, max = 10000000): string | null {
  const n = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(n) || n <= 0) {
    return 'Enter a positive monetary amount.';
  }
  if (n < min) {
    return `Amount must be at least ${formatINR(min)}.`;
  }
  if (n > max) {
    return `Amount cannot exceed ${formatINR(max)}.`;
  }
  return null;
}

export function validateSafeId(raw: string, label = 'ID'): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return `${label} is required.`;
  if (!/^[a-zA-Z0-9._@-]{3,64}$/.test(trimmed)) {
    return `${label} must be 3–64 characters (letters, numbers, ., _, @, or -).`;
  }
  return null;
}

export function validateRequiredText(raw: string, label: string, minLen = 2, maxLen = 100): string | null {
  const trimmed = raw.trim();
  if (trimmed.length < minLen) {
    return `${label} must be at least ${minLen} characters.`;
  }
  if (trimmed.length > maxLen) {
    return `${label} cannot exceed ${maxLen} characters.`;
  }
  return null;
}
