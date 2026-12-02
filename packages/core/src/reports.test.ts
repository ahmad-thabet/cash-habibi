import { describe, expect, it } from 'vitest';
import {
  budgetStatus,
  descendantsOf,
  monthEnd,
  monthsInRange,
  periodChange,
  rollUp,
  seriesDates,
  thresholdsReached,
} from './reports.js';

describe('months and series', () => {
  it('month end handles leap years and short months', () => {
    expect(monthEnd('2028-02-10')).toBe('2028-02-29');
    expect(monthEnd('2027-02-10')).toBe('2027-02-28');
    expect(monthEnd('2026-12-31')).toBe('2026-12-31');
  });
  it('lists every month overlapping the range, including across years', () => {
    expect(monthsInRange('2026-11-15', '2027-02-01')).toEqual([
      '2026-11-01',
      '2026-12-01',
      '2027-01-01',
      '2027-02-01',
    ]);
    expect(monthsInRange('2026-05-01', '2026-04-01')).toEqual([]);
  });
  it('series ends on `to` and starts on `from`, without duplicates', () => {
    expect(seriesDates('2026-01-15', '2026-03-10', 'month')).toEqual([
      '2026-01-15',
      '2026-01-31',
      '2026-02-28',
      '2026-03-10',
    ]);
    expect(seriesDates('2026-01-31', '2026-02-28', 'month')).toEqual(['2026-01-31', '2026-02-28']);
    expect(seriesDates('2026-01-01', '2026-01-15', 'week')).toEqual([
      '2026-01-01',
      '2026-01-08',
      '2026-01-15',
    ]);
    expect(seriesDates('2026-01-01', '2026-01-01', 'day')).toEqual(['2026-01-01']);
  });
});

describe('category trees', () => {
  const cats = [
    { id: 'food', parentId: null },
    { id: 'dining', parentId: 'food' },
    { id: 'coffee', parentId: 'dining' },
    { id: 'rent', parentId: null },
  ];
  it('descendants include the category itself and all depths', () => {
    expect([...descendantsOf(cats, 'food')].sort()).toEqual(['coffee', 'dining', 'food']);
    expect([...descendantsOf(cats, 'rent')]).toEqual(['rent']);
  });
  it('roll up adds children into every ancestor', () => {
    const t = rollUp(
      cats,
      new Map([
        ['food', 10n],
        ['dining', 20n],
        ['coffee', 5n],
        ['rent', 100n],
      ]),
    );
    expect(t.get('food')).toBe(35n);
    expect(t.get('dining')).toBe(25n);
    expect(t.get('coffee')).toBe(5n);
    expect(t.get('rent')).toBe(100n);
  });
});

describe('budget status', () => {
  const m = [
    { month: '2026-01-01', spent: 60n },
    { month: '2026-02-01', spent: 130n },
    { month: '2026-03-01', spent: 20n },
  ];
  it('without rollover every month stands alone', () => {
    const s = budgetStatus(100n, m, false);
    expect(s.map((x) => x.remaining)).toEqual([40n, -30n, 80n]);
    expect(s.every((x) => x.carryIn === 0n)).toBe(true);
  });
  it('rollover carries unspent money, never overspend', () => {
    const s = budgetStatus(100n, m, true);
    expect(s.map((x) => x.carryIn)).toEqual([0n, 40n, 10n]);
    expect(s.map((x) => x.available)).toEqual([100n, 140n, 110n]);
    expect(s.map((x) => x.remaining)).toEqual([40n, 10n, 90n]);
    // an overspent month carries nothing
    expect(
      budgetStatus(
        100n,
        [
          { month: '2026-01-01', spent: 150n },
          { month: '2026-02-01', spent: 0n },
        ],
        true,
      )[1]!.carryIn,
    ).toBe(0n);
  });
});

describe('thresholdsReached (#96)', () => {
  it('compares in integers at the exact boundary', () => {
    expect(thresholdsReached(10000n, 7999n, [80, 100])).toEqual([]);
    expect(thresholdsReached(10000n, 8000n, [80, 100])).toEqual([80]);
    expect(thresholdsReached(10000n, 10000n, [100, 80, 80])).toEqual([80, 100]);
    expect(thresholdsReached(3n, 1n, [33, 34])).toEqual([33]);
  });
  it('reaches nothing when nothing is available or spent', () => {
    expect(thresholdsReached(0n, 5n, [80])).toEqual([]);
    expect(thresholdsReached(1000n, 0n, [80])).toEqual([]);
    expect(thresholdsReached(1000n, -5n, [80])).toEqual([]);
  });
});

describe('periodChange (#343)', () => {
  it('computes absolute and percent change between the first and last valued points', () => {
    expect(periodChange(['100000', '120000', '150000'])).toEqual({
      first: '100000',
      last: '150000',
      change: '50000',
      pct: '50.0',
    });
  });

  it('skips nulls (missing rates) instead of treating them as zero', () => {
    expect(periodChange([null, '20000', null, '22000', null])).toEqual({
      first: '20000',
      last: '22000',
      change: '2000',
      pct: '10.0',
    });
  });

  it('returns null for empty ranges and single-valued series', () => {
    expect(periodChange([])).toBeNull();
    expect(periodChange([null, null])).toBeNull();
    expect(periodChange(['100'])).toBeNull();
  });

  it('handles negative change, negative first values and zero start', () => {
    expect(periodChange(['1000', '500'])!.pct).toBe('-50.0');
    expect(periodChange(['0', '1000'])!.pct).toBeNull();
    expect(periodChange(['-1000', '0'])!.pct).toBe('-100.0');
  });
});
