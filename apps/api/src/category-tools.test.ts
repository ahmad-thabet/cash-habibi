import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { client, createTestEnv, type TestEnv } from './test/helpers.js';

let env: TestEnv;
let c: ReturnType<typeof client>;

const ym = (offset: number) => {
  const d = new Date();
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + offset, 1))
    .toISOString()
    .slice(0, 10);
};

beforeAll(async () => {
  env = await createTestEnv();
  c = client(env.app);
  const s = await c.req('POST', '/api/v1/auth/setup', {
    email: 'a@example.com',
    password: 'correct horse battery',
    displayName: 'A',
    baseCurrency: 'ILS',
    timezone: 'Asia/Jerusalem',
  });
  expect(s.statusCode).toBeLessThan(300);
});
afterAll(async () => env.close());

const post = async (url: string, body: unknown, status = 201) => {
  const r = await c.req('POST', url, body);
  expect(r.statusCode, r.body).toBe(status);
  return r.json();
};

describe('category merge', () => {
  it('moves transactions, budgets and payee defaults to the target and archives the source', async () => {
    const a = await post('/api/v1/categories', { name: 'Merge A', kind: 'expense' });
    const b = await post('/api/v1/categories', { name: 'Merge B', kind: 'expense' });
    const acc = await post('/api/v1/accounts', {
      name: 'Merge acc',
      type: 'checking',
      currency: 'ILS',
      openingBalance: '0',
      openingDate: '2026-01-01',
    });
    const tx = await post('/api/v1/transactions', {
      accountId: acc.id,
      amount: '-1000',
      postedDate: '2026-01-10',
      categoryId: a.id,
    });
    await post('/api/v1/budgets', {
      categoryId: a.id,
      currency: 'ILS',
      amount: '50000',
      startsOn: '2026-01-01',
    });
    const payee = await post('/api/v1/payees', { name: 'Merge payee', defaultCategoryId: a.id });

    const merged = await post(`/api/v1/categories/${a.id}/merge`, { targetId: b.id }, 200);
    expect(merged.isArchived).toBe(true);

    const after = (
      await c.req('GET', `/api/v1/transactions/${tx.id}`, undefined, { csrf: false })
    ).json() as { categoryId: string };
    expect(after.categoryId).toBe(b.id);
    const budgetList = (
      await c.req('GET', '/api/v1/budgets', undefined, { csrf: false })
    ).json() as { categoryId: string }[];
    expect(budgetList[0]!.categoryId).toBe(b.id);
    const payees = (await c.req('GET', '/api/v1/payees', undefined, { csrf: false })).json() as {
      id: string;
      defaultCategoryId: string | null;
    }[];
    expect(payees.find((p) => p.id === payee.id)!.defaultCategoryId).toBe(b.id);
  });

  it('restores an archived category', async () => {
    const x = await post('/api/v1/categories', { name: 'Restore me', kind: 'expense' });
    const y = await post('/api/v1/categories', { name: 'Restore target', kind: 'expense' });
    const merged = await post(`/api/v1/categories/${x.id}/merge`, { targetId: y.id }, 200);
    expect(merged.isArchived).toBe(true);
    const r = await c.req('PATCH', `/api/v1/categories/${x.id}`, { isArchived: false });
    expect(r.statusCode, r.body).toBe(200);
    expect((r.json() as { isArchived: boolean }).isArchived).toBe(false);
  });

  it('rejects self-merge, kind mismatch and merging a parent with subcategories', async () => {
    const p1 = await post('/api/v1/categories', { name: 'Merge C', kind: 'expense' });
    const kid = await post('/api/v1/categories', {
      name: 'Merge C kid',
      kind: 'expense',
      parentId: p1.id,
    });
    const income = await post('/api/v1/categories', { name: 'Merge D', kind: 'income' });
    let r = await c.req('POST', `/api/v1/categories/${p1.id}/merge`, { targetId: p1.id });
    expect(r.statusCode).toBe(422);
    r = await c.req('POST', `/api/v1/categories/${p1.id}/merge`, { targetId: income.id });
    expect(r.statusCode).toBe(422);
    r = await c.req('POST', `/api/v1/categories/${p1.id}/merge`, { targetId: kid.id });
    expect(r.statusCode).toBe(422);
    const other = await post('/api/v1/categories', { name: 'Merge E', kind: 'expense' });
    r = await c.req('POST', `/api/v1/categories/${p1.id}/merge`, { targetId: other.id });
    expect(r.statusCode).toBe(409);
    // a leaf merge into a sibling still works
    r = await c.req('POST', `/api/v1/categories/${kid.id}/merge`, { targetId: other.id });
    expect(r.statusCode).toBe(422); // different level (child vs top-level)
    const kid2 = await post('/api/v1/categories', {
      name: 'Merge C kid2',
      kind: 'expense',
      parentId: p1.id,
    });
    r = await c.req('POST', `/api/v1/categories/${kid2.id}/merge`, { targetId: kid.id });
    expect(r.statusCode).toBe(200);
  });
});

