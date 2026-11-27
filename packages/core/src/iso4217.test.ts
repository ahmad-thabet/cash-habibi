import { describe, expect, it } from 'vitest';
import { defaultCurrencies } from './currencies.js';
import { ISO_4217 } from './iso4217.js';

describe('ISO 4217 table', () => {
  it('has correct minor units for the currencies that matter', () => {
    for (const [c, d] of [
      ['JOD', 3],
      ['KWD', 3],
      ['BHD', 3],
      ['OMR', 3],
      ['JPY', 0],
      ['KRW', 0],
      ['USD', 2],
      ['ILS', 2],
      ['EUR', 2],
      ['EGP', 2],
    ] as const) {
      expect(defaultCurrencies.digits(c)).toBe(d);
    }
  });
  it('codes are unique, three letters, digits 0..4', () => {
    const codes = ISO_4217.map((c) => c.code);
    expect(new Set(codes).size).toBe(codes.length);
    for (const c of ISO_4217) {
      expect(c.code).toMatch(/^[A-Z]{3}$/);
      expect(c.digits).toBeGreaterThanOrEqual(0);
      expect(c.digits).toBeLessThanOrEqual(4);
    }
  });
});
