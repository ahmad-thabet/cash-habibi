import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDays, todayIn } from '@cash-habibi/core';
import { client, createTestEnv, type TestEnv } from './test/helpers.js';

// #394: cash flow outlook = scheduled forecast + typical-spending baseline + uncertainty band.
// Fake data only: invented accounts, categories and amounts.
let env: TestEnv;
let c: ReturnType<typeof client>;
const API = '/api/v1';
const send = async (method: string, url: string, body?: unknown, status = 201) => {
  const r = await c.req(method, url, body, { csrf: method !== 'GET' });
  expect(r.statusCode, r.body).toBe(status);
  return r.json();
};

const today = todayIn('Asia/Amman');

let main: { id: string };
let low: { id: string };
let card: { id: string };
let eats: { id: string };

beforeAll(async () => {
  env = await createTestEnv();
  c = client(env.app);
  await send('POST', `${API}/auth/setup`, {
    email: 'outlook@example.com',
    password: 'correct horse battery',
    displayName: 'O',
    baseCurrency: 'USD',
    timezone: 'Asia/Amman',
  });
  const mk = (name: string, type: string, opening: string) =>
    send('POST', `${API}/accounts`, {
      name,
      type,
      currency: 'USD',
      openingBalance: opening,
      openingDate: '2020-01-01',
    });
  main = await mk('Fake Outlook Checking', 'checking', '200000');
  low = await mk('Fake Outlook Low', 'checking', '1000');
  card = await mk('Fake Outlook Card', 'credit_card', '0');
  eats = await send('POST', `${API}/categories`, { name: 'Fake Outlook Eats', kind: 'expense' });
  // Trailing unscheduled activity on the main account.
  const tx = (amount: string, daysAgo: number, categoryId?: string) =>
    send('POST', `${API}/transactions`, {
      accountId: main.id,
      amount,
      postedDate: addDays(today, -daysAgo),
      ...(categoryId ? { categoryId } : {}),
      description: 'Fake outlook activity',
    });
  await tx('-5000', 10, eats.id);
  await tx('-3000', 20, eats.id);
  await tx('10000', 30);
  // Scheduled monthly bills: main stays healthy, low dips below zero, card is a liability.
  const bill = (accountId: string, name: string, amount: string) =>
    send('POST', `${API}/scheduled-payments`, {
      name,
      direction: 'expense',
      amount,
      currency: 'USD',
      frequency: 'monthly',
      startDate: '2020-01-01',
      accountId,
    });
  await bill(main.id, 'Fake Outlook Rent', '50000');
  await bill(low.id, 'Fake Outlook Big Bill', '6000');
  await bill(card.id, 'Fake Outlook Card Bill', '6000');
});
afterAll(async () => env.close());

describe('cash flow outlook', () => {
  it('projects a band per account and a base-currency total', async () => {
    const o = await send('GET', `${API}/reports/outlook?days=30`, undefined, 200);
    expect(o.scheduledOnly).toBe(false);
    expect(o.days).toBe(30);
    expect(o.baseCurrency).toBe('USD');
    expect(o.baselineWindowDays).toBe(90);
    expect(o.assumptions).toContain('scheduled_exact');
    expect(o.assumptions).toContain('not_a_guarantee');

    const a = o.accounts.find((x: { name: string }) => x.name === 'Fake Outlook Checking');
    expect(a.currency).toBe('USD');
    expect(a.startBalance).toBe('202000'); // 200000 opening + 10000 - 5000 - 3000
    // Trailing activity: (+10000 - 5000 - 3000) / 90 = 22 per day, truncated.
    expect(a.dailyMean).toBe('22');
    expect(a.points.length).toBe(5); // weekly grid for 30 days
    expect(a.points[0].date > today).toBe(true);
    const last = a.points[a.points.length - 1];
    expect(BigInt(last.low)).toBeLessThan(BigInt(last.balance));
    expect(BigInt(last.balance)).toBeLessThan(BigInt(last.high));
    expect(a.flagged).toBe(false);
    expect(a.inTotal).toBe(true);

    // The small account dips below zero on its bill; the credit card is never flagged.
    const l = o.accounts.find((x: { name: string }) => x.name === 'Fake Outlook Low');
    expect(l.flagged).toBe(true);
    const cc = o.accounts.find((x: { name: string }) => x.name === 'Fake Outlook Card');
    expect(cc.flagged).toBe(false);

    // Same-currency total sums the account bands.
    expect(o.total.missingCurrencies).toEqual([]);
    expect(o.total.points.length).toBe(5);
    const sum = ['Fake Outlook Checking', 'Fake Outlook Low', 'Fake Outlook Card']
      .map((n) => o.accounts.find((x: { name: string }) => x.name === n))
      .reduce((s: bigint, x: { points: { balance: string }[] }) => {
        const p = x.points[x.points.length - 1]!;
        return s + BigInt(p.balance);
      }, 0n);
    expect(o.total.points[4].balance).toBe(sum.toString());
  });

  it('replaces a category average with its monthly budget, apportioned to the account', async () => {
    await send('POST', `${API}/budgets`, {
      categoryId: eats.id,
      currency: 'USD',
      amount: '90000',
      startsOn: `${today.slice(0, 7)}-01`,
    });
    const o = await send('GET', `${API}/reports/outlook?days=30`, undefined, 200);
    const a = o.accounts.find((x: { name: string }) => x.name === 'Fake Outlook Checking');
    expect(a.budgetedCategories).toEqual([eats.id]);
    // Only this account spent in the category, so it gets the whole budget:
    // unbudgeted activity +10000 over 90 days = 111/day, minus 90000/30 = 3000/day.
    expect(a.dailyMean).toBe('-2889');
  });

  it('rejects an unsupported horizon', async () => {
    await send('GET', `${API}/reports/outlook?days=45`, undefined, 400);
  });
});
