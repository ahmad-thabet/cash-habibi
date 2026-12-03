import { defaultCurrencies } from './currencies.js';
import { formatDate, toPlainDate, type DateStr } from './dates.js';

/** Map Arabic-Indic (U+0660..) and Persian (U+06F0..) digits, and Arabic separators, to ASCII. */
export function normalizeDigits(s: string): string {
  let out = '';
  for (const ch of s) {
    const c = ch.codePointAt(0)!;
    if (c >= 0x0660 && c <= 0x0669) out += String(c - 0x0660);
    else if (c >= 0x06f0 && c <= 0x06f9) out += String(c - 0x06f0);
    else if (c === 0x066b)
      out += '.'; // Arabic decimal separator
    else if (c === 0x066c)
      out += ','; // Arabic thousands separator
    else if (c === 0x060c)
      out += ','; // Arabic comma
    // Bidi controls ride along in copy-pasted bank exports (e.g. an RTL site wrapping a
    // date); they are invisible and break every pattern match, so drop them.
    else if (c === 0x200e || c === 0x200f || (c >= 0x202a && c <= 0x202e) || (c >= 0x2066 && c <= 0x2069))
      continue;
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
  let s = normalizeDigits(text)
    .replace(/[\u00a0\u2009\u202f]/g, ' ')
    .trim();
  if (!s) return null;
  let neg = false;
  if (/^\(.*\)$/.test(s)) {
    neg = true;
    s = s.slice(1, -1).trim();
  }
  s = s.replace(/[\u2212\u2013]/g, '-');
  if (s.endsWith('-')) {
    neg = !neg;
    s = s.slice(0, -1).trim();
  }
  if (s.startsWith('-')) {
    neg = !neg;
    s = s.slice(1).trim();
  } else if (s.startsWith('+')) s = s.slice(1).trim();
  s = s.replace(/^[^\d.,\s]+\s*/, '').replace(/\s*[^\d.,\s]+$/, ''); // currency symbol or code
  if (fmt.thousandsSeparator)
    s = s.split(fmt.thousandsSeparator === ' ' ? /\s/ : fmt.thousandsSeparator).join('');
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

export const DATE_FORMATS = [
  'YYYY-MM-DD',
  'YYYY/MM/DD',
  'DD/MM/YYYY',
  'DD-MM-YYYY',
  'DD.MM.YYYY',
  'MM/DD/YYYY',
  'DD/MM/YY',
  'YYYYMMDD',
] as const;
export type DateFormat = (typeof DATE_FORMATS)[number];

/** Parse a date in an explicit format (never guessed). Time suffixes are ignored. Null when invalid. */
export function parseDateWithFormat(text: string, format: DateFormat): DateStr | null {
  const s = normalizeDigits(text).trim().split(/[ T]/)[0] ?? '';
  const re: Record<DateFormat, RegExp> = {
    'YYYY-MM-DD': /^(\d{4})-(\d{1,2})-(\d{1,2})$/,
    'YYYY/MM/DD': /^(\d{4})\/(\d{1,2})\/(\d{1,2})$/,
    'DD/MM/YYYY': /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/,
    'DD-MM-YYYY': /^(\d{1,2})-(\d{1,2})-(\d{4})$/,
    'DD.MM.YYYY': /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/,
    'MM/DD/YYYY': /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/,
    'DD/MM/YY': /^(\d{1,2})\/(\d{1,2})\/(\d{2})$/,
    YYYYMMDD: /^(\d{4})(\d{2})(\d{2})$/,
  };
  const m = re[format].exec(s);
  if (!m) return null;
  const a = Number(m[1]), // float-ok: date components
    b = Number(m[2]); // float-ok: date components
  let c = Number(m[3]); // float-ok: date components
  let y: number, mo: number, d: number;
  if (format.startsWith('YYYY')) {
    y = a;
    mo = b;
    d = c;
  } else if (format === 'MM/DD/YYYY') {
    mo = a;
    d = b;
    y = c;
  } else {
    d = a;
    mo = b;
    if (format === 'DD/MM/YY') c += 2000;
    y = c;
  }
  if (mo < 1 || mo > 12 || d < 1) return null;
  const dim = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  if (d > dim) return null;
  return formatDate(y, mo, d);
}

/** Lowercase, NFKC, ASCII digits, collapsed whitespace. Used for dedupe and matching. */
export function normalizeDescription(s: string | null | undefined): string {
  return normalizeDigits((s ?? '').normalize('NFKC'))
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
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
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else inQuotes = false;
      } else field += ch;
    } else if (ch === '"' && field === '') {
      inQuotes = true;
      any = true;
    } else if (ch === delimiter) {
      row.push(field);
      field = '';
      any = true;
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      if (any || field !== '' || row.length) {
        row.push(field);
        rows.push(row);
      }
      row = [];
      field = '';
      any = false;
    } else {
      field += ch;
      any = true;
    }
  }
  if (any || field !== '' || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => !(r.length === 1 && r[0]!.trim() === ''));
}

