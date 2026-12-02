import { describe, expect, it } from 'vitest';
import { matchPreset, presetRange, REPORT_PRESETS } from './report-presets.js';

describe('presetRange', () => {
  it('resolves this month and year to date against today', () => {
    expect(presetRange('this-month', '2026-02-28')).toEqual({ from: '2026-02-01', to: '2026-02-28' });
    expect(presetRange('ytd', '2026-01-05')).toEqual({ from: '2026-01-01', to: '2026-01-05' });
    expect(presetRange('ytd', '2026-12-31')).toEqual({ from: '2026-01-01', to: '2026-12-31' });
  });

  it('resolves rolling month windows across year boundaries', () => {
    expect(presetRange('3m', '2026-03-15')).toEqual({ from: '2026-01-01', to: '2026-03-15' });
    expect(presetRange('3m', '2026-01-10')).toEqual({ from: '2025-11-01', to: '2026-01-10' });
    expect(presetRange('6m', '2026-02-28')).toEqual({ from: '2025-09-01', to: '2026-02-28' });
    expect(presetRange('12m', '2026-06-30')).toEqual({ from: '2025-07-01', to: '2026-06-30' });
  });
});

describe('matchPreset', () => {
  it('round-trips every preset and rejects custom windows', () => {
    // 2026-08-15 keeps every preset's window distinct (in January this-month equals ytd, etc.).
    const today = '2026-08-15';
    for (const p of REPORT_PRESETS) {
      const r = presetRange(p, today);
      expect(matchPreset(r.from, r.to, today)).toBe(p);
    }
    expect(matchPreset('2026-01-02', '2026-01-30', today)).toBeNull();
    expect(matchPreset('2025-12-01', '2025-12-31', today)).toBeNull();
  });
});
