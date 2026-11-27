import { ISO_4217 } from './iso4217.js';
export interface CurrencyInfo {
  code: string;
  name: string;
  /** Minor unit digits (ISO 4217 exponent). */
  digits: number;
}

/** Seed table. Any ISO 4217 currency works once registered here or in the DB currencies table. */
export const SEED_CURRENCIES: readonly CurrencyInfo[] = [
  { code: 'JOD', name: 'Jordanian Dinar', digits: 3 },
  { code: 'USD', name: 'US Dollar', digits: 2 },
  { code: 'ILS', name: 'Israeli New Shekel', digits: 2 },
  { code: 'EUR', name: 'Euro', digits: 2 },
  { code: 'GBP', name: 'Pound Sterling', digits: 2 },
  { code: 'JPY', name: 'Japanese Yen', digits: 0 },
  { code: 'KWD', name: 'Kuwaiti Dinar', digits: 3 },
  { code: 'BHD', name: 'Bahraini Dinar', digits: 3 },
  { code: 'OMR', name: 'Omani Rial', digits: 3 },
  { code: 'TND', name: 'Tunisian Dinar', digits: 3 },
  { code: 'EGP', name: 'Egyptian Pound', digits: 2 },
  { code: 'SAR', name: 'Saudi Riyal', digits: 2 },
  { code: 'AED', name: 'UAE Dirham', digits: 2 },
  { code: 'CHF', name: 'Swiss Franc', digits: 2 },
  { code: 'CAD', name: 'Canadian Dollar', digits: 2 },
  { code: 'AUD', name: 'Australian Dollar', digits: 2 },
  { code: 'TRY', name: 'Turkish Lira', digits: 2 },
  { code: 'KRW', name: 'South Korean Won', digits: 0 },
];

export class CurrencyRegistry {
  private readonly map = new Map<string, CurrencyInfo>();

  constructor(currencies: readonly CurrencyInfo[] = SEED_CURRENCIES) {
    for (const c of currencies) this.register(c);
  }

  register(c: CurrencyInfo): void {
    if (!/^[A-Z]{3}$/.test(c.code)) throw new Error(`Invalid currency code: ${c.code}`);
    if (!Number.isInteger(c.digits) || c.digits < 0 || c.digits > 8) {
      throw new Error(`Invalid minor unit digits for ${c.code}: ${c.digits}`);
    }
    this.map.set(c.code, c);
  }

  get(code: string): CurrencyInfo {
    const c = this.map.get(code);
    if (!c) throw new Error(`Unknown currency: ${code}`);
    return c;
  }

  digits(code: string): number {
    return this.get(code).digits;
  }
}

export const defaultCurrencies = new CurrencyRegistry(ISO_4217);
