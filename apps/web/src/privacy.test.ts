import { afterEach, describe, expect, it } from 'vitest';
import { formatMinor, formatMinorTick, PRIVACY_MASK, setPrivacyMask } from './money';

// #390: privacy mode masks every amount the formatters produce.
afterEach(() => setPrivacyMask(false));

describe('privacy mask (#390)', () => {
  it('masks formatted amounts and chart ticks while on', () => {
    setPrivacyMask(true);
    expect(formatMinor('12500', 2)).toBe(PRIVACY_MASK);
    expect(formatMinor('-50', 2)).toBe(PRIVACY_MASK);
    expect(formatMinorTick(123456, 2, 'en')).toBe(PRIVACY_MASK);
  });

  it('formats normally again when off', () => {
    setPrivacyMask(true);
    setPrivacyMask(false);
    expect(formatMinor('12500', 2)).toBe('125.00');
  });
});
