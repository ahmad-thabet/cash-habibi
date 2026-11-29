import { describe, expect, it } from 'vitest';
import {
  amortize,
  compareToActual,
  monthlyInterest,
  paymentDate,
  paymentForTerm,
  payoffPlan,
  whatIf,
} from './loans.js';

// Fake loans with hand-checked numbers. 10,000.00 at 12% APR is 1% a month.
const L = { principal: 1_000_000n, annualRateBp: 1200, startDate: '2026-01-15' };

describe('loans (#113)', () => {
  it('rounds monthly interest half up', () => {
    expect(monthlyInterest(1_000_000n, 1200)).toBe(10_000n); // 100.00
    expect(monthlyInterest(1050n, 1200)).toBe(11n); // 10.50 rounds up
    expect(monthlyInterest(1049n, 1200)).toBe(10n);
    expect(monthlyInterest(5n, 0)).toBe(0n);
  });
  it('computes the 12-month payment and a schedule that ends at exactly zero', () => {
    const pay = paymentForTerm(L.principal, 1200, 12);
    expect(pay).toBe(88_849n); // 888.4879 rounded up
    const s = amortize({ ...L, payment: pay });
    expect(s.rows[0]).toMatchObject({ interest: 10_000n, principal: 78_849n, balance: 921_151n });
    expect(s.months).toBe(12);
    expect(s.rows.at(-1)?.balance).toBe(0n);
    expect(s.rows.reduce((a, r) => a + r.principal, 0n)).toBe(L.principal);
    expect(s.totalPaid - s.totalInterest).toBe(L.principal);
    // The final payment is the regular one within a few cents.
    expect((s.rows.at(-1)?.payment ?? 0n) - pay).toBeLessThanOrEqual(12n);
  });
  it('handles zero-interest loans', () => {
    const pay = paymentForTerm(120_000n, 0, 12);
    expect(pay).toBe(10_000n);
    const s = amortize({
      principal: 120_000n,
      annualRateBp: 0,
      payment: pay,
      startDate: '2026-01-31',
    });
    expect(s.totalInterest).toBe(0n);
    expect(s.months).toBe(12);
  });
  it('flags a payment below the monthly interest as never paying off', () => {
    const s = amortize({ ...L, payment: 10_000n }); // exactly the interest
    expect(s.neverPaysOff).toBe(true);
    expect(s.rows).toEqual([]);
  });
  it('clamps the payment day to short months', () => {
    expect(paymentDate('2026-01-31', 31, 1)).toBe('2026-02-28');
    expect(paymentDate('2026-01-31', 31, 2)).toBe('2026-03-31');
    expect(paymentDate('2026-01-15', 15, 12)).toBe('2027-01-15');
  });
  it('shows months and interest saved by extra payments', () => {
    const w = whatIf({ ...L, payment: 88_849n }, 20_000n, 0n);
    expect(w.monthsSaved).toBeGreaterThan(0);
    expect(w.interestSaved).toBeGreaterThan(0n);
    expect(w.withExtra.rows.at(-1)?.balance).toBe(0n);
    const one = whatIf({ ...L, payment: 88_849n }, 0n, 200_000n);
    expect(one.interestSaved).toBeGreaterThan(0n);
    expect(() => whatIf({ ...L, payment: 88_849n }, -1n, 0n)).toThrow();
  });
  it('compares with actual payments', () => {
    const s = amortize({ ...L, payment: 88_849n });
    // The first payment is 2026-02-15, so by 2026-03-15 two payments are due.
    const c = compareToActual(s.rows, 88_849n, '2026-03-15');
    expect(c).toMatchObject({
      scheduledPaid: 2n * 88_849n,
      status: 'behind',
      difference: -88_849n,
    });
    expect(compareToActual(s.rows, 3n * 88_849n, '2026-03-15').status).toBe('ahead');
    expect(compareToActual(s.rows, 2n * 88_849n, '2026-03-15').status).toBe('on_track');
  });
  it('rejects invalid input', () => {
    expect(() => amortize({ ...L, principal: 0n, payment: 1n })).toThrow();
    expect(() => amortize({ ...L, payment: 0n })).toThrow();
    expect(() => paymentForTerm(1000n, 100, 0)).toThrow();
  });
});

