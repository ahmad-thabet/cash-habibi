import {
  addDays,
  addMonths,
  daysInMonth,
  formatDate,
  parseDate,
  weekday,
  type DateStr,
} from './dates.js';

export type Frequency = 'once' | 'daily' | 'weekly' | 'monthly' | 'yearly';
export type WeekendAdjustment = 'none' | 'previous_business_day' | 'next_business_day';

export interface RecurrenceRule {
  frequency: Frequency;
  intervalCount?: number;
  /** 1..31, or -1 for the last day of the month. */
  byMonthDay?: number | null;
  /** 0 = Sunday .. 6 = Saturday */
  byWeekday?: number | null;
  /** 1..12, yearly rules */
  byMonth?: number | null;
  startDate: DateStr;
  endDate?: DateStr | null;
  maxOccurrences?: number | null;
  weekendAdjustment?: WeekendAdjustment;
}

export const DEFAULT_WEEKEND_DAYS: readonly number[] = [5, 6];

function monthDay(y: number, m: number, byMonthDay: number): DateStr {
  const dim = daysInMonth(y, m);
  const d = byMonthDay === -1 ? dim : Math.min(byMonthDay, dim);
  return formatDate(y, m, d);
}

/** Shift a date off weekend days. Throws if every weekday is a weekend (invalid setting). */
export function adjustForWeekend(
  date: DateStr,
  adjustment: WeekendAdjustment,
  weekendDays: readonly number[] = DEFAULT_WEEKEND_DAYS,
): DateStr {
  if (adjustment === 'none') return date;
  if (new Set(weekendDays).size >= 7) throw new Error('All days are weekend days');
  const step = adjustment === 'next_business_day' ? 1 : -1;
  let d = date;
  while (weekendDays.includes(weekday(d))) d = addDays(d, step);
  return d;
}

/**
 * Nominal (unadjusted) occurrence dates, in order, with no horizon cut. Lazy generator so
 * callers stop at their horizon. Monthly/yearly use the clamped day of month; the anchor day is
 * always taken from the rule, never from the previous (clamped) date, so Jan 31 -> Feb 28 -> Mar 31.
 */
function* nominal(rule: RecurrenceRule): Generator<DateStr> {
  const n = rule.intervalCount ?? 1;
  if (n < 1) throw new Error('intervalCount must be >= 1');
  const start = parseDate(rule.startDate);
  switch (rule.frequency) {
    case 'once':
      yield rule.startDate;
      return;
    case 'daily':
      for (let i = 0; ; i++) yield addDays(rule.startDate, i * n);
    case 'weekly': {
      let first = rule.startDate;
      if (rule.byWeekday != null) {
        const delta = (rule.byWeekday - weekday(first) + 7) % 7;
        first = addDays(first, delta);
      }
      for (let i = 0; ; i++) yield addDays(first, i * 7 * n);
    }
    case 'monthly': {
      const anchor = rule.byMonthDay ?? start.d;
      for (let i = 0; ; i++) {
        const base = addMonths(formatDate(start.y, start.m, 1), i * n);
        const p = parseDate(base);
        const d = monthDay(p.y, p.m, anchor);
        if (d >= rule.startDate) yield d;
        else if (i * n > 1200) return;
      }
    }
    case 'yearly': {
      const month = rule.byMonth ?? start.m;
      const anchor = rule.byMonthDay ?? start.d;
      for (let i = 0; ; i++) {
        const y = start.y + i * n;
        const d = monthDay(y, month, anchor);
        if (d >= rule.startDate) yield d;
        else if (i > 200) return;
      }
    }
  }
}

/**
 * Occurrence due dates in [from, to] (inclusive), after weekend adjustment, honoring endDate and
 * maxOccurrences (counted from the rule start, so regenerating a window is stable).
 */
export function occurrences(
  rule: RecurrenceRule,
  from: DateStr,
  to: DateStr,
  weekendDays: readonly number[] = DEFAULT_WEEKEND_DAYS,
): DateStr[] {
  const out: DateStr[] = [];
  let count = 0;
  let last: DateStr | undefined;
  for (const nom of nominal(rule)) {
    if (rule.endDate && nom > rule.endDate) break;
    if (rule.maxOccurrences != null && count >= rule.maxOccurrences) break;
    count++;
    if (nom > addDays(to, 7)) break; // adjustment moves at most a few days
    const due = adjustForWeekend(nom, rule.weekendAdjustment ?? 'none', weekendDays);
    // Weekend shifts can collide or reorder neighbours (daily rule, shift to Sunday): keep the
    // first and drop any date that is not strictly after the previous one (ADR-0005 note).
    if (last !== undefined && due <= last) continue;
    last = due;
    if (due >= from && due <= to) out.push(due);
    if (rule.frequency === 'once') break;
  }
  return out;
}

/** Default rolling horizon end: 12 months for monthly/yearly, 90 days for daily/weekly. */
export function horizonEnd(rule: Pick<RecurrenceRule, 'frequency'>, today: DateStr): DateStr {
  return rule.frequency === 'monthly' || rule.frequency === 'yearly'
    ? addMonths(today, 12)
    : addDays(today, 90);
}
