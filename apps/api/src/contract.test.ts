import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { client, createTestEnv, type Client, type TestEnv } from './test/helpers.js';

/**
 * #136: schema-driven contract sweep. Every documented /api/v1 operation is called as a signed-in admin with
 * bad input; it must never answer 5xx, and every error body must be one problem-details shape. The routes come
 * from the OpenAPI document, so a new route is covered the day it is documented, and a route missing from the
 * document fails the registry check. Fake data only.
 */
const UNKNOWN = '019f0000-0000-7000-8000-00000000dead';
/** Calls that would end the test session or change the shared setup; they have their own tests. */
const SKIP = new Set([
  'POST /api/v1/auth/logout',
  'POST /api/v1/auth/setup',
  'POST /api/v1/auth/login',
  'DELETE /api/v1/auth/sessions',
  'POST /api/v1/auth/password',
  'DELETE /api/v1/me',
  // Answers 422 with a documented backup result object (status, error) rather than problem details.
  'POST /api/v1/backups/run',
]);
const BAD_BODIES: unknown[] = [
  {},
  { name: null, amount: [], date: 'not-a-date', id: 12 },
  { name: 'x'.repeat(5000), amount: '9'.repeat(40) },
  { __proto__: { admin: true }, note: '\u0000' },
];
const BAD_QUERY =
  '?from=garbage&to=&limit=-5&cursor=%00zzz&month=2026-13&year=abc&currency=XXXX&asOf=2026-02-30';

let env: TestEnv;
let a: Client;
beforeAll(async () => {
  env = await createTestEnv();
  a = client(env.app);
  const r = await a.req(
    'POST',
    '/api/v1/auth/setup',
    {
      email: 'a@example.test',
      password: 'correct horse battery',
      displayName: 'A',
      baseCurrency: 'USD',
      timezone: 'UTC',
    },
    { csrf: true },
  );
  expect(r.statusCode).toBe(201);
}, 120_000);
afterAll(() => env.close());

interface Op {
  method: string;
  path: string;
  hasBody: boolean;
}
async function documented(): Promise<Op[]> {
  const spec = (await env.app.inject('/api/docs/json')).json() as {
    paths: Record<string, Record<string, { requestBody?: unknown }>>;
  };
  const ops: Op[] = [];
  for (const [p, item] of Object.entries(spec.paths))
    for (const [m, op] of Object.entries(item)) {
      if (!['get', 'post', 'put', 'patch', 'delete'].includes(m)) continue;
      ops.push({ method: m.toUpperCase(), path: p, hasBody: Boolean(op.requestBody) });
    }
  return ops.filter((o) => o.path.startsWith('/api/v1/'));
}
const fill = (p: string) => p.replace(/\{[^}]+\}/g, (m) => (m === '{code}' ? 'EUR' : UNKNOWN));

function expectProblem(label: string, status: number, contentType: unknown, body: string) {
  if (status < 400) return;
  expect(String(contentType), `${label} content-type`).toContain('application/problem+json');
  const j = JSON.parse(body) as { type?: unknown; title?: unknown; status?: unknown };
  expect(typeof j.type, `${label} type`).toBe('string');
  expect(typeof j.title, `${label} title`).toBe('string');
  expect(j.status, `${label} status field matches`).toBe(status);
}

describe('API contract sweep', () => {
  it('every registered /api/v1 route is in the OpenAPI document', async () => {
    const doc = new Set((await documented()).map((o) => `${o.method} ${fill(o.path)}`));
    const missing: string[] = [];
    for (const line of env.app.printRoutes({ commonPrefix: false }).split('\n')) {
      const m = /(\/api\/v1\/\S*) \(([A-Z, ]+)\)/.exec(line);
      if (!m) continue;
      for (const method of m[2]!.split(', ')) {
        if (method === 'HEAD' || method === 'OPTIONS') continue;
        const path = m[1]!.replace(/:(\w+)/g, (_x, n: string) => (n === 'code' ? 'EUR' : UNKNOWN));
        if (!doc.has(`${method} ${path}`)) missing.push(`${method} ${m[1]}`);
      }
    }
    expect(missing).toEqual([]);
  });

  it('never answers 5xx to bad input, and every error is problem details', async () => {
    const ops = (await documented()).filter((o) => !SKIP.has(`${o.method} ${o.path}`));
    expect(ops.length).toBeGreaterThan(50);
    const bad: string[] = [];
    const token = await a.csrf();
    for (const o of ops) {
      const url = fill(o.path);
      const tries: { url: string; body?: unknown }[] =
        o.method === 'GET' || o.method === 'DELETE'
          ? [{ url }, { url: url + BAD_QUERY }]
          : BAD_BODIES.map((body) => ({ url, body }));
      for (const t of tries) {
        const label = `${o.method} ${o.path}`;
        const res = await a.req(o.method, t.url, t.body, {
          csrf: o.method === 'GET' ? false : token,
        });
        if (res.statusCode >= 500) {
          bad.push(`${label} -> ${res.statusCode}`);
          continue;
        }
        try {
          expectProblem(label, res.statusCode, res.headers['content-type'], res.body);
        } catch (e) {
          bad.push(`${label}: ${(e as Error).message.split('\n')[0]}`);
        }
      }
    }
    expect([...new Set(bad)]).toEqual([]);
    // Regression for #235: a well-formed but impossible month is a 400, never a 500.
    const drill = await a.req('GET', '/api/v1/reports/spending-matrix/drilldown?month=2026-13');
    expect(drill.statusCode).toBe(400);
  }, 600_000);
});
