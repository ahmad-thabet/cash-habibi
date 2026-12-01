import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { defaultCurrencies } from '@cash-habibi/core';
import { todayIn } from '../clock.js';
import {
  currencyCode,
  dateStr,
  idParam,
  positiveMinorStr,
  sessionSecurity,
  uuidStr,
} from '../common.js';
import type { Config } from '../config.js';
import type { Database } from '../db/client.js';
import { requireUser } from '../plugins/session.js';
import {
  compareCostBasis,
  computePositions,
  getCostBasisConfig,
  listLots,
  previewSplit,
  saveCostBasisConfig,
  setLotAllocations,
  createEvent,
  createInstrument,
  createInvestmentTransfer,
  deleteEvent,
  deleteInstrument,
  eventDto,
  getEvent,
  allocation,
  getInstrument,
  instrumentDto,
  listEvents,
  listInstruments,
  patchEvent,
  patchInstrument,
  performance,
  yearlySummary,
} from '../services/investments.js';
import { getProviderSettings } from '../services/providers.js';
import { listPrices, refreshPrices, setPrice } from '../services/prices.js';

const decimal = z.string().regex(/^\d{1,18}(\.\d{1,10})?$/, 'Decimal with at most 10 places');
const eventType = z.enum([
  'buy',
  'sell',
  'dividend',
  'split',
  'fee',
  'transfer_in',
  'transfer_out',
  'opening_position',
]);
const instOut = z.object({
  id: z.string(),
  symbol: z.string(),
  name: z.string(),
  type: z.string(),
  currency: z.string(),
  exchange: z.string().nullable(),
  priceSource: z.string().nullable(),
  sourceSymbol: z.string().nullable(),
  shared: z.boolean(),
});
const allocBucket = z.object({
  value: z.string(),
  pct: z.string().nullable(),
});
const allocOut = z.object({
  asOf: z.string(),
  baseCurrency: z.string(),
  missingRates: z.array(z.string()),
  unpricedPositions: z.number(),
  archivedPositions: z.number(),
  total: z.string(),
  byType: z.array(allocBucket.extend({ type: z.string() })),
  byCurrency: z.array(allocBucket.extend({ currency: z.string() })),
});
const evOut = z.object({
  id: z.string(),
  accountId: z.string(),
  instrumentId: z.string(),
  type: z.string(),
  tradeDate: z.string(),
  quantity: z.string().nullable(),
  splitRatio: z.string().nullable(),
  unitPrice: z.string().nullable(),
  grossAmount: z.string().nullable(),
  feeAmount: z.string(),
  fxRate: z.string().nullable(),
  cashTransactionId: z.string().nullable(),
  notes: z.string().nullable(),
});
const instType = z.enum(['stock', 'etf', 'fund', 'bond', 'crypto', 'commodity', 'other']);
const source = z.enum(['yahoo', 'coingecko', 'manual']);
const instBody = z.object({
  symbol: z.string().trim().min(1).max(40),
  name: z.string().trim().min(1).max(200),
  type: instType,
  currency: currencyCode,
  exchange: z.string().trim().max(40).nullable().optional(),
  priceSource: source.optional(),
  sourceSymbol: z.string().trim().max(100).nullable().optional(),
});
const evBody = z.object({
  accountId: uuidStr,
  instrumentId: uuidStr,
  type: eventType,
  tradeDate: dateStr,
  quantity: decimal.nullable().optional(),
  splitRatio: decimal.nullable().optional(),
  unitPrice: decimal.nullable().optional(),
  grossAmount: positiveMinorStr.nullable().optional(),
  feeAmount: z
    .string()
    .regex(/^\d{1,18}$/)
    .optional(),
  fxRate: decimal.nullable().optional(),
  notes: z.string().max(2000).nullable().optional(),
});
const big = (v: string | null | undefined) => (v === null || v === undefined ? v : BigInt(v));

