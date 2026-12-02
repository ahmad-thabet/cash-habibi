import { useSearch } from '@tanstack/react-router';
import { parseReportSearch, previousRange, type ReportSearch } from '@cash-habibi/core';
import { daysAgo, today } from '../../dates';

const KEY = 'ledger.reports.window';

/** The last window chosen on this device (#341); used only when the URL carries none. */
export function readSavedWindow(): ReportSearch | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    return parseReportSearch(JSON.parse(raw) as Record<string, unknown>);
  } catch {
    return null;
  }
}

export function saveWindow(w: { from: string; to: string; currency?: string | undefined }) {
  try {
    localStorage.setItem(
      KEY,
      JSON.stringify({ from: w.from, to: w.to, ...(w.currency ? { currency: w.currency } : {}) }),
    );
  } catch {
    /* storage blocked: the URL still carries the window */
  }
}

/**
 * The shared reports window: the URL params when set, otherwise the window remembered on this
 * device, otherwise the last 90 days (#340/#341). URL params stay authoritative.
 */
export function useReportSearch(): {
  from: string;
  to: string;
  currency?: string | undefined;
  compare: boolean;
} {
  const raw = useSearch({ strict: false }) as Record<string, unknown>;
  const s = parseReportSearch(raw);
  const saved = s.from || s.to || s.currency ? null : readSavedWindow();
  return {
    from: s.from ?? saved?.from ?? daysAgo(90),
    to: s.to ?? saved?.to ?? today(),
    currency: s.currency ?? saved?.currency,
    compare: s.compare === true,
  };
}

/** The previous window when "compare to previous period" is on (#348), else null. */
export function usePreviousWindow(): { from: string; to: string } | null {
  const { from, to, compare } = useReportSearch();
  return compare ? previousRange(from, to) : null;
}
