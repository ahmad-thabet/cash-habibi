import { parseMajor } from './money';

/** What the quick-add parser understood from one line of text (#389). */
export interface QuickAddParse {
  description: string;
  /** Signed minor units; negative = expense, positive = income. */
  amountMinor: string;
  currency: string;
}

const AR_INDIC = /[٠-٩]/g; // Arabic-Indic digits U+0660..U+0669
const EXT_AR_INDIC = /[۰-۹]/g; // Extended Arabic-Indic digits U+06F0..U+06F9
const normalizeDigits = (s: string) =>
  s
    .replace(AR_INDIC, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(EXT_AR_INDIC, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/٫/g, '.') // Arabic decimal separator U+066B
    .replace(/٬/g, ''); // Arabic thousands separator U+066C

const AMOUNT_RE = /^[+-]?[\d][\d,]*(?:\.\d{1,6})?$/;

/**
 * Parses one quick-add line like "coffee 12 ils", "قهوة ١٢ شيكل" or "+salary 1500.250 jod".
 * The first amount-looking token wins; an optional currency code right after it (or a known code
 * anywhere in the line) picks the currency, everything else is the description. A leading + means
 * income; no sign means expense. Returns null when there is no amount or no description left.
 */
export function parseQuickAdd(
  text: string,
  currencies: { code: string; minorUnit: number }[],
  defaultCurrency: string,
): QuickAddParse | null {
  const codeByUpper = new Map(currencies.map((c) => [c.code.toUpperCase(), c]));
  const raw = normalizeDigits(text).split(/\s+/).filter(Boolean);
  // a leading + on the first word marks income too ("+salary 1500"), as does "+1500" itself
  let leadSign = -1;
  if (raw[0]?.startsWith('+') && !AMOUNT_RE.test(raw[0])) {
    leadSign = 1;
    raw[0] = raw[0].slice(1);
  }
  const tokens = raw;
  let amountIdx = -1;
  let sign = leadSign;
  let amountText = '';
  for (const [i, raw] of tokens.entries()) {
    if (!AMOUNT_RE.test(raw)) continue;
    const t = raw.replace(/,/g, '');
    if (t.startsWith('+')) sign = 1;
    amountIdx = i;
    amountText = t.replace(/^[+-]/, '');
    break;
  }
  if (amountIdx < 0) return null;
  let currency = defaultCurrency.toUpperCase();
  let currencyIdx = -1;
  // prefer the token right after the amount, else any known code in the line
  for (const i of [amountIdx + 1, ...tokens.keys()]) {
    const up = tokens[i]?.toUpperCase();
    if (i !== amountIdx && up && codeByUpper.has(up)) {
      currency = up;
      currencyIdx = i;
      break;
    }
  }
  const minorUnit = codeByUpper.get(currency)?.minorUnit ?? 2;
  const minor = parseMajor(amountText, minorUnit);
  if (minor === null) return null;
  const words = tokens.filter((_, i) => i !== amountIdx && i !== currencyIdx);
  const description = words.join(' ').trim();
  if (!description) return null;
  const signed = sign < 0 ? `-${minor}` : minor;
  return { description, amountMinor: signed, currency };
}
