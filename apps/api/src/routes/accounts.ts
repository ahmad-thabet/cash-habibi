import { and, eq } from 'drizzle-orm';
import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { todayIn } from '../clock.js';
import { currencyCode, dateStr, idParam, isPgError, minorStr, sessionSecurity } from '../common.js';
import type { Database } from '../db/client.js';
import { accounts, valuations } from '../db/schema.js';
import { requireUser } from '../plugins/session.js';
import { HttpError } from '../problem.js';
import {
  accountBalance,
  accountDto,
  addValuation,
  createAccount,
  getAccount,
  hasTransactions,
  listAccounts,
  listValuations,
} from '../services/accounts.js';

export const ACCOUNT_TYPES = [
  'cash',
  'checking',
  'savings',
  'credit_card',
  'brokerage',
  'crypto',
  'loan',
  'mortgage',
  'property',
  'vehicle',
  'precious_metal',
  'other_asset',
  'other_liability',
] as const;

const accountOut = z.object({
  id: z.string(),
  name: z.string(),
  type: z.string(),
  currency: z.string(),
  valuationMode: z.string(),
  openingBalance: z.string(),
  openingDate: z.string(),
  institution: z.string().nullable(),
  last4: z.string().nullable(),
  creditLimit: z.string().nullable(),
  includeInNetWorth: z.boolean(),
  isArchived: z.boolean(),
  isDemo: z.boolean(),
  sortOrder: z.number(),
  notes: z.string().nullable(),
});

const createBody = z.object({
  name: z.string().min(1).max(100),
  type: z.enum(ACCOUNT_TYPES),
  currency: currencyCode,
  valuationMode: z.enum(['transactions', 'manual']).optional(),
  openingBalance: minorStr.default('0'),
  openingDate: dateStr,
  institution: z.string().max(100).nullable().optional(),
  last4: z
    .string()
    .regex(/^\d{4}$/)
    .nullable()
    .optional(),
  creditLimit: minorStr.nullable().optional(),
  includeInNetWorth: z.boolean().optional(),
  notes: z.string().max(2000).nullable().optional(),
});

