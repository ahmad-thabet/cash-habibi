import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { todayIn } from '@cash-habibi/core';
import { runBudgetAlerts } from './services/budgetAlerts.js';
import { senders, type Message } from './services/notifications.js';
import { client, createTestEnv, type TestEnv } from './test/helpers.js';

// #96: opt-in budget alerts. Fake data only.
let env: TestEnv;
let c: ReturnType<typeof client>;
const API = '/api/v1';
const send = async (method: string, url: string, body?: unknown, status = 201) => {
  const r = await c.req(method, url, body);
  expect(r.statusCode, r.body).toBe(status);
  return r.json();
};

beforeAll(async () => {
  env = await createTestEnv();
  c = client(env.app);
  await send('POST', `${API}/auth/setup`, {
    email: 'alerts@example.com',
    password: 'correct horse battery',
    displayName: 'A',
    baseCurrency: 'USD',
    timezone: 'Asia/Amman',
  });
});
afterAll(async () => env.close());

describe('budget alerts', () => {
  it('fires nothing before opt-in, then once per threshold, and reports a missing rate instead of guessing', async () => {
    const today = todayIn('Asia/Amman');
    const month = `${today.slice(0, 7)}-01`;
    const usd = await send('POST', `${API}/accounts`, {
      name: 'Fake Alert Bank',
      type: 'checking',
      currency: 'USD',
      openingBalance: '0',
      openingDate: '2020-01-01',
    });
    const eur = await send('POST', `${API}/accounts`, {
      name: 'Fake Alert Euro',
      type: 'checking',
      currency: 'EUR',
      openingBalance: '0',
      openingDate: '2020-01-01',
    });
    const cat = await send('POST', `${API}/categories`, { name: 'Fake Alertable', kind: 'expense' });
    await send('POST', `${API}/budgets`, {
      categoryId: cat.id,
      currency: 'USD',
      amount: '10000',
      startsOn: month,
    });
    await send('POST', `${API}/notification-channels`, {
      type: 'webhook',
      config: { url: 'https://hooks.example.test/alerts' },
    });
    const spend = (a: { id: string }, amount: string) =>
      send('POST', `${API}/transactions`, {
        accountId: a.id,
        amount,
        postedDate: today,
        categoryId: cat.id,
        description: 'Fake spend',
      });
    const got: Message[] = [];
    const old = senders.webhook;
    senders.webhook = async (_c, m) => {
      got.push(m);
    };
    try {
      await spend(usd, '-9000');
      // Never accepted: the suggestion is offered, nothing is stored or sent.
      const first = await send('GET', `${API}/budget-alerts`, undefined, 200);
      expect(first).toMatchObject({ accepted: false, enabled: false, suggested: [80, 100] });
      expect((await runBudgetAlerts(env.database.db)).sent).toBe(0);
      expect(got).toHaveLength(0);

      // Bad thresholds are rejected.
      expect((await c.req('PUT', `${API}/budget-alerts`, { enabled: true, thresholds: [0] })).statusCode).toBe(400);

      await send('PUT', `${API}/budget-alerts`, { enabled: true, thresholds: [80, 100] }, 200);
      expect((await runBudgetAlerts(env.database.db)).sent).toBe(1);
      expect(got[0]!.title).toContain('80%');
      expect((await runBudgetAlerts(env.database.db)).sent, 'no repeat').toBe(0);

      await spend(usd, '-1500');
      expect((await runBudgetAlerts(env.database.db)).sent).toBe(1);
      expect(got[1]!.title).toContain('100%');
      const state = await send('GET', `${API}/budget-alerts`, undefined, 200);
      expect(state.states[0]).toMatchObject({ reached: 100, incomplete: false });

      // Next month is a fresh state.
      const later = new Date(Date.now() + 40 * 86_400_000);
      expect((await runBudgetAlerts(env.database.db, later)).sent).toBe(0);

      // A spend in a currency with no rate: cannot be evaluated, said once, never guessed.
      await spend(eur, '-100');
      expect((await runBudgetAlerts(env.database.db)).sent).toBe(1);
      expect(got[2]!.title).toContain('could not be checked');
      expect((await runBudgetAlerts(env.database.db)).sent).toBe(0);

      // Test alert reports delivery failures instead of swallowing them.
      expect(await send('POST', `${API}/budget-alerts/test`, undefined, 200)).toEqual({ ok: true, error: null });
      senders.webhook = async () => {
        throw new Error('down');
      };
      const bad = await send('POST', `${API}/budget-alerts/test`, undefined, 200);
      expect(bad.ok).toBe(false);
      expect(bad.error).toContain('down');
    } finally {
      senders.webhook = old;
    }
  });
});
