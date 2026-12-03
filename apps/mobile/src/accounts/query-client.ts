import { QueryClient } from '@tanstack/react-query';

import type { AuthState } from '../auth/session';

export const ACCOUNTS_QUERY_KEY = ['accounts', 'dashboard'] as const;
/** AsyncStorage key for the persisted query cache. */
export const MOBILE_CACHE_PERSIST_KEY = 'cash-habibi-mobile-query-cache';

export function createMobileQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        // offlineFirst keeps queries running without a network monitor, so airplane mode
        // serves the persisted cache and reports the failure instead of pausing forever.
        networkMode: 'offlineFirst',
        retry: 1,
        staleTime: 60_000,
        // Keep cached money data for a day so a cold start offline still shows it.
        gcTime: 24 * 60 * 60 * 1000,
      },
    },
  });
}

let singleton: QueryClient | undefined;

/** The app-wide client: the root layout provides it, the manager wires sign-out to it. */
export function mobileQueryClient(): QueryClient {
  singleton ??= createMobileQueryClient();
  return singleton;
}

interface SubscribableSession {
  subscribe(listener: (state: AuthState) => void): () => void;
}

/**
 * #438 acceptance: cached money data leaves the device when a session ends (sign-out or
 * server-side revoke). A fresh AuthSession emits signedOut on subscribe before any
 * restore attempt, so only clear after a signedIn was actually observed; otherwise every
 * cold start would wipe the persisted cache the offline mode depends on.
 */
export function bindSignOutCacheClear(
  session: SubscribableSession,
  queryClient: QueryClient,
  clearPersisted: () => Promise<void>,
): () => void {
  let hadSession = false;
  return session.subscribe((state) => {
    if (state.kind === 'signedIn') {
      hadSession = true;
      return;
    }
    if (state.kind === 'signedOut' && hadSession) {
      hadSession = false;
      queryClient.clear();
      void clearPersisted();
    }
  });
}
