import { describe, expect, it } from 'vitest';

import { presetRange, shiftDays } from './filters';

describe('shiftDays', () => {
  it('shifts across month and year boundaries', () => {
    expect(shiftDays('2026-12-04', -29)).toBe('2026-11-05');
    expect(shiftDays('2027-01-01', -1)).toBe('2026-12-31');
    expect(shiftDays('2026-02-28', 1)).toBe('2026-03-01');
  });
});

describe('presetRange', () => {
  const today = '2026-12-04';

  it('all is unbounded', () => {
    expect(presetRange('all', today)).toEqual({});
  });

  it('thisMonth runs from the first of the month through today', () => {
    expect(presetRange('thisMonth', today)).toEqual({ from: '2026-12-01', to: '2026-12-04' });
  });

  it('last30 covers today and the 29 days before it', () => {
    expect(presetRange('last30', today)).toEqual({ from: '2026-11-05', to: '2026-12-04' });
  });
});
