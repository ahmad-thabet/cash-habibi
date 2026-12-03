import { describe, expect, it } from 'vitest';
import { parseQuickAdd } from './quickadd';

const currencies = [
  { code: 'ILS', minorUnit: 2 },
  { code: 'JOD', minorUnit: 3 },
  { code: 'USD', minorUnit: 2 },
];

describe('parseQuickAdd (#389)', () => {
  it('parses "coffee 12 ils" as an expense', () => {
    expect(parseQuickAdd('coffee 12 ils', currencies, 'ILS')).toEqual({
      description: 'coffee',
      amountMinor: '-1200',
      currency: 'ILS',
    });
  });

  it('uses the default currency when the line names none', () => {
    expect(parseQuickAdd('bus 5.50', currencies, 'USD')).toEqual({
      description: 'bus',
      amountMinor: '-550',
      currency: 'USD',
    });
  });

  it('parses Arabic-Indic digits and keeps Arabic words as the description', () => {
    expect(parseQuickAdd('قهوة ١٢ شيكل', currencies, 'ILS')).toEqual({
      description: 'قهوة شيكل',
      amountMinor: '-1200',
      currency: 'ILS',
    });
  });

  it('parses a JOD amount to three decimals', () => {
    expect(parseQuickAdd('taxi 2.750 jod', currencies, 'ILS')).toEqual({
      description: 'taxi',
      amountMinor: '-2750',
      currency: 'JOD',
    });
  });

  it('reads the Arabic decimal separator', () => {
    expect(parseQuickAdd('غداء ٣٫٥ دولار', currencies, 'USD')).toEqual({
      description: 'غداء دولار',
      amountMinor: '-350',
      currency: 'USD',
    });
  });

  it('a leading + means income', () => {
    expect(parseQuickAdd('+salary 1500 USD', currencies, 'ILS')?.amountMinor).toBe('150000');
  });

  it('finds a known currency code even away from the amount', () => {
    expect(parseQuickAdd('groceries jod 10', currencies, 'ILS')).toEqual({
      description: 'groceries',
      amountMinor: '-10000',
      currency: 'JOD',
    });
  });

  it('returns null without an amount or without any description words', () => {
    expect(parseQuickAdd('just words', currencies, 'ILS')).toBeNull();
    expect(parseQuickAdd('12', currencies, 'ILS')).toBeNull();
  });
});
