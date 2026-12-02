import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { currencyCode, dateStr, positiveMinorStr, sessionSecurity, uuidStr } from '../common.js';
import type { Database } from '../db/client.js';
import { requireUser } from '../plugins/session.js';
import { createBill, deleteBill, getBill, listBills, updateBill } from '../services/bills.js';

const shareIn = z.object({
  counterpartyId: uuidStr.nullable(),
  input: z
    .string()
    .regex(/^\d{1,18}$/, 'Share value must be a non-negative integer string')
    .nullable()
    .optional(),
});
const billIn = z.object({
  title: z.string().min(1).max(200),
  currency: currencyCode,
  totalMinor: positiveMinorStr,
  splitMode: z.enum(['equal', 'exact', 'percent']),
  paidAt: dateStr,
  transactionId: uuidStr.nullable().optional(),
  payerCounterpartyId: uuidStr.nullable().optional(),
  note: z.string().max(2000).nullable().optional(),
  shares: z.array(shareIn).min(1).max(100),
});

/** Split the bill (#329): create a bill paid by the user; each non-self share materializes a lend entry. */
export const billRoutes: FastifyPluginAsync<{ database: Database }> = async (app, { database }) => {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const db = database.db;
  r.post(
    '/bills',
    { schema: { tags: ['bills'], security: sessionSecurity, body: billIn } },
    async (req, reply) =>
      reply.code(201).send(await createBill(db, requireUser(req).id, req.body)),
  );
  // #330: read bills, and entries carry billId/billTitle (see services/people.ts listEntries).
  r.get(
    '/bills',
    { schema: { tags: ['bills'], security: sessionSecurity } },
    async (req) => listBills(db, requireUser(req).id),
  );
  r.get(
    '/bills/:id',
    { schema: { tags: ['bills'], security: sessionSecurity, params: z.object({ id: uuidStr }) } },
    async (req) => getBill(db, requireUser(req).id, req.params.id),
  );
  // #331: edit recomputes shares and rewrites linked entries; delete cascades shares and entries.
  r.put(
    '/bills/:id',
    {
      schema: {
        tags: ['bills'],
        security: sessionSecurity,
        params: z.object({ id: uuidStr }),
        body: billIn,
      },
    },
    async (req) => updateBill(db, requireUser(req).id, req.params.id, req.body),
  );
  r.delete(
    '/bills/:id',
    { schema: { tags: ['bills'], security: sessionSecurity, params: z.object({ id: uuidStr }) } },
    async (req, reply) => {
      await deleteBill(db, requireUser(req).id, req.params.id);
      return reply.code(204).send();
    },
  );
};
