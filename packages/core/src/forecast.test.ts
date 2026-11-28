import { describe, expect, it } from 'vitest';
import { forecastEvents, projectBalance, type ForecastRule } from './forecast.js';

const rent: ForecastRule = {
  direction: 'expense',
  amount: 1000n,
  recurrence: { frequency: 'monthly', byMonthDay: 1, startDate: '2026-01-01' },
};
const pay: ForecastRule = {
  direction: 'income',
  amount: 2500n,
  recurrence: { frequency: 'monthly', byMonthDay: 15, startDate: '2026-01-15' },
};

describe('cash flow forecast (core)', () => {
  it('expands monthly rules, signs by direction and projects a running balance', () => {
    const ev = [
      ...forecastEvents(rent, [], '2026-03-02', '2026-06-01'),
      ...forecastEvents(pay, [], '2026-03-02', '2026-06-01'),
    ];
    const r = projectBalance(500n, '2026-03-02', ev);
    expect(r.points.map((p) => [p.date, p.balance])).toEqual([
      ['2026-03-15', 3000n],
      ['2026-04-01', 2000n],
      ['2026-04-15', 4500n],
      ['2026-05-01', 3500n],
      ['2026-05-15', 6000n],
      ['2026-06-01', 5000n],
    ]);
    expect(r.lowest).toEqual({ date: '2026-03-02', balance: 500n });
    expect(r.firstBelowZero).toBeNull();
  });
  it('honors weekend shifting and does not double count materialized rows', () => {
    // 2026-08-01 is a Saturday; default weekend is Fri/Sat, so the next business day is Sunday.
    const shifted: ForecastRule = {
      ...rent,
      recurrence: { ...rent.recurrence, weekendAdjustment: 'next_business_day' },
    };
    const ev = forecastEvents(shifted, [], '2026-07-15', '2026-08-31');
    expect(ev.map((e) => e.date)).toEqual(['2026-08-02']);
    const known = [
      { dueDate: '2026-08-02', status: 'pending', expectedAmount: 1200n },
      { dueDate: '2026-09-01', status: 'paid', expectedAmount: 1000n },
    ];
    const k = forecastEvents(shifted, known, '2026-07-15', '2026-09-30');
    expect(k).toEqual([{ date: '2026-08-02', amount: -1200n }]);
  });
  it('flags the first date below zero and skips rules past their end date', () => {
    const ended: ForecastRule = {
      ...rent,
      recurrence: { ...rent.recurrence, endDate: '2026-03-31' },
    };
    expect(forecastEvents(ended, [], '2026-04-01', '2026-12-31')).toEqual([]);
    const r = projectBalance(
      1500n,
      '2026-03-02',
      forecastEvents(rent, [], '2026-03-02', '2026-06-01'),
    );
    expect(r.firstBelowZero).toBe('2026-05-01');
    expect(r.lowest.balance).toBe(-1500n);
  });
});
