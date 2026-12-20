import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hooks } from './services/transfers.js';
import { client, createTestEnv, type TestEnv } from './test/helpers.js';

let env: TestEnv;
let c: ReturnType<typeof client>;
beforeAll(async () => {
  env = await createTestEnv();
  c = client(env.app);
  const s = await c.req('POST', '/api/v1/auth/setup', {
    email: 'a@example.com',
    password: 'correct horse battery',
    displayName: 'A',
    baseCurrency: 'JOD',
    timezone: 'Asia/Amman',
  });
  expect(s.statusCode).toBeLessThan(300);
  await c.req('PUT', '/api/v1/fx/rates', {
    currency: 'ILS',
    date: '2026-01-01',
    perUsd: '3.6000000000',
  });
});
afterAll(async () => env.close());

const post = async (url: string, body: unknown, status = 201) => {
  const r = await c.req('POST', url, body);
  expect(r.statusCode, r.body).toBe(status);
  return r.json();
};
const mkAcc = (name: string, currency: string, extra: Record<string, unknown> = {}) =>
  post('/api/v1/accounts', {
    name,
    type: 'checking',
    currency,
    openingBalance: '0',
    openingDate: '2026-01-01',
    ...extra,
  });
const bal = async (id: string, q = '') =>
  (await c.req('GET', `/api/v1/accounts/${id}/balance${q}`, undefined, { csrf: false })).json()
    .balance as string;

let jod: { id: string }, usd: { id: string }, ils: { id: string };

describe('accounts and transfers e2e', () => {
  it('creates JOD/USD/ILS accounts with opening balances', async () => {
    jod = await mkAcc('JOD main', 'JOD', { openingBalance: '1000000' }); // 1000.000
    usd = await mkAcc('USD', 'USD', { openingBalance: '100000' }); // 1000.00
    ils = await mkAcc('ILS', 'ILS');
    expect(await bal(jod.id)).toBe('1000000');
  });

  it('cross-currency transfer with fee: balances match', async () => {
    // 100.000 JOD -> USD at 1.41 = 141.00 USD, fee 1.500 JOD on top
    const t = await post('/api/v1/transfers', {
      fromAccountId: jod.id,
      toAccountId: usd.id,
      postedDate: '2026-02-01',
      outAmount: '100000',
      inAmount: '14100',
      fxRate: '1.41',
      feeAmount: '1500',
    });
    expect(t.legs).toHaveLength(3);
    expect(await bal(jod.id)).toBe(String(1000000 - 100000 - 1500));
    expect(await bal(usd.id)).toBe('114100');
    // wrong received amount is rejected
    await post(
      '/api/v1/transfers',
      {
        fromAccountId: jod.id,
        toAccountId: usd.id,
        postedDate: '2026-02-01',
        outAmount: '100000',
        inAmount: '15000',
        fxRate: '1.41',
      },
      422,
    );
    // ILS leg
    await post('/api/v1/transfers', {
      fromAccountId: usd.id,
      toAccountId: ils.id,
      postedDate: '2026-02-02',
      outAmount: '10000',
      inAmount: '36000',
      fxRate: '3.6',
    });
    expect(await bal(ils.id)).toBe('36000');
    expect(await bal(usd.id)).toBe('104100');
  });

  it('updates both USD/KWD balances on edits and restores them on deletion', async () => {
    const from = await mkAcc('Transfer USD', 'USD', { openingBalance: '50000' });
    const to = await mkAcc('Transfer KWD', 'KWD', { openingBalance: '20000' });
    const date = '2026-02-01';
    const rate = await c.req('PUT', '/api/v1/fx/rates', {
      currency: 'KWD',
      date,
      perUsd: '0.3065',
    });
    expect(rate.statusCode, rate.body).toBe(200);
    const tr = await post('/api/v1/transfers', {
      fromAccountId: from.id,
      toAccountId: to.id,
      postedDate: date,
      outAmount: '10000',
      inAmount: '30650',
      fxRate: '0.3065',
    });
    const balances = () =>
      Promise.all([bal(from.id, `?asOf=${date}`), bal(to.id, `?asOf=${date}`)]);
    expect(await balances()).toEqual(['40000', '50650']);
    const mismatch = await c.req('PATCH', `/api/v1/transfers/${tr.id}`, { inAmount: '30640' });
    expect(mismatch.statusCode).toBe(422);
    expect(await balances()).toEqual(['40000', '50650']);
    const edit = await c.req('PATCH', `/api/v1/transfers/${tr.id}`, {
      inAmount: '30640',
      fxRate: '0.3064',
    });
    expect(edit.statusCode, edit.body).toBe(200);
    expect(edit.json().fxRate).toBe('0.3064000000');
    expect(await balances()).toEqual(['40000', '50640']);
    expect((await c.req('DELETE', `/api/v1/transfers/${tr.id}`)).statusCode).toBe(204);
    expect(await balances()).toEqual(['50000', '20000']);
  });

  it('same account and same-currency mismatches are rejected', async () => {
    await post(
      '/api/v1/transfers',
      {
        fromAccountId: jod.id,
        toAccountId: jod.id,
        postedDate: '2026-02-01',
        outAmount: '1',
        inAmount: '1',
      },
      422,
    );
    const jod2 = await mkAcc('JOD two', 'JOD');
    await post(
      '/api/v1/transfers',
      {
        fromAccountId: jod.id,
        toAccountId: jod2.id,
        postedDate: '2026-02-01',
        outAmount: '5000',
        inAmount: '4000',
      },
      422,
    );
  });

  it('is atomic: a failure after the first leg rolls everything back', async () => {
    const before = [await bal(jod.id), await bal(usd.id)];
    const n = await env.database.pool.query('select count(*)::int n from transfers');
    hooks.afterFirstLeg = () => {
      throw new Error('boom');
    };
    const r = await c.req('POST', '/api/v1/transfers', {
      fromAccountId: jod.id,
      toAccountId: usd.id,
      postedDate: '2026-02-03',
      outAmount: '1000',
      inAmount: '141',
      fxRate: '1.41',
    });
    hooks.afterFirstLeg = undefined;
    expect(r.statusCode).toBe(500);
    expect([await bal(jod.id), await bal(usd.id)]).toEqual(before);
    expect((await env.database.pool.query('select count(*)::int n from transfers')).rows[0].n).toBe(
      n.rows[0].n,
    );
    const legs = await env.database.pool.query(
      `select count(*)::int n from transactions where posted_date = '2026-02-03'`,
    );
    expect(legs.rows[0].n).toBe(0);
  });

  it('editing one leg edits the whole transfer; amount edits go through the transfer', async () => {
    const t = await post('/api/v1/transfers', {
      fromAccountId: jod.id,
      toAccountId: usd.id,
      postedDate: '2026-03-01',
      outAmount: '10000',
      inAmount: '1410',
      fxRate: '1.41',
      feeAmount: '100',
    });
    const inLeg = t.legs.find((l: { transferRole: string }) => l.transferRole === 'in');
    const p = await c.req('PATCH', `/api/v1/transactions/${inLeg.id}`, {
      postedDate: '2026-03-05',
      notes: 'rent',
    });
    expect(p.statusCode, p.body).toBe(200);
    const after = (
      await c.req('GET', `/api/v1/transfers/${t.id}`, undefined, { csrf: false })
    ).json();
    expect(
      after.legs.every(
        (l: { postedDate: string; notes: string }) =>
          l.postedDate === '2026-03-05' && l.notes === 'rent',
      ),
    ).toBe(true);
    expect(
      (await c.req('PATCH', `/api/v1/transactions/${inLeg.id}`, { amount: '5' })).statusCode,
    ).toBe(422);
    const upd = await c.req('PATCH', `/api/v1/transfers/${t.id}`, {
      outAmount: '20000',
      inAmount: '2820',
      feeAmount: '0',
    });
    expect(upd.statusCode, upd.body).toBe(200);
    expect(upd.json().legs).toHaveLength(2);
    // delete a leg deletes the whole transfer
    expect((await c.req('DELETE', `/api/v1/transactions/${inLeg.id}`)).statusCode).toBe(204);
    expect(
      (await c.req('GET', `/api/v1/transfers/${t.id}`, undefined, { csrf: false })).statusCode,
    ).toBe(404);
  });
});

