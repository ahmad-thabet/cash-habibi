import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { client, createTestEnv, type Client, type TestEnv } from './test/helpers.js';
import { pruneActivity } from './services/activity.js';

// #117: the activity log is written by database triggers. Fake users and data only.
let env: TestEnv;
const API = '/api/v1';
const pw = 'correct horse battery';
const call = async (cl: Client, method: string, url: string, body?: unknown, status = 200) => {
  const r = await cl.req(method, url, body, { csrf: method !== 'GET' });
  expect(r.statusCode, `${method} ${url}: ${r.body}`).toBe(status);
  return r.statusCode === 204 ? null : r.json();
};

beforeAll(async () => {
  env = await createTestEnv();
});
afterAll(async () => env.close());

describe('activity log (#117)', () => {
  it('records creates, updates and deletes with before/after, per user, with currency', async () => {
    const a = client(env.app);
    await call(
      a,
      'POST',
      `${API}/auth/setup`,
      { email: 'a@example.test', password: pw, baseCurrency: 'USD', timezone: 'UTC' },
      201,
    );
    const acc = await call(
      a,
      'POST',
      `${API}/accounts`,
      {
        name: 'Fake checking',
        type: 'checking',
        currency: 'USD',
        openingBalance: '0',
        openingDate: '2026-01-01',
      },
      201,
    );
    const tx = await call(
      a,
      'POST',
      `${API}/transactions`,
      { accountId: acc.id, postedDate: '2026-02-01', amount: '-1250', description: 'Fake lunch' },
      201,
    );
    await call(a, 'PATCH', `${API}/transactions/${tx.id}`, { amount: '-1500' });
    await call(a, 'DELETE', `${API}/transactions/${tx.id}`, undefined, 204);
    const log = await call(a, 'GET', `${API}/activity?entityType=transaction`);
    expect(log.map((e: { action: string }) => e.action)).toEqual(['update', 'update', 'create']);
    // Deleting a transaction is a soft delete, so it shows as an update that sets deleted_at.
    expect(Object.keys(log[0].after)).toContain('deleted_at');
    const upd = log.find((e: { after: Record<string, unknown> }) => e.after?.amount === -1500);
    expect(upd.before.amount).toBe(-1250);
    expect(upd.after.amount).toBe(-1500);
    expect(Object.keys(upd.after)).not.toContain('updated_at');
    expect(upd.currency).toBe('USD');
    expect(upd.actor).toBe('user');
    expect((await call(a, 'GET', `${API}/activity?entityType=account`)).length).toBeGreaterThan(0);
    await call(a, 'GET', `${API}/activity?actor=import`).then((r) => expect(r).toEqual([]));

    // another user sees none of it
    const inv = await call(a, 'POST', `${API}/users/invites`, { email: 'b@example.test' }, 201);
    const b = client(env.app);
    await call(
      b,
      'POST',
      `${API}/auth/invite/accept`,
      { token: inv.token, password: pw, baseCurrency: 'USD', timezone: 'UTC' },
      201,
    );
    const bLog = await call(b, 'GET', `${API}/activity`);
    expect(JSON.stringify(bLog)).not.toContain('Fake lunch');
    await call(b, 'GET', `${API}/activity?limit=0`, undefined, 400);
  });

  it('prunes entries past retention and keeps 0 as forever', async () => {
    expect(await pruneActivity(env.database.db, 0)).toBe(0);
    expect(await pruneActivity(env.database.db, 12)).toBe(0); // everything is fresh
  });
});
