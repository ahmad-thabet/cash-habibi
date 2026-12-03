import { defaultCurrencies, money } from '@cash-habibi/core';
import { formatMoney } from '@cash-habibi/core';

/**
 * Formats integer minor units for display without ever going through a float: the integer
 * part is grouped by Intl.NumberFormat directly from a BigInt (exact for any size), the
 * fraction keeps the currency's own digits from the core registry.
 */
export function formatAmount(amountMinor: bigint, currency: string, locale: string): string {
  const digits = defaultCurrencies.digits(currency);
  const neg = amountMinor < 0n;
  const abs = neg ? -amountMinor : amountMinor;
  const str = abs.toString().padStart(digits + 1, '0');
  const intPart = digits > 0 ? str.slice(0, str.length - digits) : str;
  const fracPart = digits > 0 ? str.slice(str.length - digits) : '';
  const nf = new Intl.NumberFormat(locale, { useGrouping: true, numberingSystem: 'latn' });
  const grouped = nf.format(BigInt(intPart));
  const decimal = new Intl.NumberFormat(locale, { numberingSystem: 'latn' })
    .formatToParts(1.1)
    .find((p) => p.type === 'decimal')?.value ?? '.';
  const sign = neg ? '-' : '';
  return fracPart ? `${sign}${grouped}${decimal}${fracPart}` : `${sign}${grouped}`;
}

export { formatMoney, money };