export interface OfxTransaction {
  fitId: string | null;
  date: DateStr;
  amount: string;
  name: string | null;
  memo: string | null;
}

/** Baseline OFX 1.x (SGML) and 2.x (XML) reader for STMTTRN blocks. Amounts stay as decimal text. */
export function parseOfx(text: string): {
  currency: string | null;
  transactions: OfxTransaction[];
} {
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
    out.push({
      fitId: tag(b, 'FITID'),
      date: `${d[1]}-${d[2]}-${d[3]}`,
      amount: amt,
      name: tag(b, 'NAME'),
      memo: tag(b, 'MEMO'),
    });
  }
  return { currency, transactions: out };
}

// ---- Ledger template: the built-in, documented import format ----------------

/** Fixed column set of the ledger import template, in documented order. Only the first five are required in a file. */
export const LEDGER_TEMPLATE_COLUMNS = [
  'date',
  'amount',
  'direction',
  'account',
  'currency',
  'category',
  'payee',
  'notes',
  'tags',
] as const;
const TEMPLATE_REQUIRED = ['date', 'amount', 'direction', 'account', 'currency'] as const;
export type LedgerTemplateColumn = (typeof LEDGER_TEMPLATE_COLUMNS)[number];

export type TemplateDirection = 'expense' | 'income';

export interface LedgerTemplateRow {
  line: number;
  date: DateStr | null;
  /** Signed minor units: negative for expense, positive for income. */
  amount: string | null;
  direction: TemplateDirection | null;
  account: string;
  currency: string | null;
  category: string | null;
  payee: string | null;
  notes: string | null;
  tags: string[];
  error: string | null;
}

export const PEOPLE_TEMPLATE_COLUMNS = [
  'person',
  'kind',
  'amount',
  'currency',
  'date',
  'notes',
] as const;

/** The downloadable people-entries template: header plus two example rows (fake names). */
export function peopleTemplateCsv(): string {
  return [
    PEOPLE_TEMPLATE_COLUMNS.join(','),
    'Amina,lend,50.00,ILS,2026-01-05,Lunch money',
    'Omar K.,repay_received,20.00,ILS,2026-01-12,Partial repayment',
    '',
  ].join('\r\n');
}

/** The downloadable template: header plus two example rows. */
export function ledgerTemplateCsv(): string {
  return [
    LEDGER_TEMPLATE_COLUMNS.join(','),
    '2026-01-05,12.500,expense,Everyday Bank,JOD,Food,Corner Bakery,Lunch with the team,food;work',
    '2026-01-31,"1,000.00",income,Everyday Bank,JOD,Salary,Acme Corp,January salary,',
    '',
  ].join('\r\n');
}

/**
 * A generated sample import file (~400 fake rows) for trying the import flow:
 * shuffled dates, twelve categories, ILS/USD/JOD, blank and Arabic/English notes,
 * repeated same-day rows, and a few deliberately bad rows (marked in the notes)
 * so validation errors are visible. Deterministic: same file every time.
 * Generated data only; never real user data.
 */
