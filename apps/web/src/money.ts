/** Money helpers for the UI. Amounts are strings of minor units; never use floats. */

/** Privacy mode (#390): while on, every formatted amount is this mask, never the real digits. */
export const PRIVACY_MASK = '•••';
let privacyMask = false;
export function setPrivacyMask(on: boolean) {
  privacyMask = on;
}
export function isPrivacyMask(): boolean {
  return privacyMask;
}

export function formatMinor(minor: string, digits: number): string {
  if (privacyMask) return PRIVACY_MASK;
  const neg = minor.startsWith('-');
  const abs = neg ? minor.slice(1) : minor;
  const p = abs.padStart(digits + 1, '0');
  const int = digits ? p.slice(0, -digits) : p;
  const frac = digits ? p.slice(-digits) : '';
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${neg ? '-' : ''}${grouped}${digits ? '.' + frac : ''}`;
}

/**
 * Compact axis-tick label for a minor-unit chart value (#409): major units with no fraction and
 * no currency code, so the tick scale matches what `formatMinor` shows in tooltips and tables.
 */
export function formatMinorTick(v: number, digits: number, lang: string): string {
  if (privacyMask) return PRIVACY_MASK;
  return new Intl.NumberFormat(lang, { maximumFractionDigits: 0 }).format(v / 10 ** digits);
}

import { parseAmountInput, type AmountParse } from '@cash-habibi/core/amount';

export type { AmountParse };
/** Full result with the reason, for inline messages: too many decimals, unclear separators, not a number. */
export const parseAmount = parseAmountInput;

/** "12.5" with 3 digits -> "12500". Returns null when the text is not a clear, valid amount (never rounds or guesses). */
export function parseMajor(text: string, digits: number): string | null {
  const r = parseAmountInput(text, digits);
  return r.ok ? r.minor : null;
}

/**
 * Effective rate (received major per sent major) for a cross-currency transfer, as a string with 10
 * decimals, derived from the two minor-unit amounts. Rounded half away from zero; the API accepts the
 * pair when received = sent x rate within one minor unit, which this rounding always satisfies.
 */
export function effectiveRate(
  outMinor: string,
  fromDigits: number,
  inMinor: string,
  toDigits: number,
): string {
  const SCALE = 10n ** 10n;
  const num = BigInt(inMinor) * 10n ** BigInt(fromDigits) * SCALE;
  const den = BigInt(outMinor) * 10n ** BigInt(toDigits);
  const scaled = (2n * num + den) / (2n * den); // round half away from zero (amounts are positive)
  const s = scaled.toString().padStart(11, '0');
  return `${s.slice(0, -10)}.${s.slice(-10)}`;
}

/**
 * Converts a minor-unit amount with an FX rate decimal (as GET /fx/rate returns it): the result is
 * amount x rate in the target currency's minor units, rounded half away from zero. Returns null
 * when the rate is not a positive decimal.
 */
export function convertWithRate(
  minor: string,
  fromDigits: number,
  toDigits: number,
  rate: string,
): string | null {
  const m = /^(-?)(\d+)$/.exec(minor.trim());
  const r = /^(\d+)(?:\.(\d+))?$/.exec(rate.trim());
  if (!m || !r) return null;
  const SCALE = 10n ** 10n;
  const rateScaled = BigInt(r[1]!) * SCALE + BigInt(((r[2] ?? '') + '0000000000').slice(0, 10));
  if (rateScaled === 0n) return null;
  const num = BigInt(m[2]!) * rateScaled * 10n ** BigInt(toDigits);
  const den = 10n ** BigInt(fromDigits) * SCALE;
  const rounded = (2n * num + den) / (2n * den);
  return (m[1] === '-' ? '-' : '') + rounded.toString();
}
