import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { client, createTestEnv, type Client, type TestEnv } from './test/helpers.js';

// #118: sessions and security events through the API. Fake users only.
let env: TestEnv;
const API = '/api/v1';
const pw = 'correct horse battery';
const call = async (cl: Client, method: string, url: string, body?: unknown, status = 200) => {
  const r = await cl.req(method, url, body, { csrf: method !== 'GET' });
  expect(r.statusCode, `${method} ${url}: ${r.body}`).toBe(status);
  return r.statusCode === 204 ? null : r.json();
};
const login = async (email: string) => {
  const c = client(env.app);
  await call(c, 'POST', `${API}/auth/login`, { email, password: pw });
  return c;
};

beforeAll(async () => {
  env = await createTestEnv();
});
afterAll(async () => env.close());

describe('sessions and security events (#118)', () => {
  it('lists sessions, revokes one at once, signs out the others, records events', async () => {
    const a1 = client(env.app);
    await call(
      a1,
      'POST',
      `${API}/auth/setup`,
      { email: 'a@example.test', password: pw, baseCurrency: 'USD', timezone: 'UTC' },
      201,
    );
    const a2 = await login('a@example.test');
    const a3 = await login('a@example.test');
    const list = await call(a2, 'GET', `${API}/auth/sessions`);
    expect(list.length).toBeGreaterThanOrEqual(3);
    expect(list.filter((s: { current: boolean }) => s.current)).toHaveLength(1);
    // revoke one: that session is rejected immediately
    const other = (await call(a3, 'GET', `${API}/auth/sessions`)).find(
      (s: { current: boolean }) => !s.current,
    );
    await call(a3, 'DELETE', `${API}/auth/sessions/${other.id}`, undefined, 204);
    await call(a3, 'DELETE', `${API}/auth/sessions/${other.id}`, undefined, 404);
    // sign out everywhere else
    const res = await call(a3, 'DELETE', `${API}/auth/sessions`);
    expect(res.revoked).toBeGreaterThanOrEqual(1);
    await call(a2, 'GET', `${API}/me`, undefined, 401);
    await call(a3, 'GET', `${API}/me`);
    // failed attempt and events (own IP shown)
    await call(
      client(env.app),
      'POST',
      `${API}/auth/login`,
      { email: 'a@example.test', password: 'wrong wrong wrong' },
      401,
    );
    const ev = await call(a3, 'GET', `${API}/auth/security-events`);
    const kinds = ev.map((e: { kind: string }) => e.kind);
    expect(kinds).toEqual(
      expect.arrayContaining(['login', 'login_failed', 'session_revoked', 'sessions_revoked']),
    );
    expect(ev[0]).toHaveProperty('ip');
  });

  it('keeps members out of each other and shows admins events without IPs', async () => {
    const admin = await login('a@example.test');
    const inv = await call(admin, 'POST', `${API}/users/invites`, { email: 'b@example.test' }, 201);
    const b = client(env.app);
    await call(
      b,
      'POST',
      `${API}/auth/invite/accept`,
      { token: inv.token, password: pw, baseCurrency: 'USD', timezone: 'UTC' },
      201,
    );
    const bSession = (await call(b, 'GET', `${API}/auth/sessions`))[0];
    // another user's session id is a 404, and it survives
    await call(admin, 'DELETE', `${API}/auth/sessions/${bSession.id}`, undefined, 404);
    await call(b, 'GET', `${API}/me`);
    // members cannot use admin routes
    const users = await call(admin, 'GET', `${API}/users`);
    const bId = users.find((u: { email: string }) => u.email === 'b@example.test').id;
    const aId = users.find((u: { email: string }) => u.email === 'a@example.test').id;
    await call(b, 'GET', `${API}/users/${aId}/security-events`, undefined, 403);
    await call(b, 'POST', `${API}/users/${aId}/sign-out`, {}, 403);
    // admin sees B's events without IPs, and can force a sign-out
    const evs = await call(admin, 'GET', `${API}/users/${bId}/security-events`);
    expect(evs.length).toBeGreaterThan(0);
    expect(evs[0]).not.toHaveProperty('ip');
    expect(
      (await call(admin, 'POST', `${API}/users/${bId}/sign-out`, {})).revoked,
    ).toBeGreaterThanOrEqual(1);
    await call(b, 'GET', `${API}/me`, undefined, 401);
  });
});