/* eslint-disable no-restricted-syntax -- fake sample-data generator (random picks), not money logic */
export function sampleLedgerCsv(today: DateStr = '2026-06-15'): string {
  // mulberry32: tiny deterministic PRNG.
  let state = 0x9e3779b9;
  const rand = () => {
    state |= 0;
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const pick = <T>(arr: readonly T[]): T => arr[Math.floor(rand() * arr.length)]!;
  const esc = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

  const accounts = ['Everyday Bank', 'Cash Wallet'] as const;
  // One currency per sample account, so the file is internally consistent and
  // imports cleanly into accounts created with these currencies.
  const accountCurrency = { 'Everyday Bank': 'JOD', 'Cash Wallet': 'USD' } as const;
  const expenses = [
    ['Groceries', 'Rami Levy', 'Weekly groceries', 'مشتريات أسبوعية'],
    ['Food', 'Corner Bakery', 'Lunch', 'غداء'],
    ['Transport', 'Egged', 'Bus pass', 'مواصلات'],
    ['Dining', 'Cafe Anna', 'Dinner out', 'عشاء خارج'],
    ['Utilities', 'Electric Corp', 'Electricity bill', 'فاتورة كهرباء'],
    ['Rent', 'Landlord', 'Monthly rent', 'إيجار شهري'],
    ['Health', 'Pharmacy Plus', 'Medicine', 'أدوية'],
    ['Entertainment', 'Cinema City', 'Movie night', 'سينما'],
    ['Shopping', 'AZ Factory', 'Clothes', 'ملابس'],
    ['Travel', 'Israir', 'Weekend trip', 'رحلة نهاية أسبوع'],
  ] as const;
  const incomes = [
    ['Salary', 'Acme Corp', 'Monthly salary', 'راتب شهري'],
    ['Freelance', 'Client Co', 'Project payment', 'دفعة مشروع'],
  ] as const;

  const end = toPlainDate(today);
  const start = end.subtract({ months: 14 });
  const spanDays = end.since(start).days;
  const rows: string[] = [];
  for (let i = 0; i < 400; i++) {
    const d = start.add({ days: Math.floor(rand() * spanDays) }).toString();
    const income = rand() < 0.12;
    const [category, payee, noteEn, noteAr] = income ? pick(incomes) : pick(expenses);
    const account = pick(accounts);
    const currency = accountCurrency[account];
    const major = income ? 2000 + Math.floor(rand() * 6000) : 5 + Math.floor(rand() * 400);
    const minor = Math.floor(rand() * 100);
    const amount =
      currency === 'JOD'
        ? `${major}.${String(Math.floor(rand() * 1000)).padStart(3, '0')}`
        : `${major}.${String(minor).padStart(2, '0')}`;
    const notes = rand() < 0.3 ? '' : rand() < 0.5 ? noteEn : noteAr;
    const tags = rand() < 0.15 ? (income ? 'work' : pick(['food', 'home', 'fun'] as const)) : '';
    rows.push(
      [d, amount, income ? 'income' : 'expense', account, currency, category, payee, notes, tags]
        .map(esc)
        .join(','),
    );
  }

  // Deliberately bad rows, marked so the user can see why each fails validation.
  const bad = [
    [
      '2026-13-40',
      '10.00',
      'expense',
      accounts[0],
      accountCurrency[accounts[0]],
      'Food',
      'Corner Bakery',
      'SAMPLE BAD ROW - impossible date',
      '',
    ],
    [
      '2026-04-10',
      'abc',
      'expense',
      accounts[0],
      accountCurrency[accounts[0]],
      'Food',
      'Corner Bakery',
      'SAMPLE BAD ROW - amount not a number',
      '',
    ],
    [
      '2026-04-11',
      '10.00',
      '',
      accounts[0],
      accountCurrency[accounts[0]],
      'Food',
      'Corner Bakery',
      'SAMPLE BAD ROW - missing direction',
      '',
    ],
    [
      '2026-04-12',
      '10.00',
      'expense',
      accounts[0],
      'XXX',
      'Food',
      'Corner Bakery',
      'SAMPLE BAD ROW - unknown currency',
      '',
    ],
    [
      '2026-04-13',
      '10.00',
      'expense',
      '',
      'ILS',
      'Food',
      'Corner Bakery',
      'SAMPLE BAD ROW - missing account',
      '',
    ],
  ];
  for (const r of bad) rows.push(r.map(esc).join(','));

  // Shuffle so dates are unsorted, like a real export.
  for (let i = rows.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [rows[i], rows[j]] = [rows[j]!, rows[i]!];
  }
  return [LEDGER_TEMPLATE_COLUMNS.join(','), ...rows, ''].join('\r\n');
}
/* eslint-enable no-restricted-syntax */

const blankRow = (line: number): LedgerTemplateRow => ({
  line,
  date: null,
  amount: null,
  direction: null,
  account: '',
  currency: null,
  category: null,
  payee: null,
  notes: null,
  tags: [],
  error: null,
});

/**
 * Parse a filled-in ledger template CSV. The header row is required and matched case-insensitively;
 * extra columns are ignored. Amounts are always positive; direction decides the sign. Dates are strict
 * ISO (YYYY-MM-DD). Per-row problems land in `error`; a missing required column throws (the whole file
 * cannot be read).
 */
export function parseLedgerTemplate(text: string): LedgerTemplateRow[] {
  const rows = parseCsv(text, ',');
  const header = rows.shift();
  if (!header) throw new Error('The file is empty');
  const cols = new Map<string, number>();
  header.forEach((h, i) => {
    const key = h.trim().toLowerCase();
    if (key && !cols.has(key)) cols.set(key, i);
  });
  for (const req of TEMPLATE_REQUIRED) {
    if (!cols.has(req))
      throw new Error(
        `Template: missing required column "${req}" (expected header: ${LEDGER_TEMPLATE_COLUMNS.join(',')})`,
      );
  }
  const cell = (r: string[], name: LedgerTemplateColumn) => {
    const i = cols.get(name);
    return i === undefined ? '' : (r[i] ?? '').trim();
  };
  return rows.map((r, idx): LedgerTemplateRow => {
    const out = { ...blankRow(idx + 2), account: cell(r, 'account') };
    const rawDate = cell(r, 'date');
    out.date = parseDateWithFormat(rawDate, 'YYYY-MM-DD');
    if (!out.date) out.error = `Invalid date "${rawDate}" (expected YYYY-MM-DD)`;
    const cur = cell(r, 'currency').toUpperCase();
    if (!/^[A-Z]{3}$/.test(cur))
      out.error ??= `Invalid currency "${cell(r, 'currency')}" (expected a 3-letter code such as JOD)`;
    else {
      try {
        const digits = defaultCurrencies.digits(cur);
        out.currency = cur;
        const rawAmt = cell(r, 'amount');
        const amt = parseAmountMinor(rawAmt, digits, {
          decimalSeparator: '.',
          thousandsSeparator: ',',
        });
        if (amt === null) out.error ??= `Invalid amount "${rawAmt}"`;
        else if (amt <= 0n)
          out.error ??= 'Amount must be positive; the direction column decides money in vs out';
        else out.amount = amt.toString();
      } catch {
        out.error ??= `Unknown currency "${cur}"`;
      }
    }
    const dir = cell(r, 'direction').toLowerCase();
    if (dir === 'expense' || dir === 'income') {
      out.direction = dir;
      if (out.amount !== null && dir === 'expense') out.amount = (-BigInt(out.amount)).toString();
    } else out.error ??= `Invalid direction "${cell(r, 'direction')}" (expected expense or income)`;
    const none = (s: string) => (s === '' ? null : s);
    out.category = none(cell(r, 'category'));
    out.payee = none(cell(r, 'payee'));
    out.notes = none(cell(r, 'notes'));
    out.tags = cell(r, 'tags')
      .split(';')
      .map((t) => t.trim())
      .filter(Boolean);
    return out;
  });
}

// ---- QIF and CAMT.053 statement readers ------------------------------------

export interface StatementRow {
  date: DateStr;
  amount: string;
  name: string | null;
  memo: string | null;
  ref: string | null;
}

export interface StatementParse {
  rows: StatementRow[];
  errors: { line: number; message: string }[];
}

export type QifDateOrder = 'dmy' | 'mdy' | 'ymd';

function qifDate(raw: string, order: QifDateOrder): DateStr | null {
  const m = /^\s*(\d{1,4})\s*[/.\-'\s]\s*(\d{1,2})\s*[/.\-'\s]\s*(\d{1,4})\s*$/.exec(raw);
  if (!m) return null;
  const [a, b, c] = [Number(m[1]), Number(m[2]), Number(m[3])]; // float-ok: date components
  let y: number, mo: number, d: number;
  if (order === 'dmy') [d, mo, y] = [a, b, c];
  else if (order === 'mdy') [mo, d, y] = [a, b, c];
  else [y, mo, d] = [a, b, c];
  if (y < 100) y += y < 70 ? 2000 : 1900;
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d)
    return null;
  return `${String(y).padStart(4, '0')}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}` as DateStr;
}

