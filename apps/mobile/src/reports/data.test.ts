import { describe, expect, it } from 'vitest';

import {
  monthRange,
  parseBudgetVsActual,
  parseIncomeSavings,
  parseSpending,
  topCategories,
} from './data';

// Fixtures mirror the API response shapes the web overview consumes.

describe('monthRange', () => {
  it('covers the whole month, including December and February', () => {
    expect(monthRange('2026-12')).toEqual({ from: '2026-12-01', to: '2026-12-31' });
    expect(monthRange('2026-02')).toEqual({ from: '2026-02-01', to: '2026-02-28' });
    expect(monthRange('2027-01')).toEqual({ from: '2027-01-01', to: '2027-01-31' });
  });
});

describe('parseIncomeSavings', () => {
  it('reads totals as exact integer minor units', () => {
    const s = parseIncomeSavings({
      currency: 'JOD',
      missingRates: [],
      periods: [{ income: '1', expense: '2', net: '-1', savingsRate: null }],
      totals: { income: '1500000000', expense: '900250', net: '1499099750', savingsRate: 99.9 },
    });
    expect(s.income).toEqual({ amount: 1500000000n, currency: 'JOD' });
    expect(s.expense).toEqual({ amount: 900250n, currency: 'JOD' });
    expect(s.net).toEqual({ amount: 1499099750n, currency: 'JOD' });
    expect(s.savingsRate).toBe(99.9);
  });

  it('keeps a null savingsRate and missing rates', () => {
    const s = parseIncomeSavings({
      currency: 'JOD',
      missingRates: ['EUR'],
      totals: { income: '0', expense: '0', net: '0', savingsRate: null },
    });
    expect(s.savingsRate).toBeNull();
    expect(s.missingRates).toEqual(['EUR']);
  });
});

describe('topCategories', () => {
  it('takes parent categories only, biggest first, capped', () => {
    const parsed = parseSpending({
      currency: 'JOD',
      total: '100',
      missingRates: [],
      items: [
        { key: 'c1', name: 'Groceries', total: '5000', parentId: null },
        { key: 'c2', name: 'Coffee', total: '9000', parentId: 'c1' },
        { key: 'c3', name: 'Fuel', total: '7000', parentId: null },
        { key: 'c4', name: 'Rent', total: '12000', parentId: null },
      ],
    });
    const top = topCategories(parsed.items, 2);
    expect(top.map((c) => [c.name, c.total.amount])).toEqual([
      ['Rent', 12000n],
      ['Fuel', 7000n],
    ]);
  });
});

describe('parseBudgetVsActual', () => {
  it('reads rows with null budgets and percentUsed intact', () => {
    const b = parseBudgetVsActual({
      currency: 'JOD',
      incomplete: true,
      missingRates: ['EUR'],
      rows: [
        { categoryId: 'c1', name: 'Groceries', isArchived: false, budget: '300000', actual: '250500', variance: '49500', percentUsed: 83.5 },
        { categoryId: 'c2', name: 'Fun', isArchived: false, budget: null, actual: '1000', variance: null, percentUsed: null },
      ],
      totals: { budget: '300000', actual: '251500', percentUsed: 83.8 },
    });
    expect(b.incomplete).toBe(true);
    expect(b.rows[0]).toEqual({
      categoryId: 'c1',
      name: 'Groceries',
      budget: { amount: 300000n, currency: 'JOD' },
      actual: { amount: 250500n, currency: 'JOD' },
      percentUsed: 83.5,
    });
    expect(b.rows[1].budget).toBeNull();
    expect(b.rows[1].percentUsed).toBeNull();
    expect(b.totals.percentUsed).toBe(83.8);
  });
});
