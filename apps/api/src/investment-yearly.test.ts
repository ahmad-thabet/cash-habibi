import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { client, createTestEnv, type TestEnv } from './test/helpers.js';

// #104: yearly realized gains and dividends. Fake tickers only.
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
    email: 'yearly@example.com',
    password: 'correct horse battery',
    displayName: 'Y',
    baseCurrency: 'USD',
    timezone: 'UTC',
  });
});
afterAll(async () => env.close());

describe('investments yearly (#104)', () => {
  it('scopes sells and dividends to the year and rows sum to totals', async () => {
    const acct = await send('POST', `${API}/accounts`, {
      name: 'Fake Broker',
      type: 'brokerage',
      currency: 'USD',
      openingBalance: '1000000',
      openingDate: '2024-01-01',
    });
    const mk = (symbol: string) =>
      send('POST', `${API}/instruments`, {
        symbol,
        name: `${symbol} Co`,
        type: 'stock',
        currency: 'USD',
      });
    const a = await mk('DEMOA');
    const b = await mk('DEMOB');
    const ev = (instrumentId: string, type: string, tradeDate: string, extra: object) =>
      send('POST', `${API}/investment-events`, {
        accountId: acct.id,
        instrumentId,
        type,
        tradeDate,
        ...extra,
      });
    await ev(a.id, 'buy', '2025-01-10', { quantity: '10', unitPrice: '10' }); // cost 100.00
    await ev(a.id, 'sell', '2025-06-10', { quantity: '5', unitPrice: '12' }); // proceeds 60.00, gain 10.00
    await ev(a.id, 'dividend', '2025-07-01', { grossAmount: '250' });
    await ev(b.id, 'buy', '2025-01-10', { quantity: '10', unitPrice: '10' });
    await ev(b.id, 'sell', '2025-08-10', { quantity: '10', unitPrice: '9' }); // proceeds 90.00, loss 10.00
    await ev(a.id, 'dividend', '2026-07-01', { grossAmount: '400' });

    const y = await send('GET', `${API}/investments/yearly?year=2025`, undefined, 200);
    expect(y.method).toBe('weighted-average');
    expect(y.rows.map((r: { symbol: string; realized: string }) => [r.symbol, r.realized])).toEqual(
      [
        ['DEMOA', '1000'],
        ['DEMOB', '-1000'],
      ],
    );
    const sum = (f: string) =>
      y.rows.reduce((s: bigint, r: Record<string, string>) => s + BigInt(r[f]!), 0n).toString();
    for (const f of ['proceeds', 'costBasis', 'fees', 'realized', 'dividends'])
      expect(y.totals[0][f]).toBe(sum(f));
    expect(y.totals[0].dividends).toBe('250');
    const y26 = await send('GET', `${API}/investments/yearly?year=2026`, undefined, 200);
    expect(y26.rows).toHaveLength(1);
    expect(y26.totals[0].dividends).toBe('400');
    expect((await send('GET', `${API}/investments/yearly?year=2019`, undefined, 200)).rows).toEqual(
      [],
    );
  });
});