export const accountRoutes: FastifyPluginAsync<{ database: Database }> = async (
  app,
  { database },
) => {
  const db = database.db;
  const r = app.withTypeProvider<ZodTypeProvider>();

  r.get(
    '/accounts',
    {
      schema: {
        tags: ['accounts'],
        security: sessionSecurity,
        querystring: z.object({ includeArchived: z.coerce.boolean().default(false) }),
        response: { 200: z.array(accountOut) },
      },
    },
    async (req) => {
      const me = requireUser(req);
      return (await listAccounts(db, me.id, req.query.includeArchived)).map(accountDto);
    },
  );

  r.post(
    '/accounts',
    {
      schema: {
        tags: ['accounts'],
        security: sessionSecurity,
        body: createBody,
        response: { 201: accountOut },
      },
    },
    async (req, reply) => {
      const me = requireUser(req);
      const b = req.body;
      const row = await createAccount(db, me.id, {
        ...b,
        openingBalance: BigInt(b.openingBalance),
        creditLimit: b.creditLimit == null ? null : BigInt(b.creditLimit),
      });
      return reply.code(201).send(accountDto(row));
    },
  );

  r.get(
    '/accounts/:id',
    {
      schema: {
        tags: ['accounts'],
        security: sessionSecurity,
        params: idParam,
        response: { 200: accountOut },
      },
    },
    async (req) => {
      const me = requireUser(req);
      return accountDto(await getAccount(db, me.id, req.params.id));
    },
  );

  r.patch(
    '/accounts/:id',
    {
      schema: {
        tags: ['accounts'],
        security: sessionSecurity,
        params: idParam,
        body: z
          .object({
            name: z.string().min(1).max(100),
            type: z.enum(ACCOUNT_TYPES),
            currency: currencyCode,
            valuationMode: z.enum(['transactions', 'manual']),
            openingBalance: minorStr,
            openingDate: dateStr,
            institution: z.string().max(100).nullable(),
            last4: z
              .string()
              .regex(/^\d{4}$/)
              .nullable(),
            creditLimit: minorStr.nullable(),
            includeInNetWorth: z.boolean(),
            isArchived: z.boolean(),
            sortOrder: z.number().int(),
            notes: z.string().max(2000).nullable(),
          })
          .partial()
          .strict(),
        response: { 200: accountOut },
      },
    },
    async (req) => {
      const me = requireUser(req);
      const acc = await getAccount(db, me.id, req.params.id);
      const b = req.body;
      const used = await hasTransactions(db, acc.id);
      if (
        used &&
        ((b.currency && b.currency !== acc.currency) ||
          (b.valuationMode && b.valuationMode !== acc.valuationMode))
      ) {
        throw new HttpError(
          409,
          'Currency and valuation mode cannot change once an account has transactions',
        );
      }
      if (b.valuationMode === 'manual' && acc.valuationMode !== 'manual' && used)
        throw new HttpError(409, 'Account has transactions');
      if (b.openingDate && used) {
        const first = await database.pool.query(
          `select min(posted_date)::text d from transactions where account_id = $1 and deleted_at is null`,
          [acc.id],
        );
        const min = first.rows[0]?.d as string | null;
        if (min && b.openingDate > min)
          throw new HttpError(422, `Opening date cannot be after the first transaction (${min})`);
      }
      if (b.name && b.name !== acc.name) {
        const dup = await db
          .select({ id: accounts.id })
          .from(accounts)
          .where(and(eq(accounts.userId, me.id), eq(accounts.name, b.name)));
        if (dup.length > 0) throw new HttpError(409, 'An account with this name already exists');
      }
      const { openingBalance, creditLimit, ...rest } = b;
      let row: typeof accounts.$inferSelect | undefined;
      try {
        [row] = await db
          .update(accounts)
          .set({
            ...rest,
            ...(openingBalance !== undefined ? { openingBalance: BigInt(openingBalance) } : {}),
            ...(creditLimit !== undefined
              ? { creditLimit: creditLimit === null ? null : BigInt(creditLimit) }
              : {}),
            updatedAt: new Date().toISOString(),
          })
          .where(eq(accounts.id, acc.id))
          .returning();
      } catch (e) {
        // A concurrent rename to the same name can pass the pre-check above and lose the race on
        // accounts_user_id_name_key; that is a conflict, not a 500.
        if (isPgError(e, '23505'))
          throw new HttpError(409, 'An account with this name already exists');
        throw e;
      }
      return accountDto(row!);
    },
  );

  r.delete(
    '/accounts/:id',
    {
      schema: {
        tags: ['accounts'],
        security: sessionSecurity,
        params: idParam,
        response: { 204: z.null() },
      },
    },
    async (req, reply) => {
      const me = requireUser(req);
      const acc = await getAccount(db, me.id, req.params.id);
      if (await hasTransactions(db, acc.id))
        throw new HttpError(409, 'Account has transactions; archive it instead');
      await db.transaction(async (tx) => {
        await tx.delete(valuations).where(eq(valuations.accountId, acc.id));
        await tx.delete(accounts).where(eq(accounts.id, acc.id));
      });
      return reply.code(204).send(null);
    },
  );

  r.get(
    '/accounts/:id/balance',
    {
      schema: {
        tags: ['accounts'],
        security: sessionSecurity,
        params: idParam,
        querystring: z.object({
          asOf: dateStr.optional(),
          clearedOnly: z
            .enum(['true', 'false'])
            .default('false')
            .transform((v) => v === 'true'),
        }),
        response: {
          200: z.object({
            accountId: z.string(),
            currency: z.string(),
            asOf: z.string(),
            mode: z.string(),
            clearedOnly: z.boolean(),
            balance: z.string().nullable(),
          }),
        },
      },
    },
    async (req) => {
      const me = requireUser(req);
      const acc = await getAccount(db, me.id, req.params.id);
      return accountBalance(db, acc, req.query.asOf ?? todayIn(me.timezone), req.query.clearedOnly);
    },
  );

  r.post(
    '/accounts/:id/valuations',
    {
      schema: {
        tags: ['accounts'],
        security: sessionSecurity,
        params: idParam,
        body: z.object({
          valuedOn: dateStr,
          value: minorStr,
          notes: z.string().max(1000).nullable().optional(),
        }),
        response: {
          201: z.object({
            id: z.string(),
            accountId: z.string(),
            valuedOn: z.string(),
            value: z.string(),
            notes: z.string().nullable(),
          }),
        },
      },
    },
    async (req, reply) => {
      const me = requireUser(req);
      const acc = await getAccount(db, me.id, req.params.id);
      const v = await addValuation(db, me.id, acc, {
        valuedOn: req.body.valuedOn,
        value: BigInt(req.body.value),
        notes: req.body.notes,
      });
      return reply.code(201).send({
        id: v!.id,
        accountId: v!.accountId,
        valuedOn: v!.valuedOn,
        value: v!.value.toString(),
        notes: v!.notes,
      });
    },
  );

  r.get(
    '/accounts/:id/valuations',
    {
      schema: {
        tags: ['accounts'],
        security: sessionSecurity,
        params: idParam,
        response: {
          200: z.array(
            z.object({
              id: z.string(),
              valuedOn: z.string(),
              value: z.string(),
              notes: z.string().nullable(),
            }),
          ),
        },
      },
    },
    async (req) => {
      const me = requireUser(req);
      const acc = await getAccount(db, me.id, req.params.id);
      return (await listValuations(db, acc.id)).map((v) => ({
        id: v.id,
        valuedOn: v.valuedOn,
        value: v.value.toString(),
        notes: v.notes,
      }));
    },
  );
};
