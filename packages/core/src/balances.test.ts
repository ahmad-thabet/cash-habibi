import { describe, expect, it } from 'vitest';
import { balanceAt, manualValueAt, netWorth, reconciliationDifference } from './balances.js';
import { parseRate, RateTable } from './fx.js';
import { money } from './money.js';

describe('balances', () => {
  const txs = [
    { amount: 10000n, postedDate: '2026-01-02', cleared: true },
    { amount: -2500n, postedDate: '2026-01-05', cleared: false },
    { amount: -999n, postedDate: '2026-01-06', deleted: true },
    { amount: 700n, postedDate: '2026-02-01', cleared: true },
  ];
  it('opening + sum of non-deleted with posted_date <= D', () => {
    expect(balanceAt(1000n, txs, '2026-01-05')).toBe(8500n);
    expect(balanceAt(1000n, txs, '2026-01-01')).toBe(1000n);
    expect(balanceAt(1000n, txs, '2026-12-31')).toBe(9200n);
  });
  it('cleared-only variant', () => {
    expect(balanceAt(1000n, txs, '2026-12-31', { clearedOnly: true })).toBe(11700n);
  });
  it('manual valuation: latest on or before D', () => {
    const v = [
      { date: '2026-01-01', amount: 5n },
      { date: '2026-03-01', amount: 9n },
    ];
    expect(manualValueAt(v, '2026-02-01')).toBe(5n);
    expect(manualValueAt(v, '2026-03-01')).toBe(9n);
    expect(manualValueAt(v, '2025-12-31')).toBeUndefined();
  });
  it('reconciliation difference', () => {
    expect(reconciliationDifference(10000n, 9500n)).toBe(500n);
  });
  it('net worth sums signed balances with liabilities, records rates', () => {
    const t = new RateTable([
      { currency: 'JOD', date: '2026-01-01', perUsd: parseRate('0.709') },
      { currency: 'ILS', date: '2026-01-01', perUsd: parseRate('3.6') },
    ]);
    const r = netWorth(
      [
        { accountId: 'bank', balance: money(70900n, 'JOD'), includeInNetWorth: true }, // 100 USD
        { accountId: 'card', balance: money(-3600n, 'ILS'), includeInNetWorth: true }, // -10 USD
        { accountId: 'hidden', balance: money(999999n, 'USD'), includeInNetWorth: false },
        { accountId: 'cash', balance: money(5000n, 'USD'), includeInNetWorth: true },
      ],
      '2026-01-05',
      'USD',
      t,
    );
    expect(r.total).toEqual(money(14000n, 'USD'));
    expect(r.breakdown).toHaveLength(3);
    expect(r.breakdown[0]?.rates).toHaveLength(2);
  });
});
