import { useInfiniteQuery, useQuery } from '@tanstack/react-query';

import { current } from '../auth/manager';
import {
  fetchAttachments,
  fetchLookups,
  fetchTransaction,
  fetchTransactionsPage,
} from './data';
import type { TransactionFilters } from './grouping';

/** #439: query hooks for the transactions screens. */

export function useTransactions(filters: TransactionFilters) {
  const session = current();
  const signedIn = session?.state.kind === 'signedIn';
  return useInfiniteQuery({
    queryKey: [
      'transactions',
      'list',
      filters.search.trim(),
      filters.accountId ?? '',
      filters.from ?? '',
      filters.to ?? '',
    ],
    enabled: signedIn,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => {
      if (!session) throw new Error('No session');
      return fetchTransactionsPage(session.api, filters, pageParam);
    },
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
}

export function useTransactionLookups() {
  const session = current();
  return useQuery({
    queryKey: ['transactions', 'lookups'],
    enabled: session?.state.kind === 'signedIn',
    staleTime: 5 * 60_000,
    queryFn: () => {
      if (!session) throw new Error('No session');
      return fetchLookups(session.api);
    },
  });
}

export function useTransaction(id: string) {
  const session = current();
  return useQuery({
    queryKey: ['transactions', 'detail', id],
    enabled: session?.state.kind === 'signedIn',
    queryFn: () => {
      if (!session) throw new Error('No session');
      return fetchTransaction(session.api, id);
    },
  });
}

export function useTransactionAttachments(id: string) {
  const session = current();
  return useQuery({
    queryKey: ['transactions', 'detail', id, 'attachments'],
    enabled: session?.state.kind === 'signedIn',
    queryFn: () => {
      if (!session) throw new Error('No session');
      return fetchAttachments(session.api, id);
    },
  });
}
