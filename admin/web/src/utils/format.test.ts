import { describe, expect, it } from 'vitest';
import { formatCurrency, formatHours, formatRelativeTime, formatWindow, humanize, slugify } from './format';

const now = Date.parse('2026-11-06T12:00:00Z');

describe('formatRelativeTime', () => {
  it('describes the past and the future', () => {
    expect(formatRelativeTime('2026-11-06T11:59:30Z', now, 'en-US')).toBe('just now');
    expect(formatRelativeTime('2026-11-06T11:55:00Z', now, 'en-US')).toBe('5 minutes ago');
    expect(formatRelativeTime('2026-11-06T11:59:00Z', now, 'en-US')).toBe('1 minute ago');
    expect(formatRelativeTime('2026-11-06T14:00:00Z', now, 'en-US')).toBe('in 2 hours');
    expect(formatRelativeTime('2026-11-05T12:00:00Z', now, 'en-US')).toBe('yesterday');
    expect(formatRelativeTime('2026-11-03T12:00:00Z', now, 'en-US')).toBe('3 days ago');
    expect(formatRelativeTime('2026-09-06T12:00:00Z', now, 'en-US')).toBe('2 months ago');
    expect(formatRelativeTime('2024-11-06T12:00:00Z', now, 'en-US')).toBe('2 years ago');
  });

  it('accepts Date objects and epoch milliseconds', () => {
    expect(formatRelativeTime(new Date(now + 10 * 60_000), new Date(now), 'en-US')).toBe('in 10 minutes');
    expect(formatRelativeTime(now - 3 * 3_600_000, now, 'en-US')).toBe('3 hours ago');
  });

  it('returns a dash for missing or invalid dates', () => {
    expect(formatRelativeTime(undefined, now)).toBe('—');
    expect(formatRelativeTime(null, now)).toBe('—');
    expect(formatRelativeTime('', now)).toBe('—');
    expect(formatRelativeTime('not a date', now)).toBe('—');
  });
});

describe('formatCurrency', () => {
  it('formats amounts with two decimals', () => {
    expect(formatCurrency(12.5, 'USD', 'en-US')).toBe('$12.50');
    expect(formatCurrency(1234.567, 'USD', 'en-US')).toBe('$1,234.57');
    expect(formatCurrency(0, 'USD', 'en-US')).toBe('$0.00');
    expect(formatCurrency(99, 'EUR', 'en-US')).toBe('€99.00');
  });

  it('returns a dash when there is no amount', () => {
    expect(formatCurrency(undefined)).toBe('—');
    expect(formatCurrency(null)).toBe('—');
    expect(formatCurrency(Number.NaN)).toBe('—');
  });

  it('still shows the number for an invalid currency code', () => {
    expect(formatCurrency(3, 'NOT-A-CURRENCY', 'en-US')).toBe('3.00 NOT-A-CURRENCY');
  });
});

describe('other formatters', () => {
  it('formats running hours', () => {
    expect(formatHours(480, 'en-US')).toBe('8 h');
    expect(formatHours(90, 'en-US')).toBe('1.5 h');
  });

  it('only repeats the date of a window when it ends on another day', () => {
    const sameDay = formatWindow('2026-11-06T09:00:00', '2026-11-06T17:00:00', 'en-US');
    expect(sameDay).toMatch(/^Nov 6, 2026, 9:00\sAM – 5:00\sPM$/);
    const twoDays = formatWindow('2026-11-06T09:00:00', '2026-11-07T17:00:00', 'en-US');
    expect(twoDays).toContain('Nov 7, 2026');
  });

  it('humanizes identifiers and builds file-name slugs', () => {
    expect(humanize('addSeats')).toBe('Add seats');
    expect(humanize('deallocated')).toBe('Deallocated');
    expect(slugify('AI Lab #3 – Café')).toBe('ai-lab-3-cafe');
    expect(slugify('***')).toBe('lab');
  });
});
