import { describe, expect, it } from 'vitest';

import { formatAmount } from './amount';

describe('formatAmount', () => {
  it('formats a 2-digit currency with grouping', () => {
    expect(formatAmount(123456789n, 'USD', 'en')).toBe('1,234,567.89');
  });

  it('formats a 0-digit currency', () => {
    expect(formatAmount(1500n, 'JPY', 'en')).toBe('1,500');
  });

  it('formats a 3-digit currency', () => {
    expect(formatAmount(12345n, 'KWD', 'en')).toBe('12.345');
  });

  it('pads fractions shorter than the currency digits', () => {
    expect(formatAmount(5n, 'USD', 'en')).toBe('0.05');
    expect(formatAmount(700n, 'ILS', 'en')).toBe('7.00');
  });

  it('keeps the minus sign for negatives', () => {
    expect(formatAmount(-123400n, 'EUR', 'en')).toBe('-1,234.00');
  });

  it('stays exact beyond the float range', () => {
    // 2**63 - 1 minor units: impossible as a float, exact as a BigInt.
    expect(formatAmount(9223372036854775807n, 'USD', 'en')).toBe('92,233,720,368,547,758.07');
  });

  it('uses Latin digits under an Arabic locale (amounts stay LTR, see #433)', () => {
    const s = formatAmount(123456n, 'ILS', 'ar');
    expect(s).toContain('1');
    expect(s).not.toMatch(/[٠-٩]/);
    expect(s).toContain('234.56');
  });
});
