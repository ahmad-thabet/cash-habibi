import { addDays, addMonths, type DateStr } from './dates.js';
import { divRoundHalfAwayFromZero } from './money.js';

/** First day of the month containing `d`. */
export const monthStart = (d: DateStr): DateStr => `${d.slice(0, 7)}-01`;
/** Last day of the month containing `d`. */
export const monthEnd = (d: DateStr): DateStr => addDays(addMonths(monthStart(d), 1), -1);

/** First-of-month dates for every calendar month that overlaps [from, to]. */
export function monthsInRange(from: DateStr, to: DateStr): DateStr[] {
  if (from > to) return [];
  const out: DateStr[] = [];
  for (let m = monthStart(from); m <= to; m = addMonths(m, 1)) out.push(m);
  return out;
}

/** Evenly spaced chart dates: the last day of each month in range, with `to` as the final point (and `from` as the first). */
export function seriesDates(
  from: DateStr,
  to: DateStr,
  interval: 'day' | 'week' | 'month',
): DateStr[] {
  if (from > to) return [];
  const out = new Set<DateStr>([from]);
  if (interval === 'month') {
    for (const m of monthsInRange(from, to)) {
      const e = monthEnd(m);
      if (e > from && e < to) out.add(e);
    }
  } else {
    const step = interval === 'day' ? 1 : 7;
    for (let d = addDays(from, step); d < to; d = addDays(d, step)) out.add(d);
  }
  out.add(to);
  return [...out].sort();
}

export interface CategoryNode {
  id: string;
  parentId: string | null;
}

/** The category and every descendant (a budget on a parent includes its children). */
export function descendantsOf(categories: readonly CategoryNode[], id: string): Set<string> {
  const kids = new Map<string, string[]>();
  for (const c of categories)
    if (c.parentId) (kids.get(c.parentId) ?? kids.set(c.parentId, []).get(c.parentId)!).push(c.id);
  const out = new Set<string>([id]);
  const stack = [id];
  while (stack.length)
    for (const k of kids.get(stack.pop()!) ?? [])
      if (!out.has(k)) {
        out.add(k);
        stack.push(k);
      }
  return out;
}

/** Roll each category's own total into all of its ancestors. Categories not in the tree keep their own total. */
export function rollUp(
  categories: readonly CategoryNode[],
  own: ReadonlyMap<string, bigint>,
): Map<string, bigint> {
  const parent = new Map(categories.map((c) => [c.id, c.parentId]));
  const total = new Map<string, bigint>();
  for (const [id, v] of own) {
    const seen = new Set<string>();
    for (let c: string | null | undefined = id; c && !seen.has(c); c = parent.get(c)) {
      seen.add(c);
      total.set(c, (total.get(c) ?? 0n) + v);
    }
  }
  return total;
}

export interface BudgetMonth {
  month: DateStr;
  amount: bigint;
  carryIn: bigint;
  available: bigint;
  spent: bigint;
  remaining: bigint;
}

/**
 * Month by month budget status. With rollover, unspent money carries into the next month
 * (available - spent when positive); overspending never carries a debt forward (ADR-0017).
 */
export function budgetStatus(
  amount: bigint,
  months: readonly { month: DateStr; spent: bigint }[],
  rollover: boolean,
): BudgetMonth[] {
  let carry = 0n;
  return months.map(({ month, spent }) => {
    const carryIn = rollover ? carry : 0n;
    const available = amount + carryIn;
    const remaining = available - spent;
    carry = remaining > 0n ? remaining : 0n;
    return { month, amount, carryIn, available, spent, remaining };
  });
}

/**
 * Budget alert thresholds (#96) reached by a month: every percent `t` where spent >= available * t / 100,
 * compared in integers (no float rounding). Returns them ascending. A budget with nothing available
 * (available <= 0) reaches none, since a percentage of nothing is undefined.
 */
export function thresholdsReached(
  available: bigint,
  spent: bigint,
  thresholds: readonly number[],
): number[] {
  if (available <= 0n || spent <= 0n) return [];
  return [...new Set(thresholds)]
    .filter((t) => Number.isInteger(t) && t > 0 && spent * 100n >= available * BigInt(t))
    .sort((a, b) => a - b);
}

/** Change over a series period, in integer minor units; pct is one decimal of the first value. */
export interface PeriodChange {
  /** First and last point that have a value (points missing a rate are skipped). */
  first: string;
  last: string;
  /** last - first, minor units. */
  change: string;
  /** change as a percent of first, one decimal; null when first is zero. */
  pct: string | null;
}

/**
 * Period change for a report series (#343). Values are minor-unit strings; nulls (e.g. dates
 * missing a rate) are skipped, never treated as zero. Null when fewer than two points have values.
 */
export function periodChange(values: (string | null)[]): PeriodChange | null {
  const vals = values.filter((v): v is string => v !== null);
  if (vals.length < 2) return null;
  const first = BigInt(vals[0]!);
  const last = BigInt(vals[vals.length - 1]!);
  const change = last - first;
  const pct =
    first === 0n ? null : (() => {
      const p = divRoundHalfAwayFromZero(change * 1000n, first);
      const whole = p / 10n;
      const frac = p % 10n;
      return `${whole}.${frac < 0n ? -frac : frac}`;
    })();
  return { first: vals[0]!, last: vals[vals.length - 1]!, change: change.toString(), pct };
}
