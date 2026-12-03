import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { cashForecast } from '../services/forecast.js';
import { cashOutlook } from '../services/outlook.js';
import { fxExposure } from '../services/fxExposure.js';
import { z } from 'zod';
import { addMonths, defaultCurrencies, monthStart } from '@cash-habibi/core';
import { todayIn } from '../clock.js';
import {
  currencyCode,
  dateStr,
  idParam,
  minorStr,
  positiveMinorStr,
  sessionSecurity,
  uuidStr,
} from '../common.js';
import type { Database } from '../db/client.js';
import { requireUser } from '../plugins/session.js';
import { getAccount } from '../services/accounts.js';
import {
  balancesByCurrency,
  budgetDto,
  budgetReport,
  budgetVsActual,
  budgetYearly,
  cashflow,
  incomeSavings,
  createBudget,
  deleteAssertion,
  deleteBudget,
  getBudget,
  listAssertions,
  listBudgets,
  suggestBudgets,
  listSnapshots,
  netWorthSeries,
  patchBudget,
  rebuildSnapshots,
  reconciliationOverview,
  spending,
  spendingMatrix,
  spendingMatrixDrilldown,
  upsertAssertion,
} from '../services/reports.js';
import {
  createSavedReport,
  customReportCsv,
  deleteSavedReport,
  getSavedReport,
  GROUPINGS,
  listSavedReports,
  MEASURES,
  patchSavedReport,
  PRESETS,
  runCustomReport,
  VIEWS,
  type ReportDefinition,
} from '../services/reportBuilder.js';

const budgetOut = z.object({
  id: z.string(),
  categoryId: z.string(),
  currency: z.string(),
  amount: z.string(),
  period: z.string(),
  startsOn: z.string(),
  endsOn: z.string().nullable(),
  rollover: z.boolean(),
});
const bool = z
  .enum(['true', 'false'])
  .default('false')
  .transform((v) => v === 'true');

