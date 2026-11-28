import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { client, createTestEnv, type TestEnv } from './test/helpers.js';

let env: TestEnv;
let c: ReturnType<typeof client>;
const API = '/api/v1';

let acc: { id: string };
let groceries: { id: string };
let dining: { id: string };

beforeAll(async () => {
  env = await createTestEnv();
  c = client(env.app);
  expect(
    (
      await c.req('POST', `${API}/auth/setup`, {
        email: 'matrix@example.com',
        password: 'correct horse battery',
        displayName: 'M',
        baseCurrency: 'JOD',
        timezone: 'Asia/Amman',
      })
    ).statusCode,
  ).toBe(201);
  acc = await post(`${API}/accounts`, {
    name: 'Bank',
    type: 'checking',
    currency: 'JOD',
    openingBalance: '0',
    openingDate: '2026-01-01',
  });
  const cats = (await get('/categories')) as { id: string; name: string; kind: string }[];
  groceries = cats.find((x) => x.name === 'Groceries')!;
  dining = cats.find((x) => x.name === 'Dining')!;
  // January: groceries 10.000 + a split transaction (groceries 4.000 / dining 6.000).
  await post(`${API}/transactions`, {
    accountId: acc.id,
    amount: '-10000',
    postedDate: '2026-01-10',
    categoryId: groceries.id,
    description: 'Weekly shop',
  });
  await post(`${API}/transactions`, {
    accountId: acc.id,
    amount: '-10000',
    postedDate: '2026-01-20',
    description: 'Big shop',
    splits: [
      { categoryId: groceries.id, amount: '-4000' },
      { categoryId: dining.id, amount: '-6000' },
    ],
  });
  // February: groceries 3.000, an uncategorized 2.000, and income that must not appear.
  await post(`${API}/transactions`, {
    accountId: acc.id,
    amount: '-3000',
    postedDate: '2026-02-05',
    categoryId: groceries.id,
    description: 'Top up',
  });
  await post(`${API}/transactions`, {
    accountId: acc.id,
    amount: '-2000',
    postedDate: '2026-02-06',
    description: 'Mystery',
  });
  await post(`${API}/transactions`, {
    accountId: acc.id,
    amount: '5000000',
    postedDate: '2026-02-01',
    categoryId: cats.find((x) => x.name === 'Salary')!.id,
    description: 'Salary',
  });
});
afterAll(async () => env.close());

async function post(url: string, body?: unknown, status = 201) {
  const r = await c.req('POST', url, body);
  expect(r.statusCode, r.body).toBe(status);
  return r.json();
}
const get = async (url: string) =>
  (await c.req('GET', `${API}${url}`, undefined, { csrf: false })).json();

describe('spending matrix', () => {
  it('groups spending by category and month with totals and averages', async () => {
    const m = await get('/reports/spending-matrix?from=2026-01-01&to=2026-02-28');
    expect(m.currency).toBe('JOD');
    expect(m.months).toEqual(['2026-01', '2026-02']);
    expect(m.incomplete).toBe(false);
    const byName = new Map(m.rows.map((r: { name: string }) => [r.name, r] as const));
    expect(byName.get('Groceries')).toMatchObject({
      cells: ['14000', '3000'],
      total: '17000',
      average: '8500',
    });
    expect(byName.get('Dining')).toMatchObject({
      cells: ['6000', '0'],
      total: '6000',
      average: '3000',
    });
    expect(byName.get('Uncategorized')).toMatchObject({
      categoryId: null,
      cells: ['0', '2000'],
      total: '2000',
    });
    expect(byName.has('Salary')).toBe(false);
    expect(m.totals).toMatchObject({
      perMonth: ['20000', '5000'],
      grand: '25000',
      average: '12500',
    });
  });

  it('respects the month range', async () => {
    const m = await get('/reports/spending-matrix?from=2026-02-01&to=2026-02-28');
    expect(m.months).toEqual(['2026-02']);
    const g = m.rows.find((r: { name: string }) => r.name === 'Groceries');
    expect(g.cells).toEqual(['3000']);
  });

  it('drills into a cell', async () => {
    const d = await get(
      `/reports/spending-matrix/drilldown?categoryId=${groceries.id}&month=2026-01`,
    );
    expect(d.lines).toHaveLength(2);
    expect(d.lines.map((l: { amount: string }) => l.amount).sort()).toEqual(['10000', '4000']);
    expect(d.lines.every((l: { accountName: string }) => l.accountName === 'Bank')).toBe(true);
    const uncat = await get('/reports/spending-matrix/drilldown?categoryId=&month=2026-02');
    expect(uncat.lines).toHaveLength(1);
    expect(uncat.lines[0]).toMatchObject({ description: 'Mystery', amount: '2000' });
    const none = await get(
      `/reports/spending-matrix/drilldown?categoryId=${groceries.id}&month=2026-03`,
    );
    expect(none.lines).toHaveLength(0);
  });

  it('exports the grid as CSV in major units', async () => {
    const r = await c.req(
      'GET',
      `${API}/reports/spending-matrix.csv?from=2026-01-01&to=2026-02-28`,
      undefined,
      { csrf: false },
    );
    expect(r.statusCode).toBe(200);
    expect(r.headers['content-disposition']).toContain('spending-matrix.csv');
    const lines = r.body.trim().split('\n');
    expect(lines[0]).toBe('category,2026-01,2026-02,total,average');
    expect(lines.find((l) => l.startsWith('Groceries,'))).toBe(
      'Groceries,14.000,3.000,17.000,8.500',
    );
    expect(lines.at(-1)).toBe('Total,20.000,5.000,25.000,12.500');
  });
});
