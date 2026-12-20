import { describe, expect, it } from 'vitest';
import type { AddFormState, AddRequest } from '../add/add-form';

import { createMemoryStore } from '../lib/secure-store';
import { ServerStore } from '../lib/servers';
import { AuthSession } from './session';

const SERVER = 'https://ledger.example.com';
const USER = { id: 'u1', email: 'sam@example.com', displayName: 'Sam', totpEnabled: false };

interface Reply {
  status: number;
  body?: unknown;
}

/** A URL-routing fake server: handlers keyed by "METHOD /path", called in order per key. */
function fakeServer(routes: Record<string, Array<Reply | ((body: never) => Reply)>>) {
  const counts = new Map<string, number>();
  const calls: Array<{ key: string; body: unknown; auth?: string }> = [];
  const impl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const key = `${init?.method ?? 'GET'} ${url.pathname}`;
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({
      key,
      body,
      ...(init?.headers && (init.headers as Record<string, string>).authorization
        ? { auth: (init.headers as Record<string, string>).authorization }
        : {}),
    });
    const list = routes[key];
    if (!list) throw new Error(`no route for ${key}`);
    const i = Math.min(counts.get(key) ?? 0, list.length - 1);
    counts.set(key, i + 1);
    const entry = list[i]!;
    const reply = typeof entry === 'function' ? entry(body as never) : entry;
    return new Response(reply.body === undefined ? null : JSON.stringify(reply.body), {
      status: reply.status,
      headers: { 'content-type': reply.status === 401 ? 'application/problem+json' : 'application/json' },
    });
  }) as typeof fetch;
  return { impl, calls };
}

const loginOk: Reply = {
  status: 200,
  body: { user: USER, tokens: { accessToken: 'at-1', accessTokenExpiresIn: 900, refreshToken: 'rt-1' } },
};
const problem = (status: number, extra: Record<string, unknown> = {}): Reply => ({
  status,
  body: { type: 'about:blank', title: 'Unauthorized', status, detail: 'nope', ...extra },
});

function sessionWith(routes: Parameters<typeof fakeServer>[0]) {
  const server = fakeServer(routes);
  const store = new ServerStore(createMemoryStore());
  const session = new AuthSession(SERVER, store, server.impl);
  return { session, store, server };
}

describe('AuthSession login', () => {
  it('signs in with email and password and persists the tokens', async () => {
    const { session, store } = sessionWith({ 'POST /api/v1/auth/native/login': [loginOk] });
    const r = await session.login('sam@example.com', 'pw');
    expect(r).toEqual({ ok: true });
    expect(session.state).toEqual({ kind: 'signedIn', user: USER });
    expect(await store.tokens(SERVER)).toEqual({ accessToken: 'at-1', refreshToken: 'rt-1' });
  });

  it('maps a wrong password to wrong-credentials and stays signed out', async () => {
    const { session } = sessionWith({ 'POST /api/v1/auth/native/login': [problem(401)] });
    const r = await session.login('sam@example.com', 'bad');
    expect(r).toEqual({ ok: false, error: 'wrong-credentials' });
    expect(session.state.kind).toBe('signedOut');
  });

  it('maps rate limiting to too-many-attempts', async () => {
    const { session } = sessionWith({ 'POST /api/v1/auth/native/login': [problem(429)] });
    expect(await session.login('sam@example.com', 'pw')).toEqual({
      ok: false,
      error: 'too-many-attempts',
    });
  });

  it('maps a network failure to unreachable', async () => {
    const dead = (async () => {
      throw new TypeError('fetch failed');
    }) as typeof fetch;
    const session = new AuthSession(SERVER, new ServerStore(createMemoryStore()), dead);
    expect(await session.login('sam@example.com', 'pw')).toEqual({ ok: false, error: 'unreachable' });
  });
});

