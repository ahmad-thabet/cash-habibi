import { afterEach, describe, expect, it, vi } from 'vitest';
import { daysAgo, setUserTimezone, today, formatDate } from './dates';

describe('today follows the user time zone', () => {
  afterEach(() => {
    vi.useRealTimers();
    setUserTimezone(undefined);
  });
  it('is the next day in Amman while UTC is still the previous day', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-02T22:30:00Z'));
    setUserTimezone('Asia/Amman');
    expect(today()).toBe('2026-12-03');
    expect(daysAgo(1)).toBe('2026-12-02');
    setUserTimezone('UTC');
    expect(today()).toBe('2026-12-02');
  });
  it('ignores an unknown zone', () => {
    setUserTimezone('Not/AZone');
    expect(today()).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});

describe('formatDate (#392)', () => {
  it('formats ISO, day-first and month-first without touching time zones', () => {
    expect(formatDate('2026-12-31', 'ymd')).toBe('2026-12-31');
    expect(formatDate('2026-12-31', 'dmy')).toBe('31/12/2026');
    expect(formatDate('2026-12-31', 'mdy')).toBe('12/31/2026');
    expect(formatDate('2026-01-05', 'dmy')).toBe('05/01/2026');
  });
  it('defaults to ISO and passes through non-ISO text unchanged', () => {
    expect(formatDate('2026-12-31')).toBe('2026-12-31');
    expect(formatDate('not a date')).toBe('not a date');
  });
});
