import { describe, expect, it } from 'vitest';

import { createMemoryStore } from '../lib/secure-store';
import { ServerStore } from '../lib/servers';
import { AuthSession } from './session';

/**
 * #437 acceptance smoke: the full app auth flow against a real server over HTTP.
 * Skipped unless LIVE_SMOKE_URL points at a running API whose database already holds the
 * invented user below (email smoke-sam@example.com, password 'correct horse battery').
 * Run locally with a scratch database; never against the demo or production.
 */
const BASE = process.env.LIVE_SMOKE_URL;
const EMAIL = 'smoke-sam@example.com';
const PASSWORD = 'correct horse battery';

describe.skipIf(!BASE)('live auth smoke', () => {
  it('login, restart restore, server-side revoke, and sign-out', async () => {
    const store = new ServerStore(createMemoryStore());

    // Wrong password is rejected.
    const first = new AuthSession(BASE!, store);
    expect(await first.login(EMAIL, 'not the password')).toEqual({
      ok: false,
      error: 'wrong-credentials',
    });

    // Right password signs in and persists tokens.
    expect(await first.login(EMAIL, PASSWORD, 'live smoke')).toEqual({ ok: true });
    expect(first.state.kind).toBe('signedIn');
    expect(await store.tokens(BASE!)).not.toBeNull();

    // An app restart (a fresh AuthSession over the same store) keeps the session.
    const restarted = new AuthSession(BASE!, store);
    await restarted.restore();
    expect(restarted.state.kind).toBe('signedIn');

    // Revoking the session on the server signs the app out on its next request.
    const tokens = await store.tokens(BASE!);
    const me = await fetch(`${BASE}/api/v1/auth/native/sessions`, {
      headers: { authorization: `Bearer ${tokens!.accessToken}` },
    });
    expect(me.status).toBe(200);
    const sessions = (await me.json()) as Array<{ id: string; current: boolean }>;
    const current = sessions.find((s) => s.current)!;
    const del = await fetch(`${BASE}/api/v1/auth/native/sessions/${current.id}`, {
      method: 'DELETE',
      headers: { authorization: `Bearer ${tokens!.accessToken}` },
    });
    expect(del.status).toBe(204);
    await restarted.restore();
    expect(restarted.state.kind).toBe('signedOut');
    expect(await store.tokens(BASE!)).toBeNull();

    // Sign-in again and sign out: the server is told and local state is wiped.
    const third = new AuthSession(BASE!, store);
    expect(await third.login(EMAIL, PASSWORD, 'live smoke')).toEqual({ ok: true });
    await third.logout();
    expect(third.state.kind).toBe('signedOut');
    expect(await store.tokens(BASE!)).toBeNull();
    const after = await fetch(`${BASE}/api/v1/auth/native/sessions`, {
      headers: { authorization: `Bearer ${(await store.tokens(BASE!))?.accessToken ?? 'none'}` },
    });
    expect(after.status).toBe(401);
  }, 60_000);
});
