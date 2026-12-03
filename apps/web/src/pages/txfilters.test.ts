import { describe, expect, it } from 'vitest';
import {
  applyTxFilterParams,
  emptyTxFilters,
  txFiltersFromSearch,
  txFiltersToSearch,
} from './TxFilters';

// #387: filters round-trip through the URL and become API params.
describe('transaction filter URL round trip (#387)', () => {
  it('search string -> state -> identical search string', () => {
    const state = txFiltersFromSearch({
      q: 'coffee',
      accountId: 'a1',
      from: '2026-01-01',
      to: '2026-02-01',
      categoryId: 'c1',
      tagId: 't1',
      min: '10',
      max: '99.5',
    });
    const qs = txFiltersToSearch(state);
    expect(txFiltersFromSearch(Object.fromEntries(new URLSearchParams(qs)))).toEqual(state);
  });

  it('empty filters produce no query string', () => {
    expect(txFiltersToSearch(emptyTxFilters)).toBe('');
    expect(txFiltersFromSearch({})).toEqual(emptyTxFilters);
  });

  it('API params carry minor-unit amount bounds and ignore unparseable ones', () => {
    const p = new URLSearchParams();
    applyTxFilterParams(
      p,
      { ...emptyTxFilters, minAmount: '12.5', maxAmount: 'not a number', q: 'x' },
      2,
    );
    expect(p.get('amountMin')).toBe('1250');
    expect(p.get('amountMax')).toBeNull();
    expect(p.get('q')).toBe('x');
  });

  it('three-decimal currencies keep their digits', () => {
    const p = new URLSearchParams();
    applyTxFilterParams(p, { ...emptyTxFilters, minAmount: '1.234' }, 3);
    expect(p.get('amountMin')).toBe('1234');
  });
});
