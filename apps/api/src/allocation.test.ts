import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { client, createTestEnv, type TestEnv } from './test/helpers.js';

let env: TestEnv;
let c: ReturnType<typeof client>;
const API = '/api/v1';

beforeAll(async () => {
  env = await createTestEnv();
  c = client(env.app);
  expect(
    (
      await c.req('POST', `${API}/auth/setup`, {
        email: 'alloc@example.com',
        password: 'correct horse battery',
        displayName: 'A',
        baseCurrency: 'USD',
        timezone: 'Asia/Jerusalem',
      })
    ).statusCode,
  ).toBe(201);
});
afterAll(async () => env.close());

const send = async (
  method: string,
  url: string,
  body?: unknown,
  status = method === 'POST' ? 201 : 200,
) => {
  const r = await c.req(method, url, body);
  expect(r.statusCode, r.body).toBe(status);
  return r.statusCode === 204 ? null : r.json();
};
const get = async (url: string) =>
  (await c.req('GET', `${API}${url}`, undefined, { csrf: false })).json();

describe('investment allocation', () => {
  it('allocates a fake multi-currency portfolio by type and currency in base currency', async () => {
    // Fake accounts and instruments only; every symbol below is invented.
    const usd = await send('POST', `${API}/accounts`, {
      name: 'Fake Broker USD',
      type: 'brokerage',
      currency: 'USD',
      openingBalance: '100000000',
      openingDate: '2026-01-01',
    });
    const eur = await send('POST', `${API}/accounts`, {
      name: 'Fake Broker EUR',
      type: 'brokerage',
      currency: 'EUR',
      openingBalance: '100000000',
      openingDate: '2026-01-01',
    });
    const old = await send('POST', `${API}/accounts`, {
      name: 'Fake Broker Old',
      type: 'brokerage',
      currency: 'USD',
      openingBalance: '1000000',
      openingDate: '2026-01-01',
    });
    const stk = await send('POST', `${API}/instruments`, {
      symbol: 'FAKESTK',
      name: 'Fake Stock Co',
      type: 'stock',
      currency: 'USD',
    });
    const fnd = await send('POST', `${API}/instruments`, {
      symbol: 'FAKEFND',
      name: 'Fake Euro Fund',
      type: 'fund',
      currency: 'EUR',
    });
    const nopx = await send('POST', `${API}/instruments`, {
      symbol: 'FAKENOPX',
      name: 'Fake Unpriced Co',
      type: 'stock',
      currency: 'USD',
    });
    await send(
      'PUT',
      `${API}/fx/rates`,
      { currency: 'EUR', date: '2026-06-01', perUsd: '0.5' },
      200,
    ); // 1 USD = 0.5 EUR

    // 10 FAKESTK @ $10 in the USD account; price $12 -> mv $120.00
    await send('POST', `${API}/investment-events`, {
      accountId: usd.id,
      instrumentId: stk.id,
      type: 'buy',
      tradeDate: '2026-06-01',
      quantity: '10',
      unitPrice: '10',
    });
    // zero position: buy 2 then sell 2
    await send('POST', `${API}/investment-events`, {
      accountId: usd.id,
      instrumentId: stk.id,
      type: 'buy',
      tradeDate: '2026-06-02',
      quantity: '2',
      unitPrice: '10',
    });
    await send('POST', `${API}/investment-events`, {
      accountId: usd.id,
      instrumentId: stk.id,
      type: 'sell',
      tradeDate: '2026-06-03',
      quantity: '2',
      unitPrice: '10',
    });
    // 5 FAKEFND @ EUR 20 in the EUR account; price EUR 22 -> mv EUR 110.00 = $220.00
    await send('POST', `${API}/investment-events`, {
      accountId: eur.id,
      instrumentId: fnd.id,
      type: 'buy',
      tradeDate: '2026-06-01',
      quantity: '5',
      unitPrice: '20',
    });
    // unpriced position
    await send('POST', `${API}/investment-events`, {
      accountId: usd.id,
      instrumentId: nopx.id,
      type: 'buy',
      tradeDate: '2026-06-01',
      quantity: '3',
      unitPrice: '7',
    });
    // position in an account that gets archived
    await send('POST', `${API}/investment-events`, {
      accountId: old.id,
      instrumentId: stk.id,
      type: 'buy',
      tradeDate: '2026-06-01',
      quantity: '1',
      unitPrice: '10',
    });
    await send(
      'PUT',
      `${API}/prices`,
      { instrumentId: stk.id, date: '2026-06-02', close: '12' },
      200,
    );
    await send(
      'PUT',
      `${API}/prices`,
      { instrumentId: fnd.id, date: '2026-06-02', close: '22' },
      200,
    );
    await send('PATCH', `${API}/accounts/${old.id}`, { isArchived: true });

    const a = (await get('/investments/allocation?asOf=2026-06-10')) as {
      baseCurrency: string;
      missingRates: string[];
      unpricedPositions: number;
      archivedPositions: number;
      total: string;
      byType: { type: string; value: string; pct: string | null }[];
      byCurrency: { currency: string; value: string; pct: string | null }[];
    };
    expect(a.baseCurrency).toBe('USD');
    expect(a.missingRates).toEqual([]);
    expect(a.unpricedPositions).toBe(1);
    expect(a.archivedPositions).toBe(1);
    // stock: 10 x $12 = $120.00; fund: 5 x EUR 22 = EUR 110.00 = $220.00
    expect(a.total).toBe('34000');
    expect(a.byType).toEqual([
      { type: 'fund', value: '22000', pct: '64.7' },
      { type: 'stock', value: '12000', pct: '35.2' },
    ]);
    expect(a.byCurrency).toEqual([
      { currency: 'EUR', value: '22000', pct: '64.7' },
      { currency: 'USD', value: '12000', pct: '35.2' },
    ]);
  });

  it('surfaces a missing rate instead of guessing, and an empty portfolio is empty', async () => {
    const gbp = await send('POST', `${API}/accounts`, {
      name: 'Fake Broker GBP',
      type: 'brokerage',
      currency: 'GBP',
      openingBalance: '1000000',
      openingDate: '2026-01-01',
    });
    const g = await send('POST', `${API}/instruments`, {
      symbol: 'FAKEGBP',
      name: 'Fake Pound Co',
      type: 'stock',
      currency: 'GBP',
    });
    await send('POST', `${API}/investment-events`, {
      accountId: gbp.id,
      instrumentId: g.id,
      type: 'buy',
      tradeDate: '2026-06-01',
      quantity: '4',
      unitPrice: '10',
    });
    await send(
      'PUT',
      `${API}/prices`,
      { instrumentId: g.id, date: '2026-06-02', close: '11' },
      200,
    );
    // no GBP rate on 2026-06-10: the position drops out of totals, rate is listed
    const a = await get('/investments/allocation?asOf=2026-06-10');
    expect(a.missingRates).toContain('GBP');
    expect(a.total).toBe('34000'); // unchanged: the GBP position is excluded, never guessed

    const empty = await get(
      '/investments/allocation?asOf=2026-01-01&accountId=00000000-0000-0000-0000-000000000000',
    );
    // an unknown account id is not an error; there is simply nothing allocated before any event
    const before = await get('/investments/allocation?asOf=2025-12-31');
    expect(before.total).toBe('0');
    expect(before.byType).toEqual([]);
    expect(before.byCurrency).toEqual([]);
    expect(empty.total).toBe('0');
  });
});
