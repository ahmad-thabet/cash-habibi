import { useQuery } from '@tanstack/react-query';

import { current } from '../auth/manager';
import { fetchAccountsData } from './data';
import { ACCOUNTS_QUERY_KEY } from './query-client';

/** #438: accounts, balances and the converted total for the signed-in session. */
export function useAccounts() {
  const session = current();
  const signedIn = session?.state.kind === 'signedIn';
  return useQuery({
    queryKey: ACCOUNTS_QUERY_KEY,
    enabled: signedIn,
    queryFn: () => {
      if (!session) throw new Error('No session');
      return fetchAccountsData(session.api);
    },
  });
}
