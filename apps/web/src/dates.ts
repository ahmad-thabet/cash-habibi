/**
 * "Today" follows the signed-in user's time zone (set from /me), not UTC: just after midnight in Amman the UTC date is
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
export const daysAgo = (n: number): string => ymd(Date.now() - n * 86400000);
