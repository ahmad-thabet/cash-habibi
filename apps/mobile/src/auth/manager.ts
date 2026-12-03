import { clearPersistedCache } from '../accounts/persistence-device';
import { bindSignOutCacheClear, mobileQueryClient } from '../accounts/query-client';
import { createSecureStore } from '../lib/secure-store-device';
import { ServerStore } from '../lib/servers';
import { AuthSession } from './session';

/**
 * #437: the one live AuthSession for the app. The server-connect screen picks the server,
 * every later screen uses current(). Device-only imports stay here and in screens, so the
 * state machine (session.ts) stays unit-testable without the Expo runtime.
 */
let currentSession: AuthSession | undefined;

export function sessionFor(serverUrl: string): AuthSession {
  if (!currentSession || currentSession.serverUrl !== serverUrl) {
    currentSession = new AuthSession(serverUrl, new ServerStore(createSecureStore()));
    // #438: cached money data leaves the device when the session does.
    bindSignOutCacheClear(currentSession, mobileQueryClient(), clearPersistedCache);
  }
  return currentSession;
}

export function current(): AuthSession | undefined {
  return currentSession;
}

/** The most recently used saved server, if any. */
export async function lastUsedServer(): Promise<string | null> {
  const list = await new ServerStore(createSecureStore()).list();
  return list[0]?.url ?? null;
}
