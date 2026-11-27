import { formatDate, type DateStr } from './dates.js';

/** Map Arabic-Indic (U+0660..) and Persian (U+06F0..) digits, and Arabic separators, to ASCII. */
export function normalizeDigits(s: string): string {
  let out = '';
  for (const ch of s) {
    const c = ch.codePointAt(0)!;
    if (c >= 0x0660 && c <= 0x0669) out += String(c - 0x0660);
    else if (c >= 0x06f0 && c <= 0x06f9) out += String(c - 0x06f0);
    else if (c === 0x066b) out += '.'; // Arabic decimal separator
    else if (c === 0x066c) out += ','; // Arabic thousands separator
    else if (c === 0x060c) out += ','; // Arabic comma
    else out += ch;
  }
  return out;
}

export interface NumberFormat {
  decimalSeparator: '.' | ',';
  /** '' means none. Space also matches non-breaking and thin spaces. */
  thousandsSeparator: ',' | '.' | ' ' | '';
}

/**
 * Parse a localized amount into minor units (bigint), exactly, no floats.
 * Accepts a leading/trailing sign, parentheses for negatives, and a currency symbol or code (ignored).
 * Returns null when the text is not a valid amount or has more decimals than `digits`.
 */
export function parseAmountMinor(text: string, digits: number, fmt: NumberFormat): bigint | null {
  let s = normalizeDigits(text).replace(/[\u00a0\u2009\u202f]/g, ' ').trim();
  if (!s) return null;
  let neg = false;
  if (/^\(.*\)$/.test(s)) { neg = true; s = s.slice(1, -1).trim(); }
  s = s.replace(/[\u2212\u2013]/g, '-');
  if (s.endsWith('-')) { neg = !neg; s = s.slice(0, -1).trim(); }
  if (s.startsWith('-')) { neg = !neg; s = s.slice(1).trim(); } else if (s.startsWith('+')) s = s.slice(1).trim();
  s = s.replace(/^[^\d.,\s]+\s*/, '').replace(/\s*[^\d.,\s]+$/, ''); // currency symbol or code
  if (fmt.thousandsSeparator) s = s.split(fmt.thousandsSeparator === ' ' ? /\s/ : fmt.thousandsSeparator).join('');
  else s = s.replace(/\s/g, '');
  const dec = fmt.decimalSeparator;
  const other = dec === '.' ? ',' : '.';
  if (s.includes(other)) return null;
  const parts = s.split(dec);
  if (parts.length > 2) return null;
  const [int = '', frac = ''] = parts;
  if (!/^\d*$/.test(int) || !/^\d*$/.test(frac) || (int === '' && frac === '')) return null;
  if (frac.length > digits) {
    // allow trailing zeros beyond the currency's precision ("12.500" for a 2-digit currency)
    if (!/^0+$/.test(frac.slice(digits))) return null;
  }
  const v = BigInt((int || '0') + frac.slice(0, digits).padEnd(digits, '0'));
  return neg ? -v : v;
}

export const DATE_FORMATS = ['YYYY-MM-DD', 'YYYY/MM/DD', 'DD/MM/YYYY', 'DD-MM-YYYY', 'DD.MM.YYYY', 'MM/DD/YYYY', 'DD/MM/YY', 'YYYYMMDD'] as const;
export type DateFormat = (typeof DATE_FORMATS)[number];

/** Parse a date in an explicit format (never guessed). Time suffixes are ignored. Null when invalid. */
export function parseDateWithFormat(text: string, format: DateFormat): DateStr | null {
  const s = normalizeDigits(text).trim().split(/[ T]/)[0] ?? '';
  const re: Record<DateFormat, RegExp> = {
    'YYYY-MM-DD': /^(\d{4})-(\d{1,2})-(\d{1,2})$/, 'YYYY/MM/DD': /^(\d{4})\/(\d{1,2})\/(\d{1,2})$/,
    'DD/MM/YYYY': /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/, 'DD-MM-YYYY': /^(\d{1,2})-(\d{1,2})-(\d{4})$/,
    'DD.MM.YYYY': /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/, 'MM/DD/YYYY': /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/,
    'DD/MM/YY': /^(\d{1,2})\/(\d{1,2})\/(\d{2})$/, YYYYMMDD: /^(\d{4})(\d{2})(\d{2})$/,
  };
  const m = re[format].exec(s);
  if (!m) return null;
  const a = Number(m[1]), b = Number(m[2]);
  let c = Number(m[3]);
  let y: number, mo: number, d: number;
  if (format.startsWith('YYYY')) { y = a; mo = b; d = c; }
  else if (format === 'MM/DD/YYYY') { mo = a; d = b; y = c; }
  else { d = a; mo = b; if (format === 'DD/MM/YY') c += 2000; y = c; }
  if (mo < 1 || mo > 12 || d < 1) return null;
  const dim = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  if (d > dim) return null;
  return formatDate(y, mo, d);
}

/** Lowercase, NFKC, ASCII digits, collapsed whitespace. Used for dedupe and matching. */
export function normalizeDescription(s: string | null | undefined): string {
  return normalizeDigits((s ?? '').normalize('NFKC')).toLowerCase().replace(/\s+/g, ' ').trim();
}

/** RFC 4180 style CSV parser: quoted fields, doubled quotes, embedded newlines, CRLF, BOM. */
export function parseCsv(text: string, delimiter = ','): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  let i = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  let any = false;
  for (; i < text.length; i++) {
    const ch = text[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else inQuotes = false;
      } else field += ch;
    } else if (ch === '"' && field === '') { inQuotes = true; any = true; }
    else if (ch === delimiter) { row.push(field); field = ''; any = true; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      if (any || field !== '' || row.length) { row.push(field); rows.push(row); }
      row = []; field = ''; any = false;
    } else { field += ch; any = true; }
  }
  if (any || field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => !(r.length === 1 && r[0]!.trim() === ''));
}

export interface OfxTransaction { fitId: string | null; date: DateStr; amount: string; name: string | null; memo: string | null }

/** Baseline OFX 1.x (SGML) and 2.x (XML) reader for STMTTRN blocks. Amounts stay as decimal text. */
export function parseOfx(text: string): { currency: string | null; transactions: OfxTransaction[] } {
  const tag = (block: string, name: string): string | null => {
    const m = new RegExp(`<${name}>([^<\\r\\n]*)`, 'i').exec(block);
    return m ? (m[1] ?? '').trim() : null;
  };
  const currency = tag(text, 'CURDEF');
  const out: OfxTransaction[] = [];
  const re = /<STMTTRN>([\s\S]*?)(?:<\/STMTTRN>|(?=<STMTTRN>)|(?=<\/BANKTRANLIST>))/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const b = m[1]!;
    const dt = tag(b, 'DTPOSTED') ?? '';
    const d = /^(\d{4})(\d{2})(\d{2})/.exec(dt);
    const amt = tag(b, 'TRNAMT');
    if (!d || !amt) continue;
    out.push({ fitId: tag(b, 'FITID'), date: `${d[1]}-${d[2]}-${d[3]}`, amount: amt, name: tag(b, 'NAME'), memo: tag(b, 'MEMO') });
  }
  return { currency, transactions: out };
}
