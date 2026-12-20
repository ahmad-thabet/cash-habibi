import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { freezeClock, resetClock } from './clock.js';
import { client, createTestEnv, type TestEnv } from './test/helpers.js';

let env: TestEnv;
beforeAll(async () => {
  env = await createTestEnv();
});
afterAll(async () => {
  await env.close();
});

const setupBody = {
  email: 'Ahmad@Example.com',
  password: 'correct horse battery',
  displayName: 'Ahmad',
  baseCurrency: 'JOD',
  timezone: 'Asia/Amman',
};

describe('health and docs', () => {
  it('healthz and readyz are green', async () => {
    expect((await env.app.inject('/healthz')).statusCode).toBe(200);
    const ready = await env.app.inject('/readyz');
    expect(ready.statusCode).toBe(200);
    expect(ready.json().status).toBe('ready');
  });
  it('serves OpenAPI docs', async () => {
    const res = await env.app.inject('/api/docs/json');
    expect(res.statusCode).toBe(200);
    const spec = res.json();
    expect(spec.paths['/api/v1/me']).toBeDefined();
    expect((await env.app.inject('/api/docs')).statusCode).toBeLessThan(400);
  });
  it('unknown routes return problem details', async () => {
    const res = await env.app.inject('/nope');
    expect(res.statusCode).toBe(404);
    expect(res.headers['content-type']).toContain('application/problem+json');
    expect(res.json()).toMatchObject({ status: 404, title: 'Not Found' });
  });
});

describe('seed data', () => {
  it('seeds ISO currencies with correct minor units and the JOD peg', async () => {
    const q = (s: string) => env.database.pool.query(s).then((r) => r.rows);
    const cur = await q(
      `select code, minor_unit from currencies where code in ('JOD','USD','ILS','JPY','KWD','BHD')`,
    );
    const m = Object.fromEntries(cur.map((r) => [r.code, r.minor_unit]));
    expect(m).toEqual({ JOD: 3, USD: 2, ILS: 2, JPY: 0, KWD: 3, BHD: 3 });
    const peg = await q(`select per_usd::text, source from fx_rates where currency = 'JOD'`);
    expect(peg).toEqual([{ per_usd: '0.7090000000', source: 'peg' }]);
  });
  it('seeding is idempotent', async () => {
    const { seedReferenceData } = await import('./db/seed.js');
    await seedReferenceData(env.database.db);
    const r = await env.database.pool.query(`select count(*)::int n from fx_rates`);
    expect(r.rows[0].n).toBe(2);
  });
});

