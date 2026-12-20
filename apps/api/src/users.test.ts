import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { client, createTestEnv, type Client, type TestEnv } from './test/helpers.js';

// #109: roles, invites, deactivation. Fake users only.
let env: TestEnv;
let admin: Client;
const API = '/api/v1';
const call = async (cl: Client, method: string, url: string, body?: unknown, status = 200) => {
  const r = await cl.req(method, url, body, { csrf: method !== 'GET' });
  expect(r.statusCode, `${method} ${url}: ${r.body}`).toBe(status);
  return r.json();
};

beforeAll(async () => {
  env = await createTestEnv();
  admin = client(env.app);
  const me = await call(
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
  expect(me.role).toBe('admin');
});
afterAll(async () => env.close());

describe('multi-user (#109)', () => {
  it('invites a member, who gets a separate ledger and no admin rights', async () => {
    await call(
      client(env.app),
      'POST',
      `${API}/auth/setup`,
      { email: 'x@example.test', password: 'correct horse battery' },
      409,
    );
    const inv = await call(
      admin,
      'POST',
      `${API}/users/invites`,
      { email: 'Member@Example.test' },
      201,
    );
    expect(inv.email).toBe('member@example.test');
    // Only the hash is stored.
    const stored = await env.database.pool.query('select token_hash from user_invites');
    expect(stored.rows[0].token_hash).not.toContain(inv.token);
    const member = client(env.app);
    expect((await call(member, 'GET', `${API}/auth/invite/${inv.token}`)).email).toBe(
      'member@example.test',
    );
    await call(member, 'GET', `${API}/auth/invite/${'x'.repeat(30)}`, undefined, 404);
    await call(
      member,
      'POST',
      `${API}/auth/invite/accept`,
      { token: inv.token, password: 'short' },
      400,
    );
    const u = await call(
      member,
      'POST',
      `${API}/auth/invite/accept`,
      { token: inv.token, password: 'member horse battery' },
      201,
    );
    expect(u.role).toBe('member');
    // Single use.
    await call(
      client(env.app),
      'POST',
      `${API}/auth/invite/accept`,
      { token: inv.token, password: 'member horse battery' },
      404,
    );
    // The member has their own categories and cannot manage users or see the owner's data.
    await call(member, 'GET', `${API}/users`, undefined, 403);
    await call(member, 'POST', `${API}/users/invites`, { email: 'z@example.test' }, 403);
    await call(member, 'GET', `${API}/backups`, undefined, 403);
    const acc = await call(
      admin,
      'POST',
      `${API}/accounts`,
      {
        name: 'Owner Bank',
        type: 'checking',
        currency: 'USD',
        openingBalance: '1',
        openingDate: '2026-01-01',
      },
      201,
    );
    expect(await call(member, 'GET', `${API}/accounts`)).toEqual([]);
    await call(member, 'GET', `${API}/accounts/${acc.id}`, undefined, 404);
    const tx = await call(
      admin,
      'POST',
      `${API}/transactions`,
      {
        accountId: acc.id,
        postedDate: '2026-01-02',
        amount: '-100',
      },
      201,
    );
    expect((await call(member, 'GET', `${API}/transactions`)).items).toEqual([]);
    await call(member, 'GET', `${API}/transactions/${tx.id}`, undefined, 404);
    await call(
      member,
      'PATCH',
      `${API}/transactions/${tx.id}`,
      { description: 'Other member edit' },
      404,
    );
    expect((await call(admin, 'GET', `${API}/transactions/${tx.id}`)).amount).toBe('-100');
    await call(
      member,
      'POST',
      `${API}/backups/restore`,
      {
        fileName: 'ledger-20260101T000000Z.ledgerbak',
        confirm: 'RESTORE',
      },
      403,
    );
    // Existing email cannot be invited again.
    await call(admin, 'POST', `${API}/users/invites`, { email: 'member@example.test' }, 409);
  });

  it('expired invites are rejected', async () => {
    const inv = await call(
      admin,
      'POST',
      `${API}/users/invites`,
      { email: 'late@example.test' },
      201,
    );
    await env.database.pool.query(
      "update user_invites set expires_at = now() - interval '1 minute' where email = 'late@example.test'",
    );
    await call(
      client(env.app),
      'POST',
      `${API}/auth/invite/accept`,
      { token: inv.token, password: 'late horse battery' },
      404,
    );
  });

  it('deactivation revokes sessions and blocks login, reactivation restores it', async () => {
    const list = await call(admin, 'GET', `${API}/users`);
    const member = list.find((x: { email: string }) => x.email === 'member@example.test');
    const m = client(env.app);
    await call(m, 'POST', `${API}/auth/login`, {
      email: 'member@example.test',
      password: 'member horse battery',
    });
    await call(m, 'GET', `${API}/me`);
    await call(admin, 'PATCH', `${API}/users/${member.id}`, { isActive: false });
    await call(m, 'GET', `${API}/me`, undefined, 401);
    await call(
      client(env.app),
      'POST',
      `${API}/auth/login`,
      { email: 'member@example.test', password: 'member horse battery' },
      401,
    );
    await call(admin, 'PATCH', `${API}/users/${member.id}`, { isActive: true });
    await call(client(env.app), 'POST', `${API}/auth/login`, {
      email: 'member@example.test',
      password: 'member horse battery',
    });
    const actions = (await call(admin, 'GET', `${API}/users/actions`)).map(
      (a: { action: string }) => a.action,
    );
    expect(actions).toEqual(
      expect.arrayContaining(['invite_created', 'invite_accepted', 'deactivated', 'reactivated']),
    );
  });

  it('never removes the last active admin, but allows it once another exists', async () => {
    const list = await call(admin, 'GET', `${API}/users`);
    const owner = list.find((x: { email: string }) => x.email === 'owner@example.test');
    const member = list.find((x: { email: string }) => x.email === 'member@example.test');
    await call(admin, 'PATCH', `${API}/users/${owner.id}`, { isActive: false }, 409);
    await call(admin, 'PATCH', `${API}/users/${owner.id}`, { role: 'member' }, 409);
    await call(admin, 'PATCH', `${API}/users/${member.id}`, { role: 'admin' });
    await call(admin, 'PATCH', `${API}/users/${owner.id}`, { role: 'member' });
    // The remaining admin is now the last one.
    const second = client(env.app);
    await call(second, 'POST', `${API}/auth/login`, {
      email: 'member@example.test',
      password: 'member horse battery',
    });
    await call(second, 'PATCH', `${API}/users/${member.id}`, { isActive: false }, 409);
  });
});
