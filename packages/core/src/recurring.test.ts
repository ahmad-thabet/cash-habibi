import { describe, expect, it } from 'vitest';
import { detectRecurring, type RecurringInput } from './recurring.js';

const tx = (payeeId: string, amount: number, date: string, currency = 'USD'): RecurringInput => ({
  payeeId,
  currency,
  amount: BigInt(-amount),
  date,
});

describe('detectRecurring (fake merchants)', () => {
  it('finds monthly, weekly and yearly patterns with amount and day tolerance', () => {
    const txs = [
      tx('stream', 1599, '2026-06-12'),
      tx('stream', 1599, '2026-07-13'),
      tx('stream', 1650, '2026-08-12'),
      tx('stream', 1599, '2026-09-11'),
      tx('gym', 2000, '2026-09-24'),
      tx('gym', 2000, '2026-10-01'),
      tx('gym', 2000, '2026-10-08'),
      tx('gym', 2000, '2026-10-15'),
      tx('domain', 1500, '2024-10-05'),
      tx('domain', 1500, '2025-10-05'),
      tx('domain', 1500, '2026-10-06'),
    ];
    const r = detectRecurring(txs, '2026-10-20');
    const by = Object.fromEntries(r.map((d) => [d.payeeId, d]));
    expect(by.stream).toMatchObject({
      cadence: 'monthly',
      amount: 1599n,
      count: 4,
      nextDate: '2026-10-11',
    });
    expect(by.stream!.yearlyCost).toBe(1599n * 12n);
    expect(by.gym).toMatchObject({ cadence: 'weekly', nextDate: '2026-10-22', count: 4 });
    expect(by.domain).toMatchObject({ cadence: 'yearly', yearlyCost: 1500n });
  });

  it('ignores irregular decoys, big amount swings, too few occurrences, stale patterns, income and mixed currencies', () => {
    const txs = [
      // irregular gaps
      tx('cafe', 450, '2026-06-02'),
      tx('cafe', 450, '2026-06-05'),
      tx('cafe', 450, '2026-07-20'),
      tx('cafe', 450, '2026-08-01'),
      // monthly dates but amounts all over the place
      tx('market', 1000, '2026-07-01'),
      tx('market', 9000, '2026-08-01'),
      tx('market', 25000, '2026-09-01'),
      // only two
      tx('once', 500, '2026-08-01'),
      tx('once', 500, '2026-09-01'),
      // stopped long ago
      tx('old', 700, '2025-01-01'),
      tx('old', 700, '2025-02-01'),
      tx('old', 700, '2025-03-02'),
      // income
      { payeeId: 'pay', currency: 'USD', amount: 500000n, date: '2026-07-01' },
      { payeeId: 'pay', currency: 'USD', amount: 500000n, date: '2026-08-01' },
      { payeeId: 'pay', currency: 'USD', amount: 500000n, date: '2026-09-01' },
      // same payee, each currency has too few
      tx('mix', 800, '2026-07-01', 'USD'),
      tx('mix', 800, '2026-08-01', 'EUR'),
      tx('mix', 800, '2026-09-01', 'USD'),
    ];
    expect(detectRecurring(txs, '2026-09-15')).toEqual([]);
  });
});