export const investmentRoutes: FastifyPluginAsync<{ database: Database; config: Config }> = async (
  app,
  { database, config },
) => {
  const db = database.db;
  const r = app.withTypeProvider<ZodTypeProvider>();
  const tags = ['investments'];

  r.get(
    '/instruments',
    { schema: { tags, security: sessionSecurity, response: { 200: z.array(instOut) } } },
    async (req) => (await listInstruments(db, requireUser(req).id)).map(instrumentDto),
  );
  r.post(
    '/instruments',
    { schema: { tags, security: sessionSecurity, body: instBody, response: { 201: instOut } } },
    async (req, reply) =>
      reply
        .code(201)
        .send(instrumentDto(await createInstrument(db, requireUser(req).id, req.body))),
  );
  r.get(
    '/instruments/:id',
    { schema: { tags, security: sessionSecurity, params: idParam, response: { 200: instOut } } },
    async (req) => instrumentDto(await getInstrument(db, requireUser(req).id, req.params.id)),
  );
  r.patch(
    '/instruments/:id',
    {
      schema: {
        tags,
        security: sessionSecurity,
        params: idParam,
        body: instBody.partial(),
        response: { 200: instOut },
      },
    },
    async (req) =>
      instrumentDto(await patchInstrument(db, requireUser(req).id, req.params.id, req.body)),
  );
  r.delete(
    '/instruments/:id',
    { schema: { tags, security: sessionSecurity, params: idParam } },
    async (req, reply) => {
      await deleteInstrument(db, requireUser(req).id, req.params.id);
      return reply.code(204).send();
    },
  );

  r.get(
    '/investment-events',
    {
      schema: {
        tags,
        security: sessionSecurity,
        querystring: z.object({
          accountId: uuidStr.optional(),
          instrumentId: uuidStr.optional(),
          type: eventType.optional(),
          from: dateStr.optional(),
          to: dateStr.optional(),
        }),
        response: { 200: z.array(evOut) },
      },
    },
    async (req) => (await listEvents(db, requireUser(req).id, req.query)).map(eventDto),
  );
  r.post(
    '/investment-events',
    { schema: { tags, security: sessionSecurity, body: evBody, response: { 201: evOut } } },
    async (req, reply) => {
      const b = req.body;
      return reply.code(201).send(
        eventDto(
          await createEvent(db, requireUser(req).id, {
            ...b,
            grossAmount: big(b.grossAmount) as bigint | null | undefined,
            feeAmount: b.feeAmount === undefined ? undefined : BigInt(b.feeAmount),
          }),
        ),
      );
    },
  );
  r.get(
    '/investment-events/:id',
    { schema: { tags, security: sessionSecurity, params: idParam, response: { 200: evOut } } },
    async (req) => eventDto(await getEvent(db, requireUser(req).id, req.params.id)),
  );
  r.patch(
    '/investment-events/:id',
    {
      schema: {
        tags,
        security: sessionSecurity,
        params: idParam,
        body: evBody.omit({ accountId: true, instrumentId: true, type: true }).partial(),
        response: { 200: evOut },
      },
    },
    async (req) => {
      const b = req.body;
      return eventDto(
        await patchEvent(db, requireUser(req).id, req.params.id, {
          ...b,
          grossAmount: big(b.grossAmount) as bigint | null | undefined,
          feeAmount: b.feeAmount === undefined ? undefined : BigInt(b.feeAmount),
        }),
      );
    },
  );
  r.delete(
    '/investment-events/:id',
    { schema: { tags, security: sessionSecurity, params: idParam } },
    async (req, reply) => {
      await deleteEvent(db, requireUser(req).id, req.params.id);
      return reply.code(204).send();
    },
  );
  r.post(
    '/investment-transfers',
    {
      schema: {
        tags,
        security: sessionSecurity,
        body: z.object({
          fromAccountId: uuidStr,
          toAccountId: uuidStr,
          instrumentId: uuidStr,
          tradeDate: dateStr,
          quantity: decimal,
          notes: z.string().max(2000).nullable().optional(),
        }),
        response: { 201: z.object({ out: evOut, in: evOut, costBasis: z.string() }) },
      },
    },
    async (req, reply) => {
      const t = await createInvestmentTransfer(db, requireUser(req).id, req.body);
      return reply
        .code(201)
        .send({ out: eventDto(t.out), in: eventDto(t.in), costBasis: t.costBasis.toString() });
    },
  );

  r.get(
    '/positions',
    {
      schema: {
        tags,
        security: sessionSecurity,
        querystring: z.object({ asOf: dateStr.optional(), accountId: uuidStr.optional() }),
      },
    },
    async (req) => {
      const me = requireUser(req);
      return computePositions(
        db,
        me.id,
        req.query.asOf ?? todayIn(me.timezone),
        req.query.accountId,
      );
    },
  );
  const yearQ = z.object({
    year: z.coerce.number().int().min(1970).max(2200).optional(),
    accountId: uuidStr.optional(),
  });
  r.get(
    '/investments/yearly',
    { schema: { tags, security: sessionSecurity, querystring: yearQ } },
    async (req) => {
      const me = requireUser(req);
      const year = req.query.year ?? Number(todayIn(me.timezone).slice(0, 4));
      return yearlySummary(db, me.id, year, req.query.accountId);
    },
  );
  r.get(
    '/investments/yearly.csv',
    { schema: { tags, security: sessionSecurity, querystring: yearQ } },
    async (req, reply) => {
      const me = requireUser(req);
      const year = req.query.year ?? Number(todayIn(me.timezone).slice(0, 4));
      const y = await yearlySummary(db, me.id, year, req.query.accountId);
      const major = (v: string, cur: string) => {
        const digits = defaultCurrencies.digits(cur);
        const neg = v.startsWith('-');
        const raw = (neg ? v.slice(1) : v).padStart(digits + 1, '0');
        return digits === 0 ? v : `${neg ? '-' : ''}${raw.slice(0, -digits)}.${raw.slice(-digits)}`;
      };
      const esc = (v: string) => (/[",\n]/.test(v) ? `"${v.replaceAll('"', '""')}"` : v);
      const lines = [
        [
          'account',
          'symbol',
          'currency',
          'proceeds',
          'cost_basis',
          'fees',
          'realized',
          'dividends',
        ].join(','),
      ];
      for (const x of y.rows)
        lines.push(
          [
            esc(x.accountName),
            esc(x.symbol),
            x.currency,
            ...(['proceeds', 'costBasis', 'fees', 'realized', 'dividends'] as const).map((f) =>
              major(x[f], x.currency),
            ),
          ].join(','),
        );
      return reply
        .header('content-disposition', `attachment; filename="investments-${year}.csv"`)
        .type('text/csv; charset=utf-8')
        .send(lines.join('\n') + '\n');
    },
  );
  r.get(
    '/investments/allocation',
    {
      schema: {
        tags,
        security: sessionSecurity,
        querystring: z.object({ asOf: dateStr.optional(), accountId: uuidStr.optional() }),
        response: { 200: allocOut },
      },
    },
    async (req) => {
      const me = requireUser(req);
      return allocation(
        db,
        me.id,
        me.baseCurrency,
        req.query.asOf ?? todayIn(me.timezone),
        req.query.accountId,
      );
    },
  );

  r.get(
    '/investments/performance',
    {
      schema: {
        tags,
        security: sessionSecurity,
        querystring: z.object({ asOf: dateStr.optional(), accountId: uuidStr.optional() }),
      },
    },
    async (req) => {
      const me = requireUser(req);
      return performance(db, me.id, req.query.asOf ?? todayIn(me.timezone), req.query.accountId);
    },
  );

  r.get(
    '/prices',
    {
      schema: {
        tags,
        security: sessionSecurity,
        querystring: z.object({
          instrumentId: uuidStr,
          from: dateStr.optional(),
          to: dateStr.optional(),
        }),
      },
    },
    async (req) =>
      listPrices(db, requireUser(req).id, req.query.instrumentId, req.query.from, req.query.to),
  );
  r.put(
    '/prices',
    {
      schema: {
        tags,
        security: sessionSecurity,
        body: z.object({ instrumentId: uuidStr, date: dateStr, close: decimal }),
      },
    },
    async (req) =>
      setPrice(db, requireUser(req).id, req.body.instrumentId, req.body.date, req.body.close),
  );
  r.post(
    '/prices/refresh',
    {
      schema: {
        tags,
        security: sessionSecurity,
        body: z.object({ instrumentIds: z.array(uuidStr).optional() }).default({}),
      },
    },
    async (req) => {
      const me = requireUser(req);
      const f = await getProviderSettings(db, config, me.id);
      return {
        results: await refreshPrices(
          db,
          { PRICE_YAHOO_ENABLED: f.priceYahoo, PRICE_COINGECKO_ENABLED: f.priceCoingecko },
          me.id,
          req.body.instrumentIds,
        ),
      };
    },
  );

  // Cost-basis method (#115). Positions and realized gains are recomputed at read time; events are never edited.
  const methodEnum = z.enum(['average', 'fifo', 'specific']);
  const configBody = z
    .object({
      defaultMethod: methodEnum,
      accountOverrides: z.record(uuidStr, methodEnum).default({}),
    })
    .strict();
  r.get('/investments/cost-basis', { schema: { tags, security: sessionSecurity } }, async (req) =>
    getCostBasisConfig(db, requireUser(req).id),
  );
  r.put(
    '/investments/cost-basis',
    { schema: { tags, security: sessionSecurity, body: configBody } },
    async (req) => {
      const me = requireUser(req);
      await saveCostBasisConfig(db, me.id, req.body);
      return getCostBasisConfig(db, me.id);
    },
  );
  r.post(
    '/investments/cost-basis/compare',
    { schema: { tags, security: sessionSecurity, body: configBody } },
    async (req) => compareCostBasis(db, requireUser(req).id, req.body),
  );
  r.get(
    '/investments/lots',
    {
      schema: {
        tags,
        security: sessionSecurity,
        querystring: z.object({ accountId: uuidStr, instrumentId: uuidStr }),
      },
    },
    async (req) => listLots(db, requireUser(req).id, req.query.accountId, req.query.instrumentId),
  );
  r.put(
    '/investments/lot-allocations',
    {
      schema: {
        tags,
        security: sessionSecurity,
        body: z
          .object({
            eventId: uuidStr,
            allocations: z
              .array(z.object({ lot: z.number().int().min(0), quantity: decimal }).strict())
              .max(200)
              .nullable(),
          })
          .strict(),
        response: { 200: evOut },
      },
    },
    async (req) => {
      const e = await setLotAllocations(
        db,
        requireUser(req).id,
        req.body.eventId,
        req.body.allocations,
      );
      return eventDto(e);
    },
  );
  r.post(
    '/investments/split-preview',
    {
      schema: {
        tags,
        security: sessionSecurity,
        body: z
          .object({
            accountId: uuidStr,
            instrumentId: uuidStr,
            tradeDate: dateStr,
            splitRatio: decimal,
          })
          .strict(),
      },
    },
    async (req) => previewSplit(db, requireUser(req).id, req.body),
  );
};
