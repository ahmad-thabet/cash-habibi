import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { client, createTestEnv, type TestEnv } from './test/helpers.js';

let env: TestEnv;
let c: ReturnType<typeof client>;
let usd: { id: string };
let eur: { id: string };
let eats: { id: string };
let takeout: { id: string };
let salary: { id: string };
const API = '/api/v1';

async function send(
  method: string,
  url: string,
  body?: unknown,
  status = method === 'POST' ? 201 : 200,
) {
  const r = await c.req(method, url, body);
  expect(r.statusCode, r.body).toBe(status);
  return r.statusCode === 204 ? null : r.json();
}
const get = async (url: string) => {
  const r = await c.req('GET', `${API}${url}`, undefined, { csrf: false });
  expect(r.statusCode, r.body).toBe(200);
  return r.json();
};
const run = (definition: unknown, status = 200) =>
  send('POST', `${API}/reports/custom/run`, { definition }, status);

beforeAll(async () => {
  env = await createTestEnv();
  c = client(env.app);
  await send('POST', `${API}/auth/setup`, {
    email: 'rb@example.com',
    password: 'correct horse battery',
    displayName: 'R',
    baseCurrency: 'USD',
    timezone: 'Asia/Amman',
  });
  await send('PUT', `${API}/fx/rates`, { currency: 'EUR', date: '2026-01-01', perUsd: '0.5' }, 200); // 1 USD = 0.5 EUR
  usd = await send('POST', `${API}/accounts`, {
    name: 'Checking',
    type: 'checking',
    currency: 'USD',
    openingBalance: '0',
    openingDate: '2026-01-01',
  });
  eur = await send('POST', `${API}/accounts`, {
    name: 'Euro',
    type: 'savings',
    currency: 'EUR',
    openingBalance: '0',
    openingDate: '2026-01-01',
  });
  eats = await send('POST', `${API}/categories`, { name: 'Eats', kind: 'expense' });
  takeout = await send('POST', `${API}/categories`, {
    name: 'Takeout',
    kind: 'expense',
    parentId: eats.id,
  });
  salary = await send('POST', `${API}/categories`, { name: 'Pay', kind: 'income' });
  const tx = (
    accountId: string,
    amount: string,
    postedDate: string,
    extra: Record<string, unknown> = {},
  ) => send('POST', `${API}/transactions`, { accountId, amount, postedDate, ...extra });
  await tx(usd.id, '50000', '2026-01-15', { categoryId: salary.id });
  await tx(usd.id, '-1000', '2026-01-10', { categoryId: eats.id });
  await tx(usd.id, '-2000', '2026-02-05', { categoryId: takeout.id });
  await tx(usd.id, '500', '2026-02-06', { categoryId: takeout.id }); // a refund
  await tx(usd.id, '-3000', '2026-02-10', {
    splits: [
      { categoryId: eats.id, amount: '-1200' },
      { categoryId: takeout.id, amount: '-1800' },
    ],
  });
  await tx(eur.id, '-400', '2026-02-12', { categoryId: takeout.id }); // 800 USD minor at 0.5 EUR/USD
  await tx(usd.id, '-300', '2026-02-21'); // uncategorized outflow
});
afterAll(async () => env.close());

const custom = (over: Record<string, unknown> = {}) => ({
  measure: 'spending',
  groupBy: 'category',
  preset: 'custom',
  from: '2026-01-01',
  to: '2026-02-28',
  view: 'table',
  ...over,
});

