import { describe, expect, it } from 'vitest';
import { convertMinor } from './pages/TxSummary';

describe('convertMinor', () => {
  it('converts with the rate and rounds half away from zero', () => {
    expect(convertMinor('1000', 2, 3, '0.7100000000')).toBe('7100'); // 10.00 -> 7.100
    expect(convertMinor('-1000', 2, 3, '0.7100000000')).toBe('-7100');
    expect(convertMinor('1', 2, 0, '0.5000000000')).toBe('0'); // 0.01 * 0.5 -> 0.005 -> 0
    expect(convertMinor('100', 2, 0, '0.5000000000')).toBe('1'); // 1.00 * 0.5 = 0.5 -> 1
    expect(convertMinor('12345', 2, 2, '3.6700000000')).toBe('45306');
  });
});
