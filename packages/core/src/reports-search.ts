import { toPlainDate, type DateStr } from './dates.js';

/**
 * Query params every reports tab shares (#340): the analysis window (from/to, 'YYYY-MM-DD') and
 * an optional display currency. They live in the URL so tabs deep-link, reload and go back
 * without losing the chosen window.
 */
export interface ReportSearch {
  from?: DateStr | undefined;
  to?: DateStr | undefined;
  currency?: string | undefined;
  /** Compare to the previous period (#348); only ever true when set. */
  compare?: true | undefined;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const CUR = /^[a-zA-Z]{3}$/;

const date = (v: unknown): DateStr | undefined => {
  if (typeof v !== 'string' || !DATE.test(v)) return undefined;
  try {
    toPlainDate(v);
    return v;
  } catch {
    return undefined;
  }
};

/** Reads the shared reports window from raw URL search params, dropping anything invalid. */
export function parseReportSearch(search: Record<string, unknown>): ReportSearch {
  const from = date(search['from']);
  const to = date(search['to']);
  const c = search['currency'];
  const currency = typeof c === 'string' && CUR.test(c) ? c.toUpperCase() : undefined;
  // A window whose ends are swapped is ignored rather than silently reordered.
  const window = from && to && from > to ? {} : { ...(from ? { from } : {}), ...(to ? { to } : {}) };
  const cmp = search['compare'];
  const compare = cmp === '1' || cmp === 1 || cmp === true;
  return { ...window, ...(currency ? { currency } : {}), ...(compare ? { compare: true as const } : {}) };
}

/** Serializes the shared window for `/reports/*` API calls; unset params are omitted. */
export function reportQueryString(s: ReportSearch): string {
  const p: string[] = [];
  if (s.from) p.push(`from=${encodeURIComponent(s.from)}`);
  if (s.to) p.push(`to=${encodeURIComponent(s.to)}`);
  if (s.currency) p.push(`currency=${encodeURIComponent(s.currency)}`);
  return p.join('&');
}