/** QIF reader. The date order is always chosen by the caller (never guessed). Amounts stay decimal text. */
export function parseQif(text: string, order: QifDateOrder): StatementParse {
  const rows: StatementRow[] = [];
  const errors: StatementParse['errors'] = [];
  let cur: Partial<{ date: string; amount: string; payee: string; memo: string; ref: string }> = {};
  let start = 0;
  let any = false;
  const lines = text.replace(/^\uFEFF/, '').split(/\r\n|\r|\n/);
  const flush = (line: number) => {
    if (!any) return;
    any = false;
    const c = cur;
    cur = {};
    if (!c.date || !c.amount) {
      errors.push({ line: start, message: 'missing date or amount' });
      return;
    }
    const date = qifDate(c.date, order);
    if (!date) {
      errors.push({ line: start, message: 'unreadable date' });
      return;
    }
    const amt = c.amount.replace(/,/g, '');
    if (!/^[+-]?\d+(\.\d+)?$/.test(amt)) {
      errors.push({ line: start, message: 'unreadable amount' });
      return;
    }
    rows.push({
      date,
      amount: amt,
      name: c.payee ?? null,
      memo: c.memo ?? null,
      ref: c.ref ?? null,
    });
    void line;
  };
  lines.forEach((raw, i) => {
    if (raw === '') return;
    const code = raw[0]!;
    const val = raw.slice(1).trim();
    if (code === '!') return;
    if (!any) start = i + 1;
    if (code === '^') {
      flush(i + 1);
      return;
    }
    any = true;
    if (code === 'D') cur.date = val;
    else if (code === 'T' || code === 'U') cur.amount ??= val;
    else if (code === 'P') cur.payee = val;
    else if (code === 'M') cur.memo = val;
    else if (code === 'N') cur.ref = val;
  });
  flush(lines.length);
  return { rows, errors };
}

