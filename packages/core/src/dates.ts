/** Plain calendar dates as 'YYYY-MM-DD'. All math is UTC-based, so DST cannot shift a day. */
export type DateStr = string;

const RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function parseDate(s: DateStr): { y: number; m: number; d: number } {
  const m = RE.exec(s);
  if (!m) throw new Error(`Invalid date: ${s}`);
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1 || d > daysInMonth(y, mo)) throw new Error(`Invalid date: ${s}`);
  return { y, m: mo, d };
}

export const isLeapYear = (y: number): boolean => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;

export function daysInMonth(y: number, m: number): number {
  return [31, isLeapYear(y) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1] as number;
}

export function formatDate(y: number, m: number, d: number): DateStr {
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

const toEpochDay = (s: DateStr): number => {
  const { y, m, d } = parseDate(s);
  return Math.round(Date.UTC(y, m - 1, d) / 86_400_000);
};

const fromEpochDay = (n: number): DateStr => {
  const dt = new Date(n * 86_400_000);
  return formatDate(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
};

export const addDays = (s: DateStr, n: number): DateStr => fromEpochDay(toEpochDay(s) + n);
export const diffDays = (a: DateStr, b: DateStr): number => toEpochDay(a) - toEpochDay(b);
/** 0 = Sunday .. 6 = Saturday */
export const weekday = (s: DateStr): number => (((toEpochDay(s) + 4) % 7) + 7) % 7;

/** Add months, clamping the day to the target month's end. */
export function addMonths(s: DateStr, n: number): DateStr {
  const { y, m, d } = parseDate(s);
  const idx = y * 12 + (m - 1) + n;
  const ny = Math.floor(idx / 12);
  const nm = (idx % 12) + 1;
  return formatDate(ny, nm, Math.min(d, daysInMonth(ny, nm)));
}