describe('AuthSession two-factor', () => {
  const challengeLogin = problem(401, { code: 'totp_required', challenge: 'ch-1' });

  it('login returns a challenge, and the right code completes sign-in', async () => {
    const { session } = sessionWith({
      'POST /api/v1/auth/native/login': [challengeLogin],
      'POST /api/v1/auth/native/2fa': [loginOk],
    });
    expect(await session.login('sam@example.com', 'pw')).toEqual({ ok: true });
    expect(session.state).toEqual({ kind: 'twoFactor', challenge: 'ch-1', email: 'sam@example.com' });
    expect(await session.submitTwoFactor('123456')).toEqual({ ok: true });
    expect(session.state).toEqual({ kind: 'signedIn', user: USER });
  });

  it('a wrong code is wrong-code and the challenge stays open', async () => {
    const { session } = sessionWith({
      'POST /api/v1/auth/native/login': [challengeLogin],
      'POST /api/v1/auth/native/2fa': [problem(401)],
    });
    await session.login('sam@example.com', 'pw');
    expect(await session.submitTwoFactor('000000')).toEqual({ ok: false, error: 'wrong-code' });
    expect(session.state.kind).toBe('twoFactor');
  });

  it('a 2FA attempt without a challenge is rejected locally', async () => {
    const { session } = sessionWith({});
    expect(await session.submitTwoFactor('123456')).toEqual({ ok: false, error: 'server-error' });
  });
});

describe('AuthSession restore and silent refresh', () => {
  it('a restart with stored tokens restores the session', async () => {
    const { session, store } = sessionWith({ 'GET /api/v1/me': [{ status: 200, body: USER }] });
    await store.saveTokens(SERVER, { accessToken: 'at-1', refreshToken: 'rt-1' });
    await session.restore();
    expect(session.state).toEqual({ kind: 'signedIn', user: USER });
  });

  it('silently refreshes an expired access token and persists the rotation', async () => {
    const routes = {
      'GET /api/v1/me': [problem(401), { status: 200, body: USER }],
      'POST /api/v1/auth/native/refresh': [
        { status: 200, body: { accessToken: 'at-2', accessTokenExpiresIn: 900, refreshToken: 'rt-2' } },
      ],
    };
    const { session, store, server } = sessionWith(routes);
    await store.saveTokens(SERVER, { accessToken: 'at-old', refreshToken: 'rt-1' });
    await session.restore();
    expect(session.state).toEqual({ kind: 'signedIn', user: USER });
    expect(await store.tokens(SERVER)).toEqual({ accessToken: 'at-2', refreshToken: 'rt-2' });
    const retried = server.calls.filter((c) => c.key === 'GET /api/v1/me');
    expect(retried.map((c) => c.auth)).toEqual(['Bearer at-old', 'Bearer at-2']);
  });

  it('a revoked session signs the app out on the next request and wipes tokens', async () => {
    const routes = {
      'GET /api/v1/me': [problem(401)],
      'POST /api/v1/auth/native/refresh': [problem(401)],
    };
    const { session, store } = sessionWith(routes);
    await store.saveTokens(SERVER, { accessToken: 'at-old', refreshToken: 'rt-revoked' });
    await session.restore();
    expect(session.state.kind).toBe('signedOut');
    expect(await store.tokens(SERVER)).toBeNull();
  });

  it('a network failure during restore keeps the tokens for the next launch', async () => {
    const dead = (async () => {
      throw new TypeError('fetch failed');
    }) as typeof fetch;
    const store = new ServerStore(createMemoryStore());
    await store.saveTokens(SERVER, { accessToken: 'at-1', refreshToken: 'rt-1' });
    const session = new AuthSession(SERVER, store, dead);
    await session.restore();
    expect(session.state.kind).toBe('signedOut');
    expect(await store.tokens(SERVER)).not.toBeNull();
  });
});

