import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { client, createTestEnv, type TestEnv } from './test/helpers.js';
import { recordJobFailure, recordJobSuccess } from './services/jobState.js';

// #401: the settings status endpoint lists every job (even never-run) plus attachment storage.

let env: TestEnv;
let c: ReturnType<typeof client>;
const API = '/api/v1';

beforeAll(async () => {
  env = await createTestEnv();
  c = client(env.app);
  expect(
    (
      await c.req('POST', `${API}/auth/setup`, {
        email: 'jobs@example.test',
        password: 'correct horse battery',
        displayName: 'J',
        baseCurrency: 'USD',
        timezone: 'UTC',
      })
    ).statusCode,
  ).toBe(201);
}, 120_000);
afterAll(() => env.close());

describe('settings status (#401)', () => {
  it('lists all jobs with their run state and the storage usage', async () => {
    const [me] = (await env.database.pool.query(`select id from users`)).rows as {
      id: string;
    }[];
    if (!me) throw new Error('setup user missing');
    const now = new Date();
    await recordJobSuccess(env.database.db, 'fx_refresh', me.id, now);
    expect(await recordJobFailure(env.database.db, 'price_refresh', me.id, now, 'boom')).toBe(
      true,
    );
    // a second failure of the same streak is not "new"
    expect(await recordJobFailure(env.database.db, 'price_refresh', me.id, now, 'boom')).toBe(
      false,
    );

    const res = await c.req('GET', `${API}/settings/status`);
    expect(res.statusCode).toBe(200);
    const body = res.json() as {
      jobs: {
        name: string;
        label: string;
        lastRunAt: string | null;
        lastError: string | null;
      }[];
      storage: { attachmentsBytes: string };
    };
    expect(body.jobs.map((j) => j.name)).toEqual(['fx_refresh', 'price_refresh', 'reminders']);
    const fx = body.jobs[0]!;
    expect(fx.lastRunAt).not.toBeNull();
    expect(fx.lastError).toBeNull();
    const price = body.jobs[1]!;
    expect(price.lastError).toBe('boom');
    expect(price.lastRunAt).toBeNull(); // never succeeded
    const rem = body.jobs[2]!;
    expect(rem.lastRunAt).toBeNull();
    expect(rem.lastError).toBeNull();
    expect(body.storage.attachmentsBytes).toBe('0');

    // recovery clears the error
    await recordJobSuccess(env.database.db, 'price_refresh', me.id, now);
    const again = (await c.req('GET', `${API}/settings/status`)).json() as typeof body;
    expect(again.jobs[1]!.lastError).toBeNull();
    expect(again.jobs[1]!.lastRunAt).not.toBeNull();
  }, 120_000);
});
