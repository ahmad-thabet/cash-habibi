import { addMonths, daysInMonth, parseDate, formatDate, type DateStr } from './dates.js';

/**
 * Loan amortization and debt payoff (#113). Integer minor units (bigint), one currency at a time.
 * Rates are annual, in basis points (550 = 5.50%). Monthly interest = balance * rate / 12, rounded half up to a
 * minor unit. The final payment absorbs the remainder, so the balance always ends at exactly zero.
 */
export const MAX_MONTHS = 1200;
const BP = 10_000n;

/**
 * Interest convention (#397), an explicit per-loan setting:
 * - monthly-12: interest each month is balance * rate / 12 (the classic level-payment convention).
 * - daily-365: simple daily interest, balance * rate * days / 365, charged when each payment is
 *   made, where days are the actual calendar days since the previous payment (or the start date).
 * Both round half up to a minor unit.
 */
export type InterestConvention = 'monthly-12' | 'daily-365';
export const DEFAULT_CONVENTION: InterestConvention = 'monthly-12';

/** balance * annualRateBp / (12 * 10000), rounded half up. Balance must not be negative. */
export const monthlyInterest = (balance: bigint, annualRateBp: number): bigint => {
  const den = 12n * BP;
  return (balance * BigInt(annualRateBp) * 2n + den) / (2n * den);
};

/** balance * annualRateBp * days / (365 * 10000), rounded half up. */
export const dailyInterest = (balance: bigint, annualRateBp: number, days: number): bigint => {
  const den = 365n * BP;
  return (balance * BigInt(annualRateBp) * BigInt(days) * 2n + den) / (2n * den);
};

const dayNumber = (d: DateStr) => Math.floor(Date.parse(`${d}T00:00:00Z`) / 86400000);

/** Level monthly payment for a term, rounded up to a minor unit. Zero rate divides evenly (rounded up). */
export function paymentForTerm(
  principal: bigint,
  annualRateBp: number,
  termMonths: number,
): bigint {
  if (principal <= 0n) throw new Error('Principal must be positive');
  if (!Number.isInteger(termMonths) || termMonths < 1 || termMonths > MAX_MONTHS)
    throw new Error('Term must be 1 to 1200 months');
  if (annualRateBp === 0) return (principal + BigInt(termMonths) - 1n) / BigInt(termMonths);
  const r = annualRateBp / 10_000 / 12;
  // Float is fine here (float-ok, A5/#384): the result is rounded to a minor unit and the last payment absorbs any difference.
  const p = (Number(principal) * r) / (1 - Math.pow(1 + r, -termMonths));
  return BigInt(Math.ceil(p - 1e-9));
}

/**
 * Level payment that pays off `principal` in `term` months under the daily-365 convention,
 * found by bisection (no closed form when month lengths vary). Deterministic.
 */
function solvePayment(
  principal: bigint,
  rate: number,
  term: number,
  i: ScheduleInput,
  day: number,
): bigint {
  let lo = principal / BigInt(term);
  let hi = principal;
  const endsInTerm = (pay: bigint) => {
    let bal = principal;
    let prev = i.startDate;
    for (let n = 1; n <= term && bal > 0n; n++) {
      const date = paymentDate(i.startDate, day, n);
      const interest = dailyInterest(bal, rate, dayNumber(date) - dayNumber(prev));
      prev = date;
      bal = bal + interest - pay < 0n ? 0n : bal + interest - pay;
    }
    return bal === 0n;
  };
  while (hi - lo > 1n) {
    const mid = (lo + hi) / 2n;
    if (endsInTerm(mid)) hi = mid;
    else lo = mid;
  }
  return hi;
}

/** Payment date for month n (1 = first): the payment day, clamped to short months. */
export function paymentDate(start: DateStr, paymentDay: number, n: number): DateStr {
  const { y, m } = parseDate(addMonths(start.slice(0, 8) + '01', n));
  return formatDate(y, m, Math.min(paymentDay, daysInMonth(y, m)));
}

export interface ScheduleRow {
  n: number;
  date: DateStr;
  payment: bigint;
  interest: bigint;
  principal: bigint;
  balance: bigint;
}
export interface ScheduleInput {
  principal: bigint;
  annualRateBp: number;
  /** Regular monthly payment, positive minor units. */
  payment: bigint;
  /** Date the loan starts: the first payment falls in the next month. */
  startDate: DateStr;
  paymentDay?: number;
  /** What-if: added to every regular payment. */
  extraMonthly?: bigint;
  /** What-if: one extra payment in month 1. */
  oneTime?: bigint;
  /** Interest convention; defaults to monthly-12. */
  convention?: InterestConvention;
}
export interface Schedule {
  rows: ScheduleRow[];
  months: number;
  totalInterest: bigint;
  totalPaid: bigint;
  /** The payment does not cover the first month of interest: the balance never falls. */
  neverPaysOff: boolean;
}

