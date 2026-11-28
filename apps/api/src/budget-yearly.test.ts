import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { client, createTestEnv, type TestEnv } from './test/helpers.js';

// #97: yearly budget grid. Fake data only.
let env: TestEnv;
let c: ReturnType<typeof client>;
const API = '/api/v1';
const send = async (method: string, url: string, body?: unknown, status = 201) => {
  const r = await c.req(method, url, body, { csrf: method !== 'GET' });
  expect(r.statusCode, r.body).toBe(status);
  return r;
};
const get = async (url: string) => (await send('GET', `${API}${url}`, undefined, 200)).json();

beforeAll(async () => {
  env = await createTestEnv();
  c = client(env.app);
  await send('POST', `${API}/auth/setup`, {
    email: 'yearly@example.com',
    password: 'correct horse battery',
    displayName: 'Y',
    baseCurrency: 'USD',
    timezone: 'Asia/Amman',
  });
});
afterAll(async () => env.close());

describe('yearly budget grid', () => {
  it('shows 12 cells with rollover, null before the budget starts, a marked missing rate, and drills into a parent tree', async () => {
    const usd = (
      await send('POST', `${API}/accounts`, {
        name: 'Fake Yearly Bank',
        type: 'checking',
        currency: 'USD',
        openingBalance: '0',
        openingDate: '2020-01-01',
      })
    ).json();
    const eur = (
      await send('POST', `${API}/accounts`, {
        name: 'Fake Yearly Euro',
        type: 'checking',
        currency: 'EUR',
        openingBalance: '0',
        openingDate: '2020-01-01',
      })
    ).json();
    const parent = (
      await send('POST', `${API}/categories`, { name: 'Fake Yearly Parent', kind: 'expense' })
    ).json();
    const child = (
      await send('POST', `${API}/categories`, {
        name: 'Fake Yearly Child',
        kind: 'expense',
        parentId: parent.id,
      })
    ).json();
    await send('POST', `${API}/budgets`, {
      categoryId: parent.id,
      currency: 'USD',
      amount: '10000',
      startsOn: '2026-02-01',
      rollover: true,
    });
    const tx = (a: { id: string }, amount: string, date: string, categoryId: string) =>
      send('POST', `${API}/transactions`, {
        accountId: a.id,
        amount,
        postedDate: date,
        categoryId,
        description: 'Fake yearly spend',
      });
    await tx(usd, '-6000', '2026-02-10', child.id);
    await tx(usd, '-3000', '2026-03-05', parent.id);

    const g = await get('/reports/budgets/yearly?year=2026');
    expect(g.year).toBe(2026);
    const b = g.budgets[0];
    expect(b.cells).toHaveLength(12);
    expect(b.cells[0]).toBeNull();
    expect(b.cells[1]).toMatchObject({ amount: '10000', spent: '6000', remaining: '4000' });
    // March carries February's 4000 forward.
    expect(b.cells[2]).toMatchObject({
      carryIn: '4000',
      available: '14000',
      spent: '3000',
      remaining: '11000',
    });
    expect(b.total).toEqual({ amount: '110000', spent: '9000', variance: '101000' });
    expect(b.incomplete).toBe(false);

    // A spend in a currency without a rate is flagged, not zeroed.
    await tx(eur, '-100', '2026-04-02', parent.id);
    const g2 = await get('/reports/budgets/yearly?year=2026');
    expect(g2.budgets[0].incomplete).toBe(true);
    expect(g2.budgets[0].missingRates).toContain('EUR');

    // Empty year.
    expect((await get('/reports/budgets/yearly?year=2019')).budgets).toEqual([]);

    // Drilldown on the parent counts the child's transaction only with tree=1.
    expect(
      (await get(`/reports/spending-matrix/drilldown?categoryId=${parent.id}&month=2026-02`)).lines,
    ).toHaveLength(0);
    expect(
      (await get(`/reports/spending-matrix/drilldown?categoryId=${parent.id}&month=2026-02&tree=1`))
        .lines,
    ).toHaveLength(1);

    const csv = await send('GET', `${API}/reports/budgets/yearly.csv?year=2026`, undefined, 200);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.body.split('\n')[0]).toBe(
      'category,currency,month,budget,actual,variance,rates_missing',
    );
    expect(csv.body).toContain('Fake Yearly Parent,USD,2026-02,100.00,60.00,40.00,');

    expect(
      (await c.req('GET', `${API}/reports/budgets/yearly?year=abc`, undefined, { csrf: false }))
        .statusCode,
    ).toBe(400);
  });
});
