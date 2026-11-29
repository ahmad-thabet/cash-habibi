import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { client, createTestEnv, type TestEnv } from './test/helpers.js';

// #105: savings goals. Fake data only.
let env: TestEnv;
let c: ReturnType<typeof client>;
const API = '/api/v1';
const send = async (method: string, url: string, body?: unknown, status = 200) => {
  const r = await c.req(method, url, body, { csrf: method !== 'GET' });
  expect(r.statusCode, r.body).toBe(status);
  return r.json();
};

beforeAll(async () => {
  env = await createTestEnv();
  c = client(env.app);
  await send(
    'POST',
    `${API}/auth/setup`,
    {
      email: 'goals@example.com',
      password: 'correct horse battery',
      displayName: 'G',
      baseCurrency: 'USD',
      timezone: 'UTC',
    },
    201,
  );
});
afterAll(async () => env.close());

describe('savings goals (#105)', () => {
  it('tracks progress from linked accounts, archives, and never guesses a missing rate', async () => {
    const acc = await send(
      'POST',
      `${API}/accounts`,
      {
        name: 'Fake Savings',
        type: 'savings',
        currency: 'USD',
        openingBalance: '100000',
        openingDate: '2026-01-01',
      },
      201,
    );
    const eur = await send(
      'POST',
      `${API}/accounts`,
      {
        name: 'Fake Euro',
        type: 'savings',
        currency: 'EUR',
        openingBalance: '5000',
        openingDate: '2026-01-01',
      },
      201,
    );
    await send(
      'POST',
      `${API}/goals`,
      { name: 'x', targetAmount: '0', currency: 'USD', accountIds: [acc.id] },
      400,
    );
    await send(
      'POST',
      `${API}/goals`,
      { name: 'x', targetAmount: '100', currency: 'USD', accountIds: [] },
      400,
    );
    await send(
      'POST',
      `${API}/goals`,
      {
        name: 'x',
        targetAmount: '100',
        currency: 'USD',
        accountIds: ['019f0000-0000-7000-8000-000000000000'],
      },
      422,
    );

    const g = await send(
      'POST',
      `${API}/goals`,
      {
        name: 'Fake fund',
        targetAmount: '400000',
        currency: 'USD',
        accountIds: [acc.id],
      },
      201,
    );
    expect(g).toMatchObject({
      percent: 25,
      reached: false,
      remaining: '300000',
      noTrend: true,
      missingRates: [],
    });

    const mixed = await send(
      'POST',
      `${API}/goals`,
      {
        name: 'Fake mixed',
        targetAmount: '400000',
        currency: 'USD',
        accountIds: [acc.id, eur.id],
      },
      201,
    );
    expect(mixed.missingRates).toEqual(['EUR']);
    expect(mixed.current).toBe('100000'); // the EUR account adds nothing, never a guessed 1.0

    const done = await send('PATCH', `${API}/goals/${g.id}`, {
      targetAmount: '50000',
      isArchived: true,
    });
    expect(done).toMatchObject({ reached: true, percent: 100, isArchived: true });
    const active = await send('GET', `${API}/goals`);
    expect(active.map((x: { id: string }) => x.id)).toEqual([mixed.id]);
    const all = await send('GET', `${API}/goals?includeArchived=true`);
    expect(all).toHaveLength(2);
  });
});
