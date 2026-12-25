import type { CurrencyCode, CurrencyConfig } from '../types/wallet';

export const CURRENCIES: Record<CurrencyCode, CurrencyConfig> = {
  INR: { code: 'INR', symbol: '₹', locale: 'en-IN', label: 'INR (₹)' },
  USD: { code: 'USD', symbol: '$', locale: 'en-US', label: 'USD ($)' },
  EUR: { code: 'EUR', symbol: '€', locale: 'de-DE', label: 'EUR (€)' },
};

export function formatMoney(
  amount: number,
  currency: CurrencyConfig,
  options?: { signed?: boolean; direction?: 'credit' | 'debit' | 'info'; decimals?: number }
): string {
  const decimals = options?.decimals ?? 2;
  const formatted = new Intl.NumberFormat(currency.locale, {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(Math.abs(amount));

  const base = `${currency.symbol}${formatted}`;
  if (options?.signed && options.direction === 'credit') return `+${base}`;
  if (options?.signed && options.direction === 'debit') return `-${base}`;
  return base;
}

export function generateReferenceId(prefix = 'Y2P'): string {
  const timePart = Date.now().toString(36).toUpperCase().slice(-4);
  const randPart = Math.floor(100000 + Math.random() * 900000).toString();
  return `${prefix}-${timePart}-${randPart}`;
}

export function formatRelativeDate(isoString: string): string {
  const date = new Date(isoString);
  const now = new Date();
  const diffMs = now.getTime() - date.getTime();
  const diffMins = Math.floor(diffMs / 60000);
  const diffHours = Math.floor(diffMs / 3600000);
  const diffDays = Math.floor(diffMs / 86400000);

  if (diffMins < 1) return 'Just now';
  if (diffMins < 60) return `${diffMins}m ago`;
  if (diffHours < 24 && date.getDate() === now.getDate()) {
    return `Today, ${date.toLocaleTimeString('en-IN', {
      hour: 'numeric',
      minute: '2-digit',
    })}`;
  }
  if (diffDays <= 1) {
    return `Yesterday, ${date.toLocaleTimeString('en-IN', {
      hour: 'numeric',
      minute: '2-digit',
    })}`;
  }
  return date.toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: date.getFullYear() === now.getFullYear() ? undefined : 'numeric',
  });
}

export function formatFullDate(isoString: string): string {
  const date = new Date(isoString);
  return date.toLocaleString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function sanitizeMobile(input: string): string {
  return input.replace(/\D/g, '').slice(0, 10);
}

export function formatMobilePretty(digits: string): string {
  if (digits.length <= 5) return digits;
  return `${digits.slice(0, 5)} ${digits.slice(5)}`;
}

export function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'U';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}
