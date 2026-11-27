import { describe, expect, it } from 'vitest';
import { formatMinor, parseMajor } from './money';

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
});
