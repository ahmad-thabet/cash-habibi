import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { exportJson, restoreJson } from './services/export.js';
import { providers } from './services/prices.js';
import { client, createTestEnv, type TestEnv } from './test/helpers.js';

let env: TestEnv;
let c: ReturnType<typeof client>;
let acc: { id: string };
let acc2: { id: string };
let inst: { id: string };
const API = '/api/v1';

beforeAll(async () => {
  env = await createTestEnv();
  c = client(env.app);
  expect(
    (
      await c.req('POST', `${API}/auth/setup`, {
        email: 'm5@example.com',
        password: 'correct horse battery',
        displayName: 'M',
        baseCurrency: 'USD',
        timezone: 'Asia/Amman',
      })
    ).statusCode,
  ).toBe(201);
  acc = await send('POST', `${API}/accounts`, {
    name: 'Broker A',
    type: 'brokerage',
    currency: 'USD',
    openingBalance: '1000000',
    openingDate: '2025-12-01',
  });
  acc2 = await send('POST', `${API}/accounts`, {
    name: 'Broker B',
    type: 'brokerage',
    currency: 'USD',
    openingBalance: '0',
    openingDate: '2025-12-01',
  });
  inst = await send('POST', `${API}/instruments`, {
    symbol: 'DEMOA',
    name: 'Demo Alpha Corp',
    type: 'stock',
    currency: 'USD',
    exchange: 'NASDAQ',
  });
});
afterAll(async () => env.close());

async function send(
  method: string,
  url: string,
  body?: unknown,
  status = method === 'POST' ? 201 : 200,
) {
  const r = await c.req(method, url, body);
  expect(r.statusCode, r.body).toBe(status);
  return r.statusCode === 204 ? null : r.json();
}
const get = async (url: string) =>
  (await c.req('GET', `${API}${url}`, undefined, { csrf: false })).json();
const ev = (over: Record<string, unknown>) => ({
  accountId: acc.id,
  instrumentId: inst.id,
  ...over,
});
const balance = async (id: string) => (await get(`/accounts/${id}/balance`)).balance as string; // cash balance
const eventId: Record<string, string> = {};

describe('instruments', () => {
  it('rejects a duplicate symbol and exchange, and an unknown currency', async () => {
    expect(
      (
        await c.req('POST', `${API}/instruments`, {
          symbol: 'DEMOA',
          name: 'x',
          type: 'stock',
          currency: 'USD',
          exchange: 'NASDAQ',
        })
      ).statusCode,
    ).toBe(409);
    expect(
      (
        await c.req('POST', `${API}/instruments`, {
          symbol: 'ZZ',
          name: 'x',
          type: 'stock',
          currency: 'QQQ',
        })
      ).statusCode,
    ).toBe(422);
  });
});

