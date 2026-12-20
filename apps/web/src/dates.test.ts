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
  it.each([
    ['Europe/Berlin', '2027-03-29T00:30:00+02:00', '2027-03-29', '2027-03-28'],
    ['Europe/Berlin', '2027-10-31T23:45:00+01:00', '2027-10-31', '2027-10-30'],
    ['America/Los_Angeles', '2026-12-31T23:30:00-08:00', '2026-12-31', '2026-12-30'],
    ['Asia/Riyadh', '2027-01-01T00:30:00+03:00', '2027-01-01', '2026-12-31'],
  ])('steps back a calendar date in %s at %s', (tz, instant, current, previous) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(instant));
    setUserTimezone(tz);
    expect(today()).toBe(current);
    expect(daysAgo(1)).toBe(previous);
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
