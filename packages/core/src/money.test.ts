import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  add,
  allocate,
  compare,
  divRoundHalfAwayFromZero,
  formatMoney,
  fromJson,
  money,
  parseMoney,
  sub,
  sum,
  toJson,
} from './money.js';

describe('Money', () => {
  it('adds, subtracts, compares', () => {
    expect(add(money(5n, 'USD'), money(7n, 'USD')).amount).toBe(12n);
    expect(sub(money(5n, 'USD'), money(7n, 'USD')).amount).toBe(-2n);
    expect(compare(money(5n, 'USD'), money(7n, 'USD'))).toBe(-1);
    expect(sum([money(1n, 'JOD'), money(2n, 'JOD')], 'JOD').amount).toBe(3n);
  });
  it('rejects currency mismatch', () => {
    expect(() => add(money(1n, 'USD'), money(1n, 'JOD'))).toThrow(/mismatch/);
  });
  it('handles minor units for JOD/USD/ILS/JPY', () => {
    expect(parseMoney('12.500', 'JOD').amount).toBe(12500n);
    expect(parseMoney('12.5', 'JOD').amount).toBe(12500n);
    expect(parseMoney('12.50', 'USD').amount).toBe(1250n);
    expect(parseMoney('-3.25', 'ILS').amount).toBe(-325n);
    expect(parseMoney('500', 'JPY').amount).toBe(500n);
    expect(() => parseMoney('1.234', 'USD')).toThrow(/decimals/);
    expect(() => parseMoney('1.5', 'JPY')).toThrow(/decimals/);
    expect(formatMoney(money(12500n, 'JOD'))).toBe('12.500');
    expect(formatMoney(money(-5n, 'USD'))).toBe('-0.05');
    expect(formatMoney(money(500n, 'JPY'))).toBe('500');
  });
  it.each([
    ['1500', 'JPY', 1500n],
    ['12.34', 'USD', 1234n],
    ['12.345', 'KWD', 12345n],
    ['-12.345', 'KWD', -12345n],
    ['90071992547409.93', 'USD', 9007199254740993n],
  ] as const)('round-trips %s %s without losing minor units', (text, currency, minor) => {
    const parsed = parseMoney(text, currency);
    expect(parsed.amount).toBe(minor);
    expect(formatMoney(fromJson(toJson(parsed)))).toBe(text);
  });
  it('rejects excess KWD precision and sums ten dimes exactly', () => {
    expect(() => parseMoney('12.3456', 'KWD')).toThrow(/max 3/);
    expect(
      sum(
        Array.from({ length: 10 }, () => parseMoney('0.10', 'USD')),
        'USD',
      ).amount,
    ).toBe(100n);
  });
  it('rounds half away from zero', () => {
    expect(divRoundHalfAwayFromZero(5n, 2n)).toBe(3n);
    expect(divRoundHalfAwayFromZero(-5n, 2n)).toBe(-3n);
    expect(divRoundHalfAwayFromZero(4n, 3n)).toBe(1n);
    expect(divRoundHalfAwayFromZero(-4n, 3n)).toBe(-1n);
    expect(divRoundHalfAwayFromZero(5n, -2n)).toBe(-3n);
    expect(() => divRoundHalfAwayFromZero(1n, 0n)).toThrow();
  });
  it('transports amounts as strings', () => {
    expect(toJson(money(12500n, 'JOD'))).toEqual({ amount: '12500', currency: 'JOD' });
    expect(fromJson({ amount: '-7', currency: 'USD' }).amount).toBe(-7n);
    expect(() => fromJson({ amount: 12 as unknown as string, currency: 'USD' })).toThrow();
  });
  it('allocate: split sums always equal the parent', () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: -1_000_000_000n, max: 1_000_000_000n }),
        fc
          .array(fc.bigInt({ min: 0n, max: 1000n }), { minLength: 1, maxLength: 12 })
          .filter((w) => w.some((x) => x > 0n)),
        (total, weights) => {
          const parts = allocate(money(total, 'USD'), weights);
          expect(parts.reduce((a, p) => a + p.amount, 0n)).toBe(total);
          expect(parts).toHaveLength(weights.length);
        },
      ),
    );
  });
  it('allocate splits evenly with remainder to the first parts', () => {
    expect(allocate(money(100n, 'USD'), [1n, 1n, 1n]).map((p) => p.amount)).toEqual([
      34n,
      33n,
      33n,
    ]);
  });
});
