import { useQuery } from '@tanstack/react-query';

import { current } from '../auth/manager';
import { todayLocal } from '../transactions/filters';
import { fetchBudgetProgress, fetchMonthlySummary, fetchTopCategories } from './data';

/** #441: read-only budget progress + monthly summary for the device-local current month. */

export function currentMonth(): string {
  return todayLocal().slice(0, 7);
}

export function useMonthlySummary(month: string) {
  const session = current();
  return useQuery({
    queryKey: ['reports', 'summary', month],
    enabled: session?.state.kind === 'signedIn',
    queryFn: () => {
      if (!session) throw new Error('No session');
      return fetchMonthlySummary(session.api, month);
    },
  });
}

export function useTopCategories(month: string) {
  const session = current();
  return useQuery({
    queryKey: ['reports', 'top-categories', month],
    enabled: session?.state.kind === 'signedIn',
    queryFn: () => {
      if (!session) throw new Error('No session');
      return fetchTopCategories(session.api, month);
    },
  });
}

export function useBudgetProgress(month: string) {
  const session = current();
  return useQuery({
    queryKey: ['reports', 'budgets', month],
    enabled: session?.state.kind === 'signedIn',
    queryFn: () => {
      if (!session) throw new Error('No session');
      return fetchBudgetProgress(session.api, month);
    },
  });
}
