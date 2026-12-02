import { describe, expect, it } from 'vitest';
import { previousRange, valueDelta } from './compare.js';
import { parseReportSearch } from './reports-search.js';

describe('previousRange', () => {
  it('maps whole months to the same number of whole months before', () => {
    expect(previousRange('2026-03-01', '2026-03-31')).toEqual({ from: '2026-02-01', to: '2026-02-28' });
    expect(previousRange('2026-01-01', '2026-03-31')).toEqual({ from: '2025-10-01', to: '2025-12-31' });
  });

  it('handles leap years and month ends', () => {
    expect(previousRange('2024-03-01', '2024-03-31')).toEqual({ from: '2024-02-01', to: '2024-02-29' });
    expect(previousRange('2024-04-01', '2024-04-30')).toEqual({ from: '2024-03-01', to: '2024-03-31' });
  });

  it('crosses the year boundary', () => {
    expect(previousRange('2026-01-01', '2026-01-31')).toEqual({ from: '2025-12-01', to: '2025-12-31' });
  });

  it('uses the same day count for a custom window', () => {
    expect(previousRange('2026-03-10', '2026-03-19')).toEqual({ from: '2026-02-28', to: '2026-03-09' });
    expect(previousRange('2026-05-05', '2026-05-05')).toEqual({ from: '2026-05-04', to: '2026-05-04' });
    expect(previousRange('2025-01-01', '2025-12-30')).toEqual({ from: '2024-01-03', to: '2024-12-31' });
  });

  it('rejects a reversed window', () => {
    expect(() => previousRange('2026-02-01', '2026-01-01')).toThrow();
  });
});

describe('valueDelta', () => {
  it('computes change and one-decimal percent in integers', () => {
    expect(valueDelta('12000', '10000')).toEqual({ change: '2000', pct: '20.0' });
    expect(valueDelta('9500', '10000')).toEqual({ change: '-500', pct: '-5.0' });
    expect(valueDelta('1', '3')).toEqual({ change: '-2', pct: '-66.7' });
  });

  it('has no percent when the previous value is zero', () => {
    expect(valueDelta('500', '0')).toEqual({ change: '500', pct: null });
  });

  it('keeps direction for a negative previous value', () => {
    expect(valueDelta('-500', '-1000')).toEqual({ change: '500', pct: '50.0' });
  });
});

describe('compare search param', () => {
  it('reads compare=1 only', () => {
    expect(parseReportSearch({ compare: '1' })).toEqual({ compare: true });
    expect(parseReportSearch({ compare: '0' })).toEqual({});
    expect(parseReportSearch({})).toEqual({});
  });
});
