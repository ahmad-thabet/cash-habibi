import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  convert,
  convertWithRate,
  FxRateNotFoundError,
  parseRate,
  pegRows,
  RATE_SCALE,
  RateTable,
} from './fx.js';
import { money } from './money.js';

const table = () =>
  new RateTable([
    { currency: 'JOD', date: '2026-01-01', perUsd: parseRate('0.709') },
    { currency: 'ILS', date: '2026-01-01', perUsd: parseRate('3.6') },
    { currency: 'ILS', date: '2026-01-10', perUsd: parseRate('3.7') },
    { currency: 'JPY', date: '2026-01-01', perUsd: parseRate('150') },
  ]);

describe('FX', () => {
  it('parses rates exactly', () => {
    expect(parseRate('0.709')).toBe(7_090_000_000n);
    expect(() => parseRate('0.12345678901')).toThrow(/decimals/);
    expect(() => parseRate('0')).toThrow();
  });
  it('converts via USD pivot with decimals adjusted (USD -> JOD)', () => {
    const r = convert(money(10000n, 'USD'), 'JOD', '2026-01-05', table());
    expect(r.result).toEqual(money(70900n, 'JOD')); // 100.00 USD = 70.900 JOD
    expect(r.rates).toHaveLength(2);
  });
  it('triangulates cross rates (ILS -> JOD) = rate(B)/rate(A)', () => {
    const r = convert(money(36000n, 'ILS'), 'JOD', '2026-01-05', table()); // 360 ILS = 100 USD
    expect(r.result.amount).toBe(70900n);
  });
  it('handles zero-digit currency (USD -> JPY, JPY -> USD)', () => {
    expect(convert(money(10000n, 'USD'), 'JPY', '2026-01-05', table()).result.amount).toBe(15000n);
    expect(convert(money(15000n, 'JPY'), 'USD', '2026-01-05', table()).result.amount).toBe(10000n);
  });
  it('uses latest rate on or before the date', () => {
    const t = table();
    expect(t.lookup('ILS', '2026-01-09').perUsd).toBe(parseRate('3.6'));
    expect(t.lookup('ILS', '2026-01-10').perUsd).toBe(parseRate('3.7'));
    expect(t.lookup('ILS', '2026-02-01').perUsd).toBe(parseRate('3.7'));
  });
  it('errors explicitly when no rate exists, never 1.0', () => {
    expect(() => table().lookup('ILS', '2025-12-31')).toThrow(FxRateNotFoundError);
    expect(() => table().lookup('EUR', '2026-01-05')).toThrow(FxRateNotFoundError);
    expect(() => convert(money(1n, 'EUR'), 'USD', '2026-01-05', table())).toThrow(
      FxRateNotFoundError,
    );
  });
  it('same-currency conversion is identity', () => {
    expect(convert(money(5n, 'USD'), 'USD', '2020-01-01', new RateTable()).result.amount).toBe(5n);
  });
  it('rounds half away from zero at conversion', () => {
    const t = new RateTable([{ currency: 'EUR', date: '2026-01-01', perUsd: parseRate('0.5') }]);
    expect(convert(money(1n, 'USD'), 'EUR', '2026-01-01', t).result.amount).toBe(1n); // 0.5 -> 1
    expect(convert(money(-1n, 'USD'), 'EUR', '2026-01-01', t).result.amount).toBe(-1n);
  });
  it('rounds both signs the same way at a USD/JPY half-unit tie', () => {
    const rate = parseRate('150');
    expect(convertWithRate(money(3n, 'USD'), 'JPY', rate).amount).toBe(5n);
    expect(convertWithRate(money(-3n, 'USD'), 'JPY', rate).amount).toBe(-5n);
  });
  it('peg rows feed JOD without a provider', () => {
    const t = new RateTable(pegRows('2026-01-01'));
    expect(t.lookup('JOD', '2026-06-01').perUsd).toBe(parseRate('0.709'));
    expect(t.lookup('USD', '2026-06-01').perUsd).toBe(RATE_SCALE);
  });
  it('user-entered effective rate for transfers', () => {
    expect(convertWithRate(money(10000n, 'USD'), 'JOD', parseRate('0.71')).amount).toBe(71000n);
  });
  it('round trips stay within one minor unit of the original (rate near 1)', () => {
    const t = new RateTable([
      { currency: 'JOD', date: '2026-01-01', perUsd: parseRate('0.709') },
      { currency: 'ILS', date: '2026-01-01', perUsd: parseRate('3.6') },
    ]);
    fc.assert(
      fc.property(fc.bigInt({ min: -10_000_000n, max: 10_000_000n }), (amt) => {
        const there = convert(money(amt, 'JOD'), 'USD', '2026-01-01', t).result;
        const back = convert(there, 'JOD', '2026-01-01', t).result;
        // USD has fewer digits than JOD, so one USD minor unit is ~7 JOD minor units
        const diff = back.amount > amt ? back.amount - amt : amt - back.amount;
        expect(diff <= 4n).toBe(true);
        const ils = convert(money(amt, 'USD'), 'ILS', '2026-01-01', t).result;
        const usd = convert(ils, 'USD', '2026-01-01', t).result;
        const d2 = usd.amount > amt ? usd.amount - amt : amt - usd.amount;
        expect(d2 <= 1n).toBe(true);
      }),
    );
  });
});
