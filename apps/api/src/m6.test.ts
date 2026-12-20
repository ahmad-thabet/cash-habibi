import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { exportJson, restoreJson } from './services/export.js';
import { runSnapshots } from './services/reports.js';
import { client, createTestEnv, type TestEnv } from './test/helpers.js';

let env: TestEnv;
let c: ReturnType<typeof client>;
let usd: { id: string };
let eur: { id: string };
let eats: { id: string };
let takeout: { id: string };
let salary: { id: string };
const API = '/api/v1';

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
const get = async (url: string) => {
  const r = await c.req('GET', `${API}${url}`, undefined, { csrf: false });
  expect(r.statusCode, r.body).toBe(200);
  return r.json();
};
const tx = (
  accountId: string,
  amount: string,
  postedDate: string,
  extra: Record<string, unknown> = {},
) => send('POST', `${API}/transactions`, { accountId, amount, postedDate, ...extra });

beforeAll(async () => {
  env = await createTestEnv();
  c = client(env.app);
  await send('POST', `${API}/auth/setup`, {
    email: 'm6@example.com',
    password: 'correct horse battery',
    displayName: 'M',
    baseCurrency: 'USD',
    timezone: 'Asia/Amman',
  });
  await send('PUT', `${API}/fx/rates`, { currency: 'EUR', date: '2026-01-01', perUsd: '0.5' }, 200); // 1 USD = 0.5 EUR
  usd = await send('POST', `${API}/accounts`, {
    name: 'Checking',
    type: 'checking',
    currency: 'USD',
    openingBalance: '100000',
    openingDate: '2026-01-01',
  });
  eur = await send('POST', `${API}/accounts`, {
    name: 'Euro',
    type: 'savings',
    currency: 'EUR',
    openingBalance: '20000',
    openingDate: '2026-01-01',
  });
  eats = await send('POST', `${API}/categories`, { name: 'Eats', kind: 'expense' });
  takeout = await send('POST', `${API}/categories`, {
    name: 'Takeout',
    kind: 'expense',
    parentId: eats.id,
  });
  salary = await send('POST', `${API}/categories`, { name: 'Pay', kind: 'income' });
  await tx(usd.id, '50000', '2026-01-15', { categoryId: salary.id });
  await tx(usd.id, '-1000', '2026-01-10', { categoryId: eats.id });
  await tx(usd.id, '-2000', '2026-02-05', { categoryId: takeout.id });
  await tx(usd.id, '500', '2026-02-06', { categoryId: takeout.id }); // a refund
  await tx(usd.id, '-3000', '2026-02-10', {
    splits: [
      { categoryId: eats.id, amount: '-1200' },
      { categoryId: takeout.id, amount: '-1800' },
    ],
  });
  await tx(eur.id, '-400', '2026-02-12', { categoryId: takeout.id }); // 400 EUR minor = 800 USD minor at 0.5
  // a transfer and an uncategorized outflow must behave: transfers are excluded, uncategorized is its own bucket
  await send('POST', `${API}/transfers`, {
    fromAccountId: usd.id,
    toAccountId:
      usd.id === eur.id
        ? usd.id
        : (
            await send('POST', `${API}/accounts`, {
              name: 'Savings',
              type: 'savings',
              currency: 'USD',
              openingBalance: '0',
              openingDate: '2026-01-01',
            })
          ).id,
    postedDate: '2026-02-20',
    outAmount: '7000',
    inAmount: '7000',
  });
  await tx(usd.id, '-300', '2026-02-21');
});
afterAll(async () => env.close());

