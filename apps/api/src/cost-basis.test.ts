import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { client, createTestEnv, type TestEnv } from './test/helpers.js';

// #115: selectable cost-basis methods. Fake users and tickers only.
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
    email: 'basis@example.com',
    password: 'correct horse battery',
    displayName: 'B',
    baseCurrency: 'USD',
    timezone: 'UTC',
  });
});
afterAll(async () => env.close());

describe('cost-basis methods (#115)', () => {
  it('defaults to average, compares before switching, recomputes, and honors lot picks', async () => {
    const acct = await send('POST', `${API}/accounts`, {
      name: 'Fake Broker',
      type: 'brokerage',
      currency: 'USD',
      openingBalance: '1000000',
      openingDate: '2024-01-01',
    });
    const inst = await send('POST', `${API}/instruments`, {
      symbol: 'DEMOA',
      name: 'DEMOA Co',
      type: 'stock',
      currency: 'USD',
    });
    const ev = (type: string, tradeDate: string, extra: object) =>
      send('POST', `${API}/investment-events`, {
        accountId: acct.id,
        instrumentId: inst.id,
        type,
        tradeDate,
        ...extra,
      });
    await ev('buy', '2025-01-10', { quantity: '10', unitPrice: '10' }); // 100.00
    await ev('buy', '2025-02-10', { quantity: '10', unitPrice: '20' }); // 200.00
    const sell = await ev('sell', '2025-03-10', { quantity: '10', unitPrice: '30' }); // 300.00

    const pos = () => send('GET', `${API}/positions?asOf=2025-12-31`, undefined, 200);
    let p = await pos();
    expect(p.costBasisMethod).toBe('average');
    expect(p.positions[0].realizedPnl).toBe('15000'); // 300 - 150

    const cmp = await send(
      'POST',
      `${API}/investments/cost-basis/compare`,
      { defaultMethod: 'fifo' },
      200,
    );
    expect(cmp.currencies[0]).toMatchObject({ beforeRealized: '15000', afterRealized: '20000' });

    await send('PUT', `${API}/investments/cost-basis`, { defaultMethod: 'fifo' }, 200);
    p = await pos();
    expect(p.positions[0]).toMatchObject({
      realizedPnl: '20000',
      costBasis: '20000',
      costBasisMethod: 'fifo',
    });
    const y = await send('GET', `${API}/investments/yearly?year=2025`, undefined, 200);
    expect(y.method).toBe('fifo');

    await send('PUT', `${API}/investments/cost-basis`, { defaultMethod: 'specific' }, 200);
    p = await pos();
    expect(p.positions[0]).toMatchObject({ realizedPnl: '20000', fifoFallbacks: 1 });
    const lots = await send(
      'GET',
      `${API}/investments/lots?accountId=${acct.id}&instrumentId=${inst.id}`,
      undefined,
      200,
    );
    expect(lots.lots.map((l: { index: number }) => l.index)).toEqual([1]);

    // Pick the second lot for the sell; an event's own amounts stay untouched.
    const bad = await c.req('PUT', `${API}/investments/lot-allocations`, {
      eventId: sell.id,
      allocations: [{ lot: 5, quantity: '10' }],
    });
    expect(bad.statusCode).toBe(422);
    await send(
      'PUT',
      `${API}/investments/lot-allocations`,
      { eventId: sell.id, allocations: [{ lot: 1, quantity: '10' }] },
      200,
    );
    p = await pos();
    expect(p.positions[0]).toMatchObject({ realizedPnl: '10000', fifoFallbacks: 0 });
    const e = await send('GET', `${API}/investment-events/${sell.id}`, undefined, 200);
    expect(e.grossAmount).toBe('30000');
    await send(
      'PUT',
      `${API}/investments/cost-basis`,
      {
        defaultMethod: 'average',
        accountOverrides: { '00000000-0000-4000-8000-000000000000': 'fifo' },
      },
      422,
    );
  });

  it('previews a split without writing and flags cached prices (#121)', async () => {
    const acct = await send('POST', `${API}/accounts`, {
      name: 'Fake Broker 2',
      type: 'brokerage',
      currency: 'USD',
      openingBalance: '1000000',
      openingDate: '2024-01-01',
    });
    const inst = await send('POST', `${API}/instruments`, {
      symbol: 'DEMOB',
      name: 'DEMOB Co',
      type: 'stock',
      currency: 'USD',
    });
    await send('POST', `${API}/investment-events`, {
      accountId: acct.id,
      instrumentId: inst.id,
      type: 'buy',
      tradeDate: '2025-01-10',
      quantity: '10',
      unitPrice: '10',
    });
    await send(
      'PUT',
      `${API}/prices`,
      { instrumentId: inst.id, date: '2025-02-01', close: '11' },
      200,
    );
    const pv = await send(
      'POST',
      `${API}/investments/split-preview`,
      { accountId: acct.id, instrumentId: inst.id, tradeDate: '2025-03-01', splitRatio: '2' },
      200,
    );
    expect(pv.before).toMatchObject({ quantity: '10.0000000000', costBasis: '10000' });
    expect(pv.after).toMatchObject({ quantity: '20.0000000000', costBasis: '10000' });
    expect(pv.pricesBefore).toBe(1);
    const evs = await send(
      'GET',
      `${API}/investment-events?instrumentId=${inst.id}`,
      undefined,
      200,
    );
    expect(evs).toHaveLength(1);
  });
});
