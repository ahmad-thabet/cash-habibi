import { describe, expect, it, vi } from 'vitest';

import type { AuthState } from '../auth/session';
import {
  ACCOUNTS_QUERY_KEY,
  bindSignOutCacheClear,
  createMobileQueryClient,
} from './query-client';

function fakeSession(initial: AuthState) {
  let state = initial;
  const listeners = new Set<(s: AuthState) => void>();
  return {
    subscribe(l: (s: AuthState) => void) {
      listeners.add(l);
      l(state);
      return () => {
        listeners.delete(l);
      };
    },
    emit(s: AuthState) {
      state = s;
      for (const l of listeners) l(s);
    },
  };
}

const signedIn: AuthState = {
  kind: 'signedIn',
  user: { id: 'u1', email: 'sam@example.com', displayName: null, totpEnabled: false },
};

describe('createMobileQueryClient', () => {
  it('runs queries offline-first so airplane mode serves the persisted cache', () => {
    const qc = createMobileQueryClient();
    expect(qc.getDefaultOptions().queries?.networkMode).toBe('offlineFirst');
  });
});

describe('bindSignOutCacheClear', () => {
  it('does not clear on the initial signedOut of a fresh session (cold start)', () => {
    const qc = createMobileQueryClient();
    qc.setQueryData(ACCOUNTS_QUERY_KEY, { cached: true });
    const clearPersisted = vi.fn(async () => {});
    bindSignOutCacheClear(fakeSession({ kind: 'signedOut' }), qc, clearPersisted);
    expect(qc.getQueryData(ACCOUNTS_QUERY_KEY)).toEqual({ cached: true });
    expect(clearPersisted).not.toHaveBeenCalled();
  });

  it('clears the cache and the persisted copy when a live session signs out', () => {
    const qc = createMobileQueryClient();
    const session = fakeSession({ kind: 'signedOut' });
    const clearPersisted = vi.fn(async () => {});
    bindSignOutCacheClear(session, qc, clearPersisted);
    session.emit(signedIn);
    qc.setQueryData(ACCOUNTS_QUERY_KEY, { cached: true });
    session.emit({ kind: 'signedOut' });
    expect(qc.getQueryData(ACCOUNTS_QUERY_KEY)).toBeUndefined();
    expect(clearPersisted).toHaveBeenCalledTimes(1);
  });

  it('leaves the cache alone while the session stays signed in', () => {
    const qc = createMobileQueryClient();
    const session = fakeSession({ kind: 'signedOut' });
    const clearPersisted = vi.fn(async () => {});
    bindSignOutCacheClear(session, qc, clearPersisted);
    session.emit(signedIn);
    qc.setQueryData(ACCOUNTS_QUERY_KEY, { cached: true });
    session.emit({ ...signedIn });
    expect(qc.getQueryData(ACCOUNTS_QUERY_KEY)).toEqual({ cached: true });
    expect(clearPersisted).not.toHaveBeenCalled();
  });
});
