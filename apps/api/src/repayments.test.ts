import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { client, createTestEnv, type TestEnv } from './test/helpers.js';

let env: TestEnv;
let c: ReturnType<typeof client>;
const API = '/api/v1';

let account: { id: string };
let person: { id: string };

const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Jerusalem' });

beforeAll(async () => {
  env = await createTestEnv();
  c = client(env.app);
  expect(
    (
      await c.req('POST', `${API}/auth/setup`, {
        email: 'repay@example.com',
        password: 'correct horse battery',
        displayName: 'R',
        baseCurrency: 'ILS',
        timezone: 'Asia/Jerusalem',
      })
    ).statusCode,
  ).toBe(201);
  account = await post('/accounts', {
    name: 'Bank',
    type: 'checking',
    currency: 'ILS',
    openingBalance: '0',
    openingDate: '2026-01-01',
  });
  person = await post('/people', { name: 'Lender Sami' });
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
const get = (url: string) => req('GET', url);
const post = (url: string, body?: unknown) => req('POST', url, body, 201);

const RULE = {
  name: 'Repay Sami',
  direction: 'expense',
  amount: '25000',
  currency: 'ILS',
  frequency: 'monthly',
  startDate: '2026-01-10',
  accountId: '',
};

describe('scheduled repayments tied to a person', () => {
  it('rejects a rule tied to an unknown person', async () => {
    const r = await c.req('POST', `${API}/scheduled-payments`, {
      ...RULE,
      accountId: account.id,
      counterpartyId: crypto.randomUUID(),
    });
    expect(r.statusCode).toBe(422);
  });

  it('posts a repay entry when a tied occurrence is paid, and removes it on unlink', async () => {
    // I owe Sami 1000 ILS.
    await post(`/people/${person.id}/entries`, {
      kind: 'borrow',
      amount: '100000',
      currency: 'ILS',
      date: today(),
    });
    const rule = await post('/scheduled-payments', {
      ...RULE,
      accountId: account.id,
      counterpartyId: person.id,
    });
    expect(rule.counterpartyId).toBe(person.id);

    const occs = await get(`/occurrences?scheduledPaymentId=${rule.id}&status=pending`);
    expect(occs.length).toBeGreaterThan(0);
    const paid = await post(`/occurrences/${occs[0].id}/pay`, {});
    expect(paid.transactionId).toBeTruthy();

    const entries = await get(`/people/${person.id}/entries`);
    const auto = entries.find(
      (e: { occurrenceId: string | null }) => e.occurrenceId === occs[0].id,
    );
    expect(auto).toMatchObject({
      kind: 'repay_sent',
      amount: '25000',
      currency: 'ILS',
      transactionId: paid.transactionId,
    });
    const b1 = await get('/people/balances');
    expect(b1.find((x: { counterpartyId: string }) => x.counterpartyId === person.id).balance).toBe(
      '-75000',
    );

    const un = await c.req('POST', `${API}/occurrences/${occs[0].id}/unlink`, {});
    expect(un.statusCode).toBe(200);
    const gone = await get(`/people/${person.id}/entries`);
    expect(
      gone.find((e: { occurrenceId: string | null }) => e.occurrenceId === occs[0].id),
    ).toBeUndefined();
    const b2 = await get('/people/balances');
    expect(b2.find((x: { counterpartyId: string }) => x.counterpartyId === person.id).balance).toBe(
      '-100000',
    );
  });

  it('projects the payoff date from the balance and the schedule', async () => {
    // Sami owes me 900 ILS, repaying 300/month starting today: 3 occurrences.
    const lender = await post('/people', { name: 'Borrower Nadia' });
    await post(`/people/${lender.id}/entries`, {
      kind: 'lend',
      amount: '90000',
      currency: 'ILS',
      date: today(),
    });
    await post('/scheduled-payments', {
      name: 'Nadia repays',
      direction: 'income',
      amount: '30000',
      currency: 'ILS',
      frequency: 'monthly',
      startDate: today(),
      accountId: account.id,
      counterpartyId: lender.id,
    });

    const rows = await get(`/people/${lender.id}/payoff`);
    expect(rows.length).toBe(1);
    expect(rows[0].currency).toBe('ILS');
    expect(rows[0].balance).toBe('90000');
    expect(rows[0].ruleCount).toBe(1);
    expect(rows[0].occurrencesNeeded).toBe(3);
    expect(typeof rows[0].payoffDate).toBe('string');
    expect(rows[0].payoffDate >= today()).toBe(true);
  });

  it('covers the debt exactly with four payments, and reports no payoff without a matching rule', async () => {
    const rows = await get(`/people/${person.id}/payoff`);
    const ils = rows.find((x: { currency: string }) => x.currency === 'ILS');
    expect(ils.ruleCount).toBe(1);
    expect(ils.occurrencesNeeded).toBe(4); // 4 x 250 = the 1000 owed
    expect(typeof ils.payoffDate).toBe('string');

    // A currency with no repayment rule on the settling side cannot be projected.
    const lender = (await get('/people')).find(
      (x: { name: string }) => x.name === 'Borrower Nadia',
    );
    await post(`/people/${lender.id}/entries`, {
      kind: 'borrow',
      amount: '5000',
      currency: 'USD',
      date: today(),
    });
    const nadia = await get(`/people/${lender.id}/payoff`);
    const usd = nadia.find((x: { currency: string }) => x.currency === 'USD');
    expect(usd.balance).toBe('-5000');
    expect(usd.ruleCount).toBe(0);
    expect(usd.payoffDate).toBeNull();
  });

  it('marks a payoff beyond the 10-year horizon as capped instead of no-schedule', async () => {
    // They owe 1000 ILS but repay 1 minor a month: settlement is centuries out.
    const slow = await post('/people', { name: 'Slow Payer' });
    await post(`/people/${slow.id}/entries`, {
      kind: 'lend',
      amount: '100000',
      currency: 'ILS',
      date: today(),
    });
    await post('/scheduled-payments', {
      name: 'Slow trickle',
      direction: 'income',
      amount: '1',
      currency: 'ILS',
      frequency: 'monthly',
      startDate: today(),
      accountId: account.id,
      counterpartyId: slow.id,
    });
    const rows = await get(`/people/${slow.id}/payoff`);
    expect(rows.length).toBe(1);
    expect(rows[0].ruleCount).toBe(1);
    expect(rows[0].payoffDate).toBeNull();
    expect(rows[0].occurrencesNeeded).toBeNull();
    expect(rows[0].capped).toBe(true);
  });
});
