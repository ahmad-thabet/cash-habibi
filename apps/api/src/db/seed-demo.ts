/**
 * `pnpm seed:demo`: fill an EMPTY instance with deterministic, clearly fake data (mixed currencies,
 * every account kind that matters, 24 months of transactions, scheduled payments, budgets, a people
 * ledger and investments with fictional tickers). It goes through the real API (in-process), so it
 * obeys the same validation as the app. It refuses to touch an instance that already has an owner.
 */
import { addMonths, monthStart } from '@cash-habibi/core';
import { todayIn } from '../clock.js';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { createDatabase } from './client.js';
import { runMigrations } from './migrate.js';
import { seedReferenceData } from './seed.js';

export const DEMO_EMAIL = 'demo@example.com';
export const DEMO_PASSWORD = 'demo-password-not-secret';

/** Small seeded PRNG so every run produces the same data for the same start month. */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export async function seedDemo(
  env: Record<string, string | undefined> = process.env,
  /** 24 for the real demo; tests pass a small number to stay fast. */
  months = 24,
) {
  // #313: the app requires the setup token for first-run setup; the seeder controls it so scripted
  // demo installs keep working without reading the server log.
  const setupToken = env.SETUP_TOKEN ?? 'seed-demo-setup-token';
  const config = loadConfig({ ...env, SETUP_TOKEN: setupToken });
  const database = createDatabase(config.DATABASE_URL);
  try {
    await runMigrations(database.pool);
    await seedReferenceData(database.db);
    const app = await buildApp({ config, database, logger: false });
    await app.ready();
    const jar = new Map<string, string>();
    let csrf = '';
    const cookie = () => [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
    const call = async (method: string, url: string, body?: unknown) => {
      const headers: Record<string, string> = { cookie: cookie() };
      if (method !== 'GET') {
        if (!csrf) {
          const t = await app.inject({ method: 'GET', url: '/api/v1/auth/csrf', headers });
          for (const c of t.cookies) jar.set(c.name, c.value);
          headers.cookie = cookie();
          csrf = t.json().csrfToken as string;
        }
        headers['x-csrf-token'] = csrf;
      }
      const res = await app.inject({
        method: method as 'GET',
        url: `/api/v1${url}`,
        headers,
        ...(body !== undefined ? { payload: body as object } : {}),
      });
      for (const c of res.cookies) jar.set(c.name, c.value);
      if (url === '/auth/setup') csrf = '';
      if (res.statusCode >= 300)
        throw new Error(`${method} ${url} -> ${res.statusCode} ${res.body}`);
      return res.statusCode === 204 ? null : res.json();
    };

    await call('POST', '/auth/setup', {
      email: DEMO_EMAIL,
      password: DEMO_PASSWORD,
      displayName: 'Demo Owner',
      baseCurrency: 'USD',
      timezone: 'UTC',
      setupToken,
    });
    const rand = rng(20240101);
    const between = (lo: number, hi: number) => Math.round(lo + rand() * (hi - lo));
    const today = todayIn('UTC');
    const first = addMonths(monthStart(today), -(months - 1));
    const acct = (name: string, type: string, currency: string, opening: string) =>
      call('POST', '/accounts', {
        name,
        type,
        currency,
        openingBalance: opening,
        openingDate: first,
      }) as Promise<{ id: string }>;
    const checking = await acct('Demo Checking', 'checking', 'USD', '350000');
    await acct('Demo Savings', 'savings', 'USD', '1200000');
    const cash = await acct('Demo Wallet (JOD)', 'cash', 'JOD', '150000');
    const card = await acct('Demo Travel Card (EUR)', 'credit_card', 'EUR', '0');
    const broker = await acct('Demo Brokerage', 'brokerage', 'USD', '2000000');

    const cats = (await call('GET', '/categories')) as { id: string; name: string; kind: string }[];
    const cat = (n: string) => {
      const c = cats.find((x) => x.name === n);
      if (!c) throw new Error(`default category missing: ${n}`);
      return c.id;
    };
    const tx = (
      accountId: string,
      amount: number,
      postedDate: string,
      category: string,
      d: string,
    ) =>
      call('POST', '/transactions', {
        accountId,
        amount: String(amount),
        postedDate,
        categoryId: cat(category),
        description: d,
      });
    const day = (m: string, n: number) => `${m.slice(0, 8)}${String(n).padStart(2, '0')}`;

    for (let i = 0; i < months; i++) {
      const m = addMonths(first, i);
      await tx(checking.id, 450000, day(m, 1), 'Salary', 'Demo Employer salary');
      await tx(checking.id, -140000, day(m, 2), 'Housing', 'Demo Landlord rent');
      await tx(checking.id, -between(9000, 16000), day(m, 8), 'Utilities', 'Demo Utility Co');
      await tx(checking.id, -1599, day(m, 12), 'Subscriptions', 'Demo Streaming');
      for (const d of [4, 11, 18, 25])
        await tx(checking.id, -between(6000, 14000), day(m, d), 'Groceries', 'Demo Market');
      for (const d of [6, 15, 27])
        await tx(checking.id, -between(1800, 6500), day(m, d), 'Dining', 'Demo Cafe');
      for (const d of [5, 13, 21, 28])
        await tx(checking.id, -between(800, 3000), day(m, d), 'Transport', 'Demo Transit');
      await tx(cash.id, -between(2000, 9000), day(m, 10), 'Shopping', 'Demo Bazaar');
      if (i % 4 === 0)
        await tx(card.id, -between(9000, 45000), day(m, 16), 'Travel', 'Demo Airline');
      if (i % 6 === 3) await tx(checking.id, 80000, day(m, 20), 'Business', 'Demo side project');
    }

    for (const [name, amt, cat_] of [
      ['Groceries', '50000', 'Groceries'],
      ['Dining', '15000', 'Dining'],
      ['Transport', '10000', 'Transport'],
    ] as const)
      await call('POST', '/budgets', {
        categoryId: cat(cat_),
        currency: 'USD',
        amount: amt,
        startsOn: addMonths(monthStart(today), -Math.min(11, months - 1)),
        rollover: name === 'Groceries',
      });

    const sched = (
      name: string,
      direction: string,
      amount: string,
      categoryName: string,
      day_: number,
    ) =>
      call('POST', '/scheduled-payments', {
        name,
        direction,
        amount,
        currency: 'USD',
        frequency: 'monthly',
        byMonthDay: day_,
        startDate: first,
        accountId: checking.id,
        categoryId: cat(categoryName),
        weekendAdjustment: 'next_business_day',
      });
    await sched('Demo Employer salary', 'income', '450000', 'Salary', 1);
    await sched('Demo Landlord rent', 'expense', '140000', 'Housing', 2);
    await sched('Demo Streaming', 'expense', '1599', 'Subscriptions', 12);

    const people = (await Promise.all(
      ['Demo Friend A', 'Demo Friend B'].map((name) => call('POST', '/people', { name })),
    )) as {
      id: string;
    }[];
    await call('POST', `/people/${people[0]!.id}/entries`, {
      kind: 'lend',
      amount: '25000',
      currency: 'USD',
      date: addMonths(monthStart(today), -3),
    });
    await call('POST', `/people/${people[1]!.id}/entries`, {
      kind: 'borrow',
      amount: '12000',
      currency: 'USD',
      date: addMonths(monthStart(today), -2),
    });

    // Fictional tickers only.
    const inst = async (symbol: string, name: string) =>
      (await call('POST', '/instruments', {
        symbol,
        name,
        type: 'stock',
        currency: 'USD',
        exchange: 'DEMO',
      })) as { id: string };
    for (const [symbol, name] of [
      ['DEMOA', 'Demo Alpha Corp'],
      ['DEMOB', 'Demo Beta Holdings'],
    ] as const) {
      const i = await inst(symbol, name);
      for (let k = 0; k < 4; k++)
        await call('POST', '/investment-events', {
          accountId: broker.id,
          instrumentId: i.id,
          type: 'buy',
          tradeDate: addMonths(first, Math.min(months - 1, 3 + k * 5)),
          quantity: '10',
          unitPrice: String(between(80, 140)),
          feeAmount: '100',
        });
    }
    // One saved report so the Custom section has content too.
    await call('POST', '/saved-reports', {
      name: 'Demo spending by category',
      definition: {
        measure: 'spending',
        groupBy: 'category',
        preset: 'custom',
        from: first,
        to: today,
        view: 'table',
      },
    });
    await app.close();
    return { email: DEMO_EMAIL, password: DEMO_PASSWORD };
  } finally {
    await database.close();
  }
}

if (process.argv[1]?.endsWith('seed-demo.ts') || process.argv[1]?.endsWith('seed-demo.js')) {
  seedDemo()
    .then((r) => console.log(`Demo data created. Sign in as ${r.email} / ${r.password}`))
    .catch((e) => {
      console.error(String(e instanceof Error ? e.message : e));
      process.exit(1);
    });
}
