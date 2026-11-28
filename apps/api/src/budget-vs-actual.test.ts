import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { client, createTestEnv, type TestEnv } from './test/helpers.js';

// Fake data only: invented categories, merchants and amounts.
const API = '/api/v1';
let env: TestEnv;
let c: ReturnType<typeof client>;
let usd: { id: string };
let eur: { id: string };
let ils: { id: string };
let eats: { id: string };
let fun: { id: string };
let old: { id: string };

const send = async (method: string, url: string, body?: unknown, status = 201) => {
  const r = await c.req(method, url, body);
  expect(r.statusCode, r.body).toBe(status);
  return r.json();
};
const get = (url: string) => send('GET', `${API}${url}`, undefined, 200);
const tx = (accountId: string, amount: string, postedDate: string, extra: Record<string, unknown>) =>
  send('POST', `${API}/transactions`, { accountId, amount, postedDate, ...extra });

beforeAll(async () => {
  env = await createTestEnv();
  c = client(env.app);
  await send(
    'POST',
    `${API}/auth/setup`,
    {
      email: 'bva@example.com',
      password: 'correct horse battery',
      displayName: 'B',
      baseCurrency: 'USD',
      timezone: 'Asia/Amman',
    },
    201,
  );
  usd = await send('POST', `${API}/accounts`, {
    name: 'Fake USD Bank',
    type: 'checking',
    currency: 'USD',
    openingBalance: '0',
    openingDate: '2026-01-01',
  });
  eur = await send('POST', `${API}/accounts`, {
    name: 'Fake EUR Bank',
    type: 'checking',
    currency: 'EUR',
    openingBalance: '0',
    openingDate: '2026-01-01',
  });
  ils = await send('POST', `${API}/accounts`, {
    name: 'Fake ILS Bank',
    type: 'checking',
    currency: 'ILS',
    openingBalance: '0',
    openingDate: '2026-01-01',
  });
  eats = await send('POST', `${API}/categories`, { name: 'Fake Eats', kind: 'expense' });
  fun = await send('POST', `${API}/categories`, { name: 'Fake Fun', kind: 'expense' });
  old = await send('POST', `${API}/categories`, { name: 'Fake Old', kind: 'expense' });
  const pay = await send('POST', `${API}/categories`, { name: 'Fake Pay', kind: 'income' });
  // 1 USD = 0.5 EUR, so 20.00 EUR = 40.00 USD.
  await send('PUT', `${API}/fx/rates`, { currency: 'EUR', date: '2026-01-01', perUsd: '0.5' }, 200);
  await send('POST', `${API}/budgets`, {
    categoryId: eats.id,
    currency: 'USD',
    amount: '10000',
    startsOn: '2026-01-01',
  });
  // February activity.
  await tx(usd.id, '-6000', '2026-02-05', { categoryId: eats.id, description: 'Fake lunch' });
  await tx(eur.id, '-2000', '2026-02-10', { categoryId: fun.id, description: 'Fake museum' });
  await tx(usd.id, '-500', '2026-02-15', { categoryId: old.id, description: 'Fake trinket' });
  await tx(usd.id, '50000', '2026-02-03', { categoryId: pay.id, description: 'Fake salary' });
  // Outside February: must not leak into the month.
  await tx(usd.id, '-999', '2026-01-31', { categoryId: eats.id, description: 'Fake january' });
  await tx(usd.id, '-1234', '2026-03-01', { categoryId: eats.id, description: 'Fake march' });
  // April activity in a currency with no rate at all.
  await tx(ils.id, '-700', '2026-04-05', { categoryId: fun.id, description: 'Fake shekel' });
  // Archive the old category after its activity.
  await send('PATCH', `${API}/categories/${old.id}`, { isArchived: true }, 200);
});
afterAll(async () => env.close());

describe('budget vs actual (#74)', () => {
  it('rejects a malformed month', async () => {
    expect((await c.req('GET', `${API}/reports/budget-vs-actual?month=2026-13`, undefined, { csrf: false })).statusCode).toBe(400);
  });

  it('shows budget, actual, variance and % per category with totals, honoring month boundaries', async () => {
    const r = await get('/reports/budget-vs-actual?month=2026-02');
    expect(r.currency).toBe('USD');
    expect(r.incomplete).toBe(false);
    const byName = new Map(r.rows.map((x: { name: string }) => [x.name, x]));
    const eatsRow = byName.get('Fake Eats') as {
      budget: string;
      actual: string;
      variance: string;
      percentUsed: number;
      isArchived: boolean;
    };
    // 60.00 USD actual: the Jan 31 and Mar 1 rows stay out.
    expect(eatsRow).toMatchObject({
      budget: '10000',
      actual: '6000',
      variance: '4000',
      percentUsed: 60,
      isArchived: false,
    });
    // 20.00 EUR converts to 40.00 USD; no budget -> budget 0 and null %.
    expect(byName.get('Fake Fun')).toMatchObject({ budget: '0', actual: '4000', percentUsed: null });
    // Archived category appears because it has activity, labeled.
    expect(byName.get('Fake Old')).toMatchObject({ actual: '500', isArchived: true });
    // The income category never appears.
    expect(byName.has('Fake Pay')).toBe(false);
    expect(r.totals).toEqual({
      budget: '10000',
      actual: '10500',
      variance: '-500',
      percentUsed: 105,
    });
  });

  it('shows budgeted categories with zero activity in a quiet month', async () => {
    const r = await get('/reports/budget-vs-actual?month=2026-06');
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]).toMatchObject({ name: 'Fake Eats', budget: '10000', actual: '0' });
    expect(r.totals).toMatchObject({ budget: '10000', actual: '0', percentUsed: 0 });
  });

  it('surfaces a missing FX rate instead of guessing', async () => {
    const r = await get('/reports/budget-vs-actual?month=2026-04');
    expect(r.incomplete).toBe(true);
    expect(r.missingRates).toContain('ILS');
    // The ILS activity is excluded rather than partially summed; the budgeted row remains.
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]).toMatchObject({ name: 'Fake Eats', actual: '0' });
  });
});