describe('transactions', () => {
  let acc: { id: string };
  let food: { id: string }, salary: { id: string };
  beforeAll(async () => {
    acc = await mkAcc('Tx account', 'JOD', { openingDate: '2026-06-01' });
    const cats = (await c.req('GET', '/api/v1/categories', undefined, { csrf: false })).json() as {
      id: string;
      kind: string;
      name: string;
    }[];
    food = cats.find((x) => x.kind === 'expense')!;
    salary = cats.find((x) => x.kind === 'income')!;
  });

  it('enforces opening date, currency lock, manual mode and category rules', async () => {
    await post(
      '/api/v1/transactions',
      { accountId: acc.id, amount: '-100', postedDate: '2026-05-31' },
      422,
    );
    await post(
      '/api/v1/transactions',
      { accountId: acc.id, amount: '0', postedDate: '2026-06-02' },
      422,
    );
    await post(
      '/api/v1/transactions',
      { accountId: acc.id, amount: '-100', postedDate: '2026-06-02', categoryId: salary.id },
      422,
    );
    const t = await post('/api/v1/transactions', {
      accountId: acc.id,
      amount: '-2500',
      postedDate: '2026-06-02',
      categoryId: food.id,
    });
    expect(t.currency).toBe('JOD');
    const lock = await c.req('PATCH', `/api/v1/accounts/${acc.id}`, { currency: 'USD' });
    expect(lock.statusCode).toBe(409);
    expect((await c.req('DELETE', `/api/v1/accounts/${acc.id}`)).statusCode).toBe(409);
    const prop = await post('/api/v1/accounts', {
      name: 'House',
      type: 'property',
      currency: 'JOD',
      openingBalance: '0',
      openingDate: '2026-01-01',
    });
    expect(prop.valuationMode).toBe('manual');
    await post(
      '/api/v1/transactions',
      { accountId: prop.id, amount: '-1', postedDate: '2026-06-02' },
      409,
    );
    await post(`/api/v1/accounts/${prop.id}/valuations`, {
      valuedOn: '2026-02-01',
      value: '90000000',
    });
    await post(`/api/v1/accounts/${prop.id}/valuations`, {
      valuedOn: '2026-05-01',
      value: '95000000',
    });
    expect(await bal(prop.id, '?asOf=2026-04-01')).toBe('90000000');
    expect(await bal(prop.id, '?asOf=2026-06-01')).toBe('95000000');
  });

  it('splits must sum and share the sign; clearedOnly honours status', async () => {
    const other = (await c.req('GET', '/api/v1/categories', undefined, { csrf: false }))
      .json()
      .filter((x: { kind: string }) => x.kind === 'expense')[1];
    const body = { accountId: acc.id, amount: '-1000', postedDate: '2026-06-03' };
    await post(
      '/api/v1/transactions',
      {
        ...body,
        splits: [
          { categoryId: food.id, amount: '-400' },
          { categoryId: other.id, amount: '-500' },
        ],
      },
      422,
    );
    await post(
      '/api/v1/transactions',
      {
        ...body,
        splits: [
          { categoryId: food.id, amount: '1400' },
          { categoryId: other.id, amount: '-2400' },
        ],
      },
      422,
    );
    const ok = await post('/api/v1/transactions', {
      ...body,
      splits: [
        { categoryId: food.id, amount: '-400' },
        { categoryId: other.id, amount: '-600' },
      ],
    });
    expect(ok.splits).toHaveLength(2);
    await post('/api/v1/transactions', {
      accountId: acc.id,
      amount: '-300',
      postedDate: '2026-06-04',
      status: 'pending',
    });
    expect(await bal(acc.id)).toBe(String(-2500 - 1000 - 300));
    expect(await bal(acc.id, '?clearedOnly=true')).toBe(String(-2500 - 1000));
    // soft delete removes from balance but keeps the row
    expect((await c.req('DELETE', `/api/v1/transactions/${ok.id}`)).statusCode).toBe(204);
    expect(await bal(acc.id)).toBe(String(-2500 - 300));
    const row = await env.database.pool.query('select deleted_at from transactions where id = $1', [
      ok.id,
    ]);
    expect(row.rows[0].deleted_at).not.toBeNull();
  });

  it('filters and cursor pagination are stable', async () => {
    for (let i = 0; i < 5; i++)
      await post('/api/v1/transactions', {
        accountId: acc.id,
        amount: '-10',
        postedDate: '2026-07-01',
        description: `page ${i}`,
      });
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const q: string = `/api/v1/transactions?accountId=${acc.id}&from=2026-07-01&limit=2${cursor ? `&cursor=${cursor}` : ''}`;
      const res = (await c.req('GET', q, undefined, { csrf: false })).json() as {
        items: { id: string }[];
        nextCursor: string | null;
      };
      seen.push(...res.items.map((x) => x.id));
      cursor = res.nextCursor;
    } while (cursor);
    expect(seen).toHaveLength(5);
    expect(new Set(seen).size).toBe(5);
    const q = (
      await c.req('GET', `/api/v1/transactions?q=page%203`, undefined, { csrf: false })
    ).json();
    expect(q.items).toHaveLength(1);
  });
});

describe('dashboard', () => {
  it('reports net worth in base currency, and null with missingRates when a rate is absent', async () => {
    const dr = await c.req('GET', '/api/v1/dashboard?asOf=2026-08-01', undefined, { csrf: false });
    expect(dr.statusCode, dr.body).toBe(200);
    const d = dr.json();
    expect(d.baseCurrency).toBe('JOD');
    expect(d.netWorth).not.toBeNull();
    expect(d.balancesByCurrency.map((x: { currency: string }) => x.currency)).toEqual(
      expect.arrayContaining(['JOD', 'USD', 'ILS']),
    );
    // month totals: the July fixtures above are -50 JOD of expense (5 x -10), converted per date
    const jul = (
      await c.req('GET', '/api/v1/dashboard?asOf=2026-07-15', undefined, { csrf: false })
    ).json();
    expect(jul.month).toMatchObject({ start: '2026-07-01', income: '0', expense: '50' });
    await mkAcc('EUR', 'EUR', { openingBalance: '100' });
    const d2 = (
      await c.req('GET', '/api/v1/dashboard?asOf=2026-08-01', undefined, { csrf: false })
    ).json();
    expect(d2.netWorth).toBeNull();
    expect(d2.missingRates).toEqual(['EUR']);
  });
});
