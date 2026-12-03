import { afterEach, describe, expect, it, vi } from 'vitest';
import { daysAgo, setUserTimezone, today } from './dates';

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
