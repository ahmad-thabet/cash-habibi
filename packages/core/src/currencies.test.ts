import { describe, expect, it } from 'vitest';
import { CurrencyRegistry, defaultCurrencies, SEED_CURRENCIES } from './currencies.js';
import { ISO_4217 } from './iso4217.js';

describe('CurrencyRegistry', () => {
  it('defaults to the full ISO 4217 table', () => {
    for (const c of ISO_4217) expect(defaultCurrencies.get(c.code)).toEqual(c);
  });

  it('can be built from the seed table alone', () => {
    const r = new CurrencyRegistry(SEED_CURRENCIES);
    expect(r.digits('JOD')).toBe(3);
    expect(r.digits('JPY')).toBe(0);
    expect(() => r.get('XAU')).toThrow(/Unknown currency: XAU/);
  });

  it('register() accepts a new currency and get() returns it', () => {
    const r = new CurrencyRegistry([]);
    r.register({ code: 'XAU', name: 'Gold (troy ounce)', digits: 3 });
    expect(r.get('XAU')).toEqual({ code: 'XAU', name: 'Gold (troy ounce)', digits: 3 });
  });

  it('register() rejects malformed codes', () => {
    const r = new CurrencyRegistry([]);
    for (const code of ['usd', 'US', 'USDD', 'US1', '']) {
      expect(() => r.register({ code, name: 'x', digits: 2 }), code).toThrow(
        /Invalid currency code/,
      );
    }
  });

  it('register() rejects out-of-range digits', () => {
    const r = new CurrencyRegistry([]);
    for (const digits of [-1, 9, 2.5, Number.NaN]) {
      expect(() => r.register({ code: 'XXX', name: 'x', digits }), String(digits)).toThrow(
        /Invalid minor unit digits/,
      );
    }
  });

  it('get() throws for unknown codes and names the code', () => {
    expect(() => defaultCurrencies.get('ZZZ')).toThrow(/Unknown currency: ZZZ/);
  });

  it('digits() delegates to get()', () => {
    expect(defaultCurrencies.digits('KWD')).toBe(3);
    expect(() => defaultCurrencies.digits('ZZZ')).toThrow(/Unknown currency/);
  });

  it('seed table codes are unique and match ISO minor units', () => {
    const codes = SEED_CURRENCIES.map((c) => c.code);
    expect(new Set(codes).size).toBe(codes.length);
    const iso = new Map(ISO_4217.map((c) => [c.code, c.digits]));
    for (const c of SEED_CURRENCIES) expect(iso.get(c.code), c.code).toBe(c.digits);
  });
});
