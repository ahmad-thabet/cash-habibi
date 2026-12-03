/**
 * #440: RN-free amount keypad. The keypad edits plain text; at submit time the text goes
 * through the core parseAmountInput (locale digits, Arabic-Indic input, no floats), so
 * the keypad and typed/pasted input share one validation path.
 *
 * Keys: '0'-'9', 'decimal', 'backspace'. `digits` is the currency's fraction digits.
 */
export function keypadAppend(current: string, key: string, digits: number): string {
  if (key === 'backspace') return current.slice(0, -1);
  if (key === 'decimal') {
    if (digits === 0 || current.includes('.')) return current;
    return current === '' ? '0.' : `${current}.`;
  }
  if (!/^[0-9]$/.test(key)) return current;
  const dot = current.indexOf('.');
  if (dot >= 0 && current.length - dot - 1 >= digits) return current; // fraction full
  if (current === '0') return key; // no leading zero run
  return current + key;
}
