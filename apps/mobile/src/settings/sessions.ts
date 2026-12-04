import type { ApiClient, paths } from '@cash-habibi/api-client';

/** #442: sessions list + revoke for the settings screen. */

export type DeviceSession =
  paths['/api/v1/auth/native/sessions']['get']['responses']['200']['content']['application/json'][number];

/** Current device first, then most recently used. */
export function sortSessions(sessions: readonly DeviceSession[]): DeviceSession[] {
  return [...sessions].sort((a, b) => {
    if (a.current !== b.current) return a.current ? -1 : 1;
    return a.lastUsedAt < b.lastUsedAt ? 1 : a.lastUsedAt > b.lastUsedAt ? -1 : 0;
  });
}

/** Only other devices may be revoked; the current session ends via sign-out. */
export function canRevoke(session: DeviceSession): boolean {
  return !session.current;
}

export function fetchSessions(client: ApiClient): Promise<DeviceSession[]> {
  return client.get<DeviceSession[]>('/auth/native/sessions');
}

export async function revokeSession(client: ApiClient, id: string): Promise<void> {
  await client.delete(`/auth/native/sessions/${id}`);
}
