import { describe, expect, it } from 'vitest';

import { EMPTY_FILTERS, filtersActive, groupByDay, transactionsQuery, type TransactionItem } from './grouping';

function tx(id: string, postedDate: string, amount = '1000'): TransactionItem {
  return {
    id,
    accountId: 'a1',
    currency: 'JOD',
    amount,
    foreignAmount: null,
    foreignCurrency: null,
    postedDate,
    kind: 'standard',
    status: 'cleared',
    payeeId: null,
    categoryId: null,
    description: null,
    notes: null,
    transferId: null,
    transferRole: null,
    deletedAt: null,
    splits: [],
    tagIds: [],
  };
}

describe('groupByDay', () => {
  it('groups by postedDate, days descending, page order kept within a day', () => {
    const days = groupByDay([tx('t1', '2026-12-01'), tx('t2', '2026-12-03'), tx('t3', '2026-12-01', '-250')]);
    expect(days.map((d) => d.day)).toEqual(['2026-12-03', '2026-12-01']);
    expect(days[1].items.map((i) => i.id)).toEqual(['t1', 't3']);
  });

  it('appends later pages into existing days without duplicating them', () => {
    const page1 = [tx('t1', '2026-12-03'), tx('t2', '2026-12-01')];
    const page2 = [tx('t3', '2026-12-01'), tx('t4', '2026-11-30')];
    const days = groupByDay([...page1, ...page2]);
    expect(days.map((d) => [d.day, d.items.length])).toEqual([
      ['2026-12-03', 1],
      ['2026-12-01', 2],
      ['2026-11-30', 1],
    ]);
  });

  it('handles an empty list', () => {
    expect(groupByDay([])).toEqual([]);
  });
});

describe('transactionsQuery', () => {
  it('builds an unfiltered first page', () => {
    expect(transactionsQuery(EMPTY_FILTERS)).toBe('/transactions?limit=50');
  });

  it('encodes search, account and date filters', () => {
    const q = transactionsQuery({ search: 'coffee shop', accountId: 'a9', from: '2026-11-01', to: '2026-11-30' });
    expect(q).toBe('/transactions?q=coffee+shop&accountId=a9&from=2026-11-01&to=2026-11-30&limit=50');
  });

  it('adds the cursor for later pages and trims whitespace-only search', () => {
    const q = transactionsQuery({ search: '   ' }, 'cursor-abc', 25);
    expect(q).toBe('/transactions?cursor=cursor-abc&limit=25');
  });
});

describe('filtersActive', () => {
  it('is false for empty filters and true for any set filter', () => {
    expect(filtersActive(EMPTY_FILTERS)).toBe(false);
    expect(filtersActive({ search: 'x' })).toBe(true);
    expect(filtersActive({ search: '', accountId: 'a1' })).toBe(true);
    expect(filtersActive({ search: '', to: '2026-12-01' })).toBe(true);
  });
});
