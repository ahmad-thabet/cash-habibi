import { and, asc, desc, eq, gte, lte } from 'drizzle-orm';
import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { v7 as uuidv7 } from 'uuid';
import { z } from 'zod';
import {
  addDays,
  addMonths,
  convert,
  occurrences,
  defaultCurrencies,
  FxRateNotFoundError,
  money,
  parseRate,
  RateTable,
  toPlainDate,
} from '@cash-habibi/core';
import { todayIn } from '../clock.js';
import {
  currencyCode,
  dateStr,
  idParam,
  positiveMinorStr,
  sessionSecurity,
  uuidStr,
} from '../common.js';
import type { Database } from '../db/client.js';
import { fxRates, paymentOccurrences, payees, scheduledPayments } from '../db/schema.js';
import { detectedRecurring, setDismissed } from '../services/recurringDetect.js';
import { requireUser } from '../plugins/session.js';
import { HttpError } from '../problem.js';
import {
  confirmOccurrence,
  getOcc,
  getRule,
  linkExisting,
  occDto,
  overrideOccurrence,
  payOccurrence,
  regenerate,
  ruleDto,
  skipOccurrence,
  suggestionsFor,
  unlinkOccurrence,
  validateRule,
} from '../services/scheduled.js';

const ruleOut = z.object({
  id: z.string(),
  name: z.string(),
  direction: z.string(),
  amount: z.string(),
  currency: z.string(),
  isEstimate: z.boolean(),
  accountId: z.string().nullable(),
  categoryId: z.string().nullable(),
  payeeId: z.string().nullable(),
  counterpartyId: z.string().nullable(),
  frequency: z.string(),
  intervalCount: z.number(),
  byMonthDay: z.number().nullable(),
  byWeekday: z.number().nullable(),
  byMonth: z.number().nullable(),
  startDate: z.string(),
  endDate: z.string().nullable(),
  maxOccurrences: z.number().nullable(),
  weekendAdjustment: z.string(),
  remindDaysBefore: z.number(),
  autoMatch: z.boolean(),
  matchTolerancePct: z.string(),
  matchWindowDays: z.number(),
  isActive: z.boolean(),
  notes: z.string().nullable(),
});
export const occOut = z.object({
  id: z.string(),
  scheduledPaymentId: z.string(),
  dueDate: z.string(),
  expectedAmount: z.string(),
  currency: z.string(),
  isOverridden: z.boolean(),
  status: z.string(),
  transactionId: z.string().nullable(),
  paidOn: z.string().nullable(),
  actualAmount: z.string().nullable(),
  difference: z.string().nullable(),
  matchedBy: z.string().nullable(),
  matchScore: z.string().nullable(),
  needsReview: z.boolean(),
  skippedReason: z.string().nullable(),
});

const ruleFields = {
  name: z.string().trim().min(1).max(100),
  direction: z.enum(['expense', 'income']),
  amount: positiveMinorStr,
  currency: currencyCode,
  isEstimate: z.boolean(),
  accountId: uuidStr.nullable(),
  categoryId: uuidStr.nullable(),
  payeeId: uuidStr.nullable(),
  counterpartyId: uuidStr.nullable(),
  frequency: z.enum(['once', 'daily', 'weekly', 'monthly', 'yearly']),
  intervalCount: z.number().int().min(1).max(366),
  byMonthDay: z
    .number()
    .int()
    .min(-1)
    .max(31)
    .refine((n) => n !== 0)
    .nullable(),
  byWeekday: z.number().int().min(0).max(6).nullable(),
  byMonth: z.number().int().min(1).max(12).nullable(),
  startDate: dateStr,
  endDate: dateStr.nullable(),
  maxOccurrences: z.number().int().min(1).max(10000).nullable(),
  weekendAdjustment: z.enum(['none', 'previous_business_day', 'next_business_day']),
  remindDaysBefore: z.number().int().min(0).max(60),
  autoMatch: z.boolean(),
  matchTolerancePct: z.string().regex(/^\d{1,3}(\.\d{1,2})?$/),
  matchWindowDays: z.number().int().min(0).max(60),
  isActive: z.boolean(),
  notes: z.string().max(2000).nullable(),
};
const createBody = z
  .object(ruleFields)
  .partial()
  .required({
    name: true,
    direction: true,
    amount: true,
    currency: true,
    frequency: true,
    startDate: true,
  })
  .strict();

