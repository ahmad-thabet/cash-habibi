import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { client, createTestEnv, type Client, type TestEnv } from './test/helpers.js';

// #113: loan terms, schedule, what-if and payoff planner through the API. Fake users and loans only.
let env: TestEnv;
let a: Client;
let b: Client;
const API = '/api/v1';
const call = async (cl: Client, method: string, url: string, body?: unknown, status = 200) => {
  const r = await cl.req(method, url, body, { csrf: method !== 'GET' });
  expect(r.statusCode, `${method} ${url}: ${r.body}`).toBe(status);
  return r.statusCode === 204 ? null : r.json();
};
const signup = async (email: string) => {
  const c = client(env.app);
  await call(
    c,
    'POST',
    `${API}/auth/setup`,
    { email, password: 'correct horse battery', baseCurrency: 'USD', timezone: 'UTC' },
    201,
  );
  return c;
};
const account = (c: Client, name: string, type: string, opening: string, currency = 'USD') =>
  call(
    c,
    'POST',
    `${API}/accounts`,
    { name, type, currency, openingBalance: opening, openingDate: '2026-01-01' },
    201,
  );
const terms = {
  principal: '1000000',
  annualRateBp: 1200,
  termMonths: 12,
  startDate: '2026-01-15',
  paymentDay: 15,
};

beforeAll(async () => {
  env = await createTestEnv();
  a = await signup('a@example.test');
});
afterAll(async () => env.close());

describe('loan planner API (#113)', () => {
  let loan: { id: string };
  it('stores terms, and builds the schedule at read time', async () => {
    loan = await account(a, 'Fake car loan', 'loan', '-1000000');
    expect((await call(a, 'GET', `${API}/accounts/${loan.id}/loan-plan`)).terms).toBeNull();
    await call(a, 'PUT', `${API}/accounts/${loan.id}/loan-terms`, terms);
    const p = await call(a, 'GET', `${API}/accounts/${loan.id}/loan-plan`);
    expect(p.monthlyPayment).toBe('88849');
    expect(p.months).toBe(12);
    expect(p.schedule[0]).toMatchObject({
      interest: '10000',
      principal: '78849',
      balance: '921151',
    });
    expect(p.schedule.at(-1).balance).toBe('0');
    expect(p.currentBalance).toBe('-1000000');
    expect(p.comparison.status).toBe('behind');
    expect(p.scheduledPaymentDraft).toMatchObject({
      accountId: loan.id,
      amount: '88849',
      dayOfMonth: 15,
    });
    const w = await call(a, 'GET', `${API}/accounts/${loan.id}/loan-plan?extraMonthly=20000`);
    expect(w.whatIf.monthsSaved).toBeGreaterThan(0);
    expect(BigInt(w.whatIf.interestSaved)).toBeGreaterThan(0n);
  });
  it('rejects bad input with field errors, and non-debt accounts', async () => {
    await call(
      a,
      'PUT',
      `${API}/accounts/${loan.id}/loan-terms`,
      { ...terms, termMonths: null, payment: null },
      400,
    );
    await call(
      a,
      'PUT',
      `${API}/accounts/${loan.id}/loan-terms`,
      { ...terms, annualRateBp: -1 },
      400,
    );
    await call(a, 'PUT', `${API}/accounts/${loan.id}/loan-terms`, { ...terms, extra: 1 }, 400);
    const chk = await account(a, 'Fake checking', 'checking', '0');
    await call(a, 'PUT', `${API}/accounts/${chk.id}/loan-terms`, terms, 422);
  });
  it('warns when the payment never covers the interest', async () => {
    await call(a, 'PUT', `${API}/accounts/${loan.id}/loan-terms`, {
      ...terms,
      termMonths: null,
      payment: '5000',
    });
    const p = await call(a, 'GET', `${API}/accounts/${loan.id}/loan-plan`);
    expect(p.neverPaysOff).toBe(true);
    expect(p.schedule).toEqual([]);
    await call(a, 'PUT', `${API}/accounts/${loan.id}/loan-terms`, terms);
  });
  it('plans payoff for several debts in one currency', async () => {
    const card = await account(a, 'Fake card', 'credit_card', '-300000');
    await call(a, 'PUT', `${API}/accounts/${card.id}/loan-terms`, {
      principal: '300000',
      annualRateBp: 2400,
      payment: '10000',
      startDate: '2026-01-01',
      paymentDay: 1,
    });
    const body = { accountIds: [loan.id, card.id], monthly: '120000', strategy: 'avalanche' };
    const p = await call(a, 'POST', `${API}/loans/payoff-plan`, body);
    expect(p.months).toBeGreaterThan(0);
    expect(p.payoff).toHaveLength(2);
    expect(p.minimums).toBe('98849');
    expect(
      (await call(a, 'POST', `${API}/loans/payoff-plan`, { ...body, monthly: '50000' }))
        .insufficient,
    ).toBe(true);
    await call(a, 'POST', `${API}/loans/payoff-plan`, { ...body, strategy: 'custom' }, 422);
    const eur = await account(a, 'Fake EUR loan', 'loan', '-100000', 'EUR');
    await call(a, 'PUT', `${API}/accounts/${eur.id}/loan-terms`, { ...terms, principal: '100000' });
    await call(
      a,
      'POST',
      `${API}/loans/payoff-plan`,
      { ...body, accountIds: [loan.id, eur.id] },
      422,
    );
  });
  it("never exposes another user's loan", async () => {
    b = await (async () => {
      const inv = await call(a, 'POST', `${API}/users/invites`, { email: 'b@example.test' }, 201);
      const c = client(env.app);
      await call(
        c,
        'POST',
        `${API}/auth/invite/accept`,
        {
          token: inv.token,
          password: 'correct horse battery',
          baseCurrency: 'USD',
          timezone: 'UTC',
        },
        201,
      );
      return c;
    })();
    await call(b, 'GET', `${API}/accounts/${loan.id}/loan-plan`, undefined, 404);
    await call(b, 'PUT', `${API}/accounts/${loan.id}/loan-terms`, terms, 404);
    await call(
      b,
      'POST',
      `${API}/loans/payoff-plan`,
      { accountIds: [loan.id], monthly: '100000', strategy: 'snowball' },
      404,
    );
  });
});
