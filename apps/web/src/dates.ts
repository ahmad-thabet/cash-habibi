import { addDays } from '@cash-habibi/core';

/** * "Today" follows the signed-in user's time zone (set from /me), not UTC: just after midnight in Amman the UTC date is
 * still yesterday, which put new transactions before an account opened the same day (#385).
 */
let zone: string | undefined;

/** Set the user's IANA time zone. An unknown zone falls back to the browser's. */
export function setUserTimezone(tz: string | undefined): void {
  try {
    if (tz) new Intl.DateTimeFormat('en-CA', { timeZone: tz });
    zone = tz;
  } catch {
    zone = undefined;
  }
}

const ymd = (ms: number): string =>
  new Date(ms).toLocaleDateString('en-CA', zone ? { timeZone: zone } : {});

/** Today as a YYYY-MM-DD date-input value. */
export const today = (): string => ymd(Date.now());

/** N days before today as a YYYY-MM-DD date-input value. */
export const daysAgo = (n: number): string => addDays(today(), -n);

/** Display format for dates (#392): the user's choice from Settings, ISO by default. */
export type DateFmt = 'ymd' | 'dmy' | 'mdy';

/**
 * Formats a YYYY-MM-DD date for display. Pure string work on the date value, never through Date:
 * a posted date is a calendar day, not an instant, so time zones must not shift it.
 */
export function formatDate(iso: string, fmt: DateFmt = 'ymd'): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!m) return iso;
  const [, y, mo, d] = m;
  if (fmt === 'dmy') return `${d}/${mo}/${y}`;
  if (fmt === 'mdy') return `${mo}/${d}/${y}`;
  return `${y}-${mo}-${d}`;
}