describe('spending', () => {
  it('rolls children into parents and attributes split lines, refunds and other currencies', async () => {
    const s = await get(
      '/reports/spending?from=2026-01-01&to=2026-02-28&currency=USD&groupBy=category',
    );
    const by = Object.fromEntries(
      s.items.map((i: { name: string; own: string; total: string }) => [i.name, i]),
    );
    // Eats own: 1000 + 1200 split line. Takeout: 2000 - 500 refund + 1800 split line + 800 (400 EUR).
    expect(by.Eats).toMatchObject({ own: '2200', total: '6300' });
    expect(by.Takeout).toMatchObject({ own: '4100', total: '4100' });
    expect(by.Uncategorized).toMatchObject({ total: '300' });
    expect(s.total).toBe('6600');
    expect(s.incomplete).toBe(false);
  });
  it('totals match a raw query, and months, payees and tags group consistently', async () => {
    const raw = await env.database.pool.query(
      `select coalesce(-sum(amount),0)::text t from transactions where currency='USD' and kind='standard' and deleted_at is null and amount < 0 and posted_date between '2026-01-01' and '2026-02-28'`,
    );
    // USD outflows: 1000 + 2000 + 3000 + 300 (transfers are kind 'transfer' and excluded)
    expect(raw.rows[0].t).toBe('6300');
    const m = await get(
      '/reports/spending?from=2026-01-01&to=2026-02-28&currency=USD&groupBy=month',
    );
    expect(
      Object.fromEntries(m.items.map((i: { key: string; total: string }) => [i.key, i.total])),
    ).toEqual({ '2026-01': '1000', '2026-02': '5600' });
    expect((await get('/reports/spending?from=2026-01-01&to=2026-02-28&groupBy=tag')).total).toBe(
      '6600',
    ); // defaults to the base currency
    expect(
      (await get('/reports/spending?from=2026-01-01&to=2026-02-28&groupBy=payee')).items[0].name,
    ).toBe('No payee');
  });
  it('converts into another display currency at each transaction date', async () => {
    const s = await get(
      '/reports/spending?from=2026-01-01&to=2026-02-28&currency=EUR&groupBy=month',
    );
    expect(s.total).toBe('3300'); // 6600 USD x 0.5, each transaction rounded once: 500+1000-250+600+900+150, plus the 400 EUR as is
    expect(s.incomplete).toBe(false);
    expect(s.earlierRates).toEqual([{ currency: 'EUR', date: '2026-01-01', manual: true }]);
    const exact = await get('/reports/spending?from=2026-02-05&to=2026-02-05&currency=USD');
    expect(exact.total).toBe('2000');
    expect(exact.earlierRates).toEqual([]);
  });
});

describe('cashflow', () => {
  it('excludes transfers and converts per transaction date', async () => {
    const f = await get('/reports/cashflow?from=2026-01-01&to=2026-02-28&currency=USD');
    expect(f.months).toEqual([
      { month: '2026-01', income: '50000', expense: '1000', net: '49000' },
      { month: '2026-02', income: '500', expense: '6100', net: '-5600' }, // 2000 + 3000 + 800 + 300
    ]);
    expect(f.totals).toEqual({ income: '50500', expense: '7100', net: '43400' });
  });
});

describe('income and savings (#103)', () => {
  it('computes savings rate per period (refunds reduce expenses, not income), rolls up quarters and returns null without income', async () => {
    const m = await get('/reports/income-savings?from=2026-01-01&to=2026-02-28&currency=USD');
    expect(
      m.periods.map((p: { period: string; savingsRate: number | null }) => [
        p.period,
        p.savingsRate,
      ]),
    ).toEqual([
      ['2026-01', 98],
      ['2026-02', null],
    ]);
    const q = await get(
      '/reports/income-savings?from=2026-01-01&to=2026-02-28&currency=USD&period=quarter&dividends=false',
    );
    expect(q.periods).toHaveLength(1);
    expect(q.periods[0].period).toBe('2026-Q1');
    expect(q.totals.savingsRate).toBe(86.8);
    const none = await get('/reports/income-savings?from=2019-01-01&to=2019-02-28&currency=USD');
    expect(none.totals.savingsRate).toBeNull();
    expect(none.periods).toEqual([]);
  });
});

