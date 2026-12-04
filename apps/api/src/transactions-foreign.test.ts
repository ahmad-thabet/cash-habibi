import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { client, createTestEnv, type TestEnv } from './test/helpers.js';

// #485: a transaction can carry a foreign amount and currency next to the account-currency amount.
// Fake data only.
let env: TestEnv;
let c: ReturnType<typeof client>;
const API = '/api/v1';
const send = async (method: string, url: string, body?: unknown, status = 200) => {
  const r = await c.req(method, url, body, { csrf: method !== 'GET' });
  expect(r.statusCode, r.body).toBe(status);
  return r.statusCode === 204 ? null : r.json();
};

let usd: { id: string };
beforeAll(async () => {
  env = await createTestEnv();
  c = client(env.app);
  await send(
    'POST',
    `${API}/auth/setup`,
    {
      email: 'foreign@example.com',
      password: 'correct horse battery',
      displayName: 'F',
      baseCurrency: 'USD',
      timezone: 'UTC',
    },
    201,
  );
  usd = await send(
    'POST',
    `${API}/accounts`,
    {
      name: 'Fake USD',
      type: 'checking',
      currency: 'USD',
      openingBalance: '0',
      openingDate: '2026-01-01',
    },
    201,
  );
});
afterAll(async () => env.close());

describe('foreign amount on transactions (#485)', () => {
  it('stores the foreign amount and currency and returns them', async () => {
    const tx = await send(
      'POST',
      `${API}/transactions`,
      {
        accountId: usd.id,
        postedDate: '2026-02-01',
        amount: '-36500',
        foreignAmount: '-10000',
        foreignCurrency: 'EUR',
        description: 'Fake shop',
      },
      201,
    );
    expect(tx.amount).toBe('-36500');
    expect(tx.foreignAmount).toBe('-10000');
    expect(tx.foreignCurrency).toBe('EUR');
  });

  it('requires the pair, a different known currency, and a matching sign', async () => {
    const base = { accountId: usd.id, postedDate: '2026-02-02', amount: '-36500' };
    await send('POST', `${API}/transactions`, { ...base, foreignAmount: '-10000' }, 422);
    await send('POST', `${API}/transactions`, { ...base, foreignCurrency: 'EUR' }, 422);
    await send(
      'POST',
      `${API}/transactions`,
      { ...base, foreignAmount: '-36500', foreignCurrency: 'USD' },
      422,
    );
    await send(
      'POST',
      `${API}/transactions`,
      { ...base, foreignAmount: '10000', foreignCurrency: 'EUR' },
      422,
    );
    await send(
      'POST',
      `${API}/transactions`,
      { ...base, foreignAmount: '-10000', foreignCurrency: 'XXX' },
      422,
    );
  });

  it('patches and clears the foreign fields, never on a transfer leg', async () => {
    const tx = await send(
      'POST',
      `${API}/transactions`,
      { accountId: usd.id, postedDate: '2026-02-03', amount: '-1000', description: 'Fake plain' },
      201,
    );
    const patched = await send('PATCH', `${API}/transactions/${tx.id}`, {
      foreignAmount: '-250',
      foreignCurrency: 'EUR',
    });
    expect(patched.foreignAmount).toBe('-250');
    expect(patched.foreignCurrency).toBe('EUR');
    const cleared = await send('PATCH', `${API}/transactions/${tx.id}`, {
      foreignAmount: null,
      foreignCurrency: null,
    });
    expect(cleared.foreignAmount).toBeNull();
    expect(cleared.foreignCurrency).toBeNull();

    const eur = await send(
      'POST',
      `${API}/accounts`,
      {
        name: 'Fake EUR',
        type: 'checking',
        currency: 'EUR',
        openingBalance: '0',
        openingDate: '2026-01-01',
      },
      201,
    );
    const tr = await send(
      'POST',
      `${API}/transfers`,
      {
        fromAccountId: usd.id,
        toAccountId: eur.id,
        postedDate: '2026-02-04',
        outAmount: '100000',
        inAmount: '90000',
        fxRate: '0.9',
      },
      201,
    );
    await send(
      'PATCH',
      `${API}/transactions/${tr.legs[0].id}`,
      { foreignAmount: '-5', foreignCurrency: 'EUR' },
      422,
    );
  });
});
