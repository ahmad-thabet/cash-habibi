import { addDays, addMonths, type DateStr } from './dates.js';

export type DetectedCadence = 'weekly' | 'monthly' | 'yearly';

export interface RecurringInput {
  payeeId: string;
  currency: string;
  /** Minor units. Only expenses (negative) are considered. */
  amount: bigint;
  date: DateStr;
}
export interface DetectedRecurring {
  payeeId: string;
  currency: string;
  /** Typical amount, positive minor units (the median). */
  amount: bigint;
  cadence: DetectedCadence;
  lastDate: DateStr;
  nextDate: DateStr;
  count: number;
  /** Cost over a year at this cadence, minor units. */
  yearlyCost: bigint;
  /**
   * Set when the latest charge is at least 5% above the median of the earlier charges in the
   * detected run: from = that earlier median, to = the latest charge. A flag, not proof.
   */
  priceRise: { from: bigint; to: bigint } | null;
}

const NOMINAL: Record<DetectedCadence, { days: number; tol: number; stale: number }> = {
  weekly: { days: 7, tol: 2, stale: 21 },
  monthly: { days: 30.5, tol: 5, stale: 60 },
  yearly: { days: 365, tol: 10, stale: 400 },
};
const PER_YEAR: Record<DetectedCadence, bigint> = { weekly: 52n, monthly: 12n, yearly: 1n };
/** Amounts within this share of the median still count as "similar". */
const AMOUNT_TOLERANCE_PCT = 15n;
export const MIN_OCCURRENCES = 3;

const dayNumber = (d: DateStr) => Math.floor(Date.parse(`${d}T00:00:00Z`) / 86400000);
const median = <T extends number | bigint>(xs: T[]): T => {
  const s = [...xs].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return s[Math.floor(s.length / 2)]!;
};

function cadenceFor(interval: number): DetectedCadence | null {
  for (const c of ['weekly', 'monthly', 'yearly'] as const)
    if (Math.abs(interval - NOMINAL[c].days) <= NOMINAL[c].tol) return c;
  return null;
}

/**
 * Find expenses that repeat on a regular interval: same payee and currency, similar amount, at
 * least three occurrences in a row at a steady weekly, monthly or yearly gap, and still going.
 * Pure and deterministic; `today` is passed in.
 */
export function detectRecurring(
  txs: readonly RecurringInput[],
  today: DateStr,
): DetectedRecurring[] {
  const groups = new Map<string, RecurringInput[]>();
  for (const t of txs) {
    if (t.amount >= 0n) continue;
    const k = `${t.payeeId}|${t.currency}`;
    groups.set(k, [...(groups.get(k) ?? []), t]);
  }
  const out: DetectedRecurring[] = [];
  for (const list of groups.values()) {
    if (list.length < MIN_OCCURRENCES) continue;
    const med = median(list.map((t) => -t.amount));
    const similar = list
      .filter((t) => {
        const a = -t.amount;
        const diff = a > med ? a - med : med - a;
        return diff * 100n <= med * AMOUNT_TOLERANCE_PCT;
      })
      .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    // One entry per day (a split or double charge on the same day is not a cadence).
    const days = [...new Set(similar.map((t) => t.date))];
    if (days.length < MIN_OCCURRENCES) continue;
    const gaps = days.slice(1).map((d, i) => dayNumber(d) - dayNumber(days[i]!));
    const cadence = cadenceFor(median(gaps));
    if (!cadence) continue;
    const { days: nominal, tol, stale } = NOMINAL[cadence];
    // Trailing run of steady gaps: the pattern must hold up to the latest charge.
    let run = 0;
    for (let i = gaps.length - 1; i >= 0 && Math.abs(gaps[i]! - nominal) <= tol; i--) run++;
    if (run + 1 < MIN_OCCURRENCES) continue;
    const lastDate = days[days.length - 1]!;
    if (dayNumber(today) - dayNumber(lastDate) > stale) continue;
    const runTxs = similar.slice(-(run + 1));
    const typical = median(runTxs.map((t) => -t.amount));
    const latest = -runTxs[runTxs.length - 1]!.amount;
    const earlierMedian = median(runTxs.slice(0, -1).map((t) => -t.amount));
    const priceRise = latest * 100n >= earlierMedian * 105n ? { from: earlierMedian, to: latest } : null;
    out.push({
      payeeId: similar[0]!.payeeId,
      currency: similar[0]!.currency,
      amount: typical,
      cadence,
      lastDate,
      nextDate:
        cadence === 'weekly'
          ? addDays(lastDate, 7)
          : addMonths(lastDate, cadence === 'monthly' ? 1 : 12),
      count: run + 1,
      yearlyCost: typical * PER_YEAR[cadence],
      priceRise,
    });
  }
  return out.sort((a, b) => (a.nextDate < b.nextDate ? -1 : a.nextDate > b.nextDate ? 1 : 0));
}
