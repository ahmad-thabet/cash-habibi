import { describe, expect, it } from 'vitest';

import type { ApiClient } from '@cash-habibi/api-client';

import { canRevoke, revokeSession, sortSessions, type DeviceSession } from './sessions';

function device(over: Partial<DeviceSession>): DeviceSession {
  return {
    id: 's1',
    deviceName: null,
    createdAt: '2026-11-01T10:00:00Z',
    lastUsedAt: '2026-12-01T10:00:00Z',
    current: false,
    ...over,
  };
}

describe('sortSessions', () => {
  it('puts the current device first, then most recently used', () => {
    const sorted = sortSessions([
      device({ id: 'old', lastUsedAt: '2026-11-20T10:00:00Z' }),
      device({ id: 'here', current: true, lastUsedAt: '2026-11-01T00:00:00Z' }),
      device({ id: 'recent', lastUsedAt: '2026-12-03T10:00:00Z' }),
    ]);
    expect(sorted.map((s) => s.id)).toEqual(['here', 'recent', 'old']);
  });
});

describe('canRevoke', () => {
  it('allows revoking other devices only', () => {
    expect(canRevoke(device({ current: true }))).toBe(false);
    expect(canRevoke(device({ current: false }))).toBe(true);
  });
});

describe('revokeSession', () => {
  it('deletes the session by id', async () => {
    const calls: string[] = [];
    const client = {
      delete: async (path: string) => {
        calls.push(path);
      },
    } as unknown as ApiClient;
    await revokeSession(client, 'sess-42');
    expect(calls).toEqual(['/auth/native/sessions/sess-42']);
  });
});