const BACKFILL_DAYS = 31;

export const scheduledRoutes: FastifyPluginAsync<{ database: Database }> = async (
  app,
  { database },
) => {
  const db = database.db;
  const r = app.withTypeProvider<ZodTypeProvider>();

  const checkDates = (b: {
    startDate?: string | undefined;
    endDate?: string | null | undefined;
  }) => {
    if (b.startDate && b.endDate && b.endDate < b.startDate)
      throw new HttpError(422, 'End date is before the start date');
  };

  // ---- detected recurring payments (#102)
  const dismissBody = z
    .object({ payeeId: z.string().uuid(), currency: z.string().length(3) })
    .strict();
  r.get(
    '/scheduled-payments/detected',
    {
      schema: {
        tags: ['scheduled'],
        security: sessionSecurity,
        querystring: z.object({
          includeDismissed: z
            .enum(['true', 'false'])
            .default('false')
            .transform((v) => v === 'true'),
        }),
      },
    },
    async (req) => detectedRecurring(db, requireUser(req).id, req.query.includeDismissed),
  );
  for (const [path, dismissed] of [
    ['/scheduled-payments/detected/dismiss', true],
    ['/scheduled-payments/detected/restore', false],
  ] as const)
    r.post(
      path,
      { schema: { tags: ['scheduled'], security: sessionSecurity, body: dismissBody } },
      async (req, reply) => {
        const me = requireUser(req);
        const [p] = await db
          .select({ id: payees.id })
          .from(payees)
          .where(and(eq(payees.id, req.body.payeeId), eq(payees.userId, me.id)));
        if (!p) throw new HttpError(422, 'Unknown payee');
        await setDismissed(db, me.id, req.body.payeeId, req.body.currency, dismissed);
        return reply.code(204).send();
      },
    );

  // ---- rules
  r.get(
    '/scheduled-payments',
    {
      schema: {
        tags: ['scheduled'],
        security: sessionSecurity,
        response: { 200: z.array(ruleOut) },
      },
    },
    async (req) =>
      (
        await db
          .select()
          .from(scheduledPayments)
          .where(eq(scheduledPayments.userId, requireUser(req).id))
          .orderBy(asc(scheduledPayments.name))
      ).map(ruleDto),
  );

  r.post(
    '/scheduled-payments',
    {
      schema: {
        tags: ['scheduled'],
        security: sessionSecurity,
        body: createBody,
        response: { 201: ruleOut },
      },
    },
    async (req, reply) => {
      const me = requireUser(req);
      const b = req.body;
      checkDates(b);
      const vals = { id: uuidv7(), userId: me.id, ...b, amount: BigInt(b.amount) };
      await validateRule(db, me.id, {
        accountId: b.accountId ?? null,
        categoryId: b.categoryId ?? null,
        payeeId: b.payeeId ?? null,
        counterpartyId: b.counterpartyId ?? null,
        currency: b.currency,
        frequency: b.frequency,
        byMonth: b.byMonth ?? null,
        byMonthDay: b.byMonthDay ?? null,
        direction: b.direction,
      });
      const row = await db.transaction(async (tx) => {
        const [rule] = await tx
          .insert(scheduledPayments)
          .values(vals as typeof scheduledPayments.$inferInsert)
          .returning();
        await regenerate(
          tx as unknown as typeof db,
          me,
          rule!,
          todayIn(me.timezone),
          BACKFILL_DAYS,
        );
        return rule!;
      });
      return reply.code(201).send(ruleDto(row));
    },
  );

  r.get(
    '/scheduled-payments/:id',
    {
      schema: {
        tags: ['scheduled'],
        security: sessionSecurity,
        params: idParam,
        response: { 200: ruleOut },
      },
    },
    async (req) => ruleDto(await getRule(db, requireUser(req).id, req.params.id)),
  );

  r.patch(
    '/scheduled-payments/:id',
    {
      schema: {
        tags: ['scheduled'],
        security: sessionSecurity,
        params: idParam,
        body: z.object(ruleFields).partial().strict(),
        response: { 200: ruleOut },
      },
    },
    async (req) => {
      const me = requireUser(req);
      const cur = await getRule(db, me.id, req.params.id);
      const b = req.body;
      const merged = {
        ...cur,
        ...b,
        amount: b.amount ? BigInt(b.amount) : cur.amount,
      } as typeof cur;
      checkDates(merged);
      await validateRule(db, me.id, merged);
      return db.transaction(async (tx) => {
        const [row] = await tx
          .update(scheduledPayments)
          .set({
            ...b,
            ...(b.amount ? { amount: BigInt(b.amount) } : {}),
            updatedAt: new Date().toISOString(),
          } as Partial<typeof cur>)
          .where(eq(scheduledPayments.id, cur.id))
          .returning();
        // Rule edits regenerate future pending, non-overridden occurrences only.
        await regenerate(tx as unknown as typeof db, me, row!);
        return ruleDto(row!);
      });
    },
  );

  // Next due dates for a rule being typed into the add form (nothing is saved).
  r.get(
    '/scheduled-payments/preview',
    {
      schema: {
        tags: ['scheduled'],
        security: sessionSecurity,
        querystring: z.object({
          frequency: z.enum(['once', 'daily', 'weekly', 'monthly', 'yearly']),
          startDate: dateStr,
          weekendAdjustment: z
            .enum(['none', 'previous_business_day', 'next_business_day'])
            .default('none'),
        }),
        response: { 200: z.object({ dates: z.array(dateStr) }) },
      },
    },
    async (req) => {
      const me = requireUser(req);
      const q = req.query;
      const dates = occurrences(
        {
          frequency: q.frequency,
          intervalCount: 1,
          byMonthDay: null,
          byWeekday: null,
          byMonth: null,
          startDate: q.startDate,
          weekendAdjustment: q.weekendAdjustment,
        },
        addDays(q.startDate, -7), // a weekend shift can pull the first date just before the start
        addMonths(q.startDate, 72),
        me.weekendDays,
      ).slice(0, 5);
      return { dates };
    },
  );

  r.delete(
    '/scheduled-payments/:id',
    {
      schema: {
        tags: ['scheduled'],
        security: sessionSecurity,
        params: idParam,
        response: { 204: z.null() },
      },
    },
    async (req, reply) => {
      const me = requireUser(req);
      const rule = await getRule(db, me.id, req.params.id);
      const paid = await db
        .select({ id: paymentOccurrences.id })
        .from(paymentOccurrences)
        .where(
          and(
            eq(paymentOccurrences.scheduledPaymentId, rule.id),
            eq(paymentOccurrences.status, 'paid'),
          ),
        )
        .limit(1);
      if (paid.length)
        throw new HttpError(
          409,
          'This rule has paid occurrences; deactivate it instead to keep its history',
        );
      await db.delete(scheduledPayments).where(eq(scheduledPayments.id, rule.id));
      return reply.code(204).send(null);
    },
  );

  r.get(
    '/scheduled-payments/:id/history',
    {
      schema: {
        tags: ['scheduled'],
        security: sessionSecurity,
        params: idParam,
        response: { 200: z.array(occOut) },
      },
    },
    async (req) => {
      const me = requireUser(req);
      const rule = await getRule(db, me.id, req.params.id);
      return (
        await db
          .select()
          .from(paymentOccurrences)
          .where(eq(paymentOccurrences.scheduledPaymentId, rule.id))
          .orderBy(desc(paymentOccurrences.dueDate))
      ).map(occDto);
    },
  );

  // ---- occurrences: lists and views
  r.get(
    '/occurrences',
    {
      schema: {
        tags: ['scheduled'],
        security: sessionSecurity,
        response: { 200: z.array(occOut) },
        querystring: z.object({
          status: z.enum(['pending', 'paid', 'skipped']).optional(),
          from: dateStr.optional(),
          to: dateStr.optional(),
          needsReview: z.enum(['true', 'false']).optional(),
          scheduledPaymentId: uuidStr.optional(),
          limit: z.coerce.number().int().min(1).max(500).default(200),
        }),
      },
    },
    async (req) => {
      const me = requireUser(req);
      const q = req.query;
      const rows = await db
        .select()
        .from(paymentOccurrences)
        .where(
          and(
            eq(paymentOccurrences.userId, me.id),
            q.status ? eq(paymentOccurrences.status, q.status) : undefined,
            q.from ? gte(paymentOccurrences.dueDate, q.from) : undefined,
            q.to ? lte(paymentOccurrences.dueDate, q.to) : undefined,
            q.needsReview
              ? eq(paymentOccurrences.needsReview, q.needsReview === 'true')
              : undefined,
            q.scheduledPaymentId
              ? eq(paymentOccurrences.scheduledPaymentId, q.scheduledPaymentId)
              : undefined,
          ),
        )
        .orderBy(asc(paymentOccurrences.dueDate), asc(paymentOccurrences.id))
        .limit(q.limit);
      return rows.map(occDto);
    },
  );

  async function totals(
    rows: { currency: string; expectedAmount: bigint; dueDate: string; direction: string }[],
    base: string,
    today: string,
  ) {
    const tbl = new RateTable(
      (await db.select().from(fxRates)).map((x) => ({
        currency: x.currency,
        date: x.rateDate,
        perUsd: parseRate(x.perUsd),
      })),
    );
    const byCur = new Map<string, bigint>();
    let conv: bigint | null = 0n;
    const missing = new Set<string>();
    for (const o of rows) {
      const signed = o.direction === 'expense' ? -o.expectedAmount : o.expectedAmount;
      byCur.set(o.currency, (byCur.get(o.currency) ?? 0n) + signed);
      try {
        const c = convert(money(signed, o.currency), base, today, tbl, defaultCurrencies).result
          .amount;
        conv = conv === null ? null : conv + c;
      } catch (e) {
        if (!(e instanceof FxRateNotFoundError)) throw e;
        missing.add(e.currency);
        conv = null;
      }
    }
    return {
      byCurrency: [...byCur]
        .map(([currency, total]) => ({ currency, total: total.toString() }))
        .sort((a, b) => a.currency.localeCompare(b.currency)),
      converted: conv === null ? null : conv.toString(),
      missingRates: [...missing].sort(),
    };
  }

  const joined = (me: { id: string }) =>
    db
      .select({ o: paymentOccurrences, direction: scheduledPayments.direction })
      .from(paymentOccurrences)
      .innerJoin(scheduledPayments, eq(scheduledPayments.id, paymentOccurrences.scheduledPaymentId))
      .where(eq(paymentOccurrences.userId, me.id));

  r.get(
    '/occurrences/upcoming',
    {
      schema: {
        tags: ['scheduled'],
        security: sessionSecurity,
        querystring: z.object({ days: z.enum(['30', '60', '90']).default('30') }),
      },
    },
    async (req) => {
      const me = requireUser(req);
      const today = todayIn(me.timezone);
      const end = addDays(today, Number(req.query.days));
      const rows = (await joined(me))
        .filter((x) => x.o.status === 'pending' && x.o.dueDate >= today && x.o.dueDate <= end)
        .sort((a, b) => (a.o.dueDate < b.o.dueDate ? -1 : 1));
      const weeks = new Map<string, typeof rows>();
      for (const x of rows) {
        const dow = toPlainDate(x.o.dueDate).dayOfWeek % 7; // 0 = Sunday
        const back = (dow - me.weekStartsOn + 7) % 7;
        const ws = addDays(x.o.dueDate, -back);
        weeks.set(ws, [...(weeks.get(ws) ?? []), x]);
      }
      return {
        asOf: today,
        days: Number(req.query.days),
        baseCurrency: me.baseCurrency,
        weeks: await Promise.all(
          [...weeks].map(async ([weekStart, xs]) => ({
            weekStart,
            items: xs.map((x) => occDto(x.o)),
            totals: await totals(
              xs.map((x) => ({ ...x.o, direction: x.direction })),
              me.baseCurrency,
              today,
            ),
          })),
        ),
        totals: await totals(
          rows.map((x) => ({ ...x.o, direction: x.direction })),
          me.baseCurrency,
          today,
        ),
      };
    },
  );

  r.get(
    '/occurrences/overdue',
    { schema: { tags: ['scheduled'], security: sessionSecurity } },
    async (req) => {
      const me = requireUser(req);
      const today = todayIn(me.timezone);
      const rows = (await joined(me))
        .filter((x) => x.o.status === 'pending' && x.o.dueDate < today)
        .sort((a, b) => (a.o.dueDate < b.o.dueDate ? -1 : 1));
      return {
        asOf: today,
        baseCurrency: me.baseCurrency,
        items: rows.map((x) => occDto(x.o)),
        totals: await totals(
          rows.map((x) => ({ ...x.o, direction: x.direction })),
          me.baseCurrency,
          today,
        ),
      };
    },
  );

  r.get(
    '/occurrences/needs-review',
    {
      schema: {
        tags: ['scheduled'],
        security: sessionSecurity,
        response: { 200: z.array(occOut) },
      },
    },
    async (req) =>
      (
        await db
          .select()
          .from(paymentOccurrences)
          .where(
            and(
              eq(paymentOccurrences.userId, requireUser(req).id),
              eq(paymentOccurrences.needsReview, true),
            ),
          )
          .orderBy(asc(paymentOccurrences.dueDate))
      ).map(occDto),
  );

  // ---- occurrence actions
  r.get(
    '/occurrences/:id',
    {
      schema: {
        tags: ['scheduled'],
        security: sessionSecurity,
        params: idParam,
        response: { 200: occOut },
      },
    },
    async (req) => occDto(await getOcc(db, requireUser(req).id, req.params.id)),
  );

  r.patch(
    '/occurrences/:id',
    {
      schema: {
        tags: ['scheduled'],
        security: sessionSecurity,
        params: idParam,
        body: z.object({ dueDate: dateStr, expectedAmount: positiveMinorStr }).partial().strict(),
        response: { 200: occOut },
      },
    },
    async (req) =>
      occDto(
        await overrideOccurrence(db, requireUser(req).id, req.params.id, {
          dueDate: req.body.dueDate,
          expectedAmount: req.body.expectedAmount ? BigInt(req.body.expectedAmount) : undefined,
        }),
      ),
  );

  r.get(
    '/occurrences/:id/suggestions',
    {
      schema: {
        tags: ['scheduled'],
        security: sessionSecurity,
        params: idParam,
        response: {
          200: z.array(
            z.object({
              transactionId: z.string(),
              postedDate: z.string(),
              amount: z.string(),
              description: z.string().nullable(),
              score: z.number(),
            }),
          ),
        },
      },
    },
    async (req) => suggestionsFor(db, requireUser(req).id, req.params.id),
  );

  r.post(
    '/occurrences/:id/pay',
    {
      schema: {
        tags: ['scheduled'],
        security: sessionSecurity,
        params: idParam,
        body: z
          .object({
            accountId: uuidStr,
            amount: positiveMinorStr,
            postedDate: dateStr,
            payeeId: uuidStr.nullable(),
            categoryId: uuidStr.nullable(),
            description: z.string().max(500).nullable(),
          })
          .partial()
          .strict(),
        response: { 201: z.object({ occurrence: occOut, transactionId: z.string() }) },
      },
    },
    async (req, reply) => {
      const b = req.body;
      const res = await payOccurrence(db, requireUser(req), req.params.id, {
        ...b,
        amount: b.amount ? BigInt(b.amount) : undefined,
      });
      return reply
        .code(201)
        .send({ occurrence: occDto(res.occurrence), transactionId: res.transactionId });
    },
  );

  r.post(
    '/occurrences/:id/link',
    {
      schema: {
        tags: ['scheduled'],
        security: sessionSecurity,
        params: idParam,
        body: z.object({ transactionId: uuidStr }),
        response: { 200: occOut },
      },
    },
    async (req) =>
      occDto(await linkExisting(db, requireUser(req).id, req.params.id, req.body.transactionId)),
  );
  r.post(
    '/occurrences/:id/skip',
    {
      schema: {
        tags: ['scheduled'],
        security: sessionSecurity,
        params: idParam,
        body: z.object({ reason: z.string().trim().min(1).max(500) }),
        response: { 200: occOut },
      },
    },
    async (req) =>
      occDto(await skipOccurrence(db, requireUser(req).id, req.params.id, req.body.reason)),
  );
  r.post(
    '/occurrences/:id/unlink',
    {
      schema: {
        tags: ['scheduled'],
        security: sessionSecurity,
        params: idParam,
        response: { 200: occOut },
      },
    },
    async (req) => occDto(await unlinkOccurrence(db, requireUser(req).id, req.params.id)),
  );
  r.post(
    '/occurrences/:id/confirm',
    {
      schema: {
        tags: ['scheduled'],
        security: sessionSecurity,
        params: idParam,
        response: { 200: occOut },
      },
    },
    async (req) => occDto(await confirmOccurrence(db, requireUser(req).id, req.params.id)),
  );
};
