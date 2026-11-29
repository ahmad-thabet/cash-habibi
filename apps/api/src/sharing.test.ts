import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { accountShares } from './db/schema.js';
import { eq } from 'drizzle-orm';
import { client, createTestEnv, type Client, type TestEnv } from './test/helpers.js';

// #116: read-only account sharing. Fake users and data only.
let env: TestEnv;
const API = '/api/v1';
const pw = 'correct horse battery';
const call = async (cl: Client, method: string, url: string, body?: unknown, status = 200) => {
  const r = await cl.req(method, url, body, { csrf: method !== 'GET' });
  expect(r.statusCode, `${method} ${url}: ${r.body}`).toBe(status);
  return r.statusCode === 204 ? null : r.json();
};
let a: Client;
const invite = async (email: string) => {
  const inv = await call(a, 'POST', `${API}/users/invites`, { email }, 201);
  const c = client(env.app);
  await call(
    c,
    'POST',
    `${API}/auth/invite/accept`,
    { token: inv.token, password: pw, baseCurrency: 'USD', timezone: 'UTC' },
    201,
  );
  return c;
};

beforeAll(async () => {
  env = await createTestEnv();
  a = client(env.app);
  await call(
    a,
    'POST',
    `${API}/auth/setup`,
    { email: 'a@example.test', password: pw, baseCurrency: 'USD', timezone: 'UTC' },
    201,
  );
});
afterAll(async () => env.close());

describe('read-only account sharing (#116)', () => {
  it('shares one account read-only, hides notes by default, revokes at once', async () => {
    const b = await invite('b@example.test');
    const c = await invite('c@example.test');
    const acc = await call(
      a,
      'POST',
      `${API}/accounts`,
      {
        name: 'Fake joint',
        type: 'checking',
        currency: 'USD',
        openingBalance: '10000',
        openingDate: '2026-01-01',
      },
      201,
    );
    const other = await call(
      a,
      'POST',
      `${API}/accounts`,
      {
        name: 'Fake private',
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
      {
        accountId: acc.id,
        postedDate: '2026-02-01',
        amount: '-2500',
        description: 'Fake rent',
        notes: 'private note',
      },
      201,
    );

    // nothing before a grant
    expect(await call(b, 'GET', `${API}/shared/accounts`)).toEqual([]);
    await call(b, 'GET', `${API}/shared/accounts/${acc.id}`, undefined, 404);

    const share = await call(
      a,
      'POST',
      `${API}/accounts/${acc.id}/shares`,
      { email: 'B@example.test' },
      201,
    );
    expect(share).toMatchObject({ includeNotes: false, includeAttachments: false });
    await call(a, 'POST', `${API}/accounts/${acc.id}/shares`, { email: 'b@example.test' }, 409);
    await call(a, 'POST', `${API}/accounts/${acc.id}/shares`, { email: 'a@example.test' }, 422);
    await call(
      a,
      'POST',
      `${API}/accounts/${acc.id}/shares`,
      { email: 'nobody@example.test' },
      404,
    );
    await call(
      a,
      'POST',
      `${API}/accounts/${acc.id}/shares`,
      { email: 'c@example.test', expiresOn: '2020-01-01' },
      422,
    );
    expect(await call(a, 'GET', `${API}/accounts/${acc.id}/shares`)).toHaveLength(1);

    const mine = await call(b, 'GET', `${API}/shared/accounts`);
    expect(mine).toEqual([
      expect.objectContaining({
        id: acc.id,
        balance: '7500',
        readOnly: true,
        owner: 'a@example.test',
      }),
    ]);
    const txs = await call(b, 'GET', `${API}/shared/accounts/${acc.id}/transactions`);
    expect(txs.items).toHaveLength(1);
    expect(txs.items[0]).toMatchObject({ description: 'Fake rent', amount: '-2500', notes: null });
    expect(JSON.stringify(txs)).not.toContain('private note');

    // the viewer cannot reach anything else, and cannot write
    await call(b, 'GET', `${API}/shared/accounts/${other.id}`, undefined, 404);
    await call(b, 'GET', `${API}/accounts/${acc.id}`, undefined, 404);
    expect(
      (await call(b, 'GET', `${API}/accounts`)).map((x: { id: string }) => x.id),
    ).not.toContain(acc.id);
    await call(b, 'PATCH', `${API}/transactions/${tx.id}`, { amount: '-1' }, 404);
    await call(b, 'DELETE', `${API}/transactions/${tx.id}`, undefined, 404);
    await call(b, 'POST', `${API}/shared/accounts/${acc.id}/transactions`, {}, 404);
    // another user gets nothing
    await call(c, 'GET', `${API}/shared/accounts/${acc.id}`, undefined, 404);
    await call(c, 'DELETE', `${API}/accounts/${acc.id}/shares/${share.id}`, undefined, 404);

    // revoke: immediate
    await call(a, 'DELETE', `${API}/accounts/${acc.id}/shares/${share.id}`, undefined, 204);
    await call(a, 'DELETE', `${API}/accounts/${acc.id}/shares/${share.id}`, undefined, 404);
    await call(b, 'GET', `${API}/shared/accounts/${acc.id}`, undefined, 404);
    expect(await call(b, 'GET', `${API}/shared/accounts`)).toEqual([]);

    // notes only when switched on; expired grants are 404
    const s2 = await call(
      a,
      'POST',
      `${API}/accounts/${acc.id}/shares`,
      { email: 'b@example.test', includeNotes: true },
      201,
    );
    expect(
      (await call(b, 'GET', `${API}/shared/accounts/${acc.id}/transactions`)).items[0].notes,
    ).toBe('private note');
    await env.database.db
      .update(accountShares)
      .set({ expiresOn: '2020-01-01' })
      .where(eq(accountShares.id, s2.id));
    await call(b, 'GET', `${API}/shared/accounts/${acc.id}`, undefined, 404);
  });

  it('suspends shares when the owner is deactivated', async () => {
    const d = await invite('d@example.test');
    const acc = await call(
      d,
      'POST',
      `${API}/accounts`,
      {
        name: 'Fake D',
        type: 'checking',
        currency: 'USD',
        openingBalance: '500',
        openingDate: '2026-01-01',
      },
      201,
    );
    await call(d, 'POST', `${API}/accounts/${acc.id}/shares`, { email: 'a@example.test' }, 201);
    expect(await call(a, 'GET', `${API}/shared/accounts`)).toHaveLength(1);
    const users = await call(a, 'GET', `${API}/users`);
    const dId = users.find((u: { email: string }) => u.email === 'd@example.test').id;
    await call(a, 'PATCH', `${API}/users/${dId}`, { isActive: false });
    expect(await call(a, 'GET', `${API}/shared/accounts`)).toEqual([]);
    await call(a, 'GET', `${API}/shared/accounts/${acc.id}`, undefined, 404);
  });
});
