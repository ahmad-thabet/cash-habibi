import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { client, createTestEnv, type TestEnv } from './test/helpers.js';

// #83: unrealizedPct used to come back in basis points ("2000.0" for a 20% gain) while the
// Investments page renders it with a % sign. The API now returns percent with one decimal.

let env: TestEnv;
let c: ReturnType<typeof client>;
const API = '/api/v1';

beforeAll(async () => {
  env = await createTestEnv();
  c = client(env.app);
  expect(
    (
      await c.req('POST', `${API}/auth/setup`, {
        email: 'pct@example.com',
        password: 'correct horse battery',
        displayName: 'P',
        baseCurrency: 'USD',
        timezone: 'Asia/Jerusalem',
      })
    ).statusCode,
  ).toBe(201);
});
afterAll(async () => env.close());

const send = async (method: string, url: string, body?: unknown, status = 201) => {
  const r = await c.req(method, url, body);
  expect(r.statusCode, r.body).toBe(status);
  return r.json();
};

describe('unrealized P/L percent (#83)', () => {
  it('returns percent with one decimal for a known gain and loss', async () => {
    const acct = await send('POST', `${API}/accounts`, {
      name: 'Fake Broker',
      type: 'brokerage',
      currency: 'USD',
      openingBalance: '1000000',
      openingDate: '2026-01-01',
    });
    const up = await send('POST', `${API}/instruments`, {
      symbol: 'FAKEUP',
      name: 'Fake Gainer Co',
      type: 'stock',
      currency: 'USD',
    });
    const dn = await send('POST', `${API}/instruments`, {
      symbol: 'FAKEDN',
      name: 'Fake Loser Co',
      type: 'stock',
      currency: 'USD',
    });
    // 10 @ $10 (cost $100.00); price $12 -> +20%
    await send('POST', `${API}/investment-events`, {
      accountId: acct.id,
      instrumentId: up.id,
      type: 'buy',
      tradeDate: '2026-06-01',
      quantity: '10',
      unitPrice: '10',
    });
    // 10 @ $10 (cost $100.00); price $8 -> -20%
    await send('POST', `${API}/investment-events`, {
      accountId: acct.id,
      instrumentId: dn.id,
      type: 'buy',
      tradeDate: '2026-06-01',
      quantity: '10',
      unitPrice: '10',
    });
    await send('PUT', `${API}/prices`, { instrumentId: up.id, date: '2026-06-02', close: '12' }, 200);
    await send('PUT', `${API}/prices`, { instrumentId: dn.id, date: '2026-06-02', close: '8' }, 200);

    const body = (
      await c.req('GET', `${API}/positions?asOf=2026-06-10`, undefined, {
        csrf: false,
      })
    ).json() as { positions: { instrumentId: string; unrealizedPct: string | null }[] };
    const positions = body.positions;
    expect(positions.find((p) => p.instrumentId === up.id)?.unrealizedPct).toBe('20.0');
    expect(positions.find((p) => p.instrumentId === dn.id)?.unrealizedPct).toBe('-20.0');
  });
});