describe('Quick add recovery', () => {
  const draft: AddFormState = { kind: 'expense', amountText: '4.50', toAmountText: '', accountId: 'fake-usd', date: '2027-01-05', note: 'Fixture note' };
  const write: AddRequest = { type: 'transaction', body: { accountId: 'fake-usd', amount: '-450', postedDate: '2027-01-05', notes: 'Fixture note' } };

  it('keeps a double tap to one request', async () => {
    const { session, server } = sessionWith({
      'POST /api/v1/auth/native/login': [loginOk],
      'POST /api/v1/transactions': [{ status: 201 }],
    });
    await session.login(USER.email, 'dummy password');
    session.rememberQuickAdd(draft);
    expect(await Promise.all([session.submitQuickAdd(write), session.submitQuickAdd(write)]))
      .toEqual([{ kind: 'saved' }, { kind: 'ignored' }]);
    expect(server.calls.filter((c) => c.key === 'POST /api/v1/transactions')).toHaveLength(1);
  });

  it('never resends an unconfirmed write and recovers the draft after re-sign-in on the same server', async () => {
    const { session, server } = sessionWith({
      'POST /api/v1/auth/native/login': [loginOk],
      'POST /api/v1/transactions': [() => { throw new TypeError('response lost'); }],
      'GET /api/v1/me': [problem(401)],
      'POST /api/v1/auth/native/refresh': [problem(401)],
    });
    await session.login(USER.email, 'dummy password');
    session.rememberQuickAdd(draft);
    expect(await session.submitQuickAdd(write)).toEqual({ kind: 'uncertain' });
    expect(session.quickAdd).toEqual({ form: draft, uncertain: true });
    await expect(session.api.get('/me')).rejects.toMatchObject({ status: 401 });
    expect(session.quickAdd).toBeUndefined();
    await session.login(USER.email, 'dummy password');
    expect(session.quickAdd).toEqual({ form: draft, uncertain: true });
    expect(await session.submitQuickAdd(write)).toEqual({ kind: 'uncertain' });
    expect(server.calls.filter((c) => c.key === 'POST /api/v1/transactions')).toHaveLength(1);
  });

  it('resumes a rejected draft and writes once only after an explicit save', async () => {
    let created = 0;
    const { session } = sessionWith({
      'POST /api/v1/auth/native/login': [loginOk],
      'POST /api/v1/transactions': [problem(401), () => { created++; return { status: 201 }; }],
      'POST /api/v1/auth/native/refresh': [problem(401)],
    });
    await session.login(USER.email, 'dummy password');
    session.rememberQuickAdd(draft);
    expect(await session.submitQuickAdd(write)).toEqual({ kind: 'signIn' });
    await session.login(USER.email, 'dummy password');
    expect(session.quickAdd).toEqual({ form: draft, uncertain: false });
    expect(created).toBe(0);
    expect(await session.submitQuickAdd(write)).toEqual({ kind: 'saved' });
    expect(created).toBe(1);
    expect(session.quickAdd).toBeUndefined();
  });

  it('does not expose a draft after a different user signs in or after explicit logout', async () => {
    const next = { ...USER, id: 'u2', email: 'another@example.test' };
    const { session } = sessionWith({
      'POST /api/v1/auth/native/login': [loginOk, { status: 200, body: { ...loginOk.body as object, user: next } }, loginOk],
      'POST /api/v1/auth/native/logout': [{ status: 204 }],
    });
    await session.login(USER.email, 'dummy password');
    session.rememberQuickAdd(draft);
    await session.login(next.email, 'dummy password');
    expect(session.quickAdd).toBeUndefined();
    session.rememberQuickAdd(draft);
    await session.logout();
    await session.login(USER.email, 'dummy password');
    expect(session.quickAdd).toBeUndefined();
  });
});

describe('AuthSession logout', () => {
  it('tells the server, wipes tokens and signs out', async () => {
    const { session, store, server } = sessionWith({
      'POST /api/v1/auth/native/login': [loginOk],
      'POST /api/v1/auth/native/logout': [{ status: 204 }],
    });
    await session.login('sam@example.com', 'pw');
    await session.logout();
    expect(session.state.kind).toBe('signedOut');
    expect(await store.tokens(SERVER)).toBeNull();
    const out = server.calls.find((c) => c.key === 'POST /api/v1/auth/native/logout');
    expect((out?.body as { refreshToken: string }).refreshToken).toBe('rt-1');
  });

  it('still wipes locally when the server is unreachable', async () => {
    const { session, store } = sessionWith({
      'POST /api/v1/auth/native/login': [loginOk],
    });
    await session.login('sam@example.com', 'pw');
    // No logout route registered: the fake server throws for it, as an outage would.
    await session.logout();
    expect(await store.tokens(SERVER)).toBeNull();
    expect(session.state.kind).toBe('signedOut');
  });
});
