import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { addDays, addMonths, diffDays, weekday } from './dates.js';
import { adjustForWeekend, horizonEnd, occurrences } from './recurrence.js';

describe('dates', () => {
  it('weekday is correct and DST independent', () => {
    expect(weekday('2026-11-27')).toBe(5); // Friday
    expect(weekday('2026-03-29')).toBe(0); // Sunday, DST change day in many zones
    expect(addDays('2026-03-28', 1)).toBe('2026-03-29');
    expect(diffDays('2026-11-01', '2026-10-01')).toBe(31);
  });
  it('addMonths clamps to month end', () => {
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonths('2028-01-31', 1)).toBe('2028-02-29');
    expect(addMonths('2026-12-15', 2)).toBe('2027-02-15');
  });
  it('rejects invalid dates', () => {
    expect(() => addDays('2026-02-30', 1)).toThrow();
  });
});

describe('recurrence', () => {
  it('monthly on the 31st clamps and returns to the 31st', () => {
    const r = occurrences(
      { frequency: 'monthly', byMonthDay: 31, startDate: '2026-01-31' },
      '2026-01-01',
      '2026-05-31',
    );
    expect(r).toEqual(['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30', '2026-05-31']);
  });
  it.each([
    // A7/#385: 29th and 30th clamp into February and return to the nominal day after.
    [29, ['2026-01-29', '2026-02-28', '2026-03-29', '2026-04-29']],
    [30, ['2026-01-30', '2026-02-28', '2026-03-30', '2026-04-30']],
    [31, ['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30']],
  ])('monthly on the %ith clamps in February and returns', (day, expected) => {
    const r = occurrences(
      { frequency: 'monthly', byMonthDay: day, startDate: '2026-01-01' },
      '2026-01-01',
      '2026-04-30',
    );
    expect(r).toEqual(expected);
  });
  it('weekly occurrences never skip or double across the DST change weeks', () => {
    // US spring forward 2026-03-08; EU spring forward 2026-03-29. Dates are zone-free, so the
    // series is a plain 7-day walk either way.
    expect(
      occurrences({ frequency: 'weekly', startDate: '2026-03-01' }, '2026-03-01', '2026-03-29'),
    ).toEqual(['2026-03-01', '2026-03-08', '2026-03-15', '2026-03-22', '2026-03-29']);
    expect(
      occurrences({ frequency: 'weekly', startDate: '2026-10-25' }, '2026-10-25', '2026-11-08'),
    ).toEqual(['2026-10-25', '2026-11-01', '2026-11-08']);
  });
  it('weekend shift can cross a month end in both directions', () => {
    // 2026-01-31 and 2026-02-28 are Saturdays: next business day lands in the next month,
    // so January gets no occurrence and February/March each get one shifted one.
    const r = occurrences(
      {
        frequency: 'monthly',
        byMonthDay: 31,
        startDate: '2026-01-31',
        weekendAdjustment: 'next_business_day',
      },
      '2026-01-01',
      '2026-03-31',
    );
    expect(r).toEqual(['2026-02-01', '2026-03-01', '2026-03-31']);
    // Previous business day from Saturday 2026-08-01 is Thursday 2026-07-30 (Fri/Sat weekend).
    expect(adjustForWeekend('2026-08-01', 'previous_business_day')).toBe('2026-07-30');
  });
  it('leap year Feb 29', () => {
    const r = occurrences(
      { frequency: 'monthly', byMonthDay: 31, startDate: '2028-01-31' },
      '2028-02-01',
      '2028-02-29',
    );
    expect(r).toEqual(['2028-02-29']);
  });
  it('-1 means last day of month', () => {
    const r = occurrences(
      { frequency: 'monthly', byMonthDay: -1, startDate: '2026-01-05' },
      '2026-01-01',
      '2026-03-31',
    );
    expect(r).toEqual(['2026-01-31', '2026-02-28', '2026-03-31']);
  });
  it('quarterly = monthly x3', () => {
    const r = occurrences(
      { frequency: 'monthly', intervalCount: 3, startDate: '2026-01-15' },
      '2026-01-01',
      '2026-12-31',
    );
    expect(r).toEqual(['2026-01-15', '2026-04-15', '2026-07-15', '2026-10-15']);
  });
  it('monthly start after the anchor day skips the first month', () => {
    const r = occurrences(
      { frequency: 'monthly', byMonthDay: 5, startDate: '2026-01-20' },
      '2026-01-01',
      '2026-03-31',
    );
    expect(r).toEqual(['2026-02-05', '2026-03-05']);
  });
  it('yearly with Feb 29 start clamps in non-leap years', () => {
    const r = occurrences(
      { frequency: 'yearly', startDate: '2024-02-29' },
      '2024-01-01',
      '2028-12-31',
    );
    expect(r).toEqual(['2024-02-29', '2025-02-28', '2026-02-28', '2027-02-28', '2028-02-29']);
  });
  it('weekly and daily with interval', () => {
    expect(
      occurrences({ frequency: 'weekly', startDate: '2026-11-27' }, '2026-11-27', '2026-12-18'),
    ).toEqual(['2026-11-27', '2026-12-04', '2026-12-11', '2026-12-18']);
    expect(
      occurrences(
        { frequency: 'weekly', byWeekday: 1, startDate: '2026-11-27' },
        '2026-11-27',
        '2026-12-08',
      ),
    ).toEqual(['2026-11-30', '2026-12-07']);
    expect(
      occurrences(
        { frequency: 'daily', intervalCount: 2, startDate: '2026-01-01' },
        '2026-01-01',
        '2026-01-06',
      ),
    ).toEqual(['2026-01-01', '2026-01-03', '2026-01-05']);
  });
  it('once yields only the start date', () => {
    expect(
      occurrences({ frequency: 'once', startDate: '2026-05-05' }, '2026-01-01', '2027-01-01'),
    ).toEqual(['2026-05-05']);
    expect(
      occurrences({ frequency: 'once', startDate: '2026-05-05' }, '2026-06-01', '2027-01-01'),
    ).toEqual([]);
  });
  it('honors end date and max occurrences counted from the rule start', () => {
    expect(
      occurrences(
        { frequency: 'monthly', startDate: '2026-01-10', endDate: '2026-03-10' },
        '2026-01-01',
        '2027-01-01',
      ),
    ).toHaveLength(3);
    const rule = { frequency: 'monthly' as const, startDate: '2026-01-10', maxOccurrences: 3 };
    expect(occurrences(rule, '2026-03-01', '2027-01-01')).toEqual(['2026-03-10']);
  });
  it('weekend shift uses user weekend days (default Fri/Sat)', () => {
    // 2026-11-27 is Friday, 2026-11-28 Saturday
    expect(adjustForWeekend('2026-11-27', 'next_business_day')).toBe('2026-11-29'); // Sunday
    expect(adjustForWeekend('2026-11-28', 'previous_business_day')).toBe('2026-11-26'); // Thursday
    expect(adjustForWeekend('2026-11-27', 'none')).toBe('2026-11-27');
    expect(adjustForWeekend('2026-11-28', 'next_business_day', [6, 0])).toBe('2026-11-30');
    expect(() =>
      adjustForWeekend('2026-11-28', 'next_business_day', [0, 1, 2, 3, 4, 5, 6]),
    ).toThrow();
  });
  it('weekend adjustment applies to occurrences', () => {
    const r = occurrences(
      {
        frequency: 'monthly',
        byMonthDay: 27,
        startDate: '2026-11-01',
        weekendAdjustment: 'previous_business_day',
      },
      '2026-11-01',
      '2026-11-30',
    );
    expect(r).toEqual(['2026-11-26']);
  });
  it('is stable: regenerating an overlapping window gives the same dates', () => {
    const rule = { frequency: 'monthly' as const, byMonthDay: 31, startDate: '2026-01-31' };
    const a = occurrences(rule, '2026-01-01', '2026-12-31');
    const b = occurrences(rule, '2026-06-01', '2026-12-31');
    expect(a.filter((d) => d >= '2026-06-01')).toEqual(b);
  });
  it('horizon: 12 months monthly/yearly, 90 days daily/weekly', () => {
    expect(horizonEnd({ frequency: 'monthly' }, '2026-11-27')).toBe('2027-11-27');
    expect(horizonEnd({ frequency: 'weekly' }, '2026-11-27')).toBe('2027-02-25');
  });
});

