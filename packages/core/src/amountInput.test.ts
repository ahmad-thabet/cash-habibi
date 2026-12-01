import { describe, expect, it } from 'vitest';
import { parseAmountInput } from './amountInput.js';

const ok = (t: string, d: number, minor: string) =>
  expect(parseAmountInput(t, d)).toEqual({ ok: true, minor });
const bad = (t: string, d: number, reason: string) =>
  expect(parseAmountInput(t, d)).toEqual({ ok: false, reason });

describe('parseAmountInput', () => {
  it('parses plain and grouped amounts at every exponent', () => {
    ok('12.5', 2, '1250');
    ok('1,234.56', 2, '123456');
    ok('1.234,56', 2, '123456');
    ok('1,234', 2, '123400');
    ok('1,234,567', 0, '1234567');
    ok('500', 0, '500');
    ok('1.234', 3, '1234');
    ok('-0', 2, '0');
    ok('-3.5', 2, '-350');
    ok('99999999999999999999.99', 2, '9999999999999999999999');
  });
  it('accepts Arabic-Indic digits and separators', () => {
    ok('١٢٫٥٠', 2, '1250');
    ok('١٬٢٣٤٫٥٠', 2, '123450');
  });
  it('reports instead of guessing', () => {
    bad('1.234', 2, 'too_many_decimals');
    bad('1,5', 2, 'ambiguous');
    bad('', 2, 'empty');
    bad('abc', 2, 'invalid');
    bad('1.2.3', 2, 'invalid');
    bad('12.5', 0, 'too_many_decimals');
  });
});
