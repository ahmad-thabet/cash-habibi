import { and, asc, eq, gte, inArray, lte, sql } from 'drizzle-orm';
import { v7 as uuidv7 } from 'uuid';
import {
  addDays,
  addMonths,
  budgetStatus,
  convert,
  defaultCurrencies,
  descendantsOf,
  FxRateNotFoundError,
  money,
  monthEnd,
  monthsInRange,
  monthStart,
  parseRate,
  RateTable,
  rollUp,
  seriesDates,
  type RateRow,
} from '@cash-habibi/core';
import type { Db } from '../db/client.js';
import {
  accounts,
  balanceAssertions,
  budgets,
  categories,
  currencies,
  fxRates,
  netWorthSnapshots,
  payees,
  tags,
  transactions,
  transactionTags,
  users,
} from '../db/schema.js';
import { HttpError } from '../problem.js';
import { accountBalance, BROKERAGE_TYPES, type AccountRow } from './accounts.js';
import { computePositions } from './investments.js';

type Conn = Db;

export async function loadRates(db: Conn): Promise<RateTable> {
  const rows = await db.select().from(fxRates);
  return new RateTable(
    rows.map((x) => ({
      currency: x.currency,
      date: x.rateDate,
      perUsd: parseRate(x.perUsd),
      source: x.source,
    })),
  );
}

/** Converts minor units at a date's rate and records which currencies had no rate, never guessing 1.0. */
export function converter(
  table: RateTable,
  target: string,
  onRate?: (row: RateRow, valueDate: string) => void,
) {
  const missing = new Set<string>();
  const used: RateRow[] = [];
  const conv = (amount: bigint, cur: string, date: string): bigint | null => {
    try {
      const c = convert(money(amount, cur), target, date, table, defaultCurrencies);
      used.push(...c.rates);
      if (onRate) for (const row of c.rates) onRate(row, date);
      return c.result.amount;
    } catch (e) {
      if (e instanceof FxRateNotFoundError) {
        missing.add(e.currency);
        return null;
      }
      throw e;
    }
  };
  return { conv, missing, used };
}

/**
 * Map with at most `limit` calls in flight, results in input order. Reports issue many small queries; running a few
 * at once hides the database round trip without taking the whole connection pool from other requests (#380).
 */
async function mapLimit<T, R>(items: T[], limit: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i] as T);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

const checkCurrency = async (db: Conn, code: string) => {
  const [c] = await db
    .select({ c: currencies.code })
    .from(currencies)
    .where(eq(currencies.code, code));
  if (!c) throw new HttpError(422, `Unknown currency: ${code}`);
};

// -------------------------------------------------------------- account value
export interface AccountValue {
  balance: bigint | null;
  unpricedPositions: number;
  missingRates: string[];
}

/**
 * Value of an account at a date. Brokerage and crypto accounts are cash plus the market value of positions
 * (plan section 6). A position with no price or no rate adds nothing and is counted, never guessed.
 */
export async function accountValue(
  db: Conn,
  userId: string,
  acc: AccountRow,
  asOf: string,
): Promise<AccountValue> {
  const b = await accountBalance(db, acc, asOf);
  if (b.balance === null) return { balance: null, unpricedPositions: 0, missingRates: [] };
  let total = BigInt(b.balance);
  if (!BROKERAGE_TYPES.has(acc.type))
    return { balance: total, unpricedPositions: 0, missingRates: [] };
  const { positions, missingRates } = await computePositions(db, userId, asOf, acc.id);
  let unpriced = 0;
  for (const p of positions) {
    if (p.marketValue !== null) total += BigInt(p.marketValue);
    else if (!/^0\.0+$/.test(p.quantity)) unpriced++;
  }
  return { balance: total, unpricedPositions: unpriced, missingRates };
}

// ------------------------------------------------------------------ net worth
export interface NetWorthPoint {
  asOf: string;
  currency: string;
  assets: string | null;
  liabilities: string | null;
  netWorth: string | null;
  missingRates: string[];
  unpricedPositions: number;
  accounts: {
    accountId: string;
    name: string;
    type: string;
    currency: string;
    balance: string;
    converted: string | null;
  }[];
  byType: { type: string; total: string }[];
  byCurrency: { currency: string; balance: string }[];
  ratesUsed: { currency: string; date: string; perUsd: string }[];
}