export function amortize(i: ScheduleInput): Schedule {
  if (i.principal <= 0n) throw new Error('Principal must be positive');
  if (i.payment <= 0n) throw new Error('Payment must be positive');
  if (i.annualRateBp < 0 || !Number.isInteger(i.annualRateBp)) throw new Error('Invalid rate');
  const extra = i.extraMonthly ?? 0n;
  const day = i.paymentDay ?? parseDate(i.startDate).d;
  const convention = i.convention ?? DEFAULT_CONVENTION;
  // Interest for the month ending on `date`, measured from `prevDate` (start date for month 1).
  const interestFor = (bal: bigint, rate: number, date: DateStr, prevDate: DateStr) =>
    convention === 'daily-365'
      ? dailyInterest(bal, rate, dayNumber(date) - dayNumber(prevDate))
      : monthlyInterest(bal, rate);
  const regular = i.payment + extra;
  const firstDate = paymentDate(i.startDate, day, 1);
  if (regular <= interestFor(i.principal, i.annualRateBp, firstDate, i.startDate))
    return { rows: [], months: 0, totalInterest: 0n, totalPaid: 0n, neverPaysOff: true };
  const rows: ScheduleRow[] = [];
  let bal = i.principal;
  let prevDate = i.startDate;
  let totalInterest = 0n;
  let totalPaid = 0n;
  for (let n = 1; n <= MAX_MONTHS && bal > 0n; n++) {
    const date = paymentDate(i.startDate, day, n);
    const interest = interestFor(bal, i.annualRateBp, date, prevDate);
    prevDate = date;
    const due = bal + interest;
    let pay = regular + (n === 1 ? (i.oneTime ?? 0n) : 0n);
    if (pay > due) pay = due; // the final payment absorbs the remainder
    bal = due - pay;
    totalInterest += interest;
    totalPaid += pay;
    rows.push({
      n,
      date,
      payment: pay,
      interest,
      principal: pay - interest,
      balance: bal,
    });
  }
  return {
    rows,
    months: rows.length,
    totalInterest,
    totalPaid,
    neverPaysOff: bal > 0n,
  };
}

export interface WhatIf {
  monthsSaved: number;
  interestSaved: bigint;
  base: Schedule;
  withExtra: Schedule;
}
/** Compares the plain schedule with one that adds an extra monthly and/or one-time payment. */
export function whatIf(i: ScheduleInput, extraMonthly: bigint, oneTime: bigint): WhatIf {
  if (extraMonthly < 0n || oneTime < 0n) throw new Error('Extra payments cannot be negative');
  const base = amortize({ ...i, extraMonthly: 0n, oneTime: 0n });
  const withExtra = amortize({ ...i, extraMonthly, oneTime });
  const ok = !base.neverPaysOff && !withExtra.neverPaysOff;
  return {
    monthsSaved: ok ? base.months - withExtra.months : 0,
    interestSaved: ok ? base.totalInterest - withExtra.totalInterest : 0n,
    base,
    withExtra,
  };
}

export interface Comparison {
  scheduledPaid: bigint;
  actualPaid: bigint;
  /** actual minus scheduled: positive is ahead, negative is behind. */
  difference: bigint;
  status: 'ahead' | 'behind' | 'on_track';
}
/** Scheduled payments due up to and including asOf, against what was actually paid. */
export function compareToActual(
  rows: ScheduleRow[],
  actualPaid: bigint,
  asOf: DateStr,
): Comparison {
  const scheduledPaid = rows.filter((r) => r.date <= asOf).reduce((s, r) => s + r.payment, 0n);
  const difference = actualPaid - scheduledPaid;
  return {
    scheduledPaid,
    actualPaid,
    difference,
    status: difference > 0n ? 'ahead' : difference < 0n ? 'behind' : 'on_track',
  };
}

