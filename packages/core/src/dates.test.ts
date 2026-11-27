import { describe, expect, it } from 'vitest';
import { addDays, addMonths, daysInMonth, isLeapYear, todayIn, weekday } from './dates.js';

describe('dates (Temporal)', () => {
  it('leap years and month lengths', () => {
    expect(isLeapYear(2028)).toBe(true);
    expect(isLeapYear(2100)).toBe(false);
    expect(daysInMonth(2026, 2)).toBe(28);
    expect(daysInMonth(2028, 2)).toBe(29);
  });
  it('weekday maps Sunday to 0', () => {
    expect(weekday('2026-11-29')).toBe(0);
    expect(weekday('2026-11-28')).toBe(6);
  });
  it('today depends on the user timezone, not the server', () => {
    const now = new Date('2026-11-27T22:30:00Z');
    expect(todayIn('Asia/Amman', now)).toBe('2026-11-28'); // UTC+3 in winter
    expect(todayIn('America/Los_Angeles', now)).toBe('2026-11-27');
  });
  it('adding days across DST boundaries never skips or repeats a day', () => {
    expect(addDays('2026-03-26', 1)).toBe('2026-03-27');
    expect(addDays('2026-10-24', 2)).toBe('2026-10-26');
    expect(addMonths('2026-03-31', 1)).toBe('2026-04-30');
  });
});