describe('report builder', () => {
  it('validates the definition and the custom range', async () => {
    await run({ ...custom(), measure: 'everything' }, 400);
    await run({ ...custom(), from: undefined }, 422);
    await run({ ...custom(), from: '2026-02-28', to: '2026-01-01' }, 422);
  });

  it('spends by category with refunds and splits, rolling up to parents', async () => {
    const r = await run(custom({}));
    expect(r.total).toBe((1000 + 2000 - 500 + 3000 + 800 + 300).toString());
    const byName = new Map(
      r.items.map((i: { name: string; amount: string }) => [i.name, i.amount]),
    );
    expect(byName.get('Eats')).toBe('6300'); // 1000 + 1200 own, plus the Takeout child
    expect(byName.get('Takeout')).toBe('4100');
    expect(byName.get('Uncategorized')).toBe('300');
  });

  it('income by month and net by account', async () => {
    const income = await run(custom({ measure: 'income', groupBy: 'month' }));
    expect(income.items).toEqual([{ key: '2026-01', name: '2026-01', amount: '50000' }]);
    const net = await run(custom({ measure: 'net', groupBy: 'account' }));
    const byName = new Map(
      net.items.map((i: { name: string; amount: string }) => [i.name, i.amount]),
    );
    expect(byName.get('Checking')).toBe((50000 - 1000 - 2000 + 500 - 3000 - 300).toString());
    expect(byName.get('Euro')).toBe('-800');
  });

  it('filters by accounts and categories', async () => {
    const onlyEur = await run(custom({ filters: { accountIds: [eur.id] } }));
    expect(onlyEur.total).toBe('800');
    const onlyEats = await run(custom({ filters: { categoryIds: [eats.id] } }));
    expect(onlyEats.total).toBe((1000 + 1200).toString()); // the filter matches the line's own category, not descendants
  });

  it('saves, lists, renames, re-runs and deletes reports', async () => {
    const saved = await send('POST', `${API}/saved-reports`, {
      name: 'Food by month',
      definition: custom({ groupBy: 'month' }),
    });
    expect(saved.name).toBe('Food by month');
    await send(
      'POST',
      `${API}/saved-reports`,
      { name: 'Food by month', definition: custom({}) },
      409,
    );
    const list = await get('/saved-reports');
    expect(list).toHaveLength(1);
    const renamed = await send(
      'PATCH',
      `${API}/saved-reports/${saved.id}`,
      { name: 'Spending by month' },
      200,
    );
    expect(renamed.name).toBe('Spending by month');
    const rerun = await get(`/saved-reports/${saved.id}/run`);
    expect(rerun.groupBy).toBe('month');
    expect(rerun.total).toBe('6600');
    const csv = await c.req('GET', `${API}/saved-reports/${saved.id}/run.csv`, undefined, {
      csrf: false,
    });
    expect(csv.statusCode).toBe(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.body).toContain('Total,6600,USD');
    await send('DELETE', `${API}/saved-reports/${saved.id}`, undefined, 204);
    expect(await get('/saved-reports')).toHaveLength(0);
    const gone = await c.req('GET', `${API}/saved-reports/${saved.id}`, undefined, { csrf: false });
    expect(gone.statusCode).toBe(404);
  });

  it('opens and runs legacy saved definitions without a view or filters (#347)', async () => {
    // Saved before v1.17.0: no view, no filters; the contract must keep accepting and running it.
    const legacy = {
      measure: 'spending',
      groupBy: 'category',
      preset: 'custom',
      from: '2026-01-01',
      to: '2026-02-28',
    };
    const saved = await send('POST', `${API}/saved-reports`, { name: 'Legacy def', definition: legacy });
    expect(saved.definition.view).toBe('table');
    const rerun = await get(`/saved-reports/${saved.id}/run`);
    expect(rerun.total).toBe('6600');
    const csv = await c.req('GET', `${API}/saved-reports/${saved.id}/run.csv`, undefined, {
      csrf: false,
    });
    expect(csv.statusCode).toBe(200);
    await send('DELETE', `${API}/saved-reports/${saved.id}`, undefined, 204);
  });

  it('exports an ad-hoc run as CSV', async () => {
    const r = await c.req('POST', `${API}/reports/custom/run.csv`, {
      definition: custom({ groupBy: 'month' }),
    });
    expect(r.statusCode).toBe(200);
    expect(r.body).toContain('month,amount,currency');
    expect(r.body).toContain('2026-01,1000,USD');
    expect(r.body).toContain('2026-02,5600,USD');
  });
});