describe('buy, sell, split, dividend', () => {
  it('creates events with cash legs that reconcile with the account balance', async () => {
    eventId.b1 = (
      await send(
        'POST',
        `${API}/investment-events`,
        ev({
          type: 'buy',
          tradeDate: '2026-01-01',
          quantity: '10',
          grossAmount: '100000',
          feeAmount: '500',
        }),
      )
    ).id;
    eventId.b2 = (
      await send(
        'POST',
        `${API}/investment-events`,
        ev({
          type: 'buy',
          tradeDate: '2026-02-01',
          quantity: '10',
          unitPrice: '120',
          feeAmount: '0',
        }),
      )
    ).id; // 10 x 120.00 derived
    eventId.s = (
      await send(
        'POST',
        `${API}/investment-events`,
        ev({
          type: 'sell',
          tradeDate: '2026-03-01',
          quantity: '5',
          grossAmount: '70000',
          feeAmount: '300',
        }),
      )
    ).id;
    await send(
      'POST',
      `${API}/investment-events`,
      ev({ type: 'split', tradeDate: '2026-04-01', splitRatio: '2' }),
    );
    eventId.d = (
      await send(
        'POST',
        `${API}/investment-events`,
        ev({ type: 'dividend', tradeDate: '2026-05-01', grossAmount: '3000', feeAmount: '450' }),
      )
    ).id;
    // 1,000,000 - 100,500 - 120,000 + 69,700 + 2,550
    expect(await balance(acc.id)).toBe('851750');
    const legs = (await get(`/transactions?accountId=${acc.id}&kind=investment`)).items as {
      amount: string;
    }[];
    expect(legs.map((l) => l.amount).sort()).toEqual(
      ['-100500', '-120000', '2550', '69700'].sort(),
    );
  });

  it('positions and P/L match the hand-computed values', async () => {
    await send('PUT', `${API}/prices`, { instrumentId: inst.id, date: '2026-11-01', close: '90' });
    const { positions } = await get(`/positions?accountId=${acc.id}`);
    expect(positions).toHaveLength(1);
    const p = positions[0];
    expect(p).toMatchObject({
      quantity: '30.0000000000',
      costBasis: '165375',
      realizedPnl: '14575',
      dividends: '2550',
      marketValue: '270000',
      unrealizedPnl: '104625',
      price: '90.0000000000',
    });
    const perf = (await get(`/investments/performance?accountId=${acc.id}`)).byCurrency[0];
    expect(perf).toMatchObject({
      currency: 'USD',
      costBasis: '165375',
      marketValue: '270000',
      unrealizedPnl: '104625',
      realizedPnl: '14575',
      dividends: '2550',
    });
  });

  it('asOf replays history at a past date', async () => {
    const { positions } = await get(`/positions?accountId=${acc.id}&asOf=2026-03-15`);
    expect(positions[0]).toMatchObject({
      quantity: '15.0000000000',
      costBasis: '165375',
      dividends: '0',
      marketValue: null,
    });
  });

  it('refuses to oversell, and refuses edits that would break the history', async () => {
    expect(
      (
        await c.req(
          'POST',
          `${API}/investment-events`,
          ev({ type: 'sell', tradeDate: '2026-06-01', quantity: '31', grossAmount: '1000' }),
        )
      ).statusCode,
    ).toBe(409);
    expect(
      (
        await c.req('PATCH', `${API}/investment-events/${eventId.s}`, {
          quantity: '25',
          grossAmount: '1000',
        })
      ).statusCode,
    ).toBe(409); // only 20 held on 2026-03-01
    expect(await balance(acc.id)).toBe('851750');
  });

  it('cash legs are managed only through the event service', async () => {
    const leg = (await get(`/transactions?accountId=${acc.id}&kind=investment`)).items[0] as {
      id: string;
    };
    expect((await c.req('PATCH', `${API}/transactions/${leg.id}`, { notes: 'x' })).statusCode).toBe(
      409,
    );
    expect((await c.req('DELETE', `${API}/transactions/${leg.id}`)).statusCode).toBe(409);
    expect(
      (
        await c.req('POST', `${API}/transactions`, {
          accountId: acc.id,
          amount: '100',
          postedDate: '2026-06-01',
          kind: 'investment',
        })
      ).statusCode,
    ).toBe(400);
  });

  it('editing an event rewrites its cash leg; deleting removes it', async () => {
    const e = await send('PATCH', `${API}/investment-events/${eventId.d}`, {
      grossAmount: '4000',
      feeAmount: '0',
    });
    expect(e.grossAmount).toBe('4000');
    expect(await balance(acc.id)).toBe(String(851750 - 2550 + 4000));
    await send('DELETE', `${API}/investment-events/${eventId.d}`, undefined, 204);
    expect(await balance(acc.id)).toBe('849200'); // 1,000,000 - 100,500 - 120,000 + 69,700
    expect(await get(`/investment-events?accountId=${acc.id}&type=dividend`)).toHaveLength(0);
  });
});

