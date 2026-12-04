import { emitWebhook } from '../services/webhooks.js';
import { eq } from 'drizzle-orm';
import { payees } from '../db/schema.js';
import { applyRuleToDraft, loadCategoryMap, loadEnabledRules } from '../services/importRules.js';
import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import {
  dateStr,
  idParam,
  minorStr,
  positiveMinorStr,
  rateStr,
  sessionSecurity,
  uuidStr,
} from '../common.js';
import type { Config } from '../config.js';
import type { Database } from '../db/client.js';
import { BULK_EDIT_CAP, bulkEdit, listBulkEdits, undoBulkEdit } from '../services/bulkEdit.js';
import { requireUser } from '../plugins/session.js';
import { autoMatchTransaction } from '../services/scheduled.js';
import {
  createTransaction,
  getTransaction,
  listTransactions,
  patchTransaction,
  softDelete,
  txDto,
} from '../services/transactions.js';
import { createTransfer, getTransfer, patchTransfer } from '../services/transfers.js';

const splitIn = z.object({
  categoryId: uuidStr,
  amount: minorStr,
  note: z.string().max(500).nullable().optional(),
});
const status = z.enum(['pending', 'cleared', 'reconciled']);
const txOut = z.object({
  id: z.string(),
  accountId: z.string(),
  currency: z.string(),
  amount: z.string(),
  foreignAmount: z.string().nullable(),
  foreignCurrency: z.string().nullable(),
  postedDate: z.string(),
  kind: z.string(),
  status: z.string(),
  payeeId: z.string().nullable(),
  categoryId: z.string().nullable(),
  description: z.string().nullable(),
  notes: z.string().nullable(),
  transferId: z.string().nullable(),
  transferRole: z.string().nullable(),
  deletedAt: z.string().nullable(),
  autoMatchedOccurrenceId: z.string().nullable().optional(),
  splits: z.array(
    z.object({
      id: z.string(),
      categoryId: z.string(),
      amount: z.string(),
      note: z.string().nullable(),
    }),
  ),
  tagIds: z.array(z.string()),
});
const transferOut = z.object({
  id: z.string(),
  fxRate: z.string(),
  notes: z.string().nullable(),
  legs: z.array(txOut),
});
const toSplits = (s?: { categoryId: string; amount: string; note?: string | null | undefined }[]) =>
  s?.map((x) => ({ categoryId: x.categoryId, amount: BigInt(x.amount), note: x.note }));