describe('recurrence properties', () => {
  it('always yields strictly increasing distinct due dates', () => {
    const freq = fc.constantFrom('daily', 'weekly', 'monthly', 'yearly') as fc.Arbitrary<
      'daily' | 'weekly' | 'monthly' | 'yearly'
    >;
    fc.assert(
      fc.property(
        freq,
        fc.integer({ min: 1, max: 4 }),
        fc.option(fc.integer({ min: 1, max: 31 }), { nil: undefined }),
        fc.integer({ min: 0, max: 3000 }),
        fc.constantFrom('none', 'previous_business_day', 'next_business_day') as fc.Arbitrary<
          'none' | 'previous_business_day' | 'next_business_day'
        >,
        (frequency, intervalCount, byMonthDay, offset, weekendAdjustment) => {
          const start = addDays('2020-01-01', offset);
          const rule = {
            frequency,
            intervalCount,
            startDate: start,
            weekendAdjustment,
            ...(byMonthDay !== undefined && (frequency === 'monthly' || frequency === 'yearly')
              ? { byMonthDay }
              : {}),
          };
          const out = occurrences(rule, start, addDays(start, 1500));
          for (let i = 1; i < out.length; i++)
            expect((out[i] as string) > (out[i - 1] as string)).toBe(true);
        },
      ),
    );
  });
});
