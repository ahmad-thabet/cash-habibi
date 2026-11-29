import { describe, expect, it } from 'vitest';
import { goalProgress, trailingMonthlyTrend } from './goals.js';

// Fake amounts only.
const base = {
  target: 2_000_000n,
  current: 1_240_000n,
  monthlyTrend: 100_000n,
  targetDate: null,
  today: '2026-01-31',
};

describe('goalProgress', () => {
  it('computes percent, remaining and a projected date', () => {
    const p = goalProgress(base);
    expect(p.percent).toBe(62);
    expect(p.remaining).toBe(760_000n);
    expect(p.projectedDate).toBe('2026-09-30'); // 8 months, day clamped to month end
    expect(p.noTrend).toBe(false);
  });
  it('never shows 100 before the target is met, and caps at 100 after', () => {
    expect(goalProgress({ ...base, current: 1_999_999n }).percent).toBe(99);
    const done = goalProgress({ ...base, current: 2_500_000n });
    expect(done).toMatchObject({
      percent: 100,
      reached: true,
      remaining: 0n,
      projectedDate: null,
      noTrend: false,
    });
  });
  it('has no projection for a flat, negative or unknown trend', () => {
    for (const t of [0n, -5n, null]) {
      const p = goalProgress({ ...base, monthlyTrend: t });
      expect(p.projectedDate).toBeNull();
      expect(p.noTrend).toBe(true);
    }
  });
  it('treats a negative balance as 0 percent and rejects a bad target', () => {
    expect(goalProgress({ ...base, current: -50n }).percent).toBe(0);
    expect(() => goalProgress({ ...base, target: 0n })).toThrow();
  });
  it('gives the monthly amount needed for a target date, rounded up', () => {
    const p = goalProgress({ ...base, targetDate: '2026-07-31' });
    expect(p.neededPerMonth).toBe(126_667n); // 760000 over 6 months
    expect(p.overdue).toBe(false);
  });
  it('marks a passed date overdue and needs nothing once reached', () => {
    expect(goalProgress({ ...base, targetDate: '2026-01-01' })).toMatchObject({
      overdue: true,
      neededPerMonth: null,
    });
    expect(goalProgress({ ...base, current: 2_000_000n, targetDate: '2026-01-01' }).overdue).toBe(
      false,
    );
  });
  it('averages the trailing 3 months', () => {
    expect(trailingMonthlyTrend(1_000_000n, 700_000n)).toBe(100_000n);
    expect(trailingMonthlyTrend(1n, null)).toBeNull();
  });
});