describe('transfers and other rules', () => {
  it('transfer moves quantity and weighted-average cost basis between accounts, with no cash', async () => {
    const before = await balance(acc.id);
    const t = await send('POST', `${API}/investment-transfers`, {
      fromAccountId: acc.id,
      toAccountId: acc2.id,
      instrumentId: inst.id,
      tradeDate: '2026-06-01',
      quantity: '10',
    });
    expect(t.costBasis).toBe('55125'); // 165375 x 10/30
    const a = (await get(`/positions?accountId=${acc.id}`)).positions[0];
    const b = (await get(`/positions?accountId=${acc2.id}`)).positions[0];
    expect(a).toMatchObject({ quantity: '20.0000000000', costBasis: '110250' });
    expect(b).toMatchObject({ quantity: '10.0000000000', costBasis: '55125' });
    expect(await balance(acc.id)).toBe(before);
    expect(await balance(acc2.id)).toBe('0');
    expect(
      (
        await c.req('POST', `${API}/investment-transfers`, {
          fromAccountId: acc2.id,
          toAccountId: acc.id,
          instrumentId: inst.id,
          tradeDate: '2026-06-02',
          quantity: '11',
        })
      ).statusCode,
    ).toBe(409);
  });

  it('events are only allowed on brokerage or crypto accounts', async () => {
    const chk = await send('POST', `${API}/accounts`, {
      name: 'Checking',
      type: 'checking',
      currency: 'USD',
      openingBalance: '0',
      openingDate: '2025-12-01',
    });
    expect(
      (
        await c.req('POST', `${API}/investment-events`, {
          accountId: chk.id,
          instrumentId: inst.id,
          type: 'buy',
          tradeDate: '2026-06-01',
          quantity: '1',
          grossAmount: '100',
        })
      ).statusCode,
    ).toBe(422);
  });

  it('an instrument in another currency needs an fx rate to derive the cash amount', async () => {
    const eur = await send('POST', `${API}/instruments`, {
      symbol: 'EUN',
      name: 'Euro fund',
      type: 'fund',
      currency: 'EUR',
    });
    const body = {
      accountId: acc.id,
      instrumentId: eur.id,
      type: 'buy',
      tradeDate: '2026-06-01',
      quantity: '10',
      unitPrice: '10',
    };
    expect((await c.req('POST', `${API}/investment-events`, body)).statusCode).toBe(422);
    const ok = await send('POST', `${API}/investment-events`, { ...body, fxRate: '1.1' }); // 100.00 EUR x 1.1 = 110.00 USD
    expect(ok.grossAmount).toBe('11000');
  });

  it('a position without a rate returns null value and lists the missing rate, never a guess', async () => {
    const { positions, missingRates } = await get(`/positions?accountId=${acc.id}`);
    const eurPos = positions.find((p: { symbol: string }) => p.symbol === 'EUN');
    await send('PUT', `${API}/prices`, {
      instrumentId: eurPos.instrumentId,
      date: '2026-06-02',
      close: '11',
    });
    const again = await get(`/positions?accountId=${acc.id}`);
    expect(
      again.positions.find((p: { symbol: string }) => p.symbol === 'EUN').marketValue,
    ).toBeNull();
    expect(again.missingRates.length).toBeGreaterThan(0);
    expect(missingRates).toEqual([]);
  });

  it('instrument with events cannot be deleted; unknown instrument is 404', async () => {
    expect((await c.req('DELETE', `${API}/instruments/${inst.id}`)).statusCode).toBe(409);
    expect(
      (await c.req('GET', `${API}/instruments/0198a7e0-0000-7000-8000-000000000000`)).statusCode,
    ).toBe(404);
  });
});

describe('price refresh', () => {
  it('updates provider-backed instruments from canned responses and survives a failing provider', async () => {
    const y = await send('POST', `${API}/instruments`, {
      symbol: 'DEMOB',
      name: 'Demo Beta Holdings',
      type: 'stock',
      currency: 'USD',
      priceSource: 'yahoo',
    });
    const g = await send('POST', `${API}/instruments`, {
      symbol: 'btc',
      name: 'Bitcoin',
      type: 'crypto',
      currency: 'USD',
      priceSource: 'coingecko',
      sourceSymbol: 'bitcoin',
    });
    const real = providers.fetch;
    providers.fetch = (async (url: string) => {
      if (String(url).includes('yahoo'))
        return new Response(
          JSON.stringify({
            chart: {
              result: [
                {
                  timestamp: [1760000000, 1760086400],
                  indicators: { quote: [{ close: [101.5, null] }] },
                },
              ],
            },
          }),
        );
      return new Response('nope', { status: 500 });
    }) as typeof fetch;
    try {
      const { results } = await send('POST', `${API}/prices/refresh`, {}, 200);
      const by = Object.fromEntries(
        results.map((x: { symbol: string; status: string }) => [x.symbol, x.status]),
      );
      expect(by.DEMOB).toBe('updated');
      expect(by.btc).toBe('failed');
      expect(by.DEMOA).toBe('skipped');
      const rows = await get(`/prices?instrumentId=${y.id}`);
      expect(rows).toHaveLength(1);
      expect(rows[0].close).toBe('101.5000000000');
      expect(await get(`/prices?instrumentId=${g.id}`)).toHaveLength(0);
    } finally {
      providers.fetch = real;
    }
  });
});

describe('backup', () => {
  it('JSON export includes instruments, prices and investment events and round-trips with no diff', async () => {
    const userId = (await env.database.pool.query('select id from users')).rows[0].id;
    const docA = await exportJson(env.database.db, userId);
    expect(docA.tables.instruments!.length).toBeGreaterThan(2);
    expect(docA.tables.prices!.length).toBeGreaterThan(1);
    expect(docA.tables.investment_events!.length).toBeGreaterThan(5);
    const b = await createTestEnv();
    try {
      const cb = client(b.app);
      expect(
        (
          await cb.req('POST', `${API}/auth/setup`, {
            email: 'other5@example.com',
            password: 'correct horse battery',
            displayName: 'O',
            baseCurrency: 'USD',
            timezone: 'Asia/Amman',
          })
        ).statusCode,
      ).toBe(201);
      const userB = (await b.database.pool.query('select id from users')).rows[0].id;
      await restoreJson(b.database.db, userB, JSON.parse(JSON.stringify(docA)));
      expect(await exportJson(b.database.db, userB)).toEqual(docA);
    } finally {
      await b.close();
    }
  });
});
