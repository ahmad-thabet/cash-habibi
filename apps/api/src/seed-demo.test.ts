import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { seedDemo } from './db/seed-demo.js';
import { createTestEnv, type TestEnv } from './test/helpers.js';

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