export type Strategy = 'snowball' | 'avalanche' | 'custom';
export interface Debt {
  id: string;
  /** Amount owed now, positive minor units. */
  balance: bigint;
  annualRateBp: number;
  /** Minimum monthly payment, positive minor units. */
  minPayment: bigint;
  /** Interest convention; defaults to monthly-12. */
  convention?: InterestConvention;
}
export interface PayoffInput {
  debts: Debt[];
  /** Total paid per month across all debts. Must cover every minimum. */
  monthly: bigint;
  strategy: Strategy;
  /** Debt ids in priority order, for strategy custom. */
  order?: string[];
  startDate: DateStr;
}
export interface PayoffResult {
  /** Month (1-based) each debt reaches zero, with its date. Null when not paid off within 100 years. */
  payoff: { id: string; month: number | null; date: DateStr | null; interest: bigint }[];
  months: number | null;
  totalInterest: bigint;
  /** monthly is below the sum of the minimums, so the plan is not valid. */
  insufficient: boolean;
  neverPaysOff: boolean;
}

export function payoffPlan(p: PayoffInput): PayoffResult {
  if (p.debts.length === 0) throw new Error('Add at least one debt');
  for (const d of p.debts) {
    if (d.balance <= 0n || d.minPayment <= 0n || d.annualRateBp < 0)
      throw new Error('Each debt needs a positive balance and minimum payment');
  }
  const mins = p.debts.reduce((s, d) => s + d.minPayment, 0n);
  const blank = (insufficient: boolean): PayoffResult => ({
    payoff: p.debts.map((d) => ({ id: d.id, month: null, date: null, interest: 0n })),
    months: null,
    totalInterest: 0n,
    insufficient,
    neverPaysOff: false,
  });
  if (p.monthly < mins) return blank(true);
  let order: Debt[];
  if (p.strategy === 'custom') {
    const ids = p.order ?? [];
    const known = new Set(p.debts.map((d) => d.id));
    if (
      ids.length !== known.size ||
      ids.some((x) => !known.has(x)) ||
      new Set(ids).size !== ids.length
    )
      throw new Error('A custom order must list every debt once');
    order = ids.map((id) => p.debts.find((d) => d.id === id) as Debt);
  } else if (p.strategy === 'snowball') {
    order = [...p.debts].sort((a, b) =>
      a.balance < b.balance ? -1 : a.balance > b.balance ? 1 : 0,
    );
  } else {
    order = [...p.debts].sort(
      (a, b) =>
        b.annualRateBp - a.annualRateBp ||
        (a.balance < b.balance ? -1 : a.balance > b.balance ? 1 : 0),
    );
  }
  const bal = new Map(p.debts.map((d) => [d.id, d.balance]));
  const interestBy = new Map(p.debts.map((d) => [d.id, 0n]));
  const done = new Map<string, number>();
  const limit = MAX_MONTHS * 1;
  let month = 0;
  while (done.size < p.debts.length && month < limit) {
    month++;
    let pool = p.monthly;
    // Calendar days in this plan month, for debts on the daily-365 convention.
    const mStart = addMonths(p.startDate, month - 1);
    const days = dayNumber(addMonths(p.startDate, month)) - dayNumber(mStart);
    for (const d of order) {
      const b = bal.get(d.id) as bigint;
      if (b === 0n) continue;
      const i =
        (d.convention ?? DEFAULT_CONVENTION) === 'daily-365'
          ? dailyInterest(b, d.annualRateBp, days)
          : monthlyInterest(b, d.annualRateBp);
      interestBy.set(d.id, (interestBy.get(d.id) as bigint) + i);
      bal.set(d.id, b + i);
    }
    // Minimums first, then everything left goes to the first debt in priority order, then the next.
    for (const d of order) {
      const b = bal.get(d.id) as bigint;
      if (b === 0n) continue;
      const pay = d.minPayment < b ? d.minPayment : b;
      bal.set(d.id, b - pay);
      pool -= pay;
    }
    for (const d of order) {
      const b = bal.get(d.id) as bigint;
      if (b === 0n || pool === 0n) continue;
      const pay = pool < b ? pool : b;
      bal.set(d.id, b - pay);
      pool -= pay;
    }
    for (const d of order)
      if ((bal.get(d.id) as bigint) === 0n && !done.has(d.id)) done.set(d.id, month);
  }
  const all = done.size === p.debts.length;
  return {
    payoff: p.debts.map((d) => {
      const m = done.get(d.id) ?? null;
      return {
        id: d.id,
        month: m,
        date: m === null ? null : addMonths(p.startDate, m),
        interest: interestBy.get(d.id) as bigint,
      };
    }),
    months: all ? month : null,
    totalInterest: [...interestBy.values()].reduce((s, v) => s + v, 0n),
    insufficient: false,
    neverPaysOff: !all,
  };
}

// ---- Variable-rate loans (#122) ---------------------------------------------

