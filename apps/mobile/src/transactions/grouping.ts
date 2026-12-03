import type { paths } from '@cash-habibi/api-client';

/**
 * #439: RN-free list logic for the transactions screen - day grouping for the sectioned
 * list and building the /transactions query from the filter state. UI and device code
 * stay out of here so the logic is unit-testable.
 */

export type TransactionItem =
  paths['/api/v1/transactions']['get']['responses']['200']['content']['application/json']['items'][number];

export interface TransactionDay {
  /** YYYY-MM-DD, the section key and header. */
  day: string;
  items: TransactionItem[];
}

/**
 * Group page items by postedDate, days descending, transactions in page order. Pages
 * arrive newest-first from the API; grouping preserves that order within each day.
 */
export function groupByDay(items: readonly TransactionItem[]): TransactionDay[] {
  const days: TransactionDay[] = [];
  const index = new Map<string, TransactionDay>();
  for (const item of items) {
    let day = index.get(item.postedDate);
    if (!day) {
      day = { day: item.postedDate, items: [] };
      index.set(item.postedDate, day);
      days.push(day);
    }
    day.items.push(item);
  }
  days.sort((a, b) => (a.day < b.day ? 1 : a.day > b.day ? -1 : 0));
  return days;
}

export interface TransactionFilters {
  /** Free-text payee/category/description search; empty means no search. */
  search: string;
  /** Restrict to one account; undefined means all accounts. */
  accountId?: string;
  /** YYYY-MM-DD bounds, inclusive; undefined means unbounded. */
  from?: string;
  to?: string;
}

export const EMPTY_FILTERS: TransactionFilters = { search: '' };

export function filtersActive(f: TransactionFilters): boolean {
  return f.search.trim() !== '' || f.accountId !== undefined || f.from !== undefined || f.to !== undefined;
}

/** Build the /api/v1/transactions query string for the current filters and page cursor. */
export function transactionsQuery(f: TransactionFilters, cursor?: string, limit = 50): string {
  const params = new URLSearchParams();
  const q = f.search.trim();
  if (q) params.set('q', q);
  if (f.accountId) params.set('accountId', f.accountId);
  if (f.from) params.set('from', f.from);
  if (f.to) params.set('to', f.to);
  if (cursor) params.set('cursor', cursor);
  params.set('limit', String(limit));
  return `/transactions?${params.toString()}`;
}