describe('payoff planner (#113)', () => {
  const a = { id: 'a', balance: 100_000n, annualRateBp: 0, minPayment: 5_000n };
  const b = { id: 'b', balance: 200_000n, annualRateBp: 0, minPayment: 5_000n };
  it('rolls freed-up payments into the next debt (zero interest, hand counted)', () => {
    const r = payoffPlan({
      debts: [a, b],
      monthly: 20_000n,
      strategy: 'snowball',
      startDate: '2026-01-01',
    });
    // 300,000 total at 200.00 a month: 15 months. A gets 150.00 a month: 1000/150 rounds up to 7 months.
    expect(r.months).toBe(15);
    expect(r.payoff.find((x) => x.id === 'a')?.month).toBe(7);
    expect(r.totalInterest).toBe(0n);
  });
  it('avalanche costs no more interest than snowball when the big debt has the high rate', () => {
    const c = { id: 'c', balance: 50_000n, annualRateBp: 500, minPayment: 2_500n };
    const d = { id: 'd', balance: 300_000n, annualRateBp: 2400, minPayment: 6_000n };
    const base = { debts: [c, d], monthly: 30_000n, startDate: '2026-01-01' };
    const sn = payoffPlan({ ...base, strategy: 'snowball' });
    const av = payoffPlan({ ...base, strategy: 'avalanche' });
    expect(av.totalInterest).toBeLessThan(sn.totalInterest);
    const cu = payoffPlan({ ...base, strategy: 'custom', order: ['d', 'c'] });
    expect(cu.totalInterest).toBe(av.totalInterest);
  });
  it('rejects a monthly amount below the minimums and bad custom orders', () => {
    expect(
      payoffPlan({ debts: [a, b], monthly: 9_999n, strategy: 'avalanche', startDate: '2026-01-01' })
        .insufficient,
    ).toBe(true);
    expect(() =>
      payoffPlan({
        debts: [a, b],
        monthly: 20_000n,
        strategy: 'custom',
        order: ['a'],
        startDate: '2026-01-01',
      }),
    ).toThrow();
  });
  it('reports a plan that cannot finish', () => {
    const big = { id: 'x', balance: 100_000_000n, annualRateBp: 2400, minPayment: 100n };
    const r = payoffPlan({
      debts: [big],
      monthly: 100n,
      strategy: 'avalanche',
      startDate: '2026-01-01',
    });
    expect(r.neverPaysOff).toBe(true);
    expect(r.months).toBeNull();
  });
});

import { amortizeVariable, rateSensitivity } from './loans.js';

describe('variable-rate loans (#122), hand-checked fake loan', () => {
  const loan = {
    principal: 120000n,
    annualRateBp: 1200,
    payment: 40000n,
    startDate: '2026-01-15',
    changes: [],
    mode: 'keep_payment' as const,
  };
  it('matches the fixed schedule with no changes', () => {
    const v = amortizeVariable(loan);
    expect(v.rows.map((r) => r.interest)).toEqual([1200n, 812n, 420n, 24n]);
    expect(v.totalInterest).toBe(2456n);
    expect(v.rows.at(-1)!.balance).toBe(0n);
  });
  it('keep_payment: a rate rise changes interest from the effective date', () => {
    const v = amortizeVariable({
      ...loan,
      changes: [{ effective: '2026-03-01', annualRateBp: 2400 }],
    });
    expect(v.rows.map((r) => r.interest)).toEqual([1200n, 1624n, 856n, 74n]);
    expect(v.rates).toEqual([1200, 2400, 2400, 2400]);
    expect(v.totalInterest).toBe(3754n);
    expect(v.rows.at(-1)!.balance).toBe(0n);
  });
  it('keep_term: the payment rises so the loan still ends on month 4', () => {
    const v = amortizeVariable({
      ...loan,
      mode: 'keep_term',
      changes: [{ effective: '2026-03-01', annualRateBp: 2400 }],
    });
    expect(v.months).toBe(4);
    expect(v.rows[1]!.payment).toBe(28157n); // 81200 at 2% a month over the 3 months left, rounded up
    expect(v.rows.at(-1)!.balance).toBe(0n);
  });
  it('rejects negative rates and flags a payment that cannot cover interest', () => {
    expect(() =>
      amortizeVariable({ ...loan, changes: [{ effective: '2026-03-01', annualRateBp: -1 }] }),
    ).toThrow();
    const v = amortizeVariable({
      ...loan,
      changes: [{ effective: '2026-03-01', annualRateBp: 120000 }],
    });
    expect(v.neverPaysOff).toBe(true);
  });
  it('sensitivity shows the extra interest of a rise', () => {
    const s = rateSensitivity(loan, '2026-03-01', 1200);
    expect(s.extraInterest).toBe(1298n);
    expect(s.monthsDifference).toBe(0);
  });
});