describe('auth flow', () => {
  let me: ReturnType<typeof client>;
  beforeAll(() => {
    me = client(env.app);
  });

  it('rejects anonymous /me', async () => {
    const res = await me.req('GET', '/api/v1/me', undefined, { csrf: false });
    expect(res.statusCode).toBe(401);
    expect(res.headers['content-type']).toContain('application/problem+json');
  });

  it('reports setup status without a token (#351)', async () => {
    const before = await env.app.inject('/api/v1/auth/setup-status');
    expect(before.statusCode).toBe(200);
    expect(before.json()).toEqual({ complete: false });
  });

  it('enforces CSRF on state-changing requests', async () => {
    const none = await me.req('POST', '/api/v1/auth/setup', setupBody, { csrf: false });
    expect(none.statusCode).toBe(403);
    const bad = await me.req('POST', '/api/v1/auth/setup', setupBody, { csrf: 'not-the-token' });
    expect(bad.statusCode).toBe(403);
  });

  it('validates setup input with problem details', async () => {
    const res = await me.req('POST', '/api/v1/auth/setup', { ...setupBody, password: 'short' });
    expect(res.statusCode).toBe(400);
    expect(res.json().errors.length).toBeGreaterThan(0);
    const bad = await me.req('POST', '/api/v1/auth/setup', { ...setupBody, baseCurrency: 'ZZZ' });
    expect(bad.statusCode).toBe(422);
  });

  it('refuses first-run setup without the setup token (#313)', async () => {
    const res = await me.req('POST', '/api/v1/auth/setup', setupBody, { setupToken: false });
    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject({ status: 403, detail: 'Invalid setup token' });
    const n = await env.database.pool.query(`select count(*)::int n from users`);
    expect(n.rows[0].n).toBe(0);
  });

  it('refuses first-run setup with a wrong setup token (#313)', async () => {
    const res = await me.req('POST', '/api/v1/auth/setup', setupBody, {
      setupToken: 'wrong-token-000000',
    });
    expect(res.statusCode).toBe(403);
    const n = await env.database.pool.query(`select count(*)::int n from users`);
    expect(n.rows[0].n).toBe(0);
  });

  it('keeps setup closed when SETUP_TOKEN was never configured: a generated token still gates it (#313)', async () => {
    // undefined removes the test-env default, so this install falls back to a boot-generated token.
    const bare = await createTestEnv({ SETUP_TOKEN: undefined as unknown as string });
    try {
      const c = client(bare.app);
      const noToken = await c.req('POST', '/api/v1/auth/setup', setupBody, { setupToken: false });
      expect(noToken.statusCode).toBe(403);
      // The harness default is not the generated token, so even a well-formed guess fails.
      const guessed = await c.req('POST', '/api/v1/auth/setup', setupBody);
      expect(guessed.statusCode).toBe(403);
      const n = await bare.database.pool.query(`select count(*)::int n from users`);
      expect(n.rows[0].n).toBe(0);
    } finally {
      await bare.close();
    }
  });

  it('sets up the first user, logs in, seeds categories, and never leaks the hash', async () => {
    const res = await me.req('POST', '/api/v1/auth/setup', setupBody);
    expect(res.statusCode).toBe(201);
    const after = await env.app.inject('/api/v1/auth/setup-status');
    expect(after.json()).toEqual({ complete: true });
    const body = res.json();
    expect(body).toMatchObject({
      email: 'ahmad@example.com',
      baseCurrency: 'JOD',
      timezone: 'Asia/Amman',
      weekendDays: [5, 6],
    });
    expect(JSON.stringify(body)).not.toMatch(/hash|argon/i);
    expect(me.cookies.has('ledger_sid')).toBe(true);
    const cats = await env.database.pool.query(
      `select count(*)::int n, count(*) filter (where kind='income')::int inc from categories`,
    );
    expect(cats.rows[0]).toEqual({ n: 21, inc: 5 });
    const hash = await env.database.pool.query(`select password_hash from users`);
    expect(hash.rows[0].password_hash).toMatch(/^\$argon2id\$/);
  });

  it('stores only the SHA-256 of the session token', async () => {
    const token = me.cookies.get('ledger_sid')!;
    const rows = await env.database.pool.query(`select id from sessions`);
    expect(rows.rows).toHaveLength(1);
    expect(rows.rows[0].id).not.toBe(token);
    expect(rows.rows[0].id).toMatch(/^[0-9a-f]{64}$/);
  });

  it('GET /me returns the user', async () => {
    const res = await me.req('GET', '/api/v1/me', undefined, { csrf: false });
    expect(res.statusCode).toBe(200);
    expect(res.json().email).toBe('ahmad@example.com');
  });

  it('refuses a second setup with 409', async () => {
    const other = client(env.app);
    const res = await other.req('POST', '/api/v1/auth/setup', {
      ...setupBody,
      email: 'x@example.com',
    });
    expect(res.statusCode).toBe(409);
  });

  it('concurrent setups on a fresh DB create exactly one user', async () => {
    const e2 = await createTestEnv();
    try {
      const results = await Promise.all(
        [1, 2, 3, 4].map(async (i) => {
          const c2 = client(e2.app);
          return (
            await c2.req('POST', '/api/v1/auth/setup', { ...setupBody, email: `u${i}@example.com` })
          ).statusCode;
        }),
      );
      expect(results.filter((s) => s === 201)).toHaveLength(1);
      expect(results.filter((s) => s === 409)).toHaveLength(3);
      const n = await e2.database.pool.query(`select count(*)::int n from users`);
      expect(n.rows[0].n).toBe(1);
    } finally {
      await e2.close();
    }
  });

  it('PATCH /me updates settings and validates them', async () => {
    const ok = await me.req('PATCH', '/api/v1/me', {
      baseCurrency: 'USD',
      weekendDays: [0, 6],
      timezone: 'Asia/Hebron',
    });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toMatchObject({
      baseCurrency: 'USD',
      weekendDays: [0, 6],
      timezone: 'Asia/Hebron',
    });
    expect((await me.req('PATCH', '/api/v1/me', { timezone: 'Mars/Base' })).statusCode).toBe(400);
    expect((await me.req('PATCH', '/api/v1/me', { baseCurrency: 'ZZZ' })).statusCode).toBe(422);
    expect((await me.req('PATCH', '/api/v1/me', { email: 'evil@example.com' })).statusCode).toBe(
      400,
    );
    expect((await me.req('PATCH', '/api/v1/me', { weekendDays: [9] })).statusCode).toBe(400);
  });

  it('logout invalidates the session', async () => {
    const stolen = me.cookies.get('ledger_sid')!;
    const out = await me.req('POST', '/api/v1/auth/logout');
    expect(out.statusCode).toBe(204);
    const res = await env.app.inject({
      method: 'GET',
      url: '/api/v1/me',
      headers: { cookie: `ledger_sid=${stolen}` },
    });
    expect(res.statusCode).toBe(401);
  });

  it('rejects an expired session on normal account, transaction and budget reads', async () => {
    const c = client(env.app);
    freezeClock('2000-01-01T00:00:00.000Z');
    try {
      const login = await c.req('POST', '/api/v1/auth/login', {
        email: setupBody.email,
        password: setupBody.password,
      });
      expect(login.statusCode, login.body).toBe(200);
    } finally {
      resetClock();
    }
    for (const path of ['/accounts', '/transactions', '/budgets']) {
      expect((await c.req('GET', `/api/v1${path}`, undefined, { csrf: false })).statusCode).toBe(
        401,
      );
    }
  });

  it('login: wrong password and unknown email both give 401, right password works', async () => {
    const a = client(env.app);
    expect(
      (
        await a.req('POST', '/api/v1/auth/login', {
          email: 'ahmad@example.com',
          password: 'wrong password!!',
        })
      ).statusCode,
    ).toBe(401);
    expect(
      (
        await a.req('POST', '/api/v1/auth/login', {
          email: 'nobody@example.com',
          password: 'correct horse battery',
        })
      ).statusCode,
    ).toBe(401);
    const ok = await a.req('POST', '/api/v1/auth/login', {
      email: 'AHMAD@example.com',
      password: 'correct horse battery',
    });
    expect(ok.statusCode).toBe(200);
    const sc = ok.headers['set-cookie'] as string | string[];
    const flat = Array.isArray(sc) ? sc.join(';') : sc;
    expect(flat).toMatch(/HttpOnly/i);
    expect(flat).toMatch(/SameSite=Lax/i);
    expect((await a.req('GET', '/api/v1/me', undefined, { csrf: false })).statusCode).toBe(200);
  });

  it('a CSRF token from one session does not work for another', async () => {
    const a = client(env.app);
    await a.req('POST', '/api/v1/auth/login', {
      email: 'ahmad@example.com',
      password: 'correct horse battery',
    });
    const b = client(env.app);
    await b.req('POST', '/api/v1/auth/login', {
      email: 'ahmad@example.com',
      password: 'correct horse battery',
    });
    const tokenA = await a.csrf();
    const res = await b.req('PATCH', '/api/v1/me', { displayName: 'x' }, { csrf: tokenA });
    expect(res.statusCode).toBe(403);
  });
});

describe('login rate limiting', () => {
  it('returns 429 after too many attempts', async () => {
    const limited = await createTestEnv({ LOGIN_RATE_LIMIT_MAX: '3' });
    try {
      const c = client(limited.app);
      const codes: number[] = [];
      for (let i = 0; i < 5; i++) {
        codes.push(
          (
            await c.req('POST', '/api/v1/auth/login', {
              email: 'a@example.com',
              password: 'whatever whatever',
            })
          ).statusCode,
        );
      }
      expect(codes.slice(0, 3)).toEqual([401, 401, 401]);
      expect(codes.slice(3)).toEqual([429, 429]);
    } finally {
      await limited.close();
    }
  });
});
