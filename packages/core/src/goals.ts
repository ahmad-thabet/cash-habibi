import { addMonths, diffDays, type DateStr } from './dates.js';

export interface GoalInput {
  /** Target, positive minor units in the goal currency. */
  target: bigint;
  /** Combined linked balance now, minor units in the goal currency. */
  current: bigint;
  /** Average net change per month over the trailing 3 months, or null when unknown. */
  monthlyTrend: bigint | null;
  targetDate: DateStr | null;
  today: DateStr;
}
export interface GoalProgress {
  /** Whole percent, 0 to 100 (rounded down, so 100 only when reached). */
  percent: number;
  reached: boolean;
  /** Minor units still to save, never negative. */
  remaining: bigint;
  /** Date the trend reaches the target. Null when reached, flat, negative, unknown or over 100 years away. */
  projectedDate: DateStr | null;
  /** True when there is no usable positive trend (show "No progress trend yet"). */
  noTrend: boolean;
  /** Per month needed to hit the target date, rounded up. Null with no date, once reached, or when the date has passed. */
  neededPerMonth: bigint | null;
  /** The target date has passed and the goal is not reached. */
  overdue: boolean;
}

const MAX_MONTHS = 1200n;
const ceilDiv = (a: bigint, b: bigint) => (a + b - 1n) / b;

/** Average monthly change from a balance 3 months ago to now. Null when there was no earlier balance. */
export const trailingMonthlyTrend = (now: bigint, threeMonthsAgo: bigint | null): bigint | null =>
  threeMonthsAgo === null ? null : (now - threeMonthsAgo) / 3n;

export function goalProgress(g: GoalInput): GoalProgress {
  if (g.target <= 0n) throw new Error('Goal target must be positive');
  const reached = g.current >= g.target;
  const remaining = reached ? 0n : g.target - g.current;
  const raw = g.current <= 0n ? 0n : (g.current * 100n) / g.target;
  const percent = reached ? 100 : Number(raw > 99n ? 99n : raw); // float-ok: 0-100 percent after integer BigInt division
  const trendOk = g.monthlyTrend !== null && g.monthlyTrend > 0n;
  let projectedDate: DateStr | null = null;
  if (!reached && trendOk) {
    const months = ceilDiv(remaining, g.monthlyTrend as bigint);
    if (months <= MAX_MONTHS) projectedDate = addMonths(g.today, Number(months)); // float-ok: month count bounded by MAX_MONTHS
  }
  let neededPerMonth: bigint | null = null;
  let overdue = false;
  if (!reached && g.targetDate) {
    const days = diffDays(g.targetDate, g.today);
    if (days <= 0) overdue = true;
    else {
      // 30.4375 days per month, at least one month.
      const months = ceilDiv(BigInt(days) * 10000n, 304375n);
      neededPerMonth = ceilDiv(remaining, months < 1n ? 1n : months);
    }
  }
  return {
    percent,
    reached,
    remaining,
    projectedDate,
    noTrend: !reached && projectedDate === null,
    neededPerMonth,
    overdue,
  };
}
