/**
 * Pure math for the accessible SVG chart kit (#342). Scales, tick generation, narrow-screen
 * bucketing and text-summary facts. The web layer turns these into pixels and localized
 * sentences; nothing here touches the DOM, i18n or money formatting (callers pass plain numbers
 * and format the results).
 */

/** One category on a chart axis. A null value is a gap (e.g. a date missing a rate). */
export interface ChartPoint {
  label: string;
  value: number | null;
}

/** Maps [d0, d1] onto [r0, r1]. A degenerate domain pins every value to the range midpoint. */
export function linearScale(
  d0: number,
  d1: number,
  r0: number,
  r1: number,
): (v: number) => number {
  if (d0 === d1) return () => (r0 + r1) / 2;
  const k = (r1 - r0) / (d1 - d0);
  return (v) => r0 + (v - d0) * k;
}

/**
 * "Nice" axis ticks covering [min, max]: steps of 1, 2, 2.5, 5 or 10 times a power of ten, about
 * `target` of them, aligned to zero so a range spanning zero has a tick there. Ticks fall inside
 * the range; a single-value range yields that one value.
 */
export function niceTicks(min: number, max: number, target: number): number[] {
  if (!Number.isFinite(min) || !Number.isFinite(max) || target < 1) return [];
  const lo = Math.min(min, max);
  const hi = Math.max(min, max);
  if (lo === hi) return [lo];
  const rawStep = (hi - lo) / Math.max(1, target);
  const mag = 10 ** Math.floor(Math.log10(rawStep));
  let step = 10 * mag;
  for (const m of [1, 2, 2.5, 5, 10]) {
    if (m * mag >= rawStep) {
      step = m * mag;
      break;
    }
  }
  const round = (v: number) => Number(v.toPrecision(12));
  const ticks: number[] = [];
  for (let v = Math.ceil(lo / step - 1e-9) * step; v <= hi + step * 1e-9; v += step) {
    ticks.push(round(v));
  }
  return ticks;
}

/** How many value-axis ticks fit a chart width: fewer under 480px, never fewer than 2. */
export function axisTickCount(widthPx: number): number {
  if (!Number.isFinite(widthPx) || widthPx <= 0) return 4;
  return Math.max(2, Math.min(6, Math.floor(widthPx / 120)));
}

/** How many category buckets fit legibly: one bucket needs about 28px, never fewer than 2. */
export function maxBuckets(widthPx: number): number {
  if (!Number.isFinite(widthPx) || widthPx <= 0) return 2;
  return Math.max(2, Math.floor(widthPx / 28));
}

export type BucketReduce = 'sum' | 'avg' | 'last';

/**
 * Aggregates points into at most `max` consecutive buckets so narrow screens stay legible. A
 * bucket's label is "first–last" of its range (the single label for a one-point bucket). Nulls
 * stay gaps: a bucket of only nulls has a null value, otherwise nulls are left out of the
 * reduction.
 */
export function bucketize(points: ChartPoint[], max: number, reduce: BucketReduce = 'sum'): ChartPoint[] {
  if (max < 1 || points.length <= max) return points;
  const size = Math.ceil(points.length / max);
  const out: ChartPoint[] = [];
  for (let i = 0; i < points.length; i += size) {
    const group = points.slice(i, i + size);
    const vals = group.map((g) => g.value).filter((v): v is number => v !== null);
    let value: number | null = null;
    if (vals.length > 0) {
      if (reduce === 'sum') value = vals.reduce((a, b) => a + b, 0);
      else if (reduce === 'avg') value = vals.reduce((a, b) => a + b, 0) / vals.length;
      else value = vals[vals.length - 1]!;
    }
    const first = group[0]!;
    const last = group[group.length - 1]!;
    out.push({ label: group.length === 1 ? first.label : `${first.label}–${last.label}`, value });
  }
  return out;
}

export type ChartTrend = 'up' | 'down' | 'flat' | 'none';

/** The facts behind a chart's generated text summary; the web layer localizes the sentence. */
export interface ChartSummary {
  /** Points that have a value. */
  count: number;
  first: ChartPoint | null;
  last: ChartPoint | null;
  min: ChartPoint | null;
  max: ChartPoint | null;
  /** first value vs last value; 'none' with no values, 'flat' when equal or only one value. */
  trend: ChartTrend;
}

/** Summarizes a series, ignoring gaps. Min/max are the first point reaching that value. */
export function summarize(points: ChartPoint[]): ChartSummary {
  const vals = points.filter((p): p is { label: string; value: number } => p.value !== null);
  const none: ChartSummary = { count: 0, first: null, last: null, min: null, max: null, trend: 'none' };
  if (vals.length === 0) return none;
  let min = vals[0]!;
  let max = vals[0]!;
  for (const p of vals) {
    if (p.value < min.value) min = p;
    if (p.value > max.value) max = p;
  }
  const first = vals[0]!;
  const last = vals[vals.length - 1]!;
  const trend: ChartTrend =
    vals.length < 2 || first.value === last.value ? 'flat' : last.value > first.value ? 'up' : 'down';
  return { count: vals.length, first, last, min, max, trend };
}

/** Truncates an axis label for narrow charts; the full text stays available in the table view. */
export function truncateLabel(label: string, maxChars: number): string {
  if (label.length <= maxChars) return label;
  return `${label.slice(0, Math.max(0, maxChars - 1)).trimEnd()}…`;
}

/**
 * Top-N-plus-"other" grouping for ranked bar charts (#345): items sorted by value descending;
 * the first n stay, the rest sum into `other` (null when everything fits). The caller localizes
 * the "other" label.
 */
export function topNPlusOther(
  items: { label: string; value: number }[],
  n: number,
): { top: { label: string; value: number }[]; other: number | null } {
  const sorted = [...items].sort((a, b) => b.value - a.value);
  if (sorted.length <= n) return { top: sorted, other: null };
  return { top: sorted.slice(0, n), other: sorted.slice(n).reduce((a, i) => a + i.value, 0) };
}
