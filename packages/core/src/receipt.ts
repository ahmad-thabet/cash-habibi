/** Receipt text to a draft transaction (#119). Pure: OCR text in, flagged fields out. Nothing is guessed silently. */

export type Confidence = 'high' | 'low';
export interface Field<T> {
  value: T;
  confidence: Confidence;
  /** Why a value is uncertain, for the review form. */
  note?: 'ambiguous_amount' | 'ambiguous_date' | 'no_total_label';
}
export interface ReceiptDraft {
  merchant: Field<string> | null;
  /** ISO yyyy-mm-dd. */
  date: Field<string> | null;
  /** Integer minor units, positive. */
  total: Field<bigint> | null;
  currency: Field<string> | null;
}

const ARABIC_INDIC = '٠١٢٣٤٥٦٧٨٩';
const EXT_INDIC = '۰۱۲۳۴۵۶۷۸۹';
function toAscii(s: string): string {
  return s
    .replace(/[٠-٩]/g, (c) => String(ARABIC_INDIC.indexOf(c)))
    .replace(/[۰-۹]/g, (c) => String(EXT_INDIC.indexOf(c)))
    .replace(/٫/g, ',')
    .replace(/٬/g, '.');
}

/**
 * Parse one amount string to minor units. Returns null for anything that is not clearly a number,
 * and `ambiguous` when a lone separator followed by exactly three digits could be decimal or thousands.
 */
export function parseReceiptAmount(
  raw: string,
  digits = 2,
): { minor: bigint; ambiguous: boolean } | null {
  const s = toAscii(raw).replace(/[\s\u00a0']/g, '');
  if (!/^\d[\d.,]*$/.test(s)) return null;
  const lastDot = s.lastIndexOf('.');
  const lastComma = s.lastIndexOf(',');
  const sepPos = Math.max(lastDot, lastComma);
  let intPart = s;
  let frac = '';
  let ambiguous = false;
  if (sepPos >= 0) {
    const tail = s.slice(sepPos + 1);
    const sep = s[sepPos]!;
    const other = sep === '.' ? ',' : '.';
    const count = s.split(sep).length - 1;
    if (s.includes(other) || (count === 1 && tail.length !== 3) || (count === 1 && digits === 3)) {
      // decimal separator is the last one, as long as the tail fits the currency
      if (count > 1) return null;
      intPart = s.slice(0, sepPos);
      frac = tail;
    } else if (count === 1 && tail.length === 3) {
      ambiguous = true; // 1.234 or 1,234: thousands by default, flagged
      intPart = s.slice(0, sepPos) + tail;
    } else {
      if (!new RegExp(`^\\d{1,3}(\\${sep}\\d{3})+$`).test(s)) return null;
      intPart = s.replace(new RegExp(`\\${sep}`, 'g'), ''); // repeated separator: thousands
    }
    intPart = intPart.replace(/[.,]/g, '');
  }
  if (frac.length > digits) return null;
  if (!/^\d+$/.test(intPart || '0') || (frac && !/^\d+$/.test(frac))) return null;
  const minor =
    BigInt(intPart || '0') * 10n ** BigInt(digits) + BigInt(frac.padEnd(digits, '0') || '0');
  return { minor, ambiguous };
}

const SYMBOLS: Record<string, string> = { $: 'USD', '€': 'EUR', '£': 'GBP', '₪': 'ILS' };
const ISO = /\b(USD|EUR|GBP|ILS|JOD|AED|SAR|EGP|CAD|AUD|CHF|JPY)\b/;
const TOTAL =
  /(?:grand\s*total|total\s*due|amount\s*due|balance\s*due|total|الإجمالي|المجموع|الاجمالي)/i;
const SKIP_TOTAL = /sub\s*total|total\s*(?:tax|vat|savings|items)|المجموع\s*الفرعي/i;
const AMOUNT = /[\d٠-٩۰-۹][\d٠-٩۰-۹.,٫٬\s\u00a0']*[\d٠-٩۰-۹]|[\d٠-٩۰-۹]/g;

function findDate(text: string): Field<string> | null {
  const t = toAscii(text);
  const iso = t.match(/\b(20\d{2})[-/.](0?[1-9]|1[0-2])[-/.](0?[1-9]|[12]\d|3[01])\b/);
  const pad = (n: string) => n.padStart(2, '0');
  if (iso) return { value: `${iso[1]}-${pad(iso[2]!)}-${pad(iso[3]!)}`, confidence: 'high' };
  const m = t.match(/\b(0?[1-9]|[12]\d|3[01])[-/.](0?[1-9]|[12]\d|3[01])[-/.](20\d{2}|\d{2})\b/);
  if (!m) return null;
  const a = Number(m[1]); // float-ok: date components
  const b = Number(m[2]);
  const y = m[3]!.length === 2 ? `20${m[3]}` : m[3]!;
  // day first unless the second part cannot be a month; both orders valid means ambiguous
  const dayFirstOk = b <= 12;
  const monthFirstOk = a <= 12;
  if (dayFirstOk && monthFirstOk && a !== b)
    return { value: `${y}-${pad(m[2]!)}-${pad(m[1]!)}`, confidence: 'low', note: 'ambiguous_date' };
  if (dayFirstOk) return { value: `${y}-${pad(m[2]!)}-${pad(m[1]!)}`, confidence: 'high' };
  if (monthFirstOk) return { value: `${y}-${pad(m[1]!)}-${pad(m[2]!)}`, confidence: 'high' };
  return null;
}

export function parseReceiptText(text: string, digits = 2): ReceiptDraft {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const merchantLine = lines.find(
    (l) => /\p{L}{3,}/u.test(l) && !/^\W*(receipt|invoice|tax)\W*$/i.test(l),
  );
  const merchant: Field<string> | null = merchantLine
    ? { value: merchantLine.slice(0, 120), confidence: 'low' }
    : null;

  let total: Field<bigint> | null = null;
  for (let i = lines.length - 1; i >= 0 && !total; i--) {
    const l = lines[i]!;
    if (!TOTAL.test(l) || SKIP_TOTAL.test(l)) continue;
    const nums = [...toAscii(l).matchAll(AMOUNT)].map((x) => x[0]);
    const last = nums[nums.length - 1];
    const p = last ? parseReceiptAmount(last, digits) : null;
    if (p && p.minor > 0n)
      total = p.ambiguous
        ? { value: p.minor, confidence: 'low', note: 'ambiguous_amount' }
        : { value: p.minor, confidence: 'high' };
  }
  if (!total) {
    // no labelled total: offer the largest amount, always flagged
    let best: bigint | null = null;
    for (const l of lines)
      for (const x of toAscii(l).matchAll(AMOUNT)) {
        const p = parseReceiptAmount(x[0], digits);
        if (p && !p.ambiguous && p.minor > (best ?? 0n)) best = p.minor;
      }
    if (best !== null) total = { value: best, confidence: 'low', note: 'no_total_label' };
  }

  let currency: Field<string> | null = null;
  const iso = text.match(ISO);
  if (iso) currency = { value: iso[1]!, confidence: 'high' };
  else {
    const sym = Object.keys(SYMBOLS).find((s) => text.includes(s));
    if (sym) currency = { value: SYMBOLS[sym]!, confidence: 'low' };
  }
  return { merchant, date: findDate(text), total, currency };
}
