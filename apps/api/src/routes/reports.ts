import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { addMonths, defaultCurrencies, monthStart, todayIn } from '@ledger/core';
import { currencyCode, dateStr, idParam, minorStr, positiveMinorStr, uuidStr } from '../common.js';
import type { Database } from '../db/client.js';
import { requireUser } from '../plugins/session.js';
import { getAccount } from '../services/accounts.js';
import {
  balancesByCurrency, budgetDto, budgetReport, cashflow, createBudget, deleteAssertion, deleteBudget, getBudget, listAssertions, listBudgets, listSnapshots, netWorthSeries,
  patchBudget, rebuildSnapshots, reconciliationOverview, spending, spendingMatrix, spendingMatrixDrilldown, upsertAssertion,
} from '../services/reports.js';

const budgetOut = z.object({ id: z.string(), categoryId: z.string(), currency: z.string(), amount: z.string(), period: z.string(), startsOn: z.string(), endsOn: z.string().nullable(), rollover: z.boolean() });
const bool = z.enum(['true', 'false']).default('false').transform((v) => v === 'true');

export const reportRoutes: FastifyPluginAsync<{ database: Database }> = async (app, { database }) => {
  const db = database.db;
  const r = app.withTypeProvider<ZodTypeProvider>();
  const sec = [{ session: [] }];

  /** Default window: the current month. Display currency defaults to the user's base currency. */
  const range = (me: { timezone: string; baseCurrency: string }, q: { from?: string | undefined; to?: string | undefined; currency?: string | undefined }) => {
    const today = todayIn(me.timezone);
    return { from: q.from ?? monthStart(today), to: q.to ?? today, currency: q.currency ?? me.baseCurrency };
  };
  const rq = z.object({ from: dateStr.optional(), to: dateStr.optional(), currency: currencyCode.optional() });
  const bad = (from: string, to: string) => { if (from > to) throw Object.assign(new Error('from is after to'), { statusCode: 422 }); };

  r.get('/reports/net-worth', { schema: { tags: ['reports'], security: sec, querystring: rq.extend({ interval: z.enum(['day', 'week', 'month']).default('month') }) } }, async (req) => {
    const me = requireUser(req);
    const q = range(me, { ...req.query, from: req.query.from ?? addMonths(todayIn(me.timezone), -12) });
    bad(q.from, q.to);
    return netWorthSeries(db, me.id, q.from, q.to, q.currency, req.query.interval);
  });
  r.get('/reports/cashflow', { schema: { tags: ['reports'], security: sec, querystring: rq } }, async (req) => {
    const me = requireUser(req);
    const q = range(me, req.query);
    bad(q.from, q.to);
    return cashflow(db, me.id, q.from, q.to, q.currency);
  });
  r.get('/reports/spending', { schema: { tags: ['reports'], security: sec, querystring: rq.extend({ groupBy: z.enum(['category', 'month', 'tag', 'payee']).default('category') }) } }, async (req) => {
    const me = requireUser(req);
    const q = range(me, req.query);
    bad(q.from, q.to);
    return spending(db, me.id, q.from, q.to, q.currency, req.query.groupBy);
  });
  r.get('/reports/spending-matrix', { schema: { tags: ['reports'], security: sec, querystring: rq } }, async (req) => {
    const me = requireUser(req);
    const q = range(me, req.query);
    bad(q.from, q.to);
    return spendingMatrix(db, me.id, q.from, q.to, q.currency);
  });
  r.get('/reports/spending-matrix/drilldown', {
    schema: { tags: ['reports'], security: sec, querystring: z.object({ categoryId: z.string().max(64).default(''), month: z.string().regex(/^\d{4}-\d{2}$/) }) },
  }, async (req) => spendingMatrixDrilldown(db, requireUser(req).id, req.query.categoryId || null, req.query.month));
  r.get('/reports/spending-matrix.csv', { schema: { tags: ['reports'], security: sec, querystring: rq } }, async (req, reply) => {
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
    for (const r of m.rows) lines.push([esc(r.name), ...r.cells.map(major), major(r.total), major(r.average)].join(','));
    lines.push(['Total', ...m.totals.perMonth.map(major), major(m.totals.grand), major(m.totals.average)].join(','));
    return reply.header('content-disposition', 'attachment; filename="spending-matrix.csv"').type('text/csv; charset=utf-8').send(lines.join('\n') + '\n');
  });
  r.get('/reports/budgets', { schema: { tags: ['reports'], security: sec, querystring: rq } }, async (req) => {
    const me = requireUser(req);
    const q = range(me, req.query);
    bad(q.from, q.to);
    return budgetReport(db, me.id, q.from, q.to);
  });
  r.get('/reports/balances-by-currency', { schema: { tags: ['reports'], security: sec, querystring: rq } }, async (req) => {
    const me = requireUser(req);
    const q = range(me, req.query);
    return balancesByCurrency(db, me.id, q.to, q.currency);
  });
  r.get('/reports/snapshots', { schema: { tags: ['reports'], security: sec, querystring: rq } }, async (req) => {
    const me = requireUser(req);
    return listSnapshots(db, me.id, req.query.currency ?? me.baseCurrency, req.query.from, req.query.to);
  });
  r.post('/reports/snapshots/rebuild', { schema: { tags: ['reports'], security: sec, body: z.object({ from: dateStr, to: dateStr.optional(), currency: currencyCode.optional() }) } }, async (req) => {
    const me = requireUser(req);
    const to = req.body.to ?? todayIn(me.timezone);
    bad(req.body.from, to);
    return rebuildSnapshots(db, me.id, req.body.from, to, req.body.currency ?? me.baseCurrency);
  });

  // ---- budgets
  const body = z.object({ categoryId: uuidStr, currency: currencyCode, amount: positiveMinorStr, startsOn: dateStr, endsOn: dateStr.nullable().optional(), rollover: z.boolean().optional() });
  r.get('/budgets', { schema: { tags: ['budgets'], security: sec, response: { 200: z.array(budgetOut) } } }, async (req) => (await listBudgets(db, requireUser(req).id)).map(budgetDto));
  r.post('/budgets', { schema: { tags: ['budgets'], security: sec, body, response: { 201: budgetOut } } }, async (req, reply) =>
    reply.code(201).send(budgetDto(await createBudget(db, requireUser(req).id, { ...req.body, amount: BigInt(req.body.amount) }))));
  r.get('/budgets/:id', { schema: { tags: ['budgets'], security: sec, params: idParam, response: { 200: budgetOut } } }, async (req) => budgetDto(await getBudget(db, requireUser(req).id, req.params.id)));
  r.patch('/budgets/:id', { schema: { tags: ['budgets'], security: sec, params: idParam, body: body.partial(), response: { 200: budgetOut } } }, async (req) =>
    budgetDto(await patchBudget(db, requireUser(req).id, req.params.id, { ...req.body, amount: req.body.amount === undefined ? undefined : BigInt(req.body.amount) })));
  r.delete('/budgets/:id', { schema: { tags: ['budgets'], security: sec, params: idParam } }, async (req, reply) => {
    await deleteBudget(db, requireUser(req).id, req.params.id);
    return reply.code(204).send();
  });

  // ---- reconciliation
  r.get('/reconciliation', { schema: { tags: ['reconciliation'], security: sec, querystring: z.object({ clearedOnly: bool }) } }, async (req) =>
    reconciliationOverview(db, requireUser(req).id, req.query.clearedOnly));
  r.get('/accounts/:id/assertions', { schema: { tags: ['reconciliation'], security: sec, params: idParam, querystring: z.object({ clearedOnly: bool }) } }, async (req) =>
    listAssertions(db, await getAccount(db, requireUser(req).id, req.params.id), req.query.clearedOnly));
  r.post('/accounts/:id/assertions', { schema: { tags: ['reconciliation'], security: sec, params: idParam, body: z.object({ asOf: dateStr, balance: minorStr }) } }, async (req, reply) =>
    reply.code(201).send(await upsertAssertion(db, await getAccount(db, requireUser(req).id, req.params.id), req.body.asOf, BigInt(req.body.balance))));
  r.delete('/accounts/:id/assertions/:assertionId', { schema: { tags: ['reconciliation'], security: sec, params: z.object({ id: uuidStr, assertionId: uuidStr }) } }, async (req, reply) => {
    await deleteAssertion(db, await getAccount(db, requireUser(req).id, req.params.id), req.params.assertionId);
    return reply.code(204).send();
  });
};
