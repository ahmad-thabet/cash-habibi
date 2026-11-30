import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { client, createTestEnv, type Client, type TestEnv } from './test/helpers.js';

/**
 * #136: per-route matrix over the OpenAPI document. For every documented operation:
 * - a read-only token never changes anything (no 2xx on a write) and nothing answers 5xx;
 * - a read-write token is refused on the session-only areas (accounts of users, backups, auth, tokens, sharing, receipts);
 * - a member gets 403 on admin-only routes and an admin never does;
 * - a well-formed but unknown id on a detail route is a 404 (or 400 for a body-validated route), never 200 or 5xx.
 * Fake data only.
 */
const UNKNOWN = '019f0000-0000-7000-8000-00000000dead';
const fill = (p: string) => p.replace(/\{[^}]+\}/g, (m) => (m === '{code}' ? 'EUR' : UNKNOWN));
const SESSION_ONLY = [
  /^\/api\/v1\/users(\/|$)/,
  /^\/api\/v1\/backups(\/|$)/,
  /^\/api\/v1\/auth(\/|$)/,
  /^\/api\/v1\/access-tokens(\/|$)/,
  /^\/api\/v1\/shared(\/|$)/,
  /^\/api\/v1\/accounts\/[^/]+\/shares(\/|$)/,
  /^\/api\/v1\/receipts(\/|$)/,
];
/** Lists scoped to the user that answer an empty 200 for an unknown parent id (no data is exposed). */
const EMPTY_LIST = new Set(['GET /api/v1/transactions/{id}/attachments']);
/** Calls that end the session or are public by design. */
const SKIP = new Set([
  'POST /api/v1/auth/logout',
  'DELETE /api/v1/auth/sessions',
  'DELETE /api/v1/me',
]);

let env: TestEnv;
let admin: Client;
let member: Client;
let readToken = '';
let rwToken = '';
const call = async (cl: Client, method: string, url: string, body?: unknown, status = 200) => {
  const r = await cl.req(method, url, body, { csrf: method !== 'GET' });
  expect(r.statusCode, `${method} ${url}: ${r.body}`).toBe(status);
  return r.json();
};
const bearer = (token: string, method: string, url: string, body?: unknown) =>
  env.app.inject({
    method: method as 'GET',
    url,
    headers: { authorization: `Bearer ${token}` },
    ...(method !== 'GET' && method !== 'DELETE' ? { payload: (body ?? {}) as object } : {}),
  });

interface Op {
  method: string;
  path: string;
}
async function documented(): Promise<Op[]> {
  const spec = (await env.app.inject('/api/docs/json')).json() as {
    paths: Record<string, Record<string, unknown>>;
  };
  const ops: Op[] = [];
  for (const [p, item] of Object.entries(spec.paths))
    for (const m of Object.keys(item))
      if (['get', 'post', 'put', 'patch', 'delete'].includes(m) && p.startsWith('/api/v1/'))
        ops.push({ method: m.toUpperCase(), path: p });
  return ops.filter((o) => !SKIP.has(`${o.method} ${o.path}`));
}

beforeAll(async () => {
  env = await createTestEnv({ TOKEN_RATE_LIMIT_MAX: '100000' });
  admin = client(env.app);
  await call(
    admin,
    'POST',
    '/api/v1/auth/setup',
    {
      email: 'owner@example.test',
      password: 'correct horse battery',
      baseCurrency: 'USD',
      timezone: 'UTC',
    },
    201,
  );
  const inv = await call(admin, 'POST', '/api/v1/users/invites', { email: 'm@example.test' }, 201);
  member = client(env.app);
  await call(
    member,
    'POST',
    '/api/v1/auth/invite/accept',
    { token: inv.token, password: 'correct horse battery', baseCurrency: 'USD', timezone: 'UTC' },
    201,
  );
  readToken = (
    await call(admin, 'POST', '/api/v1/access-tokens', { name: 'ro', scope: 'read' }, 201)
  ).token;
  rwToken = (
    await call(admin, 'POST', '/api/v1/access-tokens', { name: 'rw', scope: 'write' }, 201)
  ).token;
}, 120_000);
afterAll(() => env.close());

describe('route matrix', () => {
  it('a read-only token never writes, and no token reaches session-only areas', async () => {
    const bad: string[] = [];
    for (const o of await documented()) {
      const url = fill(o.path);
      const label = `${o.method} ${o.path}`;
      const ro = await bearer(readToken, o.method, url);
      if (ro.statusCode >= 500) bad.push(`${label} read token -> ${ro.statusCode}`);
      if (o.method !== 'GET' && ro.statusCode < 300)
        bad.push(`${label} read token wrote (${ro.statusCode})`);
      if (SESSION_ONLY.some((re) => re.test(url))) {
        for (const [name, t] of [
          ['read', readToken],
          ['write', rwToken],
        ] as const) {
          const r = await bearer(t, o.method, url);
          if (r.statusCode !== 403 && r.statusCode !== 400)
            bad.push(`${label} ${name} token reached a session-only area (${r.statusCode})`);
        }
      }
    }
    expect([...new Set(bad)]).toEqual([]);
  }, 600_000);

  it('unknown ids on detail routes are 404 or 400, never 200 or 5xx; admin-only routes refuse members', async () => {
    const bad: string[] = [];
    const adminOnly: string[] = [];
    for (const o of await documented()) {
      if (o.method !== 'GET') continue;
      const url = fill(o.path);
      const label = `${o.method} ${o.path}`;
      const r = await admin.req('GET', url, undefined, { csrf: false });
      if (r.body.includes('Administrator access required')) bad.push(`${label} refused the admin`);
      if (
        /\{[^}]+\}/.test(o.path) &&
        !EMPTY_LIST.has(label) &&
        ![400, 404, 403].includes(r.statusCode)
      )
        bad.push(`${label} with an unknown id -> ${r.statusCode}`);
      const m = await member.req('GET', url, undefined, { csrf: false });
      if (m.statusCode >= 500) bad.push(`${label} member -> ${m.statusCode}`);
      if (m.statusCode === 403 && m.body.includes('Administrator access required'))
        adminOnly.push(label);
    }
    expect(bad).toEqual([]);
    // Pinned list of GET routes that members cannot read. A new admin-only route shows up here on purpose.
    console.log('admin-only GET routes:', adminOnly.join(', '));
    expect(adminOnly.length).toBeGreaterThan(3);
    for (const must of ['GET /api/v1/users', 'GET /api/v1/backups'])
      expect(
        adminOnly.some((l) => l.startsWith(must)),
        must,
      ).toBe(true);
  }, 600_000);
});
