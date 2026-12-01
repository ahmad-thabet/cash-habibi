import { describe, expect, it } from 'vitest';
import { amortize } from './loans.js';
import { computePosition, QTY_SCALE, type InvestmentEvent } from './positions.js';

/** #137: known-answer tests. Every expected number below is derived by hand in the comment above it. */

describe('loan known answer', () => {
  it('1,000.00 at 12% a year, paid 510.00 a month, ends in two payments', () => {
    // Monthly rate 1200 bp / 12 = 1%.
    // Month 1: interest 1000 (1% of 100000). Due 101000, pay 51000, balance 50000.
    // Month 2: interest 500 (1% of 50000). Due 50500, which is less than 51000, so the last payment is 50500.
    // Totals: interest 1000 + 500 = 1500, paid 51000 + 50500 = 101500, balance 0.
    const s = amortize({
      principal: 100_000n,
      annualRateBp: 1200,
      payment: 51_000n,
      startDate: '2026-01-31',
    });
    expect(s.rows.map((r) => [r.payment, r.interest, r.principal, r.balance])).toEqual([
      [51_000n, 1_000n, 50_000n, 50_000n],
      [50_500n, 500n, 50_000n, 0n],
    ]);
    expect([s.months, s.totalInterest, s.totalPaid]).toEqual([2, 1_500n, 101_500n]);
    expect(s.rows.map((r) => r.date)).toEqual(['2026-02-28', '2026-03-31']); // payment day 31 clamps in February
  });
});

describe('position known answers', () => {
  const q = (n: number) => BigInt(n) * QTY_SCALE;
  // Lot A: 10 units for 1000. Lot B: 10 units for 2000. Then sell 5 units for 900.
  const events = (allocLot?: number): InvestmentEvent[] => [
    { type: 'buy', tradeDate: '2026-01-01', quantity: q(10), grossAmount: 1_000n },
    { type: 'buy', tradeDate: '2026-01-02', quantity: q(10), grossAmount: 2_000n },
    {
      type: 'sell',
      tradeDate: '2026-02-01',
      quantity: q(5),
      grossAmount: 900n,
      ...(allocLot === undefined ? {} : { allocations: [{ lot: allocLot, quantity: q(5) }] }),
    },
  ];

  it('weighted average: cost per unit 3000/20 = 150, so 5 units remove 750; realized 900 - 750 = 150', () => {
    const p = computePosition(events(), undefined, 'average');
    expect([p.quantity, p.costBasis, p.realizedPnl]).toEqual([q(15), 2_250n, 150n]);
  });
  it('FIFO: the first 5 units cost 5/10 of 1000 = 500; realized 900 - 500 = 400', () => {
    const p = computePosition(events(), undefined, 'fifo');
    expect([p.quantity, p.costBasis, p.realizedPnl]).toEqual([q(15), 2_500n, 400n]);
  });
  it('specific lot B: 5/10 of 2000 = 1000 removed; realized 900 - 1000 = -100', () => {
    const p = computePosition(events(1), undefined, 'specific');
    expect([p.quantity, p.costBasis, p.realizedPnl]).toEqual([q(15), 2_000n, -100n]);
  });
});
