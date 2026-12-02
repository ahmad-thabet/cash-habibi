import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { splitEqual, splitExact, splitPercent, PERCENT_TOTAL_BP } from './bills.js';

declare const process: { env: Record<string, string | undefined> } | undefined;
const RUNS = Number(process?.env.PROPERTY_RUNS ?? 200);
const cfg = { seed: 327, numRuns: RUNS };

const sum = (xs: readonly bigint[]) => xs.reduce((a, b) => a + b, 0n);

describe('splitEqual', () => {
  it('splits evenly and gives the remainder to the last participant', () => {
    expect(splitEqual(100n, 3)).toEqual([33n, 33n, 34n]);
    expect(splitEqual(24000n, 4)).toEqual([6000n, 6000n, 6000n, 6000n]);
    expect(splitEqual(1n, 3)).toEqual([0n, 0n, 1n]);
    expect(splitEqual(5n, 1)).toEqual([5n]);
  });

  it('rejects a non-positive total or no participants', () => {
    expect(() => splitEqual(0n, 2)).toThrow('Total must be positive');
    expect(() => splitEqual(-100n, 2)).toThrow('Total must be positive');
    expect(() => splitEqual(100n, 0)).toThrow('Need at least one participant');
  });
});

describe('splitExact', () => {
  it('returns the amounts unchanged when they sum to the total, zero shares allowed', () => {
    expect(splitExact(100n, [40n, 60n])).toEqual([40n, 60n]);
    expect(splitExact(100n, [0n, 100n])).toEqual([0n, 100n]);
  });

  it('rejects amounts that do not sum to the total, negatives and no participants', () => {
    expect(() => splitExact(100n, [30n, 30n])).toThrow('Exact amounts must sum to the total');
    expect(() => splitExact(100n, [130n])).toThrow('Exact amounts must sum to the total');
    expect(() => splitExact(100n, [-1n, 101n])).toThrow('Amounts cannot be negative');
    expect(() => splitExact(100n, [])).toThrow('Need at least one participant');
  });
});

describe('splitPercent', () => {
  it('splits by basis points, remainder to the last participant, zero shares allowed', () => {
    expect(splitPercent(100n, [3333, 3333, 3334])).toEqual([33n, 33n, 34n]);
    expect(splitPercent(10000n, [1, 9999])).toEqual([1n, 9999n]);
    expect(splitPercent(100n, [0, 10000])).toEqual([0n, 100n]);
    // floor each, then fix the last: 1bp of 100 is 0 for the first two, the last absorbs the total
    expect(splitPercent(100n, [1, 1, 9998])).toEqual([0n, 0n, 100n]);
  });

  it('rejects points that do not total 10000 and out-of-range points', () => {
    expect(() => splitPercent(100n, [5000])).toThrow('Percentage points must total 10000');
    expect(() => splitPercent(100n, [6000, 5000])).toThrow('Percentage points must total 10000');
    expect(() => splitPercent(100n, [-1, 10001])).toThrow(
      'Percentage points must be integers from 0 to 10000',
    );
    expect(() => splitPercent(100n, [10001])).toThrow(
      'Percentage points must be integers from 0 to 10000',
    );
    expect(() => splitPercent(100n, [])).toThrow('Need at least one participant');
  });
});

describe('split invariants (property)', () => {
  it('shares always sum to the total, are never negative and keep list order length', () => {
    fc.assert(
      fc.property(fc.bigInt({ min: 1n, max: 10n ** 12n }), fc.integer({ min: 1, max: 60 }), (t, n) => {
        const eq = splitEqual(t, n);
        expect(eq).toHaveLength(n);
        expect(sum(eq)).toBe(t);
        for (const s of eq) expect(s).toBeGreaterThanOrEqual(0n);

        const exact = splitExact(t, [...new Array<bigint>(n - 1).fill(0n), t]);
        expect(sum(exact)).toBe(t);

        const bp = new Array<number>(n).fill(0);
        bp[n - 1] = PERCENT_TOTAL_BP;
        const pct = splitPercent(t, bp);
        expect(pct).toEqual(exact);
      }),
      cfg,
    );
  });

  it('percentage splits of random valid points sum to the total', () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: 1n, max: 10n ** 12n }),
        fc.integer({ min: 1, max: 60 }),
        fc.array(fc.integer({ min: 0, max: PERCENT_TOTAL_BP }), {
          minLength: 59,
          maxLength: 59,
        }),
        (t, n, cuts) => {
          const bp = cuts.slice(0, n - 1);
          bp.push(PERCENT_TOTAL_BP - bp.reduce((a, b) => a + b, 0));
          const last = bp[n - 1] ?? -1;
          if (last < 0 || last > PERCENT_TOTAL_BP) return;
          const pct = splitPercent(t, bp);
          expect(pct).toHaveLength(n);
          expect(sum(pct)).toBe(t);
          for (const s of pct) expect(s).toBeGreaterThanOrEqual(0n);
        },
      ),
      cfg,
    );
  });
});
