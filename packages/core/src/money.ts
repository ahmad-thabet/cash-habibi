import { type CurrencyRegistry, defaultCurrencies } from './currencies.js';

/** Amount in minor units (bigint) plus ISO 4217 code. Never a float. */
export interface Money {
  readonly amount: bigint;
  readonly currency: string;
}

export const money = (amount: bigint, currency: string): Money => ({ amount, currency });

function same(a: Money, b: Money): void {
  if (a.currency !== b.currency) {
    throw new Error(`Currency mismatch: ${a.currency} vs ${b.currency}`);
  }
}

export const add = (a: Money, b: Money): Money => (
  same(a, b),
  money(a.amount + b.amount, a.currency)
);
export const sub = (a: Money, b: Money): Money => (
  same(a, b),
  money(a.amount - b.amount, a.currency)
);
export const negate = (a: Money): Money => money(-a.amount, a.currency);
export const abs = (a: Money): Money => money(a.amount < 0n ? -a.amount : a.amount, a.currency);
export const isZero = (a: Money): boolean => a.amount === 0n;
export const compare = (a: Money, b: Money): -1 | 0 | 1 => {
  same(a, b);
  return a.amount < b.amount ? -1 : a.amount > b.amount ? 1 : 0;
};

export function sum(items: readonly Money[], currency: string): Money {
  let total = 0n;
  for (const m of items) {
    same(m, money(0n, currency));
    total += m.amount;
  }
  return money(total, currency);
}

/** Integer division rounding half away from zero. Denominator must be non-zero. */
export function divRoundHalfAwayFromZero(n: bigint, d: bigint): bigint {
  if (d === 0n) throw new Error('Division by zero');
  if (d < 0n) {
    n = -n;
    d = -d;
  }
  const neg = n < 0n;
  const an = neg ? -n : n;
  const q = an / d;
  const r = an % d;
  const rounded = r * 2n >= d ? q + 1n : q;
  return neg ? -rounded : rounded;
}

/**
 * Split an amount into parts proportional to integer weights. Parts always sum to the parent
 * (largest remainder method; ties go to the earliest part). Weights must be non-negative with a
 * positive total.
 */
export function allocate(total: Money, weights: readonly bigint[]): Money[] {
  if (weights.length === 0) throw new Error('allocate needs at least one weight');
  let wsum = 0n;
  for (const w of weights) {
    if (w < 0n) throw new Error('Negative weight');
    wsum += w;
  }
  if (wsum <= 0n) throw new Error('Weights must sum to a positive number');
  const neg = total.amount < 0n;
  const abs_ = neg ? -total.amount : total.amount;
  const base = weights.map((w) => (abs_ * w) / wsum);
  const rema = weights.map((w, i) => ({ i, r: (abs_ * w) % wsum }));
  let left = abs_ - base.reduce((a, b) => a + b, 0n);
  rema.sort((x, y) => (x.r === y.r ? x.i - y.i : x.r > y.r ? -1 : 1));
  for (const { i } of rema) {
    if (left <= 0n) break;
    base[i] = (base[i] ?? 0n) + 1n;
    left -= 1n;
  }
  return base.map((b) => money(neg ? -b : b, total.currency));
}

/** Parse a decimal string ("12.500", "-3", "0.5") into minor units for the currency. */
export function parseMoney(
  text: string,
  currency: string,
  registry: CurrencyRegistry = defaultCurrencies,
): Money {
  const digits = registry.digits(currency);
  const m = /^([+-])?(\d+)(?:\.(\d+))?$/.exec(text.trim());
  if (!m) throw new Error(`Invalid amount: ${text}`);
  const frac = m[3] ?? '';
  if (frac.length > digits) {
    throw new Error(`Too many decimals for ${currency} (max ${digits}): ${text}`);
  }
  const minor = BigInt((m[2] ?? '0') + frac.padEnd(digits, '0'));
  return money(m[1] === '-' ? -minor : minor, currency);
}

/** Format minor units as a plain decimal string using the currency's digits. */
export function formatMoney(a: Money, registry: CurrencyRegistry = defaultCurrencies): string {
  const digits = registry.digits(a.currency);
  const neg = a.amount < 0n;
  const s = (neg ? -a.amount : a.amount).toString().padStart(digits + 1, '0');
  const int = s.slice(0, s.length - digits);
  const frac = digits > 0 ? '.' + s.slice(s.length - digits) : '';
  return `${neg ? '-' : ''}${int}${frac}`;
}

/** JSON transport: minor units as a string. */
export const toJson = (a: Money): { amount: string; currency: string } => ({
  amount: a.amount.toString(),
  currency: a.currency,
});

export function fromJson(v: { amount: string; currency: string }): Money {
  if (typeof v.amount !== 'string' || !/^-?\d+$/.test(v.amount)) {
    throw new Error('Amount must be a string of minor units');
  }
  return money(BigInt(v.amount), v.currency);
}
