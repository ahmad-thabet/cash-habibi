import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDays, todayIn } from '@cash-habibi/core';
import { client, createTestEnv, type TestEnv } from './test/helpers.js';

// #102: detected recurring payments. Fake data only.
let env: TestEnv;
let c: ReturnType<typeof client>;
const API = '/api/v1';
const send = async (method: string, url: string, body?: unknown, status = 201) => {
  const r = await c.req(method, url, body, { csrf: method !== 'GET' });
  expect(r.statusCode, r.body).toBe(status);
  return r;
};

beforeAll(async () => {
  env = await createTestEnv();
  c = client(env.app);
  await send('POST', `${API}/auth/setup`, {
    email: 'detect@example.com',
    password: 'correct horse battery',
    displayName: 'D',
    baseCurrency: 'USD',
    timezone: 'UTC',
  });
});
afterAll(async () => env.close());

describe('detected recurring payments', () => {
  it('suggests an unscheduled monthly payee, hides covered and dismissed ones, and creates nothing', async () => {
    const acc = (
      await send('POST', `${API}/accounts`, {
        name: 'Fake Bank',
        type: 'checking',
        currency: 'USD',
        openingBalance: '0',
        openingDate: '2020-01-01',
      })
    ).json();
    const payee = async (name: string) =>
      (await send('POST', `${API}/payees`, { name })).json() as { id: string };
    const stream = await payee('Fake Streaming');
    const gym = await payee('Fake Gym');
    const today = todayIn('UTC');
    for (const p of [stream, gym])
      for (const back of [90, 60, 30])
        await send('POST', `${API}/transactions`, {
          accountId: acc.id,
          amount: '-1599',
          postedDate: addDays(today, -back),
          payeeId: p.id,
        });
    const list = async (q = '') =>
      (await send('GET', `${API}/scheduled-payments/detected${q}`, undefined, 200)).json();
    let d = await list();
    expect(d.items.map((i: { payeeName: string }) => i.payeeName).sort()).toEqual([
      'Fake Gym',
      'Fake Streaming',
    ]);
    expect(d.yearlyByCurrency).toEqual([{ currency: 'USD', total: String(1599 * 12 * 2) }]);

    // an active rule for the gym covers it
    await send('POST', `${API}/scheduled-payments`, {
      name: 'Gym',
      direction: 'expense',
      amount: '1599',
      currency: 'USD',
      frequency: 'monthly',
      startDate: addDays(today, 5),
      accountId: acc.id,
      payeeId: gym.id,
    });
    d = await list();
    expect(d.items.map((i: { payeeName: string }) => i.payeeName)).toEqual(['Fake Streaming']);

    await send(
      'POST',
      `${API}/scheduled-payments/detected/dismiss`,
      { payeeId: stream.id, currency: 'USD' },
      204,
    );
    expect((await list()).items).toEqual([]);
    d = await list('?includeDismissed=true');
    expect(d.items[0]).toMatchObject({ payeeName: 'Fake Streaming', dismissed: true });
    expect(d.yearlyByCurrency).toEqual([]);
    await send(
      'POST',
      `${API}/scheduled-payments/detected/restore`,
      { payeeId: stream.id, currency: 'USD' },
      204,
    );
    expect((await list()).items).toHaveLength(1);

    const rules = (await send('GET', `${API}/scheduled-payments`, undefined, 200)).json();
    expect(rules).toHaveLength(1); // only the one made above; detection never creates rules
    await send(
      'POST',
      `${API}/scheduled-payments/detected/dismiss`,
      { payeeId: crypto.randomUUID(), currency: 'USD' },
      422,
    );
  });
});
