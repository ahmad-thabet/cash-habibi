import { and, eq, inArray } from 'drizzle-orm';
import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { v7 as uuidv7 } from 'uuid';
import { z } from 'zod';
import { sessionSecurity } from '../common.js';
import type { Database } from '../db/client.js';
import { accounts, transactions, users } from '../db/schema.js';
import { requireUser } from '../plugins/session.js';
import { createTransaction } from '../services/transactions.js';

/** Invented demo rows (#391): clearly labelled, generic, and removed wholesale by DELETE /demo-data. */
const DEMO_ROWS: { daysAgo: number; description: string; amount: bigint }[] = [
  { daysAgo: 1, description: 'Demo groceries', amount: -4230n },
  { daysAgo: 2, description: 'Demo coffee', amount: -650n },
  { daysAgo: 4, description: 'Demo fuel', amount: -3000n },
  { daysAgo: 7, description: 'Demo restaurant', amount: -1850n },
  { daysAgo: 9, description: 'Demo pharmacy', amount: -1240n },
  { daysAgo: 12, description: 'Demo groceries', amount: -3875n },
  { daysAgo: 15, description: 'Demo salary', amount: 150000n },
  { daysAgo: 18, description: 'Demo transport', amount: -900n },
  { daysAgo: 22, description: 'Demo utilities', amount: -5500n },
  { daysAgo: 26, description: 'Demo coffee', amount: -700n },
  { daysAgo: 33, description: 'Demo groceries', amount: -4100n },
  { daysAgo: 45, description: 'Demo salary', amount: 150000n },
];

export const demoRoutes: FastifyPluginAsync<{ database: Database }> = async (app, { database }) => {
  const db = database.db;
  const r = app.withTypeProvider<ZodTypeProvider>();

  // Creates one labelled demo account with invented transactions. Safe to repeat: each call adds
  // another clearly named demo account, and one DELETE removes them all.
  r.post(
    '/demo-data',
    {
      schema: {
        tags: ['demo'],
        security: sessionSecurity,
        response: { 201: z.object({ accountId: z.string(), transactions: z.number() }) },
      },
    },
    async (req, reply) => {
      const me = requireUser(req);
      const [u] = await db
        .select({ baseCurrency: users.baseCurrency })
        .from(users)
        .where(eq(users.id, me.id));
      const existing = await db
        .select({ name: accounts.name })
        .from(accounts)
        .where(eq(accounts.userId, me.id));
      const names = new Set(existing.map((a) => a.name));
      let name = 'Demo account';
      for (let n = 2; names.has(name); n += 1) name = `Demo account ${n}`;
      const today = new Date();
      // Demo transactions reach up to 45 days back; the account must open no later than the
      // oldest one, or the posted-date invariant rejects them.
      const oldest = Math.max(...DEMO_ROWS.map((r) => r.daysAgo));
      const [acc] = await db
        .insert(accounts)
        .values({
          id: uuidv7(),
          userId: me.id,
          name,
          type: 'cash',
          currency: u!.baseCurrency,
          valuationMode: 'transactions',
          openingBalance: 0n,
          openingDate: new Date(today.getTime() - oldest * 86_400_000).toISOString().slice(0, 10),
          isDemo: true,
        })
        .returning();
      for (const row of DEMO_ROWS) {
        const d = new Date(today.getTime() - row.daysAgo * 86_400_000);
        await createTransaction(db, me.id, {
          accountId: acc!.id,
          amount: row.amount,
          postedDate: d.toISOString().slice(0, 10),
          kind: 'standard',
          description: row.description,
        });
      }
      return reply.code(201).send({ accountId: acc!.id, transactions: DEMO_ROWS.length });
    },
  );

  // Removes every demo account with its transactions. Leaves no residue: nothing else references
  // demo rows, and real accounts are never touched.
  r.delete(
    '/demo-data',
    {
      schema: {
        tags: ['demo'],
        security: sessionSecurity,
        response: { 200: z.object({ removedAccounts: z.number(), removedTransactions: z.number() }) },
      },
    },
    async (req) => {
      const me = requireUser(req);
      const demoAccounts = await db
        .select({ id: accounts.id })
        .from(accounts)
        .where(and(eq(accounts.userId, me.id), eq(accounts.isDemo, true)));
      const ids = demoAccounts.map((a) => a.id);
      let removedTransactions = 0;
      if (ids.length > 0) {
        const removed = await db
          .delete(transactions)
          .where(and(eq(transactions.userId, me.id), inArray(transactions.accountId, ids)))
          .returning({ id: transactions.id });
        removedTransactions = removed.length;
        await db.delete(accounts).where(inArray(accounts.id, ids));
      }
      return { removedAccounts: ids.length, removedTransactions };
    },
  );
};
