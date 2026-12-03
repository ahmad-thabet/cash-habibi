import { describe, expect, it } from 'vitest';
import {
  BUDGET_MONTH_DAYS,
  bandSeries,
  baseline,
  baselineEvents,
  isqrt,
  weeklyGrid,
  type BaselineTx,
} from './outlook.js';

// Trailing 7-day window ending 2026-01-07: one income and three expenses.
const rows: BaselineTx[] = [
  { date: '2026-01-01', amount: -100n, categoryId: null },
  { date: '2026-01-03', amount: 700n, categoryId: 'salary' },
  { date: '2026-01-05', amount: -300n, categoryId: 'food' },
  { date: '2026-01-06', amount: -100n, categoryId: 'food' },
  { date: '2025-12-30', amount: -999n, categoryId: null }, // before the window: ignored
];

describe('cash flow outlook (core)', () => {
  it('isqrt floors the integer square root', () => {
    expect(isqrt(0n)).toBe(0n);
    expect(isqrt(1n)).toBe(1n);
    expect(isqrt(2n)).toBe(1n);
    expect(isqrt(15n)).toBe(3n);
    expect(isqrt(16n)).toBe(4n);
    expect(isqrt(17n)).toBe(4n);
    expect(() => isqrt(-1n)).toThrow(RangeError);
  });

  it('baseline averages the real daily net change and measures its spread', () => {
    const b = baseline(rows, '2026-01-07', 7);
    // (700 - 100 - 300 - 100) / 7 = 200/7, truncated toward zero.
    expect(b.dailyMean).toBe(28n);
    // Daily totals [-100,0,700,0,-300,-100,0], mean 28, variance 594288/7 = 84898, isqrt = 291.
    expect(b.dailyStd).toBe(291n);
    expect(b.windowDays).toBe(7);
    expect(b.budgetedCategories).toEqual([]);
  });

  it('a monthly budget replaces that category expense average at budget/30 per day', () => {
    const b = baseline(rows, '2026-01-07', 7, new Map([['food', 3000n]]));
    // Non-budgeted activity: 700 - 100 = 600 over 7 days = 85; food replaced by 3000/30 = 100/day.
    expect(BUDGET_MONTH_DAYS).toBe(30n);
    expect(b.dailyMean).toBe(85n - 100n);
    // The spread still comes from the real daily totals, budget or not.
    expect(b.dailyStd).toBe(291n);
    expect(b.budgetedCategories).toEqual(['food']);
  });

  it('ignores budgets for income or other categories', () => {
    const b = baseline(rows, '2026-01-07', 7, new Map([['salary', 9000n]]));
    expect(b.dailyMean).toBe(28n);
    expect(b.budgetedCategories).toEqual([]);
  });

  it('baselineEvents lumps the mean into weekly stand-in events', () => {
    const b = baseline(rows, '2026-01-07', 7, new Map([['food', 3000n]]));
    const ev = baselineEvents(b, '2026-01-08', '2026-01-28');
    // dailyMean -15, weekly lump -105, on Jan 15 and Jan 22.
    expect(ev).toEqual([
      { date: '2026-01-15', amount: -105n },
      { date: '2026-01-22', amount: -105n },
    ]);
    expect(baselineEvents({ ...b, dailyMean: 0n }, '2026-01-08', '2026-01-28')).toEqual([]);
  });

  it('weeklyGrid steps by 7 and always ends on the horizon', () => {
    expect(weeklyGrid('2026-01-01', '2026-01-30')).toEqual([
      '2026-01-08',
      '2026-01-15',
      '2026-01-22',
      '2026-01-29',
      '2026-01-30',
    ]);
    expect(weeklyGrid('2026-01-01', '2026-01-29')).toEqual([
      '2026-01-08',
      '2026-01-15',
      '2026-01-22',
      '2026-01-29',
    ]);
  });

  it('bandSeries widens the band with the square root of days ahead', () => {
    const pts = bandSeries(
      1000n,
      '2026-01-01',
      [{ date: '2026-01-08', amount: -105n }],
      ['2026-01-01', '2026-01-08', '2026-01-22'],
      291n,
    );
    expect(pts[0]).toEqual({ date: '2026-01-01', balance: 1000n, low: 1000n, high: 1000n });
    // k = 7 days, isqrt(7) = 2, width = 582.
    expect(pts[1]).toEqual({ date: '2026-01-08', balance: 895n, low: 313n, high: 1477n });
    // k = 21 days, isqrt(21) = 4, width = 1164.
    expect(pts[2]).toEqual({ date: '2026-01-22', balance: 895n, low: -269n, high: 2059n });
  });

  it('rejects a window shorter than a day', () => {
    expect(() => baseline(rows, '2026-01-07', 0)).toThrow(RangeError);
  });
});
