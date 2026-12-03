import { and, desc, eq } from 'drizzle-orm';
import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { v7 as uuidv7 } from 'uuid';
import { z } from 'zod';
import { idParam, minorStr, sessionSecurity, uuidStr } from '../common.js';
import type { Database } from '../db/client.js';
import { savedFilters } from '../db/schema.js';
import { HttpError } from '../problem.js';
import { requireUser } from '../plugins/session.js';

const tags = ['transactions'];

/** The transaction filters a saved filter may hold (#387). Unknown keys are stripped, not stored. */
export const filterShape = z
  .object({
    q: z.string().max(200).optional(),
    accountId: uuidStr.optional(),
    categoryId: uuidStr.optional(),
    payeeId: uuidStr.optional(),
    tagId: uuidStr.optional(),
    from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    status: z.string().max(20).optional(),
    kind: z.enum(['standard', 'transfer', 'adjustment', 'investment']).optional(),
    amountMin: minorStr.optional(),
    amountMax: minorStr.optional(),
  })
  .strict();

const SAVED_FILTER_CAP = 50;

/** Saved transaction filters (#387): named, per user, reapplied on the transactions page. */
export const savedFilterRoutes: FastifyPluginAsync<{ database: Database }> = async (
  app,
  { database },
) => {
  const db = database.db;
  const r = app.withTypeProvider<ZodTypeProvider>();
  const out = z.object({
    id: uuidStr,
    name: z.string(),
    filters: filterShape,
    createdAt: z.string(),
    updatedAt: z.string(),
  });

  r.get(
    '/saved-filters',
    { schema: { tags, security: sessionSecurity, response: { 200: z.array(out) } } },
    async (req) => {
      const rows = await db
        .select()
        .from(savedFilters)
        .where(eq(savedFilters.userId, requireUser(req).id))
        .orderBy(desc(savedFilters.createdAt));
      return rows.map((x) => ({
        id: x.id,
        name: x.name,
        filters: x.filters as z.infer<typeof filterShape>,
        createdAt: x.createdAt,
        updatedAt: x.updatedAt,
      }));
    },
  );

  r.post(
    '/saved-filters',
    {
      schema: {
        tags,
        security: sessionSecurity,
        body: z.object({ name: z.string().trim().min(1).max(60), filters: filterShape }),
        response: { 201: out },
      },
    },
    async (req, reply) => {
      const me = requireUser(req);
      const all = await db
        .select({ id: savedFilters.id })
        .from(savedFilters)
        .where(eq(savedFilters.userId, me.id));
      // Saving again under an existing name replaces it; the cap applies to distinct names only.
      const [existing] = await db
        .select()
        .from(savedFilters)
        .where(and(eq(savedFilters.userId, me.id), eq(savedFilters.name, req.body.name)));
      if (!existing && all.length >= SAVED_FILTER_CAP)
        throw new HttpError(422, `At most ${SAVED_FILTER_CAP} saved filters`);
      if (existing) {
        const [row] = await db
          .update(savedFilters)
          .set({ filters: req.body.filters, updatedAt: new Date().toISOString() })
          .where(eq(savedFilters.id, existing.id))
          .returning();
        return reply.code(201).send({
          id: row!.id,
          name: row!.name,
          filters: row!.filters as z.infer<typeof filterShape>,
          createdAt: row!.createdAt,
          updatedAt: row!.updatedAt,
        });
      }
      const row = {
        id: uuidv7(),
        userId: me.id,
        name: req.body.name,
        filters: req.body.filters,
      };
      await db.insert(savedFilters).values(row);
      const now = new Date().toISOString();
      return reply.code(201).send({ ...row, createdAt: now, updatedAt: now });
    },
  );

  r.delete(
    '/saved-filters/:id',
    { schema: { tags, security: sessionSecurity, params: idParam } },
    async (req, reply) => {
      const gone = await db
        .delete(savedFilters)
        .where(and(eq(savedFilters.id, req.params.id), eq(savedFilters.userId, requireUser(req).id)))
        .returning({ id: savedFilters.id });
      if (gone.length === 0) throw new HttpError(404, 'Saved filter not found');
      return reply.code(204).send(null);
    },
  );
};
