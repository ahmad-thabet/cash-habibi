import { useSearch } from '@tanstack/react-router';
import { parseReportSearch } from '@cash-habibi/core';
import { daysAgo, today } from '../../dates';

/**
 * The shared reports window (#340): the URL `from`/`to`/`currency` params when set, otherwise the
 * last 90 days in the display currency of the data. Every tab and the shared header read the
 * window from here, so the URL is the single source of truth.
 */
export function useReportSearch(): { from: string; to: string; currency?: string | undefined } {
  const raw = useSearch({ strict: false }) as Record<string, unknown>;
  const s = parseReportSearch(raw);
  return { from: s.from ?? daysAgo(90), to: s.to ?? today(), currency: s.currency };
}