export const reportRoutes: FastifyPluginAsync<{ database: Database }> = async (
  app,
  { database },
) => {
  const db = database.db;
  const r = app.withTypeProvider<ZodTypeProvider>();

  /** Default window: the current month. Display currency defaults to the user's base currency. */
  const range = (
    me: { timezone: string; baseCurrency: string },
    q: { from?: string | undefined; to?: string | undefined; currency?: string | undefined },
  ) => {
    const today = todayIn(me.timezone);
    return {
      from: q.from ?? monthStart(today),
      to: q.to ?? today,
      currency: q.currency ?? me.baseCurrency,
    };
  };
  const rq = z.object({
    from: dateStr.optional(),
    to: dateStr.optional(),
    currency: currencyCode.optional(),
  });
  const bad = (from: string, to: string) => {
    if (from > to) throw Object.assign(new Error('from is after to'), { statusCode: 422 });
  };

  r.get(
    '/reports/net-worth',
    {
      schema: {
        tags: ['reports'],
        security: sessionSecurity,
        querystring: rq.extend({ interval: z.enum(['day', 'week', 'month']).default('month') }),
      },
    },
    async (req) => {
      const me = requireUser(req);
      const q = range(me, {
        ...req.query,
        from: req.query.from ?? addMonths(todayIn(me.timezone), -12),
      });
      bad(q.from, q.to);
      return netWorthSeries(db, me.id, q.from, q.to, q.currency, req.query.interval);
    },
  );
  r.get(
    '/reports/cashflow',
    { schema: { tags: ['reports'], security: sessionSecurity, querystring: rq } },
    async (req) => {
      const me = requireUser(req);
      const q = range(me, req.query);
      bad(q.from, q.to);
      return cashflow(db, me.id, q.from, q.to, q.currency);
    },
  );
  const incQ = rq.extend({
    period: z.enum(['month', 'quarter', 'year']).default('month'),
    dividends: z.enum(['true', 'false']).default('true'),
  });
  r.get(
    '/reports/income-savings',
    { schema: { tags: ['reports'], security: sessionSecurity, querystring: incQ } },
    async (req) => {
      const me = requireUser(req);
      const q = range(me, req.query);
      bad(q.from, q.to);
      return incomeSavings(
        db,
        me.id,
        q.from,
        q.to,
        q.currency,
        req.query.period,
        req.query.dividends === 'true',
      );
    },
  );
  r.get(
    '/reports/income-savings.csv',
    { schema: { tags: ['reports'], security: sessionSecurity, querystring: incQ } },
    async (req, reply) => {
      const me = requireUser(req);
      const q = range(me, req.query);
      bad(q.from, q.to);
      const m = await incomeSavings(
        db,
        me.id,
        q.from,
        q.to,
        q.currency,
        req.query.period,
        req.query.dividends === 'true',
      );
      const digits = defaultCurrencies.digits(m.currency);
      const major = (v: string) => {
        const neg = v.startsWith('-');
        const raw = (neg ? v.slice(1) : v).padStart(digits + 1, '0');
        return `${neg ? '-' : ''}${raw.slice(0, -digits)}.${raw.slice(-digits)}`;
      };
      const lines = [
        ['period', 'income', 'dividends', 'expense', 'net', 'savings_rate_pct'].join(','),
      ];
      for (const p of m.periods)
        lines.push(
          [
            p.period,
            major(p.income),
            major(p.dividends),
            major(p.expense),
            major(p.net),
            p.savingsRate ?? '',
          ].join(','),
        );
      return reply
        .header('content-disposition', 'attachment; filename="income-savings.csv"')
        .type('text/csv; charset=utf-8')
        .send(lines.join('\n') + '\n');
    },
  );
  r.get(
    '/reports/spending',
    {
      schema: {
        tags: ['reports'],
        security: sessionSecurity,
        querystring: rq.extend({
          groupBy: z.enum(['category', 'month', 'tag', 'payee']).default('category'),
        }),
      },
    },
    async (req) => {
      const me = requireUser(req);
      const q = range(me, req.query);
      bad(q.from, q.to);
      return spending(db, me.id, q.from, q.to, q.currency, req.query.groupBy);
    },
  );
  r.get(
    '/reports/spending-matrix',
    { schema: { tags: ['reports'], security: sessionSecurity, querystring: rq } },
    async (req) => {
      const me = requireUser(req);
      const q = range(me, req.query);
      bad(q.from, q.to);
      return spendingMatrix(db, me.id, q.from, q.to, q.currency);
    },
  );
  r.get(
    '/reports/spending-matrix/drilldown',
    {
      schema: {
        tags: ['reports'],
        security: sessionSecurity,
        querystring: z.object({
          categoryId: z.string().max(64).default(''),
          month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
          tree: z.enum(['0', '1']).default('0'),
        }),
      },
    },
    async (req) =>
      spendingMatrixDrilldown(
        db,
        requireUser(req).id,
        req.query.categoryId || null,
        req.query.month,
        req.query.tree === '1',
      ),
  );
  r.get(
    '/reports/spending-matrix.csv',
    { schema: { tags: ['reports'], security: sessionSecurity, querystring: rq } },
    async (req, reply) => {
      const me = requireUser(req);
      const q = range(me, req.query);
      bad(q.from, q.to);
      const m = await spendingMatrix(db, me.id, q.from, q.to, q.currency);
      const digits = defaultCurrencies.digits(m.currency);
      const major = (v: string) => {
        const neg = v.startsWith('-');
        const raw = (neg ? v.slice(1) : v).padStart(digits + 1, '0');
        return `${neg ? '-' : ''}${raw.slice(0, -digits)}.${raw.slice(-digits)}`;
      };
      const esc = (v: string) => (/[",\n]/.test(v) ? `"${v.replaceAll('"', '""')}"` : v);
      const lines = [['category', ...m.months, 'total', 'average'].join(',')];
      for (const r of m.rows)
        lines.push(
          [esc(r.name), ...r.cells.map(major), major(r.total), major(r.average)].join(','),
        );
      lines.push(
        [
          'Total',
          ...m.totals.perMonth.map(major),
          major(m.totals.grand),
          major(m.totals.average),
        ].join(','),
      );
      return reply
        .header('content-disposition', 'attachment; filename="spending-matrix.csv"')
        .type('text/csv; charset=utf-8')
        .send(lines.join('\n') + '\n');
    },
  );
  r.get(
    '/reports/budgets',
    { schema: { tags: ['reports'], security: sessionSecurity, querystring: rq } },
    async (req) => {
      const me = requireUser(req);
      const q = range(me, req.query);
      bad(q.from, q.to);
      return budgetReport(db, me.id, q.from, q.to);
    },
  );
  r.get(
    '/reports/forecast',
    {
      schema: {
        tags: ['reports'],
        security: sessionSecurity,
        querystring: z.object({
          months: z.coerce
            .number()
            .int()
            .refine((m) => m === 3 || m === 6 || m === 12, 'months must be 3, 6 or 12')
            .default(6),
        }),
      },
    },
    async (req) => cashForecast(db, requireUser(req).id, req.query.months as 3 | 6 | 12),
  );
  r.get(
    '/reports/outlook',
    {
      schema: {
        tags: ['reports'],
        security: sessionSecurity,
        querystring: z.object({
          days: z.coerce
            .number()
            .int()
            .refine((d) => d === 30 || d === 90 || d === 365, 'days must be 30, 90 or 365')
            .default(90),
        }),
      },
    },
    async (req) => cashOutlook(db, requireUser(req).id, req.query.days as 30 | 90 | 365),
  );
  r.get(
    '/reports/fx-exposure',
    {
      schema: {
        tags: ['reports'],
        security: sessionSecurity,
        querystring: z.object({
          pct: z.coerce.number().int().min(-99).max(1000).optional(),
        }),
      },
    },
    async (req) => fxExposure(db, requireUser(req).id, req.query.pct ?? null),
  );
  const yearQ = z.object({ year: z.coerce.number().int().min(1900).max(2200) });
  r.get(
    '/reports/budgets/yearly',
    { schema: { tags: ['reports'], security: sessionSecurity, querystring: yearQ } },
    async (req) => budgetYearly(db, requireUser(req).id, req.query.year),
  );
  r.get(
    '/reports/budgets/yearly.csv',
    { schema: { tags: ['reports'], security: sessionSecurity, querystring: yearQ } },
    async (req, reply) => {
      const g = await budgetYearly(db, requireUser(req).id, req.query.year);
      const major = (v: string, cur: string) => {
        const d = defaultCurrencies.digits(cur);
        const neg = v.startsWith('-');
        const raw = (neg ? v.slice(1) : v).padStart(d + 1, '0');
        return d === 0
          ? `${neg ? '-' : ''}${raw}`
          : `${neg ? '-' : ''}${raw.slice(0, -d)}.${raw.slice(-d)}`;
      };
      const esc = (v: string) => (/[",\n]/.test(v) ? `"${v.replaceAll('"', '""')}"` : v);
      const lines = [
        ['category', 'currency', 'month', 'budget', 'actual', 'variance', 'rates_missing'].join(
          ',',
        ),
      ];
      for (const b of g.budgets) {
        const miss = b.incomplete ? 'yes' : 'no';
        b.cells.forEach((c, i) => {
          if (!c) return;
          const month = `${g.year}-${String(i + 1).padStart(2, '0')}`;
          lines.push(
            [
              esc(b.categoryName),
              b.currency,
              month,
              major(c.amount, b.currency),
              major(c.spent, b.currency),
              major(c.remaining, b.currency),
              miss,
            ].join(','),
          );
        });
        lines.push(
          [
            esc(b.categoryName),
            b.currency,
            'total',
            major(b.total.amount, b.currency),
            major(b.total.spent, b.currency),
            major(b.total.variance, b.currency),
            miss,
          ].join(','),
        );
      }
      return reply
        .header('content-disposition', `attachment; filename="budgets-${g.year}.csv"`)
        .type('text/csv; charset=utf-8')
        .send(lines.join('\n') + '\n');
    },
  );
  r.get(
    '/reports/budget-vs-actual',
    {
      schema: {
        tags: ['reports'],
        security: sessionSecurity,
        querystring: z.object({ month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/) }),
      },
    },
    async (req) => budgetVsActual(db, requireUser(req).id, req.query.month),
  );
  r.get(
    '/reports/balances-by-currency',
    { schema: { tags: ['reports'], security: sessionSecurity, querystring: rq } },
    async (req) => {
      const me = requireUser(req);
      const q = range(me, req.query);
      return balancesByCurrency(db, me.id, q.to, q.currency);
    },
  );
  r.get(
    '/reports/snapshots',
    { schema: { tags: ['reports'], security: sessionSecurity, querystring: rq } },
    async (req) => {
      const me = requireUser(req);
      return listSnapshots(
        db,
        me.id,
        req.query.currency ?? me.baseCurrency,
        req.query.from,
        req.query.to,
      );
    },
  );
  r.post(
    '/reports/snapshots/rebuild',
    {
      schema: {
        tags: ['reports'],
        security: sessionSecurity,
        body: z.object({
          from: dateStr,
          to: dateStr.optional(),
          currency: currencyCode.optional(),
        }),
      },
    },
    async (req) => {
      const me = requireUser(req);
      const to = req.body.to ?? todayIn(me.timezone);
      bad(req.body.from, to);
      return rebuildSnapshots(db, me.id, req.body.from, to, req.body.currency ?? me.baseCurrency);
    },
  );

  // ---- budgets
  const body = z.object({
    categoryId: uuidStr,
    currency: currencyCode,
    amount: positiveMinorStr,
    startsOn: dateStr,
    endsOn: dateStr.nullable().optional(),
    rollover: z.boolean().optional(),
  });
  r.get(
    '/budgets',
    {
      schema: {
        tags: ['budgets'],
        security: sessionSecurity,
        response: { 200: z.array(budgetOut) },
      },
    },
    async (req) => (await listBudgets(db, requireUser(req).id)).map(budgetDto),
  );
  r.post(
    '/budgets',
    {
      schema: { tags: ['budgets'], security: sessionSecurity, body, response: { 201: budgetOut } },
    },
    async (req, reply) =>
      reply.code(201).send(
        budgetDto(
          await createBudget(db, requireUser(req).id, {
            ...req.body,
            amount: BigInt(req.body.amount),
          }),
        ),
      ),
  );
  r.get(
    '/budgets/suggestions',
    {
      schema: {
        tags: ['budgets'],
        security: sessionSecurity,
        querystring: z.object({
          months: z.coerce.number().int().min(1).max(12).default(3),
          currency: currencyCode.optional(),
        }),
        response: {
          200: z.array(
            z.object({ categoryId: uuidStr, currency: currencyCode, amount: positiveMinorStr }),
          ),
        },
      },
    },
    async (req) => {
      const me = requireUser(req);
      return suggestBudgets(db, me.id, req.query.months, todayIn(me.timezone), req.query.currency);
    },
  );

  r.get(
    '/budgets/:id',
    {
      schema: {
        tags: ['budgets'],
        security: sessionSecurity,
        params: idParam,
        response: { 200: budgetOut },
      },
    },
    async (req) => budgetDto(await getBudget(db, requireUser(req).id, req.params.id)),
  );
  r.patch(
    '/budgets/:id',
    {
      schema: {
        tags: ['budgets'],
        security: sessionSecurity,
        params: idParam,
        body: body.partial(),
        response: { 200: budgetOut },
      },
    },
    async (req) =>
      budgetDto(
        await patchBudget(db, requireUser(req).id, req.params.id, {
          ...req.body,
          amount: req.body.amount === undefined ? undefined : BigInt(req.body.amount),
        }),
      ),
  );
  r.delete(
    '/budgets/:id',
    { schema: { tags: ['budgets'], security: sessionSecurity, params: idParam } },
    async (req, reply) => {
      await deleteBudget(db, requireUser(req).id, req.params.id);
      return reply.code(204).send();
    },
  );

  // ---- reconciliation
  r.get(
    '/reconciliation',
    {
      schema: {
        tags: ['reconciliation'],
        security: sessionSecurity,
        querystring: z.object({ clearedOnly: bool }),
      },
    },
    async (req) => reconciliationOverview(db, requireUser(req).id, req.query.clearedOnly),
  );
  r.get(
    '/accounts/:id/assertions',
    {
      schema: {
        tags: ['reconciliation'],
        security: sessionSecurity,
        params: idParam,
        querystring: z.object({ clearedOnly: bool }),
      },
    },
    async (req) =>
      listAssertions(
        db,
        await getAccount(db, requireUser(req).id, req.params.id),
        req.query.clearedOnly,
      ),
  );
  r.post(
    '/accounts/:id/assertions',
    {
      schema: {
        tags: ['reconciliation'],
        security: sessionSecurity,
        params: idParam,
        body: z.object({ asOf: dateStr, balance: minorStr }),
      },
    },
    async (req, reply) =>
      reply
        .code(201)
        .send(
          await upsertAssertion(
            db,
            await getAccount(db, requireUser(req).id, req.params.id),
            req.body.asOf,
            BigInt(req.body.balance),
          ),
        ),
  );
  r.delete(
    '/accounts/:id/assertions/:assertionId',
    {
      schema: {
        tags: ['reconciliation'],
        security: sessionSecurity,
        params: z.object({ id: uuidStr, assertionId: uuidStr }),
      },
    },
    async (req, reply) => {
      await deleteAssertion(
        db,
        await getAccount(db, requireUser(req).id, req.params.id),
        req.params.assertionId,
      );
      return reply.code(204).send();
    },
  );

  // ---- report builder
  const defSchema: z.ZodType<ReportDefinition> = z.object({
    measure: z.enum(MEASURES),
    groupBy: z.enum(GROUPINGS),
    preset: z.enum(PRESETS),
    from: dateStr.optional(),
    to: dateStr.optional(),
    filters: z
      .object({
        accountIds: z.array(uuidStr).optional(),
        categoryIds: z.array(uuidStr).optional(),
        payeeIds: z.array(uuidStr).optional(),
        tagIds: z.array(uuidStr).optional(),
      })
      .optional(),
    view: z.enum(VIEWS).default('table'),
  });
  const runIt = async (req: { headers: unknown }, def: ReportDefinition, currency?: string) => {
    const me = requireUser(req as never);
    return {
      me,
      result: await runCustomReport(
        db,
        me.id,
        def,
        currency ?? me.baseCurrency,
        todayIn(me.timezone),
      ),
    };
  };
  const sendCsv = (
    reply: { header: (k: string, v: string) => unknown; send: (b: string) => unknown },
    filename: string,
    csv: string,
  ) => {
    reply.header('content-type', 'text/csv; charset=utf-8');
    reply.header('content-disposition', `attachment; filename="${filename}"`);
    return reply.send(csv);
  };
  r.post(
    '/reports/custom/run',
    {
      schema: {
        tags: ['reports'],
        security: sessionSecurity,
        body: z.object({ definition: defSchema, currency: currencyCode.optional() }),
      },
    },
    async (req) => (await runIt(req, req.body.definition, req.body.currency)).result,
  );
  r.post(
    '/reports/custom/run.csv',
    {
      schema: {
        tags: ['reports'],
        security: sessionSecurity,
        body: z.object({ definition: defSchema, currency: currencyCode.optional() }),
      },
    },
    async (req, reply) =>
      sendCsv(
        reply,
        'report.csv',
        customReportCsv((await runIt(req, req.body.definition, req.body.currency)).result),
      ),
  );

  const savedOut = z.object({
    id: z.string(),
    name: z.string(),
    definition: z.unknown(),
    createdAt: z.string(),
    updatedAt: z.string(),
  });
  const savedBody = z.object({ name: z.string().trim().min(1).max(80), definition: defSchema });
  r.get(
    '/saved-reports',
    {
      schema: {
        tags: ['reports'],
        security: sessionSecurity,
        response: { 200: z.array(savedOut) },
      },
    },
    async (req) => listSavedReports(db, requireUser(req).id),
  );
  r.post(
    '/saved-reports',
    {
      schema: {
        tags: ['reports'],
        security: sessionSecurity,
        body: savedBody,
        response: { 201: savedOut },
      },
    },
    async (req, reply) =>
      reply
        .code(201)
        .send(await createSavedReport(db, requireUser(req).id, req.body.name, req.body.definition)),
  );
  r.get(
    '/saved-reports/:id',
    {
      schema: {
        tags: ['reports'],
        security: sessionSecurity,
        params: idParam,
        response: { 200: savedOut },
      },
    },
    async (req) => getSavedReport(db, requireUser(req).id, req.params.id),
  );
  r.patch(
    '/saved-reports/:id',
    {
      schema: {
        tags: ['reports'],
        security: sessionSecurity,
        params: idParam,
        body: savedBody.partial(),
        response: { 200: savedOut },
      },
    },
    async (req) => patchSavedReport(db, requireUser(req).id, req.params.id, req.body),
  );
  r.delete(
    '/saved-reports/:id',
    { schema: { tags: ['reports'], security: sessionSecurity, params: idParam } },
    async (req, reply) => {
      await deleteSavedReport(db, requireUser(req).id, req.params.id);
      return reply.code(204).send();
    },
  );
  r.get(
    '/saved-reports/:id/run',
    {
      schema: {
        tags: ['reports'],
        security: sessionSecurity,
        params: idParam,
        querystring: z.object({ currency: currencyCode.optional() }),
      },
    },
    async (req) => {
      const me = requireUser(req);
      const saved = await getSavedReport(db, me.id, req.params.id);
      return runCustomReport(
        db,
        me.id,
        saved.definition,
        req.query.currency ?? me.baseCurrency,
        todayIn(me.timezone),
      );
    },
  );
  r.get(
    '/saved-reports/:id/run.csv',
    {
      schema: {
        tags: ['reports'],
        security: sessionSecurity,
        params: idParam,
        querystring: z.object({ currency: currencyCode.optional() }),
      },
    },
    async (req, reply) => {
      const me = requireUser(req);
      const saved = await getSavedReport(db, me.id, req.params.id);
      const result = await runCustomReport(
        db,
        me.id,
        saved.definition,
        req.query.currency ?? me.baseCurrency,
        todayIn(me.timezone),
      );
      return sendCsv(
        reply,
        `${saved.name.replace(/[^a-z0-9-_]+/gi, '-').toLowerCase()}.csv`,
        customReportCsv(result),
      );
    },
  );
};
