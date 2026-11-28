/** Money helpers for the UI. Amounts are strings of minor units; never use floats. */
export function formatMinor(minor: string, digits: number): string {
  const neg = minor.startsWith('-');
  const abs = neg ? minor.slice(1) : minor;
  const p = abs.padStart(digits + 1, '0');
  const int = digits ? p.slice(0, -digits) : p;
  const frac = digits ? p.slice(-digits) : '';
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${neg ? '-' : ''}${grouped}${digits ? '.' + frac : ''}`;
}

/** "12.5" with 3 digits -> "12500". Returns null when the text is not a valid amount. */
export function parseMajor(text: string, digits: number): string | null {
  const m = /^(-)?(\d+)(?:\.(\d*))?$/.exec(text.trim().replace(/,/g, ''));
  if (!m) return null;
  const frac = m[3] ?? '';
  if (frac.length > digits) return null;
  const v = BigInt((m[2] ?? '0') + frac.padEnd(digits, '0'));
  return `${m[1] && v !== 0n ? '-' : ''}${v.toString()}`;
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
