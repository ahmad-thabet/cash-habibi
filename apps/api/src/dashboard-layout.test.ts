import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { client, createTestEnv, type Client, type TestEnv } from './test/helpers.js';

// #114: per-user dashboard layout. Fake users only.
let env: TestEnv;
let a: Client;
let b: Client;
const API = '/api/v1';
const call = async (cl: Client, method: string, url: string, body?: unknown, status = 200) => {
  const r = await cl.req(method, url, body, { csrf: method !== 'GET' });
  expect(r.statusCode, `${method} ${url}: ${r.body}`).toBe(status);
  return r.statusCode === 204 ? null : r.json();
};

beforeAll(async () => {
  env = await createTestEnv();
  a = client(env.app);
  await call(
    a,
    'POST',
    `${API}/auth/setup`,
    {
      email: 'a@example.test',
      password: 'correct horse battery',
      baseCurrency: 'USD',
      timezone: 'UTC',
    },
    201,
  );
  const inv = await call(a, 'POST', `${API}/users/invites`, { email: 'b@example.test' }, 201);
  b = client(env.app);
  await call(
    b,
    'POST',
    `${API}/auth/invite/accept`,
    { token: inv.token, password: 'correct horse battery', baseCurrency: 'USD', timezone: 'UTC' },
    201,
  );
});
afterAll(async () => env.close());

describe('dashboard layout (#114)', () => {
  it('defaults to no extra widgets, saves per user, and resets', async () => {
    expect((await call(a, 'GET', `${API}/dashboard/layout`)).widgets).toEqual([]);
    const saved = await call(a, 'PUT', `${API}/dashboard/layout`, {
      widgets: ['goals', 'savingsRate'],
    });
    expect(saved.widgets).toEqual(['goals', 'savingsRate']);
    expect((await call(a, 'GET', `${API}/dashboard/layout`)).widgets).toEqual([
      'goals',
      'savingsRate',
    ]);
    await call(a, 'PUT', `${API}/dashboard/layout`, { widgets: ['savingsRate', 'goals'] });
    expect((await call(a, 'GET', `${API}/dashboard/layout`)).widgets).toEqual([
      'savingsRate',
      'goals',
    ]);
    // Another user is unaffected.
    expect((await call(b, 'GET', `${API}/dashboard/layout`)).widgets).toEqual([]);
    await call(a, 'DELETE', `${API}/dashboard/layout`, undefined, 204);
    expect((await call(a, 'GET', `${API}/dashboard/layout`)).widgets).toEqual([]);
  });
  it('rejects unknown, duplicate and extra fields', async () => {
    await call(a, 'PUT', `${API}/dashboard/layout`, { widgets: ['nope'] }, 400);
    await call(a, 'PUT', `${API}/dashboard/layout`, { widgets: ['goals', 'goals'] }, 400);
    await call(a, 'PUT', `${API}/dashboard/layout`, { widgets: [], extra: 1 }, 400);
  });
});
