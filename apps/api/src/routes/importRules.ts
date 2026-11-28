import { and, asc, eq } from 'drizzle-orm';
import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { v7 as uuidv7 } from 'uuid';
import { z } from 'zod';
import { idParam, sessionSecurity } from '../common.js';
import type { Config } from '../config.js';
import type { Database } from '../db/client.js';
import { categories, importRules } from '../db/schema.js';
import { requireUser } from '../plugins/session.js';
import { HttpError } from '../problem.js';

const ruleOut = z.object({
  id: z.string(),
  name: z.string(),
  enabled: z.boolean(),
  priority: z.number(),
  matchField: z.string(),
  matchType: z.string(),
  pattern: z.string(),
  categoryId: z.string(),
});
const ruleBody = z
  .object({
    name: z.string().trim().min(1).max(100),
    enabled: z.boolean().default(true),
    priority: z.number().int().min(0).max(1000000).default(100),
    matchField: z.enum(['description', 'payee']),
    matchType: z.enum(['contains', 'starts_with', 'equals']),
    pattern: z.string().trim().min(1).max(500),
    categoryId: z.string().uuid(),
  })
  .strict();

const dto = (r: typeof importRules.$inferSelect) => ({
  id: r.id,
  name: r.name,
  enabled: r.enabled,
  priority: r.priority,
  matchField: r.matchField,
  matchType: r.matchType,
  pattern: r.pattern,
  categoryId: r.categoryId,
});

/**
 * Import categorization rules (#76). Registered only when IMPORT_RULES_ENABLED is on, so a disabled flag
 * leaves the API surface (and import behavior) exactly as v1.5.0.
 */
export const importRuleRoutes: FastifyPluginAsync<{ database: Database; config: Config }> = async (
  app,
  { database, config },
) => {
  if (!config.IMPORT_RULES_ENABLED) return;
  const db = database.db;
  const r = app.withTypeProvider<ZodTypeProvider>();

  const ownedRule = async (userId: string, id: string) => {
    const [row] = await db
      .select()
      .from(importRules)
      .where(and(eq(importRules.id, id), eq(importRules.userId, userId)));
    if (!row) throw new HttpError(404, 'Import rule not found');
    return row;
  };
  const checkCategory = async (userId: string, categoryId: string) => {
    const [cat] = await db
      .select()
      .from(categories)
      .where(and(eq(categories.id, categoryId), eq(categories.userId, userId)));
    if (!cat) throw new HttpError(422, 'Category not found');
    if (cat.isArchived) throw new HttpError(409, `Category "${cat.name}" is archived`);
    return cat;
  };
  const checkDupName = async (userId: string, name: string, exceptId?: string) => {
    const rows = await db
      .select({ id: importRules.id })
      .from(importRules)
      .where(and(eq(importRules.userId, userId), eq(importRules.name, name)));
    if (rows.some((row) => row.id !== exceptId))
      throw new HttpError(409, 'A rule with this name already exists');
  };

  r.get(
    '/import-rules',
    {
      schema: {
        tags: ['imports'],
        security: sessionSecurity,
        response: { 200: z.array(ruleOut) },
      },
    },
    async (req) =>
      (
        await db
          .select()
          .from(importRules)
          .where(eq(importRules.userId, requireUser(req).id))
          .orderBy(asc(importRules.priority), asc(importRules.createdAt), asc(importRules.id))
      ).map(dto),
  );

  r.post(
    '/import-rules',
    {
      schema: {
        tags: ['imports'],
        security: sessionSecurity,
        body: ruleBody,
        response: { 201: ruleOut },
      },
    },
    async (req, reply) => {
      const me = requireUser(req);
      await checkCategory(me.id, req.body.categoryId);
      await checkDupName(me.id, req.body.name);
      const [row] = await db
        .insert(importRules)
        .values({ id: uuidv7(), userId: me.id, ...req.body })
        .returning();
      return reply.code(201).send(dto(row!));
    },
  );

  r.patch(
    '/import-rules/:id',
    {
      schema: {
        tags: ['imports'],
        security: sessionSecurity,
        params: idParam,
        body: ruleBody.partial(),
        response: { 200: ruleOut },
      },
    },
    async (req) => {
      const me = requireUser(req);
      const rule = await ownedRule(me.id, req.params.id);
      if (req.body.categoryId) await checkCategory(me.id, req.body.categoryId);
      if (req.body.name) await checkDupName(me.id, req.body.name, rule.id);
      const [row] = await db
        .update(importRules)
        .set({ ...req.body, updatedAt: new Date().toISOString() })
        .where(eq(importRules.id, rule.id))
        .returning();
      return dto(row!);
    },
  );

  r.delete(
    '/import-rules/:id',
    {
      schema: {
        tags: ['imports'],
        security: sessionSecurity,
        params: idParam,
        response: { 204: z.null() },
      },
    },
    async (req, reply) => {
      const rule = await ownedRule(requireUser(req).id, req.params.id);
      await db.delete(importRules).where(eq(importRules.id, rule.id));
      return reply.code(204).send(null);
    },
  );
};