export interface CamtParse extends StatementParse {
  currency: string | null;
  closingBalance: string | null;
}

/**
 * CAMT.053 reader (any version/namespace). Uses the booking date (BookgDt); value date is the fallback.
 * Credits are positive, debits negative. Amounts stay decimal text.
 */
export function parseCamt053(text: string): CamtParse {
  const rows: StatementRow[] = [];
  const errors: StatementParse['errors'] = [];
  const get = (block: string, name: string): string | null => {
    const m = new RegExp(
      `<(?:\\w+:)?${name}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:\\w+:)?${name}>`,
      'i',
    ).exec(block);
    return m ? m[1]!.replace(/<[^>]+>/g, '').trim() : null;
  };
  const un = (s: string | null) =>
    s === null
      ? null
      : s
          .replace(/&lt;/g, '<')
          .replace(/&gt;/g, '>')
          .replace(/&quot;/g, '"')
          .replace(/&apos;/g, "'")
          .replace(/&amp;/g, '&');
  if (!/<(?:\w+:)?Document[\s>]/i.test(text)) {
    return {
      rows,
      errors: [{ line: 1, message: 'not a CAMT document' }],
      currency: null,
      closingBalance: null,
    };
  }
  let currency: string | null = null;
  const re = /<(?:\w+:)?Ntry(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?Ntry>/gi;
  let m: RegExpExecArray | null;
  let n = 0;
  while ((m = re.exec(text))) {
    n++;
    const b = m[1]!;
    const amtM = /<(?:\w+:)?Amt(?:\s+Ccy="([A-Za-z]{3})")?[^>]*>([^<]*)</i.exec(b);
    const ind = get(b, 'CdtDbtInd');
    const dateRaw =
      get(b.replace(/<(?:\w+:)?ValDt[\s\S]*?<\/(?:\w+:)?ValDt>/i, ''), 'Dt') ??
      get(get(b, 'ValDt') ?? '', 'Dt');
    const d = dateRaw ? /^(\d{4})-(\d{2})-(\d{2})/.exec(dateRaw) : null;
    const amt = amtM ? amtM[2]!.trim() : '';
    if (!amtM || !/^\d+(\.\d+)?$/.test(amt) || (ind !== 'CRDT' && ind !== 'DBIT') || !d) {
      errors.push({
        line: n,
        message: 'entry is missing a valid amount, debit/credit indicator or date',
      });
      continue;
    }
    if (amtM[1]) currency ??= amtM[1].toUpperCase();
    rows.push({
      date: `${d[1]}-${d[2]}-${d[3]}` as DateStr,
      amount: ind === 'DBIT' ? `-${amt}` : amt,
      name: un(get(b, 'Nm')),
      memo: un(get(b, 'Ustrd') ?? get(b, 'AddtlNtryInf')),
      ref: un(get(b, 'AcctSvcrRef') ?? get(b, 'EndToEndId')),
    });
  }
  let closingBalance: string | null = null;
  const bal = /<(?:\w+:)?Bal>([\s\S]*?)<\/(?:\w+:)?Bal>/gi;
  while ((m = bal.exec(text))) {
    if (/<(?:\w+:)?Cd>\s*(CLBD|PRCD)\s*</i.test(m[1]!) && /CLBD/i.test(m[1]!)) {
      const a = /<(?:\w+:)?Amt[^>]*>([^<]*)</i.exec(m[1]!);
      const i = get(m[1]!, 'CdtDbtInd');
      if (a) closingBalance = (i === 'DBIT' ? '-' : '') + a[1]!.trim();
    }
  }
  return { rows, errors, currency, closingBalance };
}
