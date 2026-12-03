import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { client, createTestEnv, type Client, type TestEnv } from './test/helpers.js';

// #391: labelled demo data in one action, removed wholesale with no residue. Fake data only.
let env: TestEnv;
const API = '/api/v1';
const pw = 'correct horse battery';
const call = async (cl: Client, method: string, url: string, body?: unknown, status = 200) => {
  const r = await cl.req(method, url, body, { csrf: method !== 'GET' });
  expect(r.statusCode, `${method} ${url}: ${r.body}`).toBe(status);
  return r.statusCode === 204 ? null : r.json();
};

beforeAll(async () => {
  env = await createTestEnv();
});
afterAll(async () => env.close());

describe('demo data (#391)', () => {
  it('creates a labelled demo account with backdated transactions, then removes it all', async () => {
    const a = client(env.app);
    await call(
      a,
      'POST',
      `${API}/auth/setup`,
      { email: 'demo@example.test', password: pw, baseCurrency: 'USD', timezone: 'UTC' },
      201,
    );
    const real = await call(
      a,
      'POST',
      `${API}/accounts`,
      {
        name: 'Fake real',
        type: 'checking',
        currency: 'USD',
        openingBalance: '0',
        openingDate: '2026-01-01',
      },
      201,
    );
    const made = await call(a, 'POST', `${API}/demo-data`, undefined, 201);
    expect(made.transactions).toBeGreaterThan(5);
    const accounts = await call(a, 'GET', `${API}/accounts`);
    const demo = accounts.find((x: { id: string }) => x.id === made.accountId);
    expect(demo.isDemo).toBe(true);
    // Every demo transaction must be inside the account's life (regression: opening date today
    // used to reject backdated demo rows with 422).
    const tx = await call(a, 'GET', `${API}/transactions?limit=200`);
    const demoTx = tx.items.filter(
      (t: { accountId: string; postedDate: string }) => t.accountId === made.accountId,
    );
    expect(demoTx.length).toBe(made.transactions);
    for (const t of demoTx) expect(t.postedDate >= demo.openingDate).toBe(true);

    const removed = await call(a, 'DELETE', `${API}/demo-data`, undefined, 200);
    expect(removed.removedAccounts).toBe(1);
    expect(removed.removedTransactions).toBe(made.transactions);
    const after = await call(a, 'GET', `${API}/accounts`);
    expect(after.map((x: { id: string }) => x.id)).toEqual([real.id]);
    const txAfter = await call(a, 'GET', `${API}/transactions?limit=200`);
    expect(txAfter.items.length).toBe(0);
  });
});
