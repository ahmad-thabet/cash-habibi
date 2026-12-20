import { type CurrencyRegistry, defaultCurrencies } from './currencies.js';
import { divRoundHalfAwayFromZero, money, type Money } from './money.js';

export const RATE_SCALE_DIGITS = 10;
export const RATE_SCALE = 10n ** BigInt(RATE_SCALE_DIGITS);

/** Parse a decimal rate string into a bigint scaled by 10^10 (numeric(20,10)). */
export function parseRate(text: string): bigint {
  const m = /^(\d+)(?:\.(\d+))?$/.exec(text.trim());
  if (!m) throw new Error(`Invalid rate: ${text}`);
  const frac = m[2] ?? '';
  if (frac.length > RATE_SCALE_DIGITS) throw new Error(`Rate has more than 10 decimals: ${text}`);
  const scaled = BigInt((m[1] ?? '0') + frac.padEnd(RATE_SCALE_DIGITS, '0'));
  if (scaled <= 0n) throw new Error('Rate must be positive');
  return scaled;
}

export class FxRateNotFoundError extends Error {
  constructor(
    readonly currency: string,
    readonly date: string,
  ) {
    super(`No FX rate for ${currency} on or before ${date}`);
    this.name = 'FxRateNotFoundError';
  }
}

export interface RateRow {
  currency: string;
  /** YYYY-MM-DD */
  date: string;
  /** Units of currency per 1 USD, scaled by 10^10. USD itself is always 1. */
  perUsd: bigint;
  /** Optional provider provenance for rates read from persisted data. */
  source?: string;
}

/** Rate table: units per 1 USD per day. Lookup is latest on or before the date; never defaults to 1. */
export class RateTable {
  private readonly byCurrency = new Map<string, RateRow[]>();

  constructor(rows: readonly RateRow[] = []) {
    for (const r of rows) this.set(r);
  }

  set(row: RateRow): void {
    if (row.perUsd <= 0n) throw new Error('Rate must be positive');
    const list = this.byCurrency.get(row.currency) ?? [];
    const idx = list.findIndex((r) => r.date === row.date);
    if (idx >= 0) list[idx] = row;
    else list.push(row);
    list.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    this.byCurrency.set(row.currency, list);
  }

  /** Returns the rate row used, so callers can record every rate in a breakdown. */
  lookup(currency: string, date: string): RateRow {
    if (currency === 'USD') return { currency: 'USD', date, perUsd: RATE_SCALE };
    const list = this.byCurrency.get(currency);
    let found: RateRow | undefined;
    if (list) {
      for (const r of list) {
        if (r.date <= date) found = r;
        else break;
      }
    }
    if (!found) throw new FxRateNotFoundError(currency, date);
    return found;
  }
}

export interface Conversion {
  result: Money;
  /** Rows used: [from, to]. Same-currency conversions use none. */
  rates: RateRow[];
}

/**
 * toMinor = round(fromMinor x rate x 10^(toDigits - fromDigits)), where
 * rate = perUsd(to) / perUsd(from). Computed as one exact rational, rounded once.
 */
export function convert(
  from: Money,
  to: string,
  date: string,
  table: RateTable,
  registry: CurrencyRegistry = defaultCurrencies,
): Conversion {
  if (from.currency === to) return { result: from, rates: [] };
  const fd = registry.digits(from.currency);
  const td = registry.digits(to);
  const rFrom = table.lookup(from.currency, date);
  const rTo = table.lookup(to, date);
  let num = from.amount * rTo.perUsd;
  let den = rFrom.perUsd;
  if (td >= fd) num *= 10n ** BigInt(td - fd);
  else den *= 10n ** BigInt(fd - td);
  return { result: money(divRoundHalfAwayFromZero(num, den), to), rates: [rFrom, rTo] };
}

/** Convert with a user-entered effective rate (cross-currency transfers): rate = to units per 1 from unit. */
export function convertWithRate(
  from: Money,
  to: string,
  rate: bigint,
  registry: CurrencyRegistry = defaultCurrencies,
): Money {
  const fd = registry.digits(from.currency);
  const td = registry.digits(to);
  let num = from.amount * rate;
  let den = RATE_SCALE;
  if (td >= fd) num *= 10n ** BigInt(td - fd);
  else den *= 10n ** BigInt(fd - td);
  return money(divRoundHalfAwayFromZero(num, den), to);
}

/** Peg seed: JOD per 1 USD. Verify the official figure at implementation time (ADR). */
export const DEFAULT_PEGS: Readonly<Record<string, string>> = { JOD: '0.7090000000' };

export function pegRows(
  date: string,
  pegs: Readonly<Record<string, string>> = DEFAULT_PEGS,
): RateRow[] {
  return Object.entries(pegs).map(([currency, r]) => ({ currency, date, perUsd: parseRate(r) }));
}
