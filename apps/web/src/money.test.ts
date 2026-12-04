import { describe, expect, it } from 'vitest';
import { convertWithRate, effectiveRate, formatMinor, parseMajor } from './money';

describe('money helpers', () => {
  it('formats minor units without floats', () => {
    expect(formatMinor('1234567', 3)).toBe('1,234.567');
    expect(formatMinor('-5', 2)).toBe('-0.05');
    expect(formatMinor('900719925474099312', 2)).toBe('9,007,199,254,740,993.12');
    expect(formatMinor('1500', 0)).toBe('1,500');
  });
  it('parses decimal input exactly', () => {
    expect(parseMajor('12.5', 3)).toBe('12500');
    expect(parseMajor('-0.05', 2)).toBe('-5');
    expect(parseMajor('1,000', 2)).toBe('100000');
    expect(parseMajor('1.234', 2)).toBeNull();
    expect(parseMajor('abc', 2)).toBeNull();
  });
  it('derives the effective transfer rate from both amounts', () => {
    // 100.000 JOD -> 140.00 USD
    expect(effectiveRate('100000', 3, '14000', 2)).toBe('1.4000000000');
    // 1 USD -> 3.6 ILS and back, odd ratios round to 10 places
    expect(effectiveRate('100', 2, '360', 2)).toBe('3.6000000000');
    expect(effectiveRate('1', 0, '3', 0)).toBe('3.0000000000');
    expect(effectiveRate('3', 0, '1', 0)).toBe('0.3333333333');
    // same digits: plain ratio
    expect(effectiveRate('700', 2, '100', 2)).toBe('0.1428571429');
  });
});

describe('convertWithRate', () => {
  it('converts minor units with a decimal rate, rounding half away from zero', () => {
    expect(convertWithRate('10000', 2, 2, '3.65')).toBe('36500');
    expect(convertWithRate('-10000', 2, 3, '3.6')).toBe('-360000');
    expect(convertWithRate('1', 0, 2, '0.005')).toBe('1');
    expect(convertWithRate('1234567', 3, 2, '0.2716')).toBe('33531');
  });

  it('rejects a missing, zero or malformed rate', () => {
    expect(convertWithRate('100', 2, 2, '')).toBeNull();
    expect(convertWithRate('100', 2, 2, '0')).toBeNull();
    expect(convertWithRate('100', 2, 2, 'abc')).toBeNull();
    expect(convertWithRate('100', 2, 2, '-1.5')).toBeNull();
  });
});