export interface RateChange {
  /** The change applies to every payment dated on or after this day. */
  effective: DateStr;
  annualRateBp: number;
}
export type RateChangeMode = 'keep_payment' | 'keep_term';
export interface VariableInput extends ScheduleInput {
  changes: RateChange[];
  /**
   * keep_payment: the payment stays, the term moves.
   * keep_term: the payment is recomputed (rounded up) so the loan still ends on the original term,
   * which is the term the initial rate and payment give.
   */
  mode: RateChangeMode;
}
export interface VariableSchedule extends Schedule {
  /** Rate in force for each row, in basis points. */
  rates: number[];
}

/** Amortizes a loan whose rate changes on given dates. Interest each month uses the rate in force on the payment date. */
export function amortizeVariable(i: VariableInput): VariableSchedule {
  if (i.principal <= 0n) throw new Error('Principal must be positive');
  if (i.payment <= 0n) throw new Error('Payment must be positive');
  for (const c of [{ annualRateBp: i.annualRateBp }, ...i.changes])
    if (c.annualRateBp < 0 || !Number.isInteger(c.annualRateBp)) throw new Error('Invalid rate');
  const changes = [...i.changes].sort((a, b) =>
    a.effective < b.effective ? -1 : a.effective > b.effective ? 1 : 0,
  );
  const day = i.paymentDay ?? parseDate(i.startDate).d;
  const extra = i.extraMonthly ?? 0n;
  const convention = i.convention ?? DEFAULT_CONVENTION;
  const baseTerm = amortize({ ...i, extraMonthly: 0n, oneTime: 0n }).months;
  const rows: ScheduleRow[] = [];
  const rates: number[] = [];
  let bal = i.principal;
  let regular = i.payment;
  let rate = i.annualRateBp;
  let prevDate = i.startDate;
  let totalInterest = 0n;
  let totalPaid = 0n;
  for (let n = 1; n <= MAX_MONTHS && bal > 0n; n++) {
    const date = paymentDate(i.startDate, day, n);
    let next = i.annualRateBp;
    for (const c of changes) if (c.effective <= date) next = c.annualRateBp;
    if (next !== rate) {
      rate = next;
      if (i.mode === 'keep_term' && baseTerm > 0 && baseTerm - (n - 1) >= 1)
        regular =
          convention === 'daily-365'
            ? solvePayment(bal, rate, baseTerm - (n - 1), i, day)
            : paymentForTerm(bal, rate, baseTerm - (n - 1));
    }
    const interest =
      convention === 'daily-365'
        ? dailyInterest(bal, rate, dayNumber(date) - dayNumber(prevDate))
        : monthlyInterest(bal, rate);
    prevDate = date;
    const due = bal + interest;
    let pay = regular + extra + (n === 1 ? (i.oneTime ?? 0n) : 0n);
    if (pay > due) pay = due;
    if (pay <= interest && n > 1 && pay < due) {
      // Payment no longer covers interest: stop instead of growing forever.
      return { rows, rates, months: rows.length, totalInterest, totalPaid, neverPaysOff: true };
    }
    bal = due - pay;
    totalInterest += interest;
    totalPaid += pay;
    rows.push({ n, date, payment: pay, interest, principal: pay - interest, balance: bal });
    rates.push(rate);
  }
  return { rows, rates, months: rows.length, totalInterest, totalPaid, neverPaysOff: bal > 0n };
}

export interface Sensitivity {
  base: VariableSchedule;
  shocked: VariableSchedule;
  extraInterest: bigint;
  monthsDifference: number;
}
/** "If the rate rose by X basis points from a date": every rate from that date on is raised by deltaBp. */
export function rateSensitivity(i: VariableInput, from: DateStr, deltaBp: number): Sensitivity {
  if (!Number.isInteger(deltaBp)) throw new Error('Invalid rate change');
  const bump = (r: number) => Math.max(0, r + deltaBp);
  const base = amortizeVariable(i);
  const atFrom =
    [...i.changes].filter((c) => c.effective <= from).pop()?.annualRateBp ?? i.annualRateBp;
  const shocked = amortizeVariable({
    ...i,
    changes: [
      ...i.changes.filter((c) => c.effective < from),
      { effective: from, annualRateBp: bump(atFrom) },
      ...i.changes
        .filter((c) => c.effective > from)
        .map((c) => ({ ...c, annualRateBp: bump(c.annualRateBp) })),
    ],
  });
  return {
    base,
    shocked,
    extraInterest: shocked.totalInterest - base.totalInterest,
    monthsDifference: shocked.months - base.months,
  };
}
