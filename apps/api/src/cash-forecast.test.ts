import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { client, createTestEnv, type TestEnv } from './test/helpers.js';

// #98: scheduled-only cash flow forecast. Fake data only.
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
    email: 'forecast@example.com',
    password: 'correct horse battery',
    displayName: 'F',
    baseCurrency: 'USD',
    timezone: 'Asia/Amman',
  });
});
afterAll(async () => env.close());

describe('cash flow forecast', () => {
  it('projects per account, flags a non-credit account below zero, skips archived and credit flags', async () => {
    const mk = async (name: string, type: string, opening: string) =>
      (
        await send('POST', `${API}/accounts`, {
          name,
          type,
          currency: 'USD',
          openingBalance: opening,
          openingDate: '2020-01-01',
        })
      ).json();
    const low = await mk('Fake Low Checking', 'checking', '10000');
    const card = await mk('Fake Card', 'credit_card', '0');
    const old = await mk('Fake Old', 'checking', '5000');
    const rule = (accountId: string, name: string) =>
      send('POST', `${API}/scheduled-payments`, {
        name,
        direction: 'expense',
        amount: '6000',
        currency: 'USD',
        frequency: 'monthly',
        startDate: '2020-01-01',
        accountId,
      });
    await rule(low.id, 'Fake Rent');
    await rule(card.id, 'Fake Card Bill');
    await rule(old.id, 'Fake Archived Bill');
    await send('PATCH', `${API}/accounts/${old.id}`, { isArchived: true }, 200);

    const f = (await send('GET', `${API}/reports/forecast?months=3`, undefined, 200)).json();
    expect(f.scheduledOnly).toBe(true);
    const names = f.accounts.map((a: { name: string }) => a.name).sort();
    expect(names).toEqual(['Fake Card', 'Fake Low Checking']);
    const l = f.accounts.find((a: { name: string }) => a.name === 'Fake Low Checking');
    expect(l.startBalance).toBe('10000');
    expect(l.flagged).toBe(true);
    expect(l.firstBelowZero).toBe(
      l.points.find((p: { balance: string }) => p.balance.startsWith('-')).date,
    );
    expect(f.accounts.find((a: { name: string }) => a.name === 'Fake Card').flagged).toBe(false);

    await send('GET', `${API}/reports/forecast?months=5`, undefined, 400);
  });
});