describe('budgets', () => {
  it('spend is correct across months and currencies; rollover carries unspent money', async () => {
    const b = await send('POST', `${API}/budgets`, {
      categoryId: eats.id,
      currency: 'USD',
      amount: '5000',
      startsOn: '2026-01-15',
      rollover: true,
    });
    expect(b.startsOn).toBe('2026-01-01');
    const rep = await get('/reports/budgets?from=2026-01-01&to=2026-02-28');
    expect(rep.budgets).toHaveLength(1);
    expect(rep.budgets[0].months).toEqual([
      {
        month: '2026-01-01',
        amount: '5000',
        carryIn: '0',
        available: '5000',
        spent: '1000',
        remaining: '4000',
      },
      {
        month: '2026-02-01',
        amount: '5000',
        carryIn: '4000',
        available: '9000',
        spent: '5300',
        remaining: '3700',
      }, // Eats 1200 + Takeout 2000-500+1800+800
    ]);
    // a window starting later still carries from the budget's first month
    const feb = await get('/reports/budgets?from=2026-02-01&to=2026-02-28');
    expect(feb.budgets[0].months).toHaveLength(1);
    expect(feb.budgets[0].months[0].carryIn).toBe('4000');
  });
  it('validates category kind and amount, supports patch and delete', async () => {
    expect(
      (
        await c.req('POST', `${API}/budgets`, {
          categoryId: salary.id,
          currency: 'USD',
          amount: '100',
          startsOn: '2026-01-01',
        })
      ).statusCode,
    ).toBe(422);
    expect(
      (
        await c.req('POST', `${API}/budgets`, {
          categoryId: eats.id,
          currency: 'USD',
          amount: '0',
          startsOn: '2026-01-01',
        })
      ).statusCode,
    ).toBe(400);
    const b = (await get('/budgets'))[0];
    expect((await send('PATCH', `${API}/budgets/${b.id}`, { rollover: false })).rollover).toBe(
      false,
    );
    expect(
      (await get('/reports/budgets?from=2026-02-01&to=2026-02-28')).budgets[0].months[0].carryIn,
    ).toBe('0');
    await send('DELETE', `${API}/budgets/${b.id}`, undefined, 204);
    expect(await get('/budgets')).toEqual([]);
  });
});

describe('net worth, snapshots and balances', () => {
  it('net worth converts each account at the valuation date', async () => {
    const nw = await get('/reports/net-worth?from=2026-03-01&to=2026-03-01&currency=USD');
    // Checking 100000+50000-1000-2000+500-3000-7000-300 = 137200; Savings 7000; Euro 19600 EUR = 39200 USD
    expect(nw.points).toEqual([
      expect.objectContaining({
        asOf: '2026-03-01',
        netWorth: '183400',
        assets: '183400',
        liabilities: '0',
      }),
    ]);
    const b = await get('/reports/balances-by-currency?to=2026-03-01&currency=USD');
    expect(b.converted).toBe('183400');
    expect(b.balances).toEqual([
      { currency: 'EUR', balance: '19600' },
      { currency: 'USD', balance: '144200' },
    ]);
  });
  it('deleting all snapshots and re-running the job reproduces identical values', async () => {
    const userId = (await env.database.pool.query('select id from users')).rows[0].id;
    const strip = (
      rows: { asOf: string; netWorth: string; assets: string; breakdown: unknown }[],
    ) =>
      rows.map((r) => ({
        asOf: r.asOf,
        netWorth: r.netWorth,
        assets: r.assets,
        breakdown: r.breakdown,
      }));
    const first = await runSnapshots(env.database.db, { today: '2026-03-01', backfillDays: 100 });
    expect(first.written).toBe(60); // 2026-01-01 .. 2026-03-01
    const a = strip(await get('/reports/snapshots?from=2026-01-01&to=2026-03-01'));
    expect(a).toHaveLength(60);
    expect(a.at(-1)!.netWorth).toBe('183400');
    await env.database.pool.query('delete from net_worth_snapshots where user_id = $1', [userId]);
    await runSnapshots(env.database.db, { today: '2026-03-01', backfillDays: 100 });
    expect(strip(await get('/reports/snapshots?from=2026-01-01&to=2026-03-01'))).toEqual(a);
    // running again is idempotent, and the explicit rebuild endpoint agrees
    await send(
      'POST',
      `${API}/reports/snapshots/rebuild`,
      { from: '2026-01-01', to: '2026-03-01' },
      200,
    );
    expect(strip(await get('/reports/snapshots?from=2026-01-01&to=2026-03-01'))).toEqual(a);
  });
  it('a missing rate gives a null net worth and names the currency, never a guess', async () => {
    await send('POST', `${API}/accounts`, {
      name: 'Pounds',
      type: 'cash',
      currency: 'GBP',
      openingBalance: '1000',
      openingDate: '2026-01-01',
    });
    const nw = await get('/reports/net-worth?from=2026-03-01&to=2026-03-01&currency=USD');
    expect(nw.points[0].netWorth).toBeNull();
    expect(nw.points[0].missingRates).toContain('GBP');
  });
});

