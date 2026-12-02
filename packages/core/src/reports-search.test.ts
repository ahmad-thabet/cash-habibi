import { describe, expect, it } from 'vitest';
import { parseReportSearch, reportQueryString } from './reports-search.js';

describe('parseReportSearch', () => {
  it('passes through a valid window and currency', () => {
    expect(parseReportSearch({ from: '2026-01-01', to: '2026-03-31', currency: 'eur' })).toEqual({
      from: '2026-01-01',
      to: '2026-03-31',
      currency: 'EUR',
    });
  });

  it('drops invalid dates, non-dates and bad currencies instead of guessing', () => {
    expect(parseReportSearch({ from: '2026-13-01', to: 'not-a-date', currency: 'eur1' })).toEqual(
      {},
    );
    expect(parseReportSearch({ from: ['2026-01-01'], currency: 'US' })).toEqual({});
    expect(parseReportSearch({})).toEqual({});
  });

  it('ignores a swapped window but keeps a valid currency', () => {
    expect(parseReportSearch({ from: '2026-03-31', to: '2026-01-01', currency: 'USD' })).toEqual({
      currency: 'USD',
    });
  });
});

describe('reportQueryString', () => {
  it('serializes set params only', () => {
    expect(reportQueryString({ from: '2026-01-01', to: '2026-03-31', currency: 'USD' })).toBe(
      'from=2026-01-01&to=2026-03-31&currency=USD',
    );
    expect(reportQueryString({})).toBe('');
    expect(reportQueryString({ currency: 'EUR' })).toBe('currency=EUR');
  });
});
