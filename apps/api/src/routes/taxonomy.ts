import { and, asc, eq, sql } from 'drizzle-orm';
import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { v7 as uuidv7 } from 'uuid';
import { z } from 'zod';
import { idParam, isPgError, sessionSecurity, uuidStr } from '../common.js';
import type { Database } from '../db/client.js';
import {
  budgets,
  categories,
  payees,
  scheduledPayments,
  tags,
  transactionSplits,
  transactions,
  transactionTags,
} from '../db/schema.js';
import { requireUser } from '../plugins/session.js';
import { HttpError } from '../problem.js';

const catOut = z.object({
  id: z.string(),
  parentId: z.string().nullable(),
  name: z.string(),
  kind: z.string(),
  icon: z.string().nullable(),
  color: z.string().nullable(),
  isArchived: z.boolean(),
  sortOrder: z.number(),
});
const payeeOut = z.object({
  id: z.string(),
  name: z.string(),
  defaultCategoryId: z.string().nullable(),
});
const tagOut = z.object({ id: z.string(), name: z.string() });
const name = z.string().trim().min(1).max(100);

export const taxonomyRoutes: FastifyPluginAsync<{ database: Database }> = async (
  app,
  { database },
) => {
  const db = database.db;
  const r = app.withTypeProvider<ZodTypeProvider>();

  // #53: ownedCategory/ownedPayee/ownedTag stay three separate helpers on purpose.
  // A single generic owned(table, ...) over drizzle's table generics can only be
  // typed with any-casts (TypeScript cannot correlate the table argument with the
  // returned row), trading real type safety for six saved lines. Keep them concrete.
  const ownedCategory = async (userId: string, id: string) => {
    const [c] = await db
      .select()
      .from(categories)
      .where(and(eq(categories.id, id), eq(categories.userId, userId)));
    if (!c) throw new HttpError(404, 'Category not found');
    return c;
  };

  // ---- categories
  r.get(
    '/categories',
    {
      schema: {
        tags: ['categories'],
        security: sessionSecurity,
        response: { 200: z.array(catOut) },
      },
    },
    async (req) => {
      const me = requireUser(req);
      return db
        .select()
        .from(categories)
        .where(eq(categories.userId, me.id))
        .orderBy(asc(categories.sortOrder), asc(categories.name));
    },
  );

  r.post(
    '/categories',
    {
      schema: {
        tags: ['categories'],
        security: sessionSecurity,
        response: { 201: catOut },
        body: z.object({
          name,
          kind: z.enum(['income', 'expense']),
          parentId: uuidStr.nullable().optional(),
          icon: z.string().max(40).nullable().optional(),
          color: z.string().max(20).nullable().optional(),
        }),
      },
    },
    async (req, reply) => {
      const me = requireUser(req);
      const b = req.body;
      if (b.parentId) {
        const parent = await ownedCategory(me.id, b.parentId);
        if (parent.parentId) throw new HttpError(422, 'Categories nest at most two levels');
        if (parent.kind !== b.kind)
          throw new HttpError(422, 'Subcategory kind must match its parent');
      }
      const dup = await db
        .select({ id: categories.id })
        .from(categories)
        .where(
          and(
            eq(categories.userId, me.id),
            eq(categories.name, b.name),
            b.parentId ? eq(categories.parentId, b.parentId) : sql`parent_id is null`,
          ),
        );
      if (dup.length) throw new HttpError(409, 'A category with this name already exists here');
      const [row] = await db
        .insert(categories)
        .values({
          id: uuidv7(),
          userId: me.id,
          name: b.name,
          kind: b.kind,
          parentId: b.parentId ?? null,
          icon: b.icon ?? null,
          color: b.color ?? null,
        })
        .returning();
      return reply.code(201).send(row!);
    },
  );

  r.patch(
    '/categories/:id',
    {
      schema: {
        tags: ['categories'],
        security: sessionSecurity,
        params: idParam,
        response: { 200: catOut },
        body: z
          .object({
            name,
            icon: z.string().max(40).nullable(),
            color: z.string().max(20).nullable(),
            isArchived: z.boolean(),
            sortOrder: z.number().int(),
          })
          .partial()
          .strict(),
      },
    },
    async (req) => {
      const me = requireUser(req);
      const c = await ownedCategory(me.id, req.params.id);
      try {
        const [row] = await db
          .update(categories)
          .set({ ...req.body, updatedAt: new Date().toISOString() })
          .where(eq(categories.id, c.id))
          .returning();
        return row!;
      } catch (e) {
        if (isPgError(e, '23505'))
          throw new HttpError(409, 'A category with this name already exists here');
        throw e;
      }
    },
  );

  r.delete(
    '/categories/:id',
    {
      schema: {
        tags: ['categories'],
        security: sessionSecurity,
        params: idParam,
        response: { 204: z.null() },
      },
    },
    async (req, reply) => {
      const me = requireUser(req);
      const c = await ownedCategory(me.id, req.params.id);
      const kids = await db
        .select({ id: categories.id })
        .from(categories)
        .where(eq(categories.parentId, c.id));
      const usedTx = await db
        .select({ id: transactions.id })
        .from(transactions)
        .where(eq(transactions.categoryId, c.id))
        .limit(1);
      const usedSplit = await db
        .select({ id: transactionSplits.id })
        .from(transactionSplits)
        .where(eq(transactionSplits.categoryId, c.id))
        .limit(1);
      if (kids.length || usedTx.length || usedSplit.length)
        throw new HttpError(409, 'Category is in use; archive it instead');
      await db
        .update(payees)
        .set({ defaultCategoryId: null })
        .where(eq(payees.defaultCategoryId, c.id));
      await db.delete(categories).where(eq(categories.id, c.id));
      return reply.code(204).send(null);
    },
  );

  // Merge one category into another: every reference moves to the target and the
  // source is archived. Both must be at the same level (same parent) and kind.
  r.post(
    '/categories/:id/merge',
    {
      schema: {
        tags: ['categories'],
        security: sessionSecurity,
        params: idParam,
        body: z.object({ targetId: uuidStr }).strict(),
        response: { 200: catOut },
      },
    },
    async (req) => {
      const me = requireUser(req);
      const source = await ownedCategory(me.id, req.params.id);
      const target = await ownedCategory(me.id, req.body.targetId);
      if (source.id === target.id) throw new HttpError(422, 'Cannot merge a category into itself');
      if (source.kind !== target.kind)
        throw new HttpError(422, 'Categories must have the same kind');
      if ((source.parentId ?? null) !== (target.parentId ?? null))
        throw new HttpError(422, 'Categories must be at the same level');
      const kids = await db
        .select({ id: categories.id })
        .from(categories)
        .where(eq(categories.parentId, source.id));
      if (kids.length) throw new HttpError(409, 'Merge or archive its subcategories first');
      const now = new Date().toISOString();
      return db.transaction(async (tx) => {
        await tx
          .update(transactions)
          .set({ categoryId: target.id })
          .where(eq(transactions.categoryId, source.id));
        await tx
          .update(transactionSplits)
          .set({ categoryId: target.id })
          .where(eq(transactionSplits.categoryId, source.id));
        await tx
          .update(scheduledPayments)
          .set({ categoryId: target.id })
          .where(eq(scheduledPayments.categoryId, source.id));
        await tx
          .update(payees)
          .set({ defaultCategoryId: target.id })
          .where(eq(payees.defaultCategoryId, source.id));
        await tx
          .update(budgets)
          .set({ categoryId: target.id })
          .where(eq(budgets.categoryId, source.id));
        const [row] = await tx
          .update(categories)
          .set({ isArchived: true, updatedAt: now })
          .where(eq(categories.id, source.id))
          .returning();
        return row!;
      });
    },
  );

  // ---- payees
  const ownedPayee = async (userId: string, id: string) => {
    const [p] = await db
      .select()
      .from(payees)
      .where(and(eq(payees.id, id), eq(payees.userId, userId)));
    if (!p) throw new HttpError(404, 'Payee not found');
    return p;
  };
  r.get(
    '/payees',
    {
      schema: { tags: ['payees'], security: sessionSecurity, response: { 200: z.array(payeeOut) } },
    },
    async (req) => {
      const me = requireUser(req);
      return db
        .select({ id: payees.id, name: payees.name, defaultCategoryId: payees.defaultCategoryId })
        .from(payees)
        .where(eq(payees.userId, me.id))
        .orderBy(asc(payees.name));
    },
  );
  r.post(
    '/payees',
    {
      schema: {
        tags: ['payees'],
        security: sessionSecurity,
        body: z.object({ name, defaultCategoryId: uuidStr.nullable().optional() }),
        response: { 201: payeeOut },
      },
    },
    async (req, reply) => {
      const me = requireUser(req);
      if (req.body.defaultCategoryId) await ownedCategory(me.id, req.body.defaultCategoryId);
      const dup = await db
        .select({ id: payees.id })
        .from(payees)
        .where(and(eq(payees.userId, me.id), eq(payees.name, req.body.name)));
      if (dup.length) throw new HttpError(409, 'A payee with this name already exists');
      const [row] = await db
        .insert(payees)
        .values({
          id: uuidv7(),
          userId: me.id,
          name: req.body.name,
          defaultCategoryId: req.body.defaultCategoryId ?? null,
        })
        .returning();
      return reply.code(201).send(row!);
    },
  );
  r.patch(
    '/payees/:id',
    {
      schema: {
        tags: ['payees'],
        security: sessionSecurity,
        params: idParam,
        body: z.object({ name, defaultCategoryId: uuidStr.nullable() }).partial().strict(),
        response: { 200: payeeOut },
      },
    },
    async (req) => {
      const me = requireUser(req);
      const p = await ownedPayee(me.id, req.params.id);
      if (req.body.defaultCategoryId) await ownedCategory(me.id, req.body.defaultCategoryId);
      if (req.body.name && req.body.name !== p.name) {
        const dup = await db
          .select({ id: payees.id })
          .from(payees)
          .where(and(eq(payees.userId, me.id), eq(payees.name, req.body.name)));
        if (dup.length) throw new HttpError(409, 'A payee with this name already exists');
      }
      const [row] = await db
        .update(payees)
        .set({ ...req.body, updatedAt: new Date().toISOString() })
        .where(eq(payees.id, p.id))
        .returning();
      return row!;
    },
  );
  r.delete(
    '/payees/:id',
    {
      schema: {
        tags: ['payees'],
        security: sessionSecurity,
        params: idParam,
        response: { 204: z.null() },
      },
    },
    async (req, reply) => {
      const me = requireUser(req);
      const p = await ownedPayee(me.id, req.params.id);
      // Deleting a payee keeps its transactions; they simply lose the payee link.
      await db.transaction(async (tx) => {
        await tx.update(transactions).set({ payeeId: null }).where(eq(transactions.payeeId, p.id));
        await tx.delete(payees).where(eq(payees.id, p.id));
      });
      return reply.code(204).send(null);
    },
  );

  // ---- tags
  const ownedTag = async (userId: string, id: string) => {
    const [t] = await db
      .select()
      .from(tags)
      .where(and(eq(tags.id, id), eq(tags.userId, userId)));
    if (!t) throw new HttpError(404, 'Tag not found');
    return t;
  };
  r.get(
    '/tags',
    { schema: { tags: ['tags'], security: sessionSecurity, response: { 200: z.array(tagOut) } } },
    async (req) => {
      const me = requireUser(req);
      return db
        .select({ id: tags.id, name: tags.name })
        .from(tags)
        .where(eq(tags.userId, me.id))
        .orderBy(asc(tags.name));
    },
  );
  r.post(
    '/tags',
    {
      schema: {
        tags: ['tags'],
        security: sessionSecurity,
        body: z.object({ name }),
        response: { 201: tagOut },
      },
    },
    async (req, reply) => {
      const me = requireUser(req);
      const dup = await db
        .select({ id: tags.id })
        .from(tags)
        .where(and(eq(tags.userId, me.id), eq(tags.name, req.body.name)));
      if (dup.length) throw new HttpError(409, 'A tag with this name already exists');
      const [row] = await db
        .insert(tags)
        .values({ id: uuidv7(), userId: me.id, name: req.body.name })
        .returning();
      return reply.code(201).send({ id: row!.id, name: row!.name });
    },
  );
  r.patch(
    '/tags/:id',
    {
      schema: {
        tags: ['tags'],
        security: sessionSecurity,
        params: idParam,
        body: z.object({ name }),
        response: { 200: tagOut },
      },
    },
    async (req) => {
      const me = requireUser(req);
      const t = await ownedTag(me.id, req.params.id);
      const dup = await db
        .select({ id: tags.id })
        .from(tags)
        .where(and(eq(tags.userId, me.id), eq(tags.name, req.body.name)));
      if (dup.some((d) => d.id !== t.id))
        throw new HttpError(409, 'A tag with this name already exists');
      const [row] = await db
        .update(tags)
        .set({ name: req.body.name, updatedAt: new Date().toISOString() })
        .where(eq(tags.id, t.id))
        .returning();
      return { id: row!.id, name: row!.name };
    },
  );
  r.delete(
    '/tags/:id',
    {
      schema: {
        tags: ['tags'],
        security: sessionSecurity,
        params: idParam,
        response: { 204: z.null() },
      },
    },
    async (req, reply) => {
      const me = requireUser(req);
      const t = await ownedTag(me.id, req.params.id);
      await db.transaction(async (tx) => {
        await tx.delete(transactionTags).where(eq(transactionTags.tagId, t.id));
        await tx.delete(tags).where(eq(tags.id, t.id));
      });
      return reply.code(204).send(null);
    },
  );
};
