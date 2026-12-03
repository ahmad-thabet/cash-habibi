import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { current } from '../auth/manager';
import { fetchSessions, revokeSession } from './sessions';

const KEY = ['settings', 'sessions'] as const;

/** #442: sessions list with revoke. */
export function useSessions() {
  const session = current();
  return useQuery({
    queryKey: KEY,
    enabled: session?.state.kind === 'signedIn',
    queryFn: () => {
      if (!session) throw new Error('No session');
      return fetchSessions(session.api);
    },
  });
}

export function useRevokeSession() {
  const session = current();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      if (!session) throw new Error('No session');
      await revokeSession(session.api, id);
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: KEY }),
  });
}
