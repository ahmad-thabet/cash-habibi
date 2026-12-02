import { fromPlainDate, toPlainDate, type DateStr } from './dates.js';
import { divRoundHalfAwayFromZero } from './money.js';

/**
 * The comparison window for "compare to previous period" (#348). A window of whole calendar
 * months (first day to last day of a month) maps to the same number of whole months right
 * before it, so month ends, leap years and the year boundary stay aligned. Any other window maps
 * to the same number of days ending the day before it starts.
 */
export function previousRange(from: DateStr, to: DateStr): { from: DateStr; to: DateStr } {
  const a = toPlainDate(from);
  const b = toPlainDate(to);
  if (from > to) throw new Error('from is after to');
  if (a.day === 1 && b.day === b.daysInMonth) {
    const months = (b.year - a.year) * 12 + (b.month - a.month) + 1;
    const start = a.subtract({ months });
    return { from: fromPlainDate(start), to: fromPlainDate(a.subtract({ days: 1 })) };
  }
  const days = a.until(b, { largestUnit: 'days' }).days + 1;
  return {
    from: fromPlainDate(a.subtract({ days })),
    to: fromPlainDate(a.subtract({ days: 1 })),
  };
}

export interface ValueDelta {
  /** current minus previous, integer minor units. */
  change: string;
  /** Percent of the previous value to one decimal, or null when the previous value is zero. */
  pct: string | null;
}

/** Change from a previous to a current amount in one currency's minor units; never combines currencies. */
export function valueDelta(current: string, previous: string): ValueDelta {
  const cur = BigInt(current);
  const prev = BigInt(previous);
  const change = cur - prev;
  if (prev === 0n) return { change: change.toString(), pct: null };
  const p = divRoundHalfAwayFromZero(change * 1000n, prev < 0n ? -prev : prev);
  const neg = p < 0n;
  const abs = neg ? -p : p;
  return { change: change.toString(), pct: `${neg ? '-' : ''}${abs / 10n}.${abs % 10n}` };
}