/** Net worth is the signed sum of included account values, converted at the rate on the valuation date. */
export async function netWorthAt(
  db: Conn,
  userId: string,
  asOf: string,
  currency: string,
  table?: RateTable,
): Promise<NetWorthPoint> {
  const t = table ?? (await loadRates(db));
  const { conv, missing, used } = converter(t, currency);
  const accs = (
    await db
      .select()
      .from(accounts)
      .where(and(eq(accounts.userId, userId), eq(accounts.includeInNetWorth, true)))
  ).filter((a) => a.openingDate <= asOf);
  let assets: bigint | null = 0n,
    liabilities: bigint | null = 0n,
    unpriced = 0;
  const rows: NetWorthPoint['accounts'] = [];
  const byType = new Map<string, bigint>(),
    byCur = new Map<string, bigint>();
  const sorted = accs.sort((x, y) => x.name.localeCompare(y.name));
  const values = await mapLimit(sorted, 4, (a) => accountValue(db, userId, a, asOf));
  for (const [i, a] of sorted.entries()) {
    const v = values[i]!;
    unpriced += v.unpricedPositions;
    for (const m of v.missingRates) missing.add(m);
    if (v.balance === null) continue; // a manual account with no valuation yet
    const c = conv(v.balance, a.currency, asOf);
    rows.push({
      accountId: a.id,
      name: a.name,
      type: a.type,
      currency: a.currency,
      balance: v.balance.toString(),
      converted: c === null ? null : c.toString(),
    });
    byType.set(a.type, (byType.get(a.type) ?? 0n) + (c ?? 0n));
    byCur.set(a.currency, (byCur.get(a.currency) ?? 0n) + v.balance);
    if (c === null) {
      assets = null;
      liabilities = null;
    } else if (assets !== null && liabilities !== null) {
      if (c >= 0n) assets += c;
      else liabilities += c;
    }
  }
  const seen = new Set<string>();
  const ratesUsed = used
    .filter((r) => {
      const k = `${r.currency}|${r.date}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .map((r) => ({ currency: r.currency, date: r.date, perUsd: r.perUsd.toString() }))
    .sort((a, b) => (a.currency + a.date).localeCompare(b.currency + b.date));
  return {
    asOf,
    currency,
    assets: assets?.toString() ?? null,
    liabilities: liabilities?.toString() ?? null,
    netWorth: assets === null || liabilities === null ? null : (assets + liabilities).toString(),
    missingRates: [...missing].sort(),
    unpricedPositions: unpriced,
    accounts: rows,
    byType: [...byType]
      .map(([type, total]) => ({ type, total: total.toString() }))
      .sort((a, b) => a.type.localeCompare(b.type)),
    byCurrency: [...byCur]
      .map(([c, balance]) => ({ currency: c, balance: balance.toString() }))
      .sort((a, b) => a.currency.localeCompare(b.currency)),
    ratesUsed,
  };
}

export async function netWorthSeries(
  db: Conn,
  userId: string,
  from: string,
  to: string,
  currency: string,
  interval: 'day' | 'week' | 'month',
) {
  await checkCurrency(db, currency);
  const table = await loadRates(db);
  const points = await mapLimit(seriesDates(from, to, interval), 3, async (d) => {
    const p = await netWorthAt(db, userId, d, currency, table);
    return {
      asOf: p.asOf,
      assets: p.assets,
      liabilities: p.liabilities,
      netWorth: p.netWorth,
      missingRates: p.missingRates,
      unpricedPositions: p.unpricedPositions,
    };
  });
  return { currency, from, to, interval, points };
}

// ------------------------------------------------------------------ snapshots
const breakdownOf = (p: NetWorthPoint) => ({
  accounts: p.accounts,
  byType: p.byType,
  byCurrency: p.byCurrency,
  ratesUsed: p.ratesUsed,
  unpricedPositions: p.unpricedPositions,
});

async function writeSnapshot(db: Conn, userId: string, p: NetWorthPoint): Promise<boolean> {
  if (p.netWorth === null) return false; // a missing rate: leave the day empty rather than store a guess
  const v = {
    assets: BigInt(p.assets!),
    liabilities: BigInt(p.liabilities!),
    netWorth: BigInt(p.netWorth),
    breakdown: breakdownOf(p),
  };
  await db
    .insert(netWorthSnapshots)
    .values({ id: uuidv7(), userId, asOf: p.asOf, baseCurrency: p.currency, ...v })
    .onConflictDoUpdate({
      target: [netWorthSnapshots.userId, netWorthSnapshots.asOf, netWorthSnapshots.baseCurrency],
      set: { ...v, updatedAt: new Date().toISOString() },
    });
  return true;
}

/**
 * Daily job. Writes one snapshot per day in the user's base currency from the last snapshot (recomputed, so late edits
 * to recent days are picked up) to today. The first run backfills at most `backfillDays`. Snapshots are a cache and can
 * be deleted and rebuilt at any time (plan section 6).
 */
export async function runSnapshots(
  db: Db,
  opts: { today?: string | undefined; backfillDays?: number | undefined } = {},
): Promise<{ written: number }> {
  const { todayIn } = await import('../clock.js');
  let written = 0;
  for (const u of await db.select().from(users)) {
    const today = opts.today ?? todayIn(u.timezone);
    const [last] = await db
      .select({ d: netWorthSnapshots.asOf })
      .from(netWorthSnapshots)
      .where(
        and(eq(netWorthSnapshots.userId, u.id), eq(netWorthSnapshots.baseCurrency, u.baseCurrency)),
      )
      .orderBy(sql`${netWorthSnapshots.asOf} desc`)
      .limit(1);
    const [first] = await db
      .select({ d: accounts.openingDate })
      .from(accounts)
      .where(eq(accounts.userId, u.id))
      .orderBy(asc(accounts.openingDate))
      .limit(1);
    if (!first) continue;
    const floor = addDays(today, -(opts.backfillDays ?? 365));
    const start = last ? last.d : first.d > floor ? first.d : floor;
    const table = await loadRates(db);
    for (let d = start; d <= today; d = addDays(d, 1))
      if (await writeSnapshot(db, u.id, await netWorthAt(db, u.id, d, u.baseCurrency, table)))
        written++;
  }
  return { written };
}

/** Delete and recompute snapshots for a range (rebuildable cache). */
export async function rebuildSnapshots(
  db: Db,
  userId: string,
  from: string,
  to: string,
  currency: string,
): Promise<{ written: number }> {
  await checkCurrency(db, currency);
  await db
    .delete(netWorthSnapshots)
    .where(
      and(
        eq(netWorthSnapshots.userId, userId),
        eq(netWorthSnapshots.baseCurrency, currency),
        gte(netWorthSnapshots.asOf, from),
        lte(netWorthSnapshots.asOf, to),
      ),
    );
  const table = await loadRates(db);
  let written = 0;
  for (let d = from; d <= to; d = addDays(d, 1))
    if (await writeSnapshot(db, userId, await netWorthAt(db, userId, d, currency, table)))
      written++;
  return { written };
}

export async function listSnapshots(
  db: Db,
  userId: string,
  currency: string,
  from?: string,
  to?: string,
) {
  const rows = await db
    .select()
    .from(netWorthSnapshots)
    .where(
      and(
        eq(netWorthSnapshots.userId, userId),
        eq(netWorthSnapshots.baseCurrency, currency),
        ...(from ? [gte(netWorthSnapshots.asOf, from)] : []),
        ...(to ? [lte(netWorthSnapshots.asOf, to)] : []),
      ),
    )
    .orderBy(asc(netWorthSnapshots.asOf));
  return rows.map((r) => ({
    asOf: r.asOf,
    currency: r.baseCurrency,
    assets: r.assets.toString(),
    liabilities: r.liabilities.toString(),
    netWorth: r.netWorth.toString(),
    breakdown: r.breakdown,
  }));
}

// ------------------------------------------------------- balances by currency
export async function balancesByCurrency(db: Conn, userId: string, asOf: string, currency: string) {
  await checkCurrency(db, currency);
  const p = await netWorthAt(db, userId, asOf, currency);
  return {
    asOf,
    currency,
    converted: p.netWorth,
    missingRates: p.missingRates,
    unpricedPositions: p.unpricedPositions,
    balances: p.byCurrency,
  };
}

// ------------------------------------------------------------------- cashflow
export async function cashflow(
  db: Conn,
  userId: string,
  from: string,
  to: string,
  currency: string,
) {
  await checkCurrency(db, currency);
  const { conv, missing } = converter(await loadRates(db), currency);
  const r = await db.execute<{ currency: string; d: string; inflow: string; outflow: string }>(sql`
    select t.currency, t.posted_date::text d, coalesce(sum(t.amount) filter (where t.amount > 0), 0)::text inflow, coalesce(sum(t.amount) filter (where t.amount < 0), 0)::text outflow
    from transactions t join accounts a on a.id = t.account_id
    where t.user_id = ${userId} and t.deleted_at is null and t.kind = 'standard' and a.include_in_net_worth and t.posted_date >= ${from} and t.posted_date <= ${to}
    group by t.currency, t.posted_date`);
  const months = new Map(
    monthsInRange(from, to).map((m) => [
      m.slice(0, 7),
      { month: m.slice(0, 7), income: 0n, expense: 0n },
    ]),
  );
  let incomplete = false;
  for (const x of r.rows) {
    const m = months.get(x.d.slice(0, 7))!;
    const i = conv(BigInt(x.inflow), x.currency, x.d),
      o = conv(BigInt(x.outflow), x.currency, x.d);
    if (i === null || o === null) {
      incomplete = true;
      continue;
    }
    m.income += i;
    m.expense += -o;
  }
  const items = [...months.values()].map((m) => ({
    month: m.month,
    income: m.income.toString(),
    expense: m.expense.toString(),
    net: (m.income - m.expense).toString(),
  }));
  const sum = (k: 'income' | 'expense') => [...months.values()].reduce((s, m) => s + m[k], 0n);
  return {
    currency,
    from,
    to,
    incomplete,
    missingRates: [...missing].sort(),
    totals: {
      income: sum('income').toString(),
      expense: sum('expense').toString(),
      net: (sum('income') - sum('expense')).toString(),
    },
    months: items,
  };
}

// ------------------------------------------------------- income and savings
export type IncomePeriod = 'month' | 'quarter' | 'year';
const periodKey = (d: string, p: IncomePeriod) =>
  p === 'year'
    ? d.slice(0, 4)
    : p === 'quarter'
      ? `${d.slice(0, 4)}-Q${Math.floor((Number(d.slice(5, 7)) - 1) / 3) + 1}` // float-ok: month number, not money
      : d.slice(0, 7);

/**
 * Income, expenses and savings rate per period. Income is a positive line in an income
 * category or uncategorized; expenses follow spending rules (refunds reduce them). Transfers,
 * adjustments and investment cash legs are excluded. Dividends (net of fees) are added to
 * income when `dividends` is true. Unconvertible amounts are skipped and their currencies listed.
 */
export async function incomeSavings(
  db: Conn,
  userId: string,
  from: string,
  to: string,
  currency: string,
  period: IncomePeriod,
  dividends: boolean,
) {
  await checkCurrency(db, currency);
  const { conv, missing } = converter(await loadRates(db), currency);
  const cats = await db.select().from(categories).where(eq(categories.userId, userId));
  const kind = new Map(cats.map((c) => [c.id, c.kind]));
  const catName = new Map(cats.map((c) => [c.id, c.name]));
  const payeeName = new Map(
    (await db.select().from(payees).where(eq(payees.userId, userId))).map((x) => [x.id, x.name]),
  );
  const rows = new Map<string, { income: bigint; dividends: bigint; expense: bigint }>();
  const row = (d: string) => {
    const k = periodKey(d, period);
    let r = rows.get(k);
    if (!r) rows.set(k, (r = { income: 0n, dividends: 0n, expense: 0n }));
    return r;
  };
  const byCat = new Map<string, bigint>();
  const byPayee = new Map<string, bigint>();
  const add = (m: Map<string, bigint>, k: string, v: bigint) => m.set(k, (m.get(k) ?? 0n) + v);
  let incomplete = false;
  for (const l of await spendingLines(db, userId, from, to)) {
    const k = l.categoryId ? kind.get(l.categoryId) : undefined;
    const isIncome = l.amount > 0n && (k === 'income' || !l.categoryId);
    const sp = spendOf(l, kind);
    if (!isIncome && sp === null) continue;
    const c = conv(isIncome ? l.amount : (sp as bigint), l.currency, l.date);
    if (c === null) {
      incomplete = true;
      continue;
    }
    if (isIncome) {
      row(l.date).income += c;
      add(byCat, l.categoryId ?? '', c);
      add(byPayee, l.payeeId ?? '', c);
    } else row(l.date).expense += c;
  }
  if (dividends) {
    const r = await db.execute<{ d: string; currency: string; net: string }>(sql`
      select e.trade_date::text d, a.currency, (coalesce(e.gross_amount, 0) - e.fee_amount)::text net
      from investment_events e join accounts a on a.id = e.account_id
      where e.user_id = ${userId} and e.type = 'dividend' and a.include_in_net_worth and e.trade_date >= ${from} and e.trade_date <= ${to}`);
    for (const x of r.rows) {
      const c = conv(BigInt(x.net), x.currency, x.d);
      if (c === null) {
        incomplete = true;
        continue;
      }
      row(x.d).dividends += c;
    }
  }
  const rate = (inc: bigint, exp: bigint) =>
    inc > 0n ? Number(((inc - exp) * 10000n) / inc) / 100 : null; // float-ok: percent after integer BigInt division
  const periods = [...rows.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, v]) => {
      const inc = v.income + v.dividends;
      return {
        period: key,
        income: inc.toString(),
        dividends: v.dividends.toString(),
        expense: v.expense.toString(),
        net: (inc - v.expense).toString(),
        savingsRate: rate(inc, v.expense),
      };
    });
  const tot = [...rows.values()].reduce(
    (a, v) => ({
      inc: a.inc + v.income + v.dividends,
      div: a.div + v.dividends,
      exp: a.exp + v.expense,
    }),
    { inc: 0n, div: 0n, exp: 0n },
  );
  const top = (m: Map<string, bigint>, names: Map<string, string>) =>
    [...m.entries()]
      .sort((a, b) => (b[1] > a[1] ? 1 : b[1] < a[1] ? -1 : 0))
      .map(([id, total]) => ({
        id: id || null,
        name: id ? (names.get(id) ?? '') : null,
        total: total.toString(),
      }));
  return {
    currency,
    from,
    to,
    period,
    dividends,
    incomplete,
    missingRates: [...missing].sort(),
    totals: {
      income: tot.inc.toString(),
      dividends: tot.div.toString(),
      expense: tot.exp.toString(),
      net: (tot.inc - tot.exp).toString(),
      savingsRate: rate(tot.inc, tot.exp),
    },
    periods,
    byCategory: top(byCat, catName),
    byPayee: top(byPayee, payeeName),
  };
}

// ------------------------------------------------------------------- spending
interface Line {
  txId: string;
  date: string;
  currency: string;
  amount: bigint;
  categoryId: string | null;
  payeeId: string | null;
}

/** Spending lines: split lines when a transaction has splits, otherwise the transaction itself. Transfers, investments and adjustments are excluded. */
async function spendingLines(db: Conn, userId: string, from: string, to: string): Promise<Line[]> {
  const r = await db.execute<{
    id: string;
    d: string;
    currency: string;
    amount: string;
    category_id: string | null;
    payee_id: string | null;
  }>(sql`
    select t.id, t.posted_date::text d, t.currency, s.amount::text amount, s.category_id, t.payee_id
      from transactions t join accounts a on a.id = t.account_id join transaction_splits s on s.transaction_id = t.id
      where t.user_id = ${userId} and t.deleted_at is null and t.kind = 'standard' and a.include_in_net_worth and t.posted_date >= ${from} and t.posted_date <= ${to}
    union all
    select t.id, t.posted_date::text, t.currency, t.amount::text, t.category_id, t.payee_id
      from transactions t join accounts a on a.id = t.account_id
      where t.user_id = ${userId} and t.deleted_at is null and t.kind = 'standard' and a.include_in_net_worth and t.posted_date >= ${from} and t.posted_date <= ${to}
        and not exists (select 1 from transaction_splits s where s.transaction_id = t.id)`);
  return r.rows.map((x) => ({
    txId: x.id,
    date: x.d,
    currency: x.currency,
    amount: BigInt(x.amount),
    categoryId: x.category_id,
    payeeId: x.payee_id,
  }));
}

/**
 * Suggested monthly budget per (expense category, currency): average spend over the last
 * `months` complete months, rounded up to a whole major unit. Categories the user already
 * budgets in that currency are omitted. When `target` is set, spending is converted into
 * that currency at each line's posted-date rate; a category with any line lacking a rate
 * is left out rather than summed partially.
 */
export async function suggestBudgets(
  db: Conn,
  userId: string,
  months: number,
  today: string,
  target?: string,
) {
  const endMonth = monthStart(today);
  const from = addMonths(endMonth, -months);
  const to = addDays(endMonth, -1);
  const cats = await db.select().from(categories).where(eq(categories.userId, userId));
  const kind = new Map(cats.map((c) => [c.id, c.kind]));
  const existing = new Set(
    (await listBudgets(db, userId)).map((b) => `${b.categoryId}|${b.currency}`),
  );
  const minorOf = new Map((await db.select().from(currencies)).map((c) => [c.code, c.minorUnit]));
  const conv = target ? converter(await loadRates(db), target) : null;
  const unconvertible = new Set<string>();
  const sums = new Map<string, bigint>();
  for (const l of await spendingLines(db, userId, from, to)) {
    if (!l.categoryId || kind.get(l.categoryId) !== 'expense') continue;
    let sp = spendOf(l, kind);
    if (sp === null || sp <= 0n) continue;
    let currency = l.currency;
    if (conv && target) {
      const c = conv.conv(sp, l.currency, l.date);
      if (c === null) {
        unconvertible.add(l.categoryId);
        continue;
      }
      sp = c;
      currency = target;
    }
    const key = `${l.categoryId}|${currency}`;
    sums.set(key, (sums.get(key) ?? 0n) + sp);
  }
  for (const cat of unconvertible)
    for (const key of [...sums.keys()]) if (key.startsWith(`${cat}|`)) sums.delete(key);
  const out = [];
  for (const [key, total] of sums) {
    if (existing.has(key)) continue;
    const [categoryId, currency] = key.split('|') as [string, string];
    const unit = 10n ** BigInt(minorOf.get(currency) ?? 2);
    const avg = total / BigInt(months);
    if (avg === 0n) continue;
    const amount = ((avg + unit - 1n) / unit) * unit;
    out.push({ categoryId, currency, amount: amount.toString() });
  }
  return out.sort((a, b) => a.categoryId.localeCompare(b.categoryId));
}

/** Spending = -amount for lines in expense categories (refunds reduce it) and for uncategorized outflows. */
const spendOf = (l: Line, kind: Map<string, string>): bigint | null => {
  if (l.categoryId) return kind.get(l.categoryId) === 'expense' ? -l.amount : null;
  return l.amount < 0n ? -l.amount : null;
};

export async function spending(
  db: Conn,
  userId: string,
  from: string,
  to: string,
  currency: string,
  groupBy: 'category' | 'month' | 'tag' | 'payee',
) {
  await checkCurrency(db, currency);
  const cats = await db.select().from(categories).where(eq(categories.userId, userId));
  const kind = new Map(cats.map((c) => [c.id, c.kind]));
  const earlier = new Map<string, { currency: string; date: string; manual: boolean }>();
  const { conv, missing } = converter(await loadRates(db), currency, (row, day) => {
    if (row.date >= day || row.source === 'peg') return;
    earlier.set(`${row.currency}:${row.date}`, {
      currency: row.currency,
      date: row.date,
      manual: row.source === 'manual',
    });
  });
  const lines = await spendingLines(db, userId, from, to);
  const tagRows = groupBy === 'tag' && lines.length ? await db.select().from(transactionTags) : [];
  const tagsOf = new Map<string, string[]>();
  for (const t of tagRows)
    (tagsOf.get(t.transactionId) ?? tagsOf.set(t.transactionId, []).get(t.transactionId)!).push(
      t.tagId,
    );
  const own = new Map<string, bigint>();
  let total = 0n,
    incomplete = false;
  const add = (key: string, v: bigint) => own.set(key, (own.get(key) ?? 0n) + v);
  for (const l of lines) {
    const s = spendOf(l, kind);
    if (s === null) continue;
    const c = conv(s, l.currency, l.date);
    if (c === null) {
      incomplete = true;
      continue;
    }
    total += c;
    if (groupBy === 'category') add(l.categoryId ?? '', c);
    else if (groupBy === 'month') add(l.date.slice(0, 7), c);
    else if (groupBy === 'payee') add(l.payeeId ?? '', c);
    else {
      const ids = tagsOf.get(l.txId) ?? [''];
      for (const id of ids) add(id, c);
    }
  }
  let items: {
    key: string | null;
    name: string;
    parentId?: string | null;
    own: string;
    total: string;
  }[];
  if (groupBy === 'category') {
    const uncategorized = own.get('') ?? 0n;
    const tree = new Map(own);
    tree.delete('');
    const rolled = rollUp(cats, tree);
    if (uncategorized) rolled.set('', uncategorized);
    const byId = new Map(cats.map((c) => [c.id, c]));
    items = [...rolled].map(([id, v]) => ({
      key: id || null,
      name: id ? (byId.get(id)?.name ?? 'Unknown') : 'Uncategorized',
      parentId: id ? (byId.get(id)?.parentId ?? null) : null,
      own: (own.get(id) ?? 0n).toString(),
      total: v.toString(),
    }));
  } else if (groupBy === 'month') {
    items = [...own].map(([k, v]) => ({ key: k, name: k, own: v.toString(), total: v.toString() }));
  } else {
    const names = new Map<string, string>();
    if (groupBy === 'payee')
      for (const p of await db.select().from(payees).where(eq(payees.userId, userId)))
        names.set(p.id, p.name);
    else
      for (const t of await db.select().from(tags).where(eq(tags.userId, userId)))
        names.set(t.id, t.name);
    items = [...own].map(([k, v]) => ({
      key: k || null,
      name: k ? (names.get(k) ?? 'Unknown') : groupBy === 'payee' ? 'No payee' : 'Untagged',
      own: v.toString(),
      total: v.toString(),
    }));
  }
  items.sort((a, b) =>
    BigInt(b.total) > BigInt(a.total)
      ? 1
      : BigInt(b.total) < BigInt(a.total)
        ? -1
        : a.name.localeCompare(b.name),
  );
  return {
    currency,
    from,
    to,
    groupBy,
    total: total.toString(),
    incomplete,
    missingRates: [...missing].sort(),
    earlierRates: [...earlier.values()].sort(
      (a, b) => a.currency.localeCompare(b.currency) || b.date.localeCompare(a.date),
    ),
    items,
  };
}

/**
 * Spending as a category x month grid (like a pivot table), in the report currency. Only expense lines,
 * same rules as the spending report. Rows with no spending in the range are omitted.
 */
export async function spendingMatrix(
  db: Conn,
  userId: string,
  from: string,
  to: string,
  currency: string,
) {
  await checkCurrency(db, currency);
  const cats = await db.select().from(categories).where(eq(categories.userId, userId));
  const kind = new Map(cats.map((c) => [c.id, c.kind]));
  const byId = new Map(cats.map((c) => [c.id, c]));
  const { conv, missing } = converter(await loadRates(db), currency);
  const lines = await spendingLines(db, userId, from, to);
  const months = monthsInRange(monthStart(from), monthStart(to)).map((m) => m.slice(0, 7));
  const cells = new Map<string, bigint[]>();
  const monthTotals = months.map(() => 0n);
  let incomplete = false;
  for (const l of lines) {
    const s = spendOf(l, kind);
    if (s === null) continue;
    const c = conv(s, l.currency, l.date);
    if (c === null) {
      incomplete = true;
      continue;
    }
    const mi = months.indexOf(l.date.slice(0, 7));
    if (mi === -1) continue;
    const cat = l.categoryId ?? '';
    if (!cells.has(cat))
      cells.set(
        cat,
        months.map(() => 0n),
      );
    cells.get(cat)![mi]! += c;
    monthTotals[mi]! += c;
  }
  const rows = [...cells]
    .map(([id, cs]) => {
      const total = cs.reduce((a, b) => a + b, 0n);
      return {
        categoryId: id || null,
        name: id ? (byId.get(id)?.name ?? 'Unknown') : 'Uncategorized',
        parentId: id ? (byId.get(id)?.parentId ?? null) : null,
        cells: cs.map(String),
        total: total.toString(),
        average: months.length ? (total / BigInt(months.length)).toString() : '0',
      };
    })
    .filter((r) => r.cells.some((x) => x !== '0'));
  rows.sort((a, b) =>
    BigInt(b.total) > BigInt(a.total)
      ? 1
      : BigInt(b.total) < BigInt(a.total)
        ? -1
        : a.name.localeCompare(b.name),
  );
  const grand = monthTotals.reduce((a, b) => a + b, 0n);
  return {
    currency,
    from,
    to,
    months,
    incomplete,
    missingRates: [...missing].sort(),
    rows,
    totals: {
      perMonth: monthTotals.map(String),
      grand: grand.toString(),
      average: months.length ? (grand / BigInt(months.length)).toString() : '0',
    },
  };
}

/** The transactions behind one matrix cell, in their original currencies (amounts shown as positive spend). */
export async function spendingMatrixDrilldown(
  db: Conn,
  userId: string,
  categoryId: string | null,
  month: string,
  /** Include the category's descendants, matching how a budget on a parent counts spending (#97). */
  tree = false,
) {
  const from = monthStart(`${month}-01`);
  const to = monthEnd(from);
  const cats = await db.select().from(categories).where(eq(categories.userId, userId));
  const kind = new Map(cats.map((c) => [c.id, c.kind]));
  const scope = tree && categoryId ? descendantsOf(cats, categoryId) : null;
  const lines = (await spendingLines(db, userId, from, to)).filter(
    (l) =>
      (scope
        ? l.categoryId !== null && scope.has(l.categoryId)
        : (l.categoryId ?? null) === categoryId) && spendOf(l, kind) !== null,
  );
  const ids = [...new Set(lines.map((l) => l.txId))];
  if (!ids.length) return { month, categoryId, lines: [] };
  const txs = await db
    .select({
      id: transactions.id,
      description: transactions.description,
      accountId: transactions.accountId,
    })
    .from(transactions)
    .where(inArray(transactions.id, ids));
  const accs = await db
    .select({ id: accounts.id, name: accounts.name })
    .from(accounts)
    .where(eq(accounts.userId, userId));
  const txById = new Map(txs.map((t) => [t.id, t]));
  const accById = new Map(accs.map((a) => [a.id, a.name]));
  const out = lines.map((l) => ({
    transactionId: l.txId,
    date: l.date,
    currency: l.currency,
    amount: spendOf(l, kind)!.toString(),
    description: txById.get(l.txId)?.description ?? null,
    accountName: accById.get(txById.get(l.txId)?.accountId ?? '') ?? null,
  }));
  out.sort((a, b) => (a.date < b.date ? 1 : -1));
  return { month, categoryId, lines: out };
}

// -------------------------------------------------------------------- budgets
export type BudgetRow = typeof budgets.$inferSelect;
export const budgetDto = (b: BudgetRow) => ({
  id: b.id,
  categoryId: b.categoryId,
  currency: b.currency,
  amount: b.amount.toString(),
  period: b.period,
  startsOn: b.startsOn,
  endsOn: b.endsOn,
  rollover: b.rollover,
});

export interface BudgetInput {
  categoryId: string;
  currency: string;
  amount: bigint;
  startsOn: string;
  endsOn?: string | null | undefined;
  rollover?: boolean | undefined;
}

async function validateBudget(db: Conn, userId: string, i: BudgetInput) {
  if (i.amount <= 0n) throw new HttpError(422, 'Budget amount must be positive');
  const [c] = await db
    .select()
    .from(categories)
    .where(and(eq(categories.id, i.categoryId), eq(categories.userId, userId)));
  if (!c) throw new HttpError(422, 'Unknown category');
  if (c.kind !== 'expense') throw new HttpError(422, 'Budgets apply to expense categories');
  await checkCurrency(db, i.currency);
  if (i.endsOn && i.endsOn < i.startsOn)
    throw new HttpError(422, 'End date is before the start date');
}

export async function createBudget(db: Db, userId: string, i: BudgetInput) {
  const v = { ...i, startsOn: monthStart(i.startsOn) };
  await validateBudget(db, userId, v);
  const [row] = await db
    .insert(budgets)
    .values({
      id: uuidv7(),
      userId,
      categoryId: v.categoryId,
      currency: v.currency,
      amount: v.amount,
      startsOn: v.startsOn,
      endsOn: v.endsOn ?? null,
      rollover: v.rollover ?? false,
    })
    .returning();
  return row!;
}

export async function getBudget(db: Conn, userId: string, id: string) {
  const [b] = await db
    .select()
    .from(budgets)
    .where(and(eq(budgets.id, id), eq(budgets.userId, userId)));
  if (!b) throw new HttpError(404, 'Budget not found');
  return b;
}

export async function patchBudget(
  db: Db,
  userId: string,
  id: string,
  p: { [K in keyof BudgetInput]?: BudgetInput[K] | undefined },
) {
  const cur = await getBudget(db, userId, id);
  const v: BudgetInput = {
    categoryId: p.categoryId ?? cur.categoryId,
    currency: p.currency ?? cur.currency,
    amount: p.amount ?? cur.amount,
    startsOn: monthStart(p.startsOn ?? cur.startsOn),
    endsOn: p.endsOn !== undefined ? p.endsOn : cur.endsOn,
    rollover: p.rollover ?? cur.rollover,
  };
  await validateBudget(db, userId, v);
  const [row] = await db
    .update(budgets)
    .set({
      ...v,
      endsOn: v.endsOn ?? null,
      rollover: v.rollover ?? false,
      updatedAt: new Date().toISOString(),
    })
    .where(eq(budgets.id, id))
    .returning();
  return row!;
}

export async function deleteBudget(db: Db, userId: string, id: string) {
  await getBudget(db, userId, id);
  await db.delete(budgets).where(eq(budgets.id, id));
}

export const listBudgets = (db: Conn, userId: string) =>
  db.select().from(budgets).where(eq(budgets.userId, userId)).orderBy(asc(budgets.startsOn));

/**
 * Budget status per month. Spending is converted into each budget's own currency at the rate on every transaction's date.
 * A budget on a parent category includes all of its descendants. Rollover starts at the budget's first month.
 */
export async function budgetReport(db: Conn, userId: string, from: string, to: string) {
  const all = await listBudgets(db, userId);
  const cats = await db.select().from(categories).where(eq(categories.userId, userId));
  const kind = new Map(cats.map((c) => [c.id, c.kind]));
  const table = await loadRates(db);
  const lineCache = new Map<string, Line[]>();
  const out = [];
  for (const b of all) {
    const first = b.startsOn;
    const last = b.endsOn ? monthStart(b.endsOn) : monthStart(to);
    const spanEnd = last < monthStart(to) ? last : monthStart(to);
    if (first > to || spanEnd < monthStart(from)) continue;
    const key = `${first}|${monthEnd(spanEnd)}`;
    if (!lineCache.has(key))
      lineCache.set(key, await spendingLines(db, userId, first, monthEnd(spanEnd)));
    const cat = descendantsOf(cats, b.categoryId);
    const { conv, missing } = converter(table, b.currency);
    const spentBy = new Map<string, bigint>();
    let incomplete = false;
    for (const l of lineCache.get(key)!) {
      if (!l.categoryId || !cat.has(l.categoryId)) continue;
      const s = spendOf(l, kind);
      if (s === null) continue;
      const c = conv(s, l.currency, l.date);
      if (c === null) {
        incomplete = true;
        continue;
      }
      const m = monthStart(l.date);
      spentBy.set(m, (spentBy.get(m) ?? 0n) + c);
    }
    const months = monthsInRange(first, monthEnd(spanEnd)).map((m) => ({
      month: m,
      spent: spentBy.get(m) ?? 0n,
    }));
    const status = budgetStatus(b.amount, months, b.rollover).filter(
      (s) => s.month >= monthStart(from) && s.month <= to,
    );
    out.push({
      ...budgetDto(b),
      incomplete,
      missingRates: [...missing].sort(),
      months: status.map((s) => ({
        month: s.month,
        amount: s.amount.toString(),
        carryIn: s.carryIn.toString(),
        available: s.available.toString(),
        spent: s.spent.toString(),
        remaining: s.remaining.toString(),
      })),
    });
  }
  return { from, to, budgets: out };
}

/**
 * Yearly budget grid (#97): one row per budget, 12 month cells, built from budgetReport so the numbers
 * match the monthly view (rollover included). A cell is null for months outside the budget's span.
 * The year total sums each month's own budget amount and spending; carry-in is shown per cell.
 */
export async function budgetYearly(db: Conn, userId: string, year: number) {
  const y = String(year).padStart(4, '0');
  const rep = await budgetReport(db, userId, `${y}-01-01`, `${y}-12-31`);
  const cats = await db.select().from(categories).where(eq(categories.userId, userId));
  const name = new Map(cats.map((c) => [c.id, c.name]));
  const budgets = rep.budgets.map((b) => {
    const byMonth = new Map(b.months.map((m) => [m.month, m]));
    const cells = Array.from({ length: 12 }, (_, i) => {
      const m = byMonth.get(`${y}-${String(i + 1).padStart(2, '0')}-01`);
      return m ?? null;
    });
    let amount = 0n;
    let spent = 0n;
    for (const c of cells) {
      if (!c) continue;
      amount += BigInt(c.amount);
      spent += BigInt(c.spent);
    }
    return {
      id: b.id,
      categoryId: b.categoryId,
      categoryName: name.get(b.categoryId) ?? '',
      currency: b.currency,
      rollover: b.rollover,
      incomplete: b.incomplete,
      missingRates: b.missingRates,
      cells,
      total: {
        amount: amount.toString(),
        spent: spent.toString(),
        variance: (amount - spent).toString(),
      },
    };
  });
  return { year, budgets };
}

export interface BudgetVsActualRow {
  categoryId: string;
  name: string;
  isArchived: boolean;
  /** Budgeted for the month (minor units, base currency), with rollover carry; null when it could not be converted. */
  budget: string | null;
  /** Actual spending (minor units, base currency). */
  actual: string;
  /** budget - actual; null when budget is null. Positive is under budget. */
  variance: string | null;
  /** actual / budget * 100, one decimal; null when there is no budget. */
  percentUsed: number | null;
}

/**
 * Monthly budget vs actual by category, in the user's base currency (#74). Rows cover every budget that
 * spans the month (using the same rollover semantics as budgetReport) plus expense categories with activity
 * but no budget. Archived categories appear only when they have a budget or activity in the month.
 */
export async function budgetVsActual(db: Conn, userId: string, month: string) {
  const from = monthStart(month);
  const to = monthEnd(month);
  const [u] = await db
    .select({ baseCurrency: users.baseCurrency })
    .from(users)
    .where(eq(users.id, userId));
  if (!u) throw new HttpError(404, 'User not found');
  const base = u.baseCurrency;
  const all = await listBudgets(db, userId);
  const cats = await db.select().from(categories).where(eq(categories.userId, userId));
  const kind = new Map(cats.map((c) => [c.id, c.kind]));
  const catById = new Map(cats.map((c) => [c.id, c]));
  const table = await loadRates(db);
  const toBase = converter(table, base);
  let incomplete = false;

  const rows: BudgetVsActualRow[] = [];
  const covered = new Set<string>();
  const lineCache = new Map<string, Line[]>();
  for (const b of all) {
    const first = b.startsOn;
    const last = b.endsOn ? monthStart(b.endsOn) : from;
    const spanEnd = last < from ? last : from;
    if (first > to || spanEnd < from) continue;
    const key = `${first}|${monthEnd(spanEnd)}`;
    if (!lineCache.has(key))
      lineCache.set(key, await spendingLines(db, userId, first, monthEnd(spanEnd)));
    const cat = descendantsOf(cats, b.categoryId);
    for (const id of cat) covered.add(id);
    // Carry-aware monthly amounts in the budget's own currency, same semantics as budgetReport.
    const inBudget = converter(table, b.currency);
    const spentBy = new Map<string, bigint>();
    for (const l of lineCache.get(key)!) {
      if (!l.categoryId || !cat.has(l.categoryId)) continue;
      const s = spendOf(l, kind);
      if (s === null) continue;
      const c = inBudget.conv(s, l.currency, l.date);
      if (c === null) {
        incomplete = true;
        continue;
      }
      const m = monthStart(l.date);
      spentBy.set(m, (spentBy.get(m) ?? 0n) + c);
    }
    const status = budgetStatus(
      b.amount,
      monthsInRange(first, monthEnd(spanEnd)).map((m) => ({
        month: m,
        spent: spentBy.get(m) ?? 0n,
      })),
      b.rollover,
    ).find((s) => s.month === from);
    const available = status?.available ?? b.amount;
    const budgetBase = toBase.conv(available, b.currency, to);
    let actual = 0n;
    for (const l of lineCache.get(key)!)
      if (l.categoryId && cat.has(l.categoryId) && l.date >= from && l.date <= to) {
        const s = spendOf(l, kind);
        if (s === null) continue;
        const c = toBase.conv(s, l.currency, l.date);
        if (c === null) {
          incomplete = true;
          continue;
        }
        actual += c;
      }
    const meta = catById.get(b.categoryId);
    rows.push({
      categoryId: b.categoryId,
      name: meta?.name ?? '?',
      isArchived: meta?.isArchived ?? false,
      budget: budgetBase === null ? null : budgetBase.toString(),
      actual: actual.toString(),
      variance: budgetBase === null ? null : (budgetBase - actual).toString(),
      percentUsed:
        budgetBase === null || budgetBase === 0n
          ? null
          : Math.round((Number(actual) / Number(budgetBase)) * 1000) / 10, // float-ok: percent display ratio
    });
  }
  // Expense categories with activity but no budget in the month.
  const monthLines = await spendingLines(db, userId, from, to);
  const activityBy = new Map<string, bigint>();
  for (const l of monthLines) {
    if (!l.categoryId || covered.has(l.categoryId)) continue;
    const s = spendOf(l, kind);
    if (s === null) continue;
    const c = toBase.conv(s, l.currency, l.date);
    if (c === null) {
      incomplete = true;
      continue;
    }
    activityBy.set(l.categoryId, (activityBy.get(l.categoryId) ?? 0n) + c);
  }
  for (const [categoryId, actual] of activityBy) {
    const meta = catById.get(categoryId);
    if (!meta) continue;
    rows.push({
      categoryId,
      name: meta.name,
      isArchived: meta.isArchived,
      budget: '0',
      actual: actual.toString(),
      variance: (-actual).toString(),
      percentUsed: null,
    });
  }
  rows.sort((a, b) => {
    // Compare as bigint: the difference of two amounts can exceed 2^53 (A5/#384).
    const d = BigInt(b.actual) - BigInt(a.actual);
    return d > 0n ? 1 : d < 0n ? -1 : a.name.localeCompare(b.name);
  });
  const totalBudget = rows.reduce((sum, r) => sum + BigInt(r.budget ?? 0n), 0n);
  const totalActual = rows.reduce((sum, r) => sum + BigInt(r.actual), 0n);
  return {
    month: from,
    currency: base,
    rows,
    totals: {
      budget: totalBudget.toString(),
      actual: totalActual.toString(),
      variance: (totalBudget - totalActual).toString(),
      percentUsed:
        totalBudget === 0n
          ? null
          : Math.round((Number(totalActual) / Number(totalBudget)) * 1000) / 10, // float-ok: percent display ratio
    },
    incomplete,
    missingRates: [...toBase.missing].sort(),
  };
}

// ------------------------------------------------------------- reconciliation
export type AssertionRow = typeof balanceAssertions.$inferSelect;

async function assertionDto(db: Db, acc: AccountRow, a: AssertionRow, clearedOnly: boolean) {
  const computed = await accountBalance(db, acc, a.asOf, clearedOnly);
  const c = computed.balance === null ? null : BigInt(computed.balance);
  return {
    id: a.id,
    accountId: a.accountId,
    asOf: a.asOf,
    asserted: a.balance.toString(),
    computed: c === null ? null : c.toString(),
    difference: c === null ? null : (a.balance - c).toString(),
    clearedOnly,
  };
}

export async function upsertAssertion(db: Db, acc: AccountRow, asOf: string, balance: bigint) {
  if (acc.valuationMode === 'manual')
    throw new HttpError(
      409,
      'Manual-valuation accounts are not reconciled; add a valuation instead',
    );
  const [row] = await db
    .insert(balanceAssertions)
    .values({ id: uuidv7(), accountId: acc.id, asOf, balance })
    .onConflictDoUpdate({
      target: [balanceAssertions.accountId, balanceAssertions.asOf],
      set: { balance, updatedAt: new Date().toISOString() },
    })
    .returning();
  return assertionDto(db, acc, row!, false);
}

export async function listAssertions(db: Db, acc: AccountRow, clearedOnly: boolean) {
  const rows = await db
    .select()
    .from(balanceAssertions)
    .where(eq(balanceAssertions.accountId, acc.id))
    .orderBy(sql`${balanceAssertions.asOf} desc`);
  return Promise.all(rows.map((r) => assertionDto(db, acc, r, clearedOnly)));
}

export async function deleteAssertion(db: Db, acc: AccountRow, id: string) {
  const r = await db
    .delete(balanceAssertions)
    .where(and(eq(balanceAssertions.id, id), eq(balanceAssertions.accountId, acc.id)))
    .returning();
  if (!r.length) throw new HttpError(404, 'Assertion not found');
}

/** The latest assertion for every account, with its difference. */
export async function reconciliationOverview(db: Db, userId: string, clearedOnly: boolean) {
  const accs = await db
    .select()
    .from(accounts)
    .where(
      and(
        eq(accounts.userId, userId),
        eq(accounts.isArchived, false),
        eq(accounts.valuationMode, 'transactions'),
      ),
    );
  const out = [];
  for (const a of accs.sort((x, y) => x.name.localeCompare(y.name))) {
    const [latest] = await db
      .select()
      .from(balanceAssertions)
      .where(eq(balanceAssertions.accountId, a.id))
      .orderBy(sql`${balanceAssertions.asOf} desc`)
      .limit(1);
    out.push({
      accountId: a.id,
      name: a.name,
      currency: a.currency,
      latest: latest ? await assertionDto(db, a, latest, clearedOnly) : null,
    });
  }
  return out;
}
