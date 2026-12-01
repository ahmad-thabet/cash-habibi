import { and, eq, inArray, sql, type SQL } from 'drizzle-orm';
import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import {
  addDays,
  addMonths,
  convert,
  defaultCurrencies,
  FxRateNotFoundError,
  money,
  parseRate,
  RATE_SCALE,
  RateTable,
} from '@cash-habibi/core';
import { todayIn } from '../clock.js';
import { currencyCode, dateStr, rateStr, sessionSecurity } from '../common.js';
import type { Database } from '../db/client.js';
import { accounts, currencies, fxRates } from '../db/schema.js';
import { requireAdmin, requireUser } from '../plugins/session.js';
import { selectedCurrencyCodes } from '../services/currencySelection.js';
import { HttpError } from '../problem.js';
import { accountValue } from '../services/reports.js';

const fmtRate = (n: bigint) => {
  const s = n.toString().padStart(11, '0');
  return `${s.slice(0, -10)}.${s.slice(-10)}`;
};

export const dashboardRoutes: FastifyPluginAsync<{ database: Database }> = async (
  app,
  { database },
) => {
  const db = database.db;
  const r = app.withTypeProvider<ZodTypeProvider>();

  async function rateTable(): Promise<RateTable> {
    const rows = await db.select().from(fxRates);
    return new RateTable(
      rows.map((x) => ({ currency: x.currency, date: x.rateDate, perUsd: parseRate(x.perUsd) })),
    );
  }

  r.get(
    '/currencies',
    {
      schema: {
        tags: ['fx'],
        security: sessionSecurity,
        querystring: z.object({ selectedOnly: z.coerce.boolean().default(false) }),
        response: {
          200: z.array(
            z.object({
              code: z.string(),
              name: z.string(),
              symbol: z.string().nullable(),
              minorUnit: z.number(),
            }),
          ),
        },
      },
    },
    async (req) => {
      const me = requireUser(req);
      let filter: SQL | undefined = eq(currencies.isActive, true);
      if (req.query.selectedOnly) {
        const selected = await selectedCurrencyCodes(db, me.id);
        // No selection yet means every active currency (backwards compatible pickers).
        if (selected.length)
          filter = and(eq(currencies.isActive, true), inArray(currencies.code, selected));
      }
      return db
        .select({
          code: currencies.code,
          name: currencies.name,
          symbol: currencies.symbol,
          minorUnit: currencies.minorUnit,
        })
        .from(currencies)
        .where(filter)
        .orderBy(currencies.code);
    },
  );

  r.get(
    '/fx/rate',
    {
      schema: {
        tags: ['fx'],
        security: sessionSecurity,
        querystring: z.object({ from: currencyCode, to: currencyCode, date: dateStr.optional() }),
        response: {
          200: z.object({ from: z.string(), to: z.string(), date: z.string(), rate: z.string() }),
        },
      },
    },
    async (req) => {
      const me = requireUser(req);
      const date = req.query.date ?? todayIn(me.timezone);
      try {
        const t = await rateTable();
        const a = t.lookup(req.query.from, date),
          b = t.lookup(req.query.to, date);
        return {
          from: req.query.from,
          to: req.query.to,
          date,
          rate: fmtRate((b.perUsd * RATE_SCALE) / a.perUsd),
        };
      } catch (e) {
        if (e instanceof FxRateNotFoundError) throw new HttpError(404, e.message);
        throw e;
      }
    },
  );

  r.put(
    '/fx/rates',
    {
      schema: {
        tags: ['fx'],
        security: sessionSecurity,
        body: z.object({ currency: currencyCode, date: dateStr, perUsd: rateStr }),
        response: { 200: z.object({ currency: z.string(), date: z.string(), perUsd: z.string() }) },
      },
    },
    async (req) => {
      requireAdmin(req); // the rate table is shared by every user
      const b = req.body;
      const known = await db
        .select({ c: currencies.code })
        .from(currencies)
        .where(eq(currencies.code, b.currency));
      if (!known.length) throw new HttpError(422, `Unknown currency: ${b.currency}`);
      if (b.currency === 'USD') throw new HttpError(422, 'USD is the base of the rate table');
      parseRate(b.perUsd);
      await db
        .insert(fxRates)
        .values({ currency: b.currency, rateDate: b.date, perUsd: b.perUsd, source: 'manual' })
        .onConflictDoUpdate({
          target: [fxRates.currency, fxRates.rateDate],
          set: { perUsd: b.perUsd, source: 'manual', updatedAt: new Date().toISOString() },
        });
      return { currency: b.currency, date: b.date, perUsd: b.perUsd };
    },
  );

  r.get(
    '/dashboard',
    {
      schema: {
        tags: ['dashboard'],
        security: sessionSecurity,
        querystring: z.object({ asOf: dateStr.optional() }),
      },
    },
    async (req) => {
      const me = requireUser(req);
      const today = req.query.asOf ?? todayIn(me.timezone);
      const base = me.baseCurrency;
      const table = await rateTable();
      const missing = new Set<string>();
      const conv = (amount: bigint, cur: string, date: string): bigint | null => {
        try {
          return convert(money(amount, cur), base, date, table, defaultCurrencies).result.amount;
        } catch (e) {
          if (e instanceof FxRateNotFoundError) {
            missing.add(e.currency);
            return null;
          }
          throw e;
        }
      };

      const accs = await db
        .select()
        .from(accounts)
        .where(and(eq(accounts.userId, me.id), eq(accounts.isArchived, false)));
      const balances: {
        accountId: string;
        name: string;
        type: string;
        currency: string;
        balance: string | null;
        includeInNetWorth: boolean;
      }[] = [];
      const byCur = new Map<string, bigint>();
      let nw: bigint | null = 0n;
      for (const a of accs) {
        const av = await accountValue(db, me.id, a, today);
        const b = { balance: av.balance === null ? null : av.balance.toString() };
        balances.push({
          accountId: a.id,
          name: a.name,
          type: a.type,
          currency: a.currency,
          balance: b.balance,
          includeInNetWorth: a.includeInNetWorth,
        });
        if (b.balance === null || !a.includeInNetWorth) continue;
        const v = BigInt(b.balance);
        byCur.set(a.currency, (byCur.get(a.currency) ?? 0n) + v);
        const c = conv(v, a.currency, today);
        nw = c === null || nw === null ? null : nw + c;
      }

      const monthStart = `${today.slice(0, 7)}-01`;
      const nextMonth = addMonths(monthStart, 1);
      const flows = await db.execute<{
        currency: string;
        posted_date: string;
        inflow: string;
        outflow: string;
      }>(sql`
      select t.currency, t.posted_date::text, coalesce(sum(t.amount) filter (where t.amount > 0), 0)::text inflow, coalesce(sum(t.amount) filter (where t.amount < 0), 0)::text outflow
      from transactions t join accounts a on a.id = t.account_id
      where t.user_id = ${me.id} and t.deleted_at is null and t.kind = 'standard' and a.include_in_net_worth
        and t.posted_date >= ${monthStart} and t.posted_date < ${nextMonth}
      group by t.currency, t.posted_date`);
      let income: bigint | null = 0n,
        expense: bigint | null = 0n;
      for (const f of flows.rows) {
        const i = conv(BigInt(f.inflow), f.currency, f.posted_date),
          o = conv(BigInt(f.outflow), f.currency, f.posted_date);
        income = i === null || income === null ? null : income + i;
        expense = o === null || expense === null ? null : expense + o;
      }
      const occ = await db.execute<{ upcoming: number; overdue: number; review: number }>(sql`
      select count(*) filter (where status = 'pending' and due_date >= ${today} and due_date <= ${addDays(today, 30)})::int upcoming,
             count(*) filter (where status = 'pending' and due_date < ${today})::int overdue,
             count(*) filter (where needs_review)::int review
      from payment_occurrences where user_id = ${me.id}`);

      return {
        asOf: today,
        baseCurrency: base,
        // null (never a guess of 1.0) when a needed rate is missing; see missingRates.
        netWorth: nw === null ? null : nw.toString(),
        missingRates: [...missing].sort(),
        balancesByCurrency: [...byCur]
          .map(([currency, balance]) => ({ currency, balance: balance.toString() }))
          .sort((a, b) => a.currency.localeCompare(b.currency)),
        accounts: balances,
        month: {
          start: monthStart,
          income: income === null ? null : income.toString(),
          expense: expense === null ? null : (-expense).toString(),
        },
        upcomingCount: occ.rows[0]?.upcoming ?? 0,
        overdueCount: occ.rows[0]?.overdue ?? 0,
        needsReviewCount: occ.rows[0]?.review ?? 0,
      };
    },
  );
};
