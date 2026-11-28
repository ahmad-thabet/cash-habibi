import { addMonths, type DateStr } from './dates.js';
import { occurrences, type RecurrenceRule } from './recurrence.js';

export interface ForecastRule {
  direction: 'expense' | 'income';
  /** Positive minor units. */
  amount: bigint;
  recurrence: RecurrenceRule;
}
/** An occurrence row that already exists for the rule. Only pending ones are still to come. */
export interface KnownOccurrence {
  dueDate: DateStr;
  status: string;
  expectedAmount: bigint;
}
export interface ForecastEvent {
  date: DateStr;
  /** Signed: income positive, expense negative. */
  amount: bigint;
}

const signed = (d: ForecastRule['direction'], a: bigint) => (d === 'income' ? a : -a);

/**
 * Future events of one rule in [from, to]. Occurrence rows that exist win over the rule (overridden
 * amounts count, paid and skipped ones are dropped), so nothing is counted twice with the balance
 * or with materialized rows. Rules past their endDate yield nothing (handled by `occurrences`).
 */
export function forecastEvents(
  rule: ForecastRule,
  known: readonly KnownOccurrence[],
  from: DateStr,
  to: DateStr,
  weekendDays?: readonly number[],
): ForecastEvent[] {
  const byDate = new Map(known.map((k) => [k.dueDate, k]));
  const dates = new Set(occurrences(rule.recurrence, from, to, weekendDays));
  for (const k of known)
    if (k.status === 'pending' && k.dueDate >= from && k.dueDate <= to) dates.add(k.dueDate);
  const out: ForecastEvent[] = [];
  for (const date of [...dates].sort()) {
    const k = byDate.get(date);
    if (k && k.status !== 'pending') continue;
    out.push({ date, amount: signed(rule.direction, k ? k.expectedAmount : rule.amount) });
  }
  return out;
}

export interface ForecastPoint {
  date: DateStr;
  /** Minor units after all events on that date. */
  balance: bigint;
}
export interface ForecastResult {
  points: ForecastPoint[];
  lowest: ForecastPoint;
  /** First date the balance is below zero, if any. */
  firstBelowZero: DateStr | null;
}

/** Running balance from `start` at `from`, one point per event date. */
export function projectBalance(
  start: bigint,
  from: DateStr,
  events: readonly ForecastEvent[],
): ForecastResult {
  const sorted = [...events].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const points: ForecastPoint[] = [];
  let bal = start;
  for (const e of sorted) {
    bal += e.amount;
    const last = points[points.length - 1];
    if (last && last.date === e.date) last.balance = bal;
    else points.push({ date: e.date, balance: bal });
  }
  let lowest: ForecastPoint = { date: from, balance: start };
  for (const p of points) if (p.balance < lowest.balance) lowest = p;
  const neg = points.find((p) => p.balance < 0n);
  return { points, lowest, firstBelowZero: start < 0n ? from : (neg?.date ?? null) };
}

export const forecastEnd = (from: DateStr, months: 3 | 6 | 12): DateStr => addMonths(from, months);
