import { Temporal } from '@js-temporal/polyfill';

/**
 * Money dates are plain calendar dates ('YYYY-MM-DD'), modelled with Temporal.PlainDate so there
 * is no timezone or DST arithmetic (ADR-0003). Strings sort lexicographically in date order.
 */
export type DateStr = string;

const RE = /^\d{4}-\d{2}-\d{2}$/;

export function toPlainDate(s: DateStr): Temporal.PlainDate {
  if (!RE.test(s)) throw new Error(`Invalid date: ${s}`);
  try {
    return Temporal.PlainDate.from(s, { overflow: 'reject' });
  } catch {
    throw new Error(`Invalid date: ${s}`);
  }
}

export const fromPlainDate = (d: Temporal.PlainDate): DateStr => d.toString();

export function parseDate(s: DateStr): { y: number; m: number; d: number } {
  const d = toPlainDate(s);
  return { y: d.year, m: d.month, d: d.day };
}

export const isLeapYear = (y: number): boolean =>
  Temporal.PlainDate.from({ year: y, month: 1, day: 1 }).inLeapYear;

export function daysInMonth(y: number, m: number): number {
  return Temporal.PlainYearMonth.from({ year: y, month: m }).daysInMonth;
}

export function formatDate(y: number, m: number, d: number): DateStr {
  return fromPlainDate(
    Temporal.PlainDate.from({ year: y, month: m, day: d }, { overflow: 'reject' }),
  );
}

export const addDays = (s: DateStr, n: number): DateStr =>
  fromPlainDate(toPlainDate(s).add({ days: n }));
export const diffDays = (a: DateStr, b: DateStr): number =>
  toPlainDate(a).since(toPlainDate(b), { largestUnit: 'days' }).days;
/** 0 = Sunday .. 6 = Saturday */
export const weekday = (s: DateStr): number => toPlainDate(s).dayOfWeek % 7;

/** Add months, clamping the day to the target month's end (Temporal's default 'constrain'). */
export const addMonths = (s: DateStr, n: number): DateStr =>
  fromPlainDate(toPlainDate(s).add({ months: n }, { overflow: 'constrain' }));

/** "Today" in the user's IANA timezone (not the server's). */
export function todayIn(timeZone: string, now: Date = new Date()): DateStr {
  return Temporal.Instant.fromEpochMilliseconds(now.getTime())
    .toZonedDateTimeISO(timeZone)
    .toPlainDate()
    .toString();
}
