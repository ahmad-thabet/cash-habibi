import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { client, createTestEnv, type TestEnv } from './test/helpers.js';

// #93: POST /import-rules/test dry-runs a rule draft against existing transactions (read-only).

let env: TestEnv;
let c: ReturnType<typeof client>;
const API = '/api/v1';

let category: { id: string; name: string };
let otherCategory: { id: string; name: string };

beforeAll(async () => {
  env = await createTestEnv({ IMPORT_RULES_ENABLED: 'true' });
  c = client(env.app);
  expect(
    (
      await c.req('POST', `${API}/auth/setup`, {
        email: 'ruletest@example.com',
        password: 'correct horse battery',
        displayName: 'R',
        baseCurrency: 'USD',
        timezone: 'Asia/Jerusalem',
      })
    ).statusCode,
  ).toBe(201);
  category = await send('POST', `${API}/categories`, { name: 'Fake Groceries', kind: 'expense' });
  otherCategory = await send('POST', `${API}/categories`, {
    name: 'Fake Dining',
    kind: 'expense',
  });
  const account = await send('POST', `${API}/accounts`, {
    name: 'Fake Bank',
    type: 'checking',
    currency: 'USD',
    openingBalance: '0',
    openingDate: '2020-01-01',
  });
  const payee = await send('POST', `${API}/payees`, { name: 'Fakemart' });
  const tx = (body: object) =>
    send('POST', `${API}/transactions`, { accountId: account.id, ...body });
  await tx({ amount: '-1000', postedDate: '2026-10-01', description: 'FAKEMART weekly shop' });
  await tx({
    amount: '-2000',
    postedDate: '2026-09-15',
    description: 'Dinner',
    payeeId: payee.id,
    categoryId: otherCategory.id,
  });
  await tx({ amount: '-3000', postedDate: '2024-06-01', description: 'old fakemart visit' });
});
afterAll(async () => env.close());

const send = async (method: string, url: string, body?: unknown, status = 201) => {
  const r = await c.req(method, url, body);
  expect(r.statusCode, r.body).toBe(status);
  return r.json();
};

const testRule = (body: object, status = 200) => send('POST', `${API}/import-rules/test`, body, status);

describe('import rule dry-run (#93)', () => {
  it('matches on description within the default 12-month range and reports counts', async () => {
    const r = await testRule({
      matchField: 'description',
      matchType: 'contains',
      pattern: 'fakemart',
      categoryId: category.id,
    });
    // The 2024 row falls outside the default last-12-months window.
    expect(r.total).toBe(1);
    expect(r.matches[0]).toMatchObject({
      postedDate: '2026-10-01',
      description: 'FAKEMART weekly shop',
      category: null,
    });
    expect(r.proposedCategory).toEqual({ id: category.id, name: 'Fake Groceries' });
  });

  it('matches on payee, honors an explicit range, and shows the current category', async () => {
    const r = await testRule({
      matchField: 'payee',
      matchType: 'equals',
      pattern: 'fakemart',
      from: '2020-01-01',
      to: '2026-12-31',
    });
    expect(r.total).toBe(1);
    expect(r.matches[0]).toMatchObject({ payee: 'Fakemart', category: 'Fake Dining' });
    expect(r.proposedCategory).toBeNull();

    const wide = await testRule({
      matchField: 'description',
      matchType: 'starts_with',
      pattern: 'old',
      from: '2020-01-01',
      to: '2026-12-31',
    });
    expect(wide.total).toBe(1);
    expect(wide.matches[0].postedDate).toBe('2024-06-01');
  });

  it('rejects an unknown category and invalid drafts without a 500', async () => {
    await testRule(
      {
        matchField: 'description',
        matchType: 'contains',
        pattern: 'x',
        categoryId: crypto.randomUUID(),
      },
      422,
    );
    expect(
      (
        await c.req('POST', `${API}/import-rules/test`, {
          matchField: 'notes',
          matchType: 'contains',
          pattern: 'x',
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (
        await c.req('POST', `${API}/import-rules/test`, {
          matchField: 'description',
          matchType: 'contains',
          pattern: '  ',
        })
      ).statusCode,
    ).toBe(400);
  });

  it('modifies nothing', async () => {
    const before = (await c.req('GET', `${API}/transactions`, undefined, { csrf: false })).json();
    await testRule({ matchField: 'description', matchType: 'contains', pattern: 'fakemart' });
    const after = (await c.req('GET', `${API}/transactions`, undefined, { csrf: false })).json();
    expect(after).toEqual(before);
  });
});
