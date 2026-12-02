import { describe, expect, it } from 'vitest';
import {
  axisTickCount,
  bucketize,
  linearScale,
  maxBuckets,
  niceTicks,
  summarize,
  topNPlusOther,
  truncateLabel,
  type ChartPoint,
} from './chart.js';

describe('linearScale', () => {
  it('maps domain endpoints to range endpoints and the middle linearly', () => {
    const s = linearScale(0, 100, 10, 210);
    expect(s(0)).toBe(10);
    expect(s(100)).toBe(210);
    expect(s(50)).toBe(110);
  });

  it('supports inverted ranges (SVG y axis)', () => {
    const s = linearScale(0, 10, 200, 0);
    expect(s(0)).toBe(200);
    expect(s(10)).toBe(0);
  });

  it('pins a degenerate domain to the range midpoint', () => {
    const s = linearScale(5, 5, 0, 100);
    expect(s(5)).toBe(50);
    expect(s(999)).toBe(50);
  });
});

describe('niceTicks', () => {
  it('picks round steps near the target count', () => {
    const t = niceTicks(0, 100, 5);
    expect(t).toEqual([0, 20, 40, 60, 80, 100]);
  });

  it('stays inside the range and uses 1/2/2.5/5 steps', () => {
    const t = niceTicks(3, 97, 4);
    expect(t[0]).toBeGreaterThanOrEqual(3);
    expect(t[t.length - 1]).toBeLessThanOrEqual(97);
    const step = t[1]! - t[0]!;
    const mag = 10 ** Math.floor(Math.log10(step));
    expect([1, 2, 2.5, 5, 10]).toContain(step / mag);
  });

  it('includes zero when the range spans it', () => {
    expect(niceTicks(-50, 50, 4)).toContain(0);
  });

  it('handles negative-only and fractional ranges without float drift', () => {
    const t = niceTicks(-100, -20, 4);
    expect(t.every((v) => v >= -100 && v <= -20)).toBe(true);
    const f = niceTicks(0, 0.3, 3);
    expect(f).toContain(0.1);
    expect(f.every((v) => Number.isFinite(v))).toBe(true);
  });

  it('returns the single value for a degenerate range and [] for nonsense', () => {
    expect(niceTicks(7, 7, 4)).toEqual([7]);
    expect(niceTicks(Number.NaN, 5, 4)).toEqual([]);
    expect(niceTicks(0, 10, 0)).toEqual([]);
  });

  it('accepts reversed bounds', () => {
    expect(niceTicks(100, 0, 5)).toEqual(niceTicks(0, 100, 5));
  });
});

describe('axisTickCount / maxBuckets', () => {
  it('uses fewer ticks under 480px and caps on wide screens', () => {
    expect(axisTickCount(360)).toBeLessThan(axisTickCount(720));
    expect(axisTickCount(720)).toBe(6);
    expect(axisTickCount(2000)).toBe(6);
    expect(axisTickCount(50)).toBe(2);
    expect(axisTickCount(0)).toBe(4);
  });

  it('fits one bucket per ~28px with a floor of 2', () => {
    expect(maxBuckets(360)).toBe(12);
    expect(maxBuckets(28)).toBe(2);
    expect(maxBuckets(0)).toBe(2);
  });
});

describe('bucketize', () => {
  const pts: ChartPoint[] = Array.from({ length: 10 }, (_, i) => ({
    label: `P${i}`,
    value: i + 1,
  }));

  it('is a no-op at or under the cap', () => {
    expect(bucketize(pts, 10)).toBe(pts);
    expect(bucketize(pts, 12)).toBe(pts);
  });

  it('sums buckets by default and labels them with their range', () => {
    const b = bucketize(pts, 5);
    expect(b).toHaveLength(5);
    expect(b[0]).toEqual({ label: 'P0–P1', value: 3 });
    expect(b[4]).toEqual({ label: 'P8–P9', value: 19 });
    expect(b.reduce((a, p) => a + (p.value ?? 0), 0)).toBe(55);
  });

  it('supports avg and last reductions', () => {
    expect(bucketize(pts, 5, 'avg')[0]!.value).toBe(1.5);
    expect(bucketize(pts, 5, 'last')[0]!.value).toBe(2);
  });

  it('keeps null gaps: all-null buckets stay null, mixed buckets skip nulls', () => {
    const g: ChartPoint[] = [
      { label: 'A', value: null },
      { label: 'B', value: null },
      { label: 'C', value: 4 },
      { label: 'D', value: null },
    ];
    const b = bucketize(g, 2);
    expect(b[0]).toEqual({ label: 'A–B', value: null });
    expect(b[1]).toEqual({ label: 'C–D', value: 4 });
  });

  it('labels single-point buckets with the plain label', () => {
    const b = bucketize(pts.slice(0, 3), 2);
    expect(b[1]).toEqual({ label: 'P2', value: 3 });
  });
});

describe('summarize', () => {
  it('reports none for empty or all-gap series', () => {
    expect(summarize([]).trend).toBe('none');
    expect(summarize([{ label: 'A', value: null }]).count).toBe(0);
  });

  it('finds first, last, min, max and trend, skipping gaps', () => {
    const s = summarize([
      { label: 'Jan', value: 10 },
      { label: 'Feb', value: null },
      { label: 'Mar', value: 30 },
      { label: 'Apr', value: 5 },
      { label: 'May', value: 20 },
    ]);
    expect(s.count).toBe(4);
    expect(s.first).toEqual({ label: 'Jan', value: 10 });
    expect(s.last).toEqual({ label: 'May', value: 20 });
    expect(s.max).toEqual({ label: 'Mar', value: 30 });
    expect(s.min).toEqual({ label: 'Apr', value: 5 });
    expect(s.trend).toBe('up');
  });

  it('detects down and flat trends', () => {
    expect(
      summarize([
        { label: 'A', value: 5 },
        { label: 'B', value: 1 },
      ]).trend,
    ).toBe('down');
    expect(
      summarize([
        { label: 'A', value: 5 },
        { label: 'B', value: 5 },
      ]).trend,
    ).toBe('flat');
    expect(summarize([{ label: 'A', value: 5 }]).trend).toBe('flat');
  });
});

describe('truncateLabel', () => {
  it('keeps short labels and ellipsizes long ones', () => {
    expect(truncateLabel('Jan', 10)).toBe('Jan');
    expect(truncateLabel('September 2026', 10)).toBe('September…');
    expect(truncateLabel('abcdef', 4)).toBe('abc…');
  });
});

describe('topNPlusOther (#345)', () => {
  const items = [
    { label: 'A', value: 100 },
    { label: 'B', value: 80 },
    { label: 'C', value: 60 },
    { label: 'D', value: 40 },
    { label: 'E', value: 20 },
  ];

  it('returns everything when items fit, sorted descending', () => {
    const r = topNPlusOther(items.slice(0, 3), 3);
    expect(r.other).toBeNull();
    expect(r.top.map((i) => i.label)).toEqual(['A', 'B', 'C']);
  });

  it('aggregates the tail into other', () => {
    const r = topNPlusOther(items, 3);
    expect(r.top.map((i) => i.label)).toEqual(['A', 'B', 'C']);
    expect(r.other).toBe(60);
  });

  it('handles ties, zeros and a single item', () => {
    expect(topNPlusOther([{ label: 'A', value: 0 }], 5).other).toBeNull();
    const r = topNPlusOther(
      [
        { label: 'A', value: 10 },
        { label: 'B', value: 10 },
        { label: 'C', value: 0 },
      ],
      1,
    );
    expect(r.top).toHaveLength(1);
    expect(r.other).toBe(10);
  });
});
