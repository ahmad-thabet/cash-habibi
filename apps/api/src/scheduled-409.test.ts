import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { autoMatchTransaction } from './services/scheduled.js';
import { client, createTestEnv, type TestEnv } from './test/helpers.js';

// #82: drizzle wraps pg errors, so the old `(e as { code?: string }).code === '23505'` catches in
// services/scheduled.ts never matched and unique conflicts surfaced as 500 instead of 409.

let env: TestEnv;
let c: ReturnType<typeof client>;
const API = '/api/v1';

let account: { id: string };
let userId: string;

const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Jerusalem' });

beforeAll(async () => {
  env = await createTestEnv();
  c = client(env.app);
  expect(
    (
      await c.req('POST', `${API}/auth/setup`, {
        email: 'sched409@example.com',
        password: 'correct horse battery',
        displayName: 'S',
        baseCurrency: 'ILS',
        timezone: 'Asia/Jerusalem',
      })
    ).statusCode,
  ).toBe(201);
  const me = await c.req('GET', `${API}/me`, undefined, { csrf: false });
  userId = me.json().id;
  account = await req('POST', '/accounts', {
    name: 'Bank',
    type: 'checking',
    currency: 'ILS',
    openingBalance: '0',
    openingDate: '2026-01-01',
  }, 201);
});
afterAll(async () => env.close());

async function req(method: string, url: string, body?: unknown, status = 200) {
  const r = await c.req(
    method,
    `${API}${url}`,
    body,
    method === 'GET' ? { csrf: false } : undefined,
  );
  expect(r.statusCode, r.body).toBe(status);
  return r.json();
}

const rule = (autoMatch: boolean) => ({
  name: 'Rent',
  direction: 'expense',
  amount: '25000',
  currency: 'ILS',
  frequency: 'monthly',
  startDate: today(),
  accountId: account.id,
  autoMatch,
});

describe('scheduled unique conflicts return 409, not 500 (#82)', () => {
  it('overriding an occurrence due date onto a sibling returns 409', async () => {
    const r = await req('POST', '/scheduled-payments', rule(false), 201);
    const occs = await req(
      'GET',
      `/occurrences?scheduledPaymentId=${r.id}&status=pending`,
      undefined,
    );
    expect(occs.length).toBeGreaterThanOrEqual(2);
    const raw = await c.req('PATCH', `${API}/occurrences/${occs[1].id}`, {
      dueDate: occs[0].dueDate,
    });
    expect(raw.statusCode, raw.body).toBe(409);
  });

  it('auto-match onto a transaction already held by another occurrence is a 409, not a raw pg error', async () => {
    // O1 (manual rule) ends up holding transaction T.
    const r1 = await req('POST', '/scheduled-payments', rule(false), 201);
    const occs1 = await req(
      'GET',
      `/occurrences?scheduledPaymentId=${r1.id}&status=pending`,
      undefined,
    );
    const t = await req(
      'POST',
      '/transactions',
      { accountId: account.id, amount: '-25000', postedDate: today(), description: 'Rent' },
      201,
    );
    await req('POST', `/occurrences/${occs1[0].id}/link`, { transactionId: t.id });

    // O2 (auto-match rule) matches the same transaction; linking it violates
    // payment_occurrences_transaction_id_key. Before #82 the raw drizzle error escaped (500).
    const r2 = await req('POST', '/scheduled-payments', rule(true), 201);
    const occs2 = await req(
      'GET',
      `/occurrences?scheduledPaymentId=${r2.id}&status=pending`,
      undefined,
    );
    expect(occs2.length).toBeGreaterThanOrEqual(1);

    const matched = await autoMatchTransaction(env.database.db, userId, {
      id: t.id,
      currency: 'ILS',
      amount: -25000n,
      accountId: account.id,
      postedDate: today(),
      payeeId: null,
      description: 'Rent',
    });
    expect(matched).toBeNull();
    const still = await req('GET', `/occurrences/${occs2[0].id}`, undefined);
    expect(still.status).toBe('pending');
  });
});