describe('category create/rename guards', () => {
  it('creates a subcategory with the parent kind and rejects a kind mismatch', async () => {
    const parent = await post('/api/v1/categories', { name: 'Guard parent', kind: 'income' });
    const kid = await post('/api/v1/categories', {
      name: 'Guard kid',
      kind: 'income',
      parentId: parent.id,
    });
    expect(kid.kind).toBe('income');
    const r = await c.req('POST', '/api/v1/categories', {
      name: 'Guard kid wrong kind',
      kind: 'expense',
      parentId: parent.id,
    });
    expect(r.statusCode).toBe(422);
  });

  it('renaming a category onto an existing name returns 409', async () => {
    await post('/api/v1/categories', { name: 'Rename taken', kind: 'expense' });
    const b = await post('/api/v1/categories', { name: 'Rename free', kind: 'expense' });
    const r = await c.req('PATCH', `/api/v1/categories/${b.id}`, { name: 'Rename taken' });
    expect(r.statusCode, r.body).toBe(409);
  });
});

describe('budget suggestions', () => {
  it('averages the last complete months per expense category and skips budgeted ones', async () => {
    const cat = await post('/api/v1/categories', { name: 'Sugg cat', kind: 'expense' });
    const acc = await post('/api/v1/accounts', {
      name: 'Sugg acc',
      type: 'checking',
      currency: 'ILS',
      openingBalance: '0',
      openingDate: '2020-01-01',
    });
    for (const off of [-3, -2, -1]) {
      await post('/api/v1/transactions', {
        accountId: acc.id,
        amount: '-30000',
        postedDate: ym(off),
        categoryId: cat.id,
      });
    }
    const sugg = (
      await c.req('GET', '/api/v1/budgets/suggestions', undefined, { csrf: false })
    ).json() as { categoryId: string; currency: string; amount: string }[];
    const mine = sugg.find((s) => s.categoryId === cat.id);
    expect(mine).toBeDefined();
    expect(mine!.currency).toBe('ILS');
    expect(mine!.amount).toBe('30000');

    await post('/api/v1/budgets', {
      categoryId: cat.id,
      currency: 'ILS',
      amount: '30000',
      startsOn: ym(-1),
    });
    const after = (
      await c.req('GET', '/api/v1/budgets/suggestions', undefined, { csrf: false })
    ).json() as { categoryId: string }[];
    expect(after.find((s) => s.categoryId === cat.id)).toBeUndefined();
  });

  it('converts suggestions into a requested currency at the posted-date rates', async () => {
    for (const off of [-3, -2, -1]) {
      const r = await c.req('PUT', '/api/v1/fx/rates', {
        currency: 'ILS',
        date: ym(off),
        perUsd: '4',
      });
      expect(r.statusCode, r.body).toBeLessThan(300);
    }
    const cat = await post('/api/v1/categories', { name: 'Sugg fx cat', kind: 'expense' });
    const acc = await post('/api/v1/accounts', {
      name: 'Sugg fx acc',
      type: 'checking',
      currency: 'ILS',
      openingBalance: '0',
      openingDate: '2020-01-01',
    });
    for (const off of [-3, -2, -1]) {
      await post('/api/v1/transactions', {
        accountId: acc.id,
        amount: '-40000',
        postedDate: ym(off),
        categoryId: cat.id,
      });
    }
    const sugg = (
      await c.req('GET', '/api/v1/budgets/suggestions?currency=USD', undefined, { csrf: false })
    ).json() as { categoryId: string; currency: string; amount: string }[];
    const mine = sugg.find((s) => s.categoryId === cat.id);
    expect(mine).toBeDefined();
    expect(mine!.currency).toBe('USD');
    expect(mine!.amount).toBe('10000'); // 400 ILS/mo at 4 ILS per USD = 100 USD
  });
});
