import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { DEMO_EMAIL, DEMO_PASSWORD, seedDemo } from './db/seed-demo.js';
import { client, createTestEnv, type TestEnv } from './test/helpers.js';

// #106: the demo seed fills an empty instance with fake data and refuses a used one.
let env: TestEnv;
beforeAll(async () => {
  env = await createTestEnv();
});
afterAll(async () => env.close());

describe('seed:demo', () => {
  it('creates fake data (3 months here; 24 by default) once, and refuses to run on a used instance', async () => {
    const e = {
      DATABASE_URL: env.url,
      ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
      SESSION_COOKIE_SECURE: 'false',
    };
    await seedDemo(e, 3);
    const count = async (t: string) =>
      Number(
        (await env.database.db.execute(sql.raw(`select count(*)::int as n from ${t}`))).rows[0]!.n,
      );
    expect(await count('accounts')).toBe(5);
    expect(await count('transactions')).toBeGreaterThan(50);
    expect(await count('scheduled_payments')).toBe(3);
    expect(await count('instruments')).toBe(2);
    const syms = (
      await env.database.db.execute(sql`select symbol from instruments order by 1`)
    ).rows.map((r) => r.symbol);
    expect(syms).toEqual(['DEMOA', 'DEMOB']);
    await expect(seedDemo(e, 3)).rejects.toThrow();
  }, 120_000);
});

// #339: the seed must also cover every report warning state, so the baseline journeys and the
// latency table run on realistic data: budgets, a saved report, unpriced DEMO-ticker positions
// and a currency with no rate (providers stay disabled in tests).
describe('seed:demo report coverage (#339)', () => {
  it('seeds budgets, a saved report, unpriced positions and a missing-rate currency', async () => {
    const c = client(env.app);
    const login = await c.req('POST', '/api/v1/auth/login', {
      email: DEMO_EMAIL,
      password: DEMO_PASSWORD,
    });
    expect(login.statusCode).toBe(200);
    const budgets = await c.req('GET', '/api/v1/budgets');
    expect(budgets.statusCode).toBe(200);
    expect(budgets.json().length).toBeGreaterThan(0);
    const nw = await c.req(
      'GET',
      '/api/v1/reports/net-worth?from=2026-01-01&to=2026-12-31&currency=USD',
    );
    expect(nw.statusCode).toBe(200);
    const point = nw.json().points.at(-1) as {
      unpricedPositions: number;
      missingRates: string[];
    };
    expect(point.unpricedPositions).toBeGreaterThan(0);
    expect(point.missingRates).toContain('EUR');
    const saved = await c.req('GET', '/api/v1/saved-reports');
    expect(saved.statusCode).toBe(200);
    expect(saved.json().length).toBeGreaterThan(0);
  }, 120_000);
});
