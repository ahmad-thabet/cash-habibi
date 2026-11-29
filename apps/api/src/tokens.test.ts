import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { client, createTestEnv, type Client, type TestEnv } from './test/helpers.js';

// #111: personal access tokens. Fake users only.
let env: TestEnv;
let admin: Client;
let member: Client;
const API = '/api/v1';
const call = async (cl: Client, method: string, url: string, body?: unknown, status = 200) => {
  const r = await cl.req(method, url, body, { csrf: method !== 'GET' });
  expect(r.statusCode, `${method} ${url}: ${r.body}`).toBe(status);
  return r.statusCode === 204 ? null : r.json();
};
/** A request with only a bearer header: no cookie, no CSRF token. */
const bearer = (token: string, method: string, url: string, body?: unknown) =>
  env.app.inject({
    method: method as 'GET',
    url,
    headers: { authorization: `Bearer ${token}` },
    ...(body !== undefined ? { payload: body as object } : {}),
  });

beforeAll(async () => {
  env = await createTestEnv({ TOKEN_RATE_LIMIT_MAX: '12' });
  admin = client(env.app);
  await call(
    admin,
    'POST',
    `${API}/auth/setup`,
    {
      email: 'owner@example.test',
      password: 'correct horse battery',
      baseCurrency: 'USD',
      timezone: 'UTC',
    },
    201,
  );
  const inv = await call(admin, 'POST', `${API}/users/invites`, { email: 'm@example.test' }, 201);
  member = client(env.app);
  await call(
    member,
    'POST',
    `${API}/auth/invite/accept`,
    { token: inv.token, password: 'correct horse battery', baseCurrency: 'USD', timezone: 'UTC' },
    201,
  );
});
afterAll(async () => env.close());

describe('access tokens (#111)', () => {
  it('shows the token once, stores only a hash, and sees only its owner data', async () => {
    await call(
      admin,
      'POST',
      `${API}/accounts`,
      {
        name: 'Owner cash',
        type: 'checking',
        currency: 'USD',
        openingBalance: '0',
        openingDate: '2026-01-01',
      },
      201,
    );
    const t = await call(
      admin,
      'POST',
      `${API}/access-tokens`,
      { name: 'script', scope: 'read' },
      201,
    );
    expect(t.token).toMatch(/^ldg_pat_/);
    const stored = await env.database.pool.query('select token_hash, prefix from access_tokens');
    expect(JSON.stringify(stored.rows)).not.toContain(t.token);
    expect(JSON.stringify(await call(admin, 'GET', `${API}/access-tokens`))).not.toContain(t.token);
    const res = await bearer(t.token, 'GET', `${API}/accounts`);
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('Owner cash');
    // The member's own token sees none of it.
    const mt = await call(
      member,
      'POST',
      `${API}/access-tokens`,
      { name: 'm', scope: 'read' },
      201,
    );
    expect((await bearer(mt.token, 'GET', `${API}/accounts`)).body).not.toContain('Owner cash');
    // last-used is recorded
    expect((await call(admin, 'GET', `${API}/access-tokens`))[0].lastUsedAt).not.toBeNull();
  });

  it('enforces scope, never skips CSRF for a cookie session, and blocks management routes', async () => {
    const ro = await call(
      admin,
      'POST',
      `${API}/access-tokens`,
      { name: 'ro', scope: 'read' },
      201,
    );
    const rw = await call(
      admin,
      'POST',
      `${API}/access-tokens`,
      { name: 'rw', scope: 'write' },
      201,
    );
    const acct = {
      name: 'Via token',
      type: 'checking',
      currency: 'USD',
      openingBalance: '0',
      openingDate: '2026-01-01',
    };
    expect((await bearer(ro.token, 'POST', `${API}/accounts`, acct)).statusCode).toBe(403);
    expect((await bearer(rw.token, 'POST', `${API}/accounts`, acct)).statusCode).toBe(201);
    for (const [m, u] of [
      ['GET', '/users'],
      ['GET', '/backups'],
      ['GET', '/access-tokens'],
      ['POST', '/access-tokens'],
      ['GET', '/auth/sso/settings'],
      ['POST', '/fx/refresh'],
    ] as const) {
      const r = await bearer(rw.token, m, `${API}${u}`, m === 'POST' ? { name: 'x', scope: 'read' } : undefined);
      expect([m, u, r.statusCode]).toEqual([m, u, 403]);
    }
    // A bearer header next to a session cookie is ignored: the CSRF check still applies.
    const withCookie = await env.app.inject({
      method: 'POST',
      url: `${API}/accounts`,
      headers: {
        authorization: `Bearer ${rw.token}`,
        cookie: [...admin.cookies].map(([k, v]) => `${k}=${v}`).join('; '),
      },
      payload: acct,
    });
    expect(withCookie.statusCode).toBe(403);
  });

  it('gives a clear 401 for revoked, expired, unknown and deactivated-owner tokens', async () => {
    const t = await call(
      admin,
      'POST',
      `${API}/access-tokens`,
      { name: 'tmp', scope: 'read' },
      201,
    );
    expect((await bearer(t.token, 'GET', `${API}/accounts`)).statusCode).toBe(200);
    await call(admin, 'DELETE', `${API}/access-tokens/${t.id}`, undefined, 204);
    const revoked = await bearer(t.token, 'GET', `${API}/accounts`);
    expect(revoked.statusCode).toBe(401);
    expect(revoked.body).toContain('revoked');
    expect((await bearer('ldg_pat_nope', 'GET', `${API}/accounts`)).statusCode).toBe(401);
    const e = await call(
      admin,
      'POST',
      `${API}/access-tokens`,
      { name: 'exp', scope: 'read', expiresInDays: 1 },
      201,
    );
    await env.database.pool.query(
      "update access_tokens set expires_at = now() - interval '1 minute' where id = $1",
      [e.id],
    );
    expect((await bearer(e.token, 'GET', `${API}/accounts`)).statusCode).toBe(401);
    const mt = await call(
      member,
      'POST',
      `${API}/access-tokens`,
      { name: 'm2', scope: 'read' },
      201,
    );
    const users = await call(admin, 'GET', `${API}/users`);
    const m = users.find((u: { email: string }) => u.email === 'm@example.test');
    await call(admin, 'PATCH', `${API}/users/${m.id}`, { isActive: false });
    expect((await bearer(mt.token, 'GET', `${API}/accounts`)).statusCode).toBe(401);
  });

  it('rate limits each token', async () => {
    const t = await call(admin, 'POST', `${API}/access-tokens`, { name: 'rl', scope: 'read' }, 201);
    const codes: number[] = [];
    for (let i = 0; i < 14; i++)
      codes.push((await bearer(t.token, 'GET', `${API}/accounts`)).statusCode);
    expect(codes.slice(0, 12).every((c) => c === 200)).toBe(true);
    expect(codes.slice(12)).toEqual([429, 429]);
  });
});
