const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export type DateInput = string | number | Date | null | undefined;

/** Parses an ISO string, epoch ms or Date; returns null for empty or invalid input. */
export function toDate(value: DateInput): Date | null {
  if (value === null || value === undefined || value === '') return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** Formats an amount of money, e.g. 12.5 → "$12.50". Returns "—" when there is no amount. */
export function formatCurrency(amount: number | null | undefined, currency = 'USD', locale?: string): string {
  if (amount === null || amount === undefined || !Number.isFinite(amount)) return '—';
  try {
    return new Intl.NumberFormat(locale, {
      style: 'currency',
      currency: currency || 'USD',
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(amount);
  } catch {
    // Unknown currency code: still show the number.
    return `${amount.toFixed(2)} ${currency}`.trim();
  }
}

/**
 * Formats a point in time relative to `now`, e.g. "5 minutes ago", "in 2 hours", "yesterday".
 * Returns "just now" within 45 seconds and "—" for empty or invalid input.
 */
export function formatRelativeTime(value: DateInput, now: number | Date = Date.now(), locale?: string): string {
  const date = toDate(value);
  if (!date) return '—';
  const nowMs = now instanceof Date ? now.getTime() : now;
  const diff = date.getTime() - nowMs;
  const abs = Math.abs(diff);
  if (abs < 45 * SECOND) return 'just now';

  let unit: Intl.RelativeTimeFormatUnit;
  let amount: number;
  if (abs < 45 * MINUTE) {
    unit = 'minute';
    amount = Math.max(1, Math.round(abs / MINUTE));
  } else if (abs < 22 * HOUR) {
    unit = 'hour';
    amount = Math.max(1, Math.round(abs / HOUR));
  } else if (abs < 26 * DAY) {
    unit = 'day';
    amount = Math.max(1, Math.round(abs / DAY));
  } else if (abs < 320 * DAY) {
    unit = 'month';
    amount = Math.max(1, Math.round(abs / (30.44 * DAY)));
  } else {
    unit = 'year';
    amount = Math.max(1, Math.round(abs / (365.25 * DAY)));
  }
  return new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(diff < 0 ? -amount : amount, unit);
}

/** e.g. "6 Nov 2026, 09:00" in the user's locale. */
export function formatDateTime(value: DateInput, locale?: string): string {
  const date = toDate(value);
  if (!date) return '—';
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}

export function formatTime(value: DateInput, locale?: string): string {
  const date = toDate(value);
  if (!date) return '—';
  return new Intl.DateTimeFormat(locale, { timeStyle: 'short' }).format(date);
}

/** A time window, e.g. "6 Nov 2026, 09:00 – 17:00" (end date only shown when it differs). */
export function formatWindow(start: DateInput, end: DateInput, locale?: string): string {
  const s = toDate(start);
  const e = toDate(end);
  if (!s || !e) return '—';
  const sameDay = s.toDateString() === e.toDateString();
  return `${formatDateTime(s, locale)} – ${sameDay ? formatTime(e, locale) : formatDateTime(e, locale)}`;
}

/** Minutes as hours, e.g. 480 → "8 h", 90 → "1.5 h". */
export function formatHours(minutes: number, locale?: string): string {
  if (!Number.isFinite(minutes)) return '—';
  return `${new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(minutes / 60)} h`;
}

/** "deploymentName" → "Deployment name"; "addSeats" → "Add seats". */
export function humanize(value: string): string {
  const spaced = value
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .trim()
    .toLowerCase();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

/** A file-name friendly slug, e.g. "AI Lab #3" → "ai-lab-3". */
export function slugify(value: string): string {
  return (
    value
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'lab'
  );
}