describe('reconciliation', () => {
  it('difference is asserted minus computed, zero on an exact case', async () => {
    const ok = await send('POST', `${API}/accounts/${usd.id}/assertions`, {
      asOf: '2026-03-01',
      balance: '137200',
    });
    expect(ok.difference).toBe('0');
    const off = await send('POST', `${API}/accounts/${usd.id}/assertions`, {
      asOf: '2026-02-01',
      balance: '144000',
    });
    expect(off).toMatchObject({ computed: '149000', difference: '-5000' }); // 100000 + 50000 - 1000
    const list = await get(`/accounts/${usd.id}/assertions`);
    expect(list.map((a: { asOf: string }) => a.asOf)).toEqual(['2026-03-01', '2026-02-01']);
    const over = await get('/reconciliation');
    expect(over.find((a: { name: string }) => a.name === 'Checking').latest.difference).toBe('0');
    // asserting the same date again updates it
    expect(
      (
        await send('POST', `${API}/accounts/${usd.id}/assertions`, {
          asOf: '2026-02-01',
          balance: '149000',
        })
      ).difference,
    ).toBe('0');
    await send('DELETE', `${API}/accounts/${usd.id}/assertions/${off.id}`, undefined, 204);
    expect(await get(`/accounts/${usd.id}/assertions`)).toHaveLength(1);
  });
});

describe('backup', () => {
  it('JSON export includes budgets and balance assertions and round-trips with no diff', async () => {
    await send('POST', `${API}/budgets`, {
      categoryId: eats.id,
      currency: 'USD',
      amount: '5000',
      startsOn: '2026-01-01',
    });
    const userId = (await env.database.pool.query('select id from users')).rows[0].id;
    const docA = await exportJson(env.database.db, userId);
    expect(docA.tables.budgets).toHaveLength(1);
    expect(docA.tables.balance_assertions!.length).toBeGreaterThan(0);
    const b = await createTestEnv();
    try {
      const cb = client(b.app);
      await cb.req('POST', `${API}/auth/setup`, {
        email: 'other6@example.com',
        password: 'correct horse battery',
        displayName: 'O',
        baseCurrency: 'USD',
        timezone: 'Asia/Amman',
      });
      const userB = (await b.database.pool.query('select id from users')).rows[0].id;
      await restoreJson(b.database.db, userB, JSON.parse(JSON.stringify(docA)));
      expect(await exportJson(b.database.db, userB)).toEqual(docA);
      await restoreJson(b.database.db, userB, JSON.parse(JSON.stringify(docA))); // wiping and restoring again is stable
      expect(await exportJson(b.database.db, userB)).toEqual(docA);
    } finally {
      await b.close();
    }
  });
});