export const transactionRoutes: FastifyPluginAsync<{ database: Database; config: Config }> = async (
  app,
  { database, config },
) => {
  const db = database.db;
  const r = app.withTypeProvider<ZodTypeProvider>();

  r.get(
    '/transactions',
    {
      schema: {
        tags: ['transactions'],
        security: sessionSecurity,
        querystring: z.object({
          accountId: uuidStr.optional(),
          categoryId: uuidStr.optional(),
          payeeId: uuidStr.optional(),
          tagId: uuidStr.optional(),
          from: dateStr.optional(),
          to: dateStr.optional(),
          status: status.optional(),
          kind: z.enum(['standard', 'transfer', 'adjustment', 'investment']).optional(),
          q: z.string().max(200).optional(),
          amountMin: minorStr.optional(),
          amountMax: minorStr.optional(),
          includeDeleted: z
            .enum(['true', 'false'])
            .default('false')
            .transform((v) => v === 'true'),
          limit: z.coerce.number().int().min(1).max(200).default(50),
          cursor: z.string().max(200).optional(),
        }),
        response: { 200: z.object({ items: z.array(txOut), nextCursor: z.string().nullable() }) },
      },
    },
    async (req) => listTransactions(db, requireUser(req).id, req.query),
  );

  r.post(
    '/transactions',
    {
      schema: {
        tags: ['transactions'],
        security: sessionSecurity,
        body: z.object({
          accountId: uuidStr,
          amount: minorStr,
          postedDate: dateStr,
          foreignAmount: minorStr.nullable().optional(),
          foreignCurrency: z.string().length(3).nullable().optional(),
          kind: z.enum(['standard', 'adjustment']).default('standard'),
          status: status.default('cleared'),
          payeeId: uuidStr.nullable().optional(),
          categoryId: uuidStr.nullable().optional(),
          description: z.string().max(500).nullable().optional(),
          notes: z.string().max(2000).nullable().optional(),
          splits: z.array(splitIn).optional(),
          tagIds: z.array(uuidStr).optional(),
        }),
        response: { 201: txOut },
      },
    },
    async (req, reply) => {
      const me = requireUser(req);
      const b = req.body;
      // #388: a matching rule fills fields the form left empty; it never overwrites what the user set.
      let rulePatch = null;
      if (config.IMPORT_RULES_ENABLED && b.kind !== 'adjustment') {
        const [rules, catMap] = await Promise.all([
          loadEnabledRules(db, me.id),
          loadCategoryMap(db, me.id),
        ]);
        if (rules.length > 0) {
          const payeeRow = b.payeeId
            ? await db
                .select({ name: payees.name })
                .from(payees)
                .where(eq(payees.id, b.payeeId))
            : [];
          const payeeName = payeeRow[0]?.name;
          rulePatch = applyRuleToDraft(
            {
              description: b.description ?? null,
              payeeName,
              amount: BigInt(b.amount),
              categoryId: b.categoryId,
              payeeId: b.payeeId,
              tagIds: b.tagIds,
              splits: toSplits(b.splits),
            },
            rules,
            catMap,
          );
        }
      }
      const row = await createTransaction(db, me.id, {
        ...b,
        categoryId: rulePatch?.categoryId ?? b.categoryId,
        payeeId: rulePatch?.payeeId ?? b.payeeId,
        tagIds: rulePatch?.tagIds ?? b.tagIds,
        amount: BigInt(b.amount),
        foreignAmount: b.foreignAmount == null ? b.foreignAmount : BigInt(b.foreignAmount),
        splits: rulePatch?.splits ?? toSplits(b.splits),
      });
      const matched = await autoMatchTransaction(db, me.id, row);
      emitWebhook(db, me.id, 'transaction.created', {
        id: row.id,
        accountId: row.accountId,
        postedDate: row.postedDate,
        amount: row.amount.toString(),
        currency: row.currency,
      });
      return reply
        .code(201)
        .send({ ...(await txDto(db, [row]))[0]!, autoMatchedOccurrenceId: matched?.id ?? null });
    },
  );

  r.get(
    '/transactions/:id',
    {
      schema: {
        tags: ['transactions'],
        security: sessionSecurity,
        params: idParam,
        response: { 200: txOut },
      },
    },
    async (req) => {
      const row = await getTransaction(db, requireUser(req).id, req.params.id);
      return (await txDto(db, [row]))[0]!;
    },
  );

  r.patch(
    '/transactions/:id',
    {
      schema: {
        tags: ['transactions'],
        security: sessionSecurity,
        params: idParam,
        body: z
          .object({
            amount: minorStr,
            postedDate: dateStr,
            foreignAmount: minorStr.nullable(),
            foreignCurrency: z.string().length(3).nullable(),
            status,
            payeeId: uuidStr.nullable(),
            categoryId: uuidStr.nullable(),
            description: z.string().max(500).nullable(),
            notes: z.string().max(2000).nullable(),
            splits: z.array(splitIn),
            tagIds: z.array(uuidStr),
          })
          .partial()
          .strict(),
        response: { 200: txOut },
      },
    },
    async (req) => {
      const b = req.body;
      const { amount, splits, foreignAmount, ...rest } = b;
      const row = await patchTransaction(db, requireUser(req).id, req.params.id, {
        ...rest,
        ...(amount !== undefined ? { amount: BigInt(amount) } : {}),
        ...(foreignAmount !== undefined
          ? { foreignAmount: foreignAmount === null ? null : BigInt(foreignAmount) }
          : {}),
        ...(splits ? { splits: toSplits(splits)! } : {}),
      });
      return (await txDto(db, [row]))[0]!;
    },
  );

  r.delete(
    '/transactions/:id',
    {
      schema: {
        tags: ['transactions'],
        security: sessionSecurity,
        params: idParam,
        response: { 204: z.null() },
      },
    },
    async (req, reply) => {
      await softDelete(db, requireUser(req).id, req.params.id);
      return reply.code(204).send(null);
    },
  );

  const transferBody = z.object({
    fromAccountId: uuidStr,
    toAccountId: uuidStr,
    postedDate: dateStr,
    outAmount: positiveMinorStr,
    inAmount: positiveMinorStr,
    fxRate: rateStr.optional(),
    feeAmount: positiveMinorStr.optional(),
    description: z.string().max(500).nullable().optional(),
    notes: z.string().max(2000).nullable().optional(),
    status: status.optional(),
  });

  r.post(
    '/transfers',
    {
      schema: {
        tags: ['transfers'],
        security: sessionSecurity,
        body: transferBody,
        response: { 201: transferOut },
      },
    },
    async (req, reply) => {
      const b = req.body;
      const t = await createTransfer(db, requireUser(req).id, {
        ...b,
        outAmount: BigInt(b.outAmount),
        inAmount: BigInt(b.inAmount),
        feeAmount: b.feeAmount ? BigInt(b.feeAmount) : undefined,
      });
      return reply.code(201).send(t);
    },
  );

  r.get(
    '/transfers/:id',
    {
      schema: {
        tags: ['transfers'],
        security: sessionSecurity,
        params: idParam,
        response: { 200: transferOut },
      },
    },
    async (req) => getTransfer(db, requireUser(req).id, req.params.id),
  );

  r.patch(
    '/transfers/:id',
    {
      schema: {
        tags: ['transfers'],
        security: sessionSecurity,
        params: idParam,
        body: z
          .object({
            postedDate: dateStr,
            outAmount: positiveMinorStr,
            inAmount: positiveMinorStr,
            fxRate: rateStr,
            /** "0" removes the fee leg. */ feeAmount: z.string().regex(/^\d{1,18}$/),
            description: z.string().max(500).nullable(),
            notes: z.string().max(2000).nullable(),
            status,
          })
          .partial()
          .strict(),
        response: { 200: transferOut },
      },
    },
    async (req) => {
      const b = req.body;
      return patchTransfer(db, requireUser(req).id, req.params.id, {
        ...b,
        outAmount: b.outAmount ? BigInt(b.outAmount) : undefined,
        inAmount: b.inAmount ? BigInt(b.inAmount) : undefined,
        feeAmount: b.feeAmount !== undefined ? BigInt(b.feeAmount) : undefined,
      });
    },
  );

  r.delete(
    '/transfers/:id',
    {
      schema: {
        tags: ['transfers'],
        security: sessionSecurity,
        params: idParam,
        response: { 204: z.null() },
      },
    },
    async (req, reply) => {
      const me = requireUser(req);
      const t = await getTransfer(db, me.id, req.params.id);
      await softDelete(db, me.id, t.legs[0]!.id);
      return reply.code(204).send(null);
    },
  );

  const bulkBody = z.object({
    ids: z.array(uuidStr).min(1).max(BULK_EDIT_CAP),
    categoryId: uuidStr.nullable().optional(),
    payeeId: uuidStr.nullable().optional(),
    addTagIds: z.array(uuidStr).max(20).optional(),
    removeTagIds: z.array(uuidStr).max(20).optional(),
    delete: z.literal(true).optional(),
  });
  r.post(
    '/transactions/bulk-edit',
    { schema: { tags: ['transactions'], security: sessionSecurity, body: bulkBody } },
    async (req) => {
      const { ids, ...changes } = req.body;
      return bulkEdit(db, requireUser(req).id, ids, changes);
    },
  );
  r.get(
    '/transactions/bulk-edits',
    { schema: { tags: ['transactions'], security: sessionSecurity } },
    async (req) => listBulkEdits(db, requireUser(req).id),
  );
  r.post(
    '/transactions/bulk-edit/:id/undo',
    { schema: { tags: ['transactions'], security: sessionSecurity, params: idParam } },
    async (req) => undoBulkEdit(db, requireUser(req).id, req.params.id),
  );
};
