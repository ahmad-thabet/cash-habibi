import { addDays, diffDays, type DateStr } from './dates.js';
import type { ForecastEvent } from './forecast.js';

/** A past, unscheduled, non-transfer transaction on one account. Signed minor units. */
export interface BaselineTx {
  date: DateStr;
  amount: bigint;
  categoryId: string | null;
}

/** Days a budgeted month counts for when its amount is spread per day. Stated on screen. */
export const BUDGET_MONTH_DAYS = 30n;
export const OUTLOOK_HORIZONS = [30, 90, 365] as const;
export type OutlookHorizon = (typeof OUTLOOK_HORIZONS)[number];

export interface Baseline {
  /** Average signed change per day from unscheduled activity, minor units (truncated toward zero). */
  dailyMean: bigint;
  /** Standard deviation of the daily net change, minor units (integer square root). */
  dailyStd: bigint;
  /** Days in the trailing window the figures come from. */
  windowDays: number;
  /** Categories whose expense average was replaced by their monthly budget. */
  budgetedCategories: string[];
}

export function isqrt(n: bigint): bigint {
  if (n < 0n) throw new RangeError('isqrt of a negative number');
  if (n < 2n) return n;
  let x = n;
  let y = (x + 1n) / 2n;
  while (y < x) {
    x = y;
    y = (x + n / x) / 2n;
  }
  return x;
}

/**
 * Typical daily change of one account from activity that is not scheduled (#394). The mean covers
 * the trailing window [windowEnd - windowDays + 1, windowEnd]. A category with a monthly budget
 * (already apportioned to this account, minor units, positive) replaces that category's expense
 * average with budget / 30 per day; the spread (std) always comes from the real daily totals.
 */
export function baseline(
  rows: readonly BaselineTx[],
  windowEnd: DateStr,
  windowDays: number,
  budgetMonthly: ReadonlyMap<string, bigint> = new Map(),
): Baseline {
  if (windowDays < 1) throw new RangeError('windowDays must be at least 1');
  const start = addDays(windowEnd, -(windowDays - 1));
  const perDay = new Array<bigint>(windowDays).fill(0n);
  let total = 0n;
  const budgeted = new Set<string>();
  for (const r of rows) {
    if (r.date < start || r.date > windowEnd) continue;
    perDay[diffDays(r.date, start)]! += r.amount;
    const isBudgeted = r.categoryId !== null && r.amount < 0n && budgetMonthly.has(r.categoryId);
    if (isBudgeted) {
      budgeted.add(r.categoryId!);
    } else total += r.amount;
  }
  const n = BigInt(windowDays);
  let dailyMean = total / n;
  for (const c of budgeted) dailyMean -= budgetMonthly.get(c)! / BUDGET_MONTH_DAYS;
  const all = perDay.reduce((a, b) => a + b, 0n);
  const mean = all / n;
  const variance = perDay.reduce((a, d) => a + (d - mean) * (d - mean), 0n) / n;
  return { dailyMean, dailyStd: isqrt(variance), windowDays, budgetedCategories: [...budgeted].sort() };
}

/** Weekly stand-in events for the baseline, so the projection stays readable. */
export function baselineEvents(
  b: Baseline,
  from: DateStr,
  to: DateStr,
  stepDays = 7,
): ForecastEvent[] {
  const out: ForecastEvent[] = [];
  const lump = b.dailyMean * BigInt(stepDays);
  if (lump === 0n) return out;
  for (let d = addDays(from, stepDays); d <= to; d = addDays(d, stepDays))
    out.push({ date: d, amount: lump });
  return out;
}

export interface BandPoint {
  date: DateStr;
  balance: bigint;
  low: bigint;
  high: bigint;
}

/**
 * Projected balance at each date of `grid` with an uncertainty band of one standard deviation of the
 * unscheduled spending, which grows with the square root of the days ahead (independent days).
 * It covers the typical variation of everyday spending only: scheduled payments are treated as exact
 * and one-off events are not modelled. It is a range for planning, not a guarantee.
 */
export function bandSeries(
  start: bigint,
  from: DateStr,
  events: readonly ForecastEvent[],
  grid: readonly DateStr[],
  dailyStd: bigint,
): BandPoint[] {
  const sorted = [...events].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  let i = 0;
  let bal = start;
  const out: BandPoint[] = [];
  for (const date of grid) {
    while (i < sorted.length && sorted[i]!.date <= date) bal += sorted[i++]!.amount;
    const k = BigInt(Math.max(0, diffDays(date, from)));
    const w = dailyStd * isqrt(k);
    out.push({ date, balance: bal, low: bal - w, high: bal + w });
  }
  return out;
}

/** Dates from + step, from + 2*step, ... up to and including `to`, plus `to` itself. */
export function weeklyGrid(from: DateStr, to: DateStr, step = 7): DateStr[] {
  const out: DateStr[] = [];
  for (let d = addDays(from, step); d <= to; d = addDays(d, step)) out.push(d);
  if (out[out.length - 1] !== to) out.push(to);
  return out;
}
