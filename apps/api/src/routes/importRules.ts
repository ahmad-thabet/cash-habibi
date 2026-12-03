import { and, asc, desc, eq, gte, inArray, isNull, lte } from 'drizzle-orm';
import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { v7 as uuidv7 } from 'uuid';
import { z } from 'zod';
import { dateStr, idParam, sessionSecurity } from '../common.js';
import type { Config } from '../config.js';
import type { Database } from '../db/client.js';
import {
  categories,
  importRules,
  payees,
  tags as tagsTable,
  transactionTags,
  transactions,
} from '../db/schema.js';
import {
  applyRuleToDraft,
  findShadowed,
  loadCategoryMap,
  loadEnabledRules,
  ruleMatches,
} from '../services/importRules.js';
import { requireUser } from '../plugins/session.js';
import { HttpError } from '../problem.js';

const splitSpec = z
  .array(
    z
      .object({ categoryId: z.string().uuid(), percent: z.number().int().min(1).max(99) })
      .strict(),
  )
  .min(2)
  .max(5)
  .refine((x) => x.reduce((n, s) => n + s.percent, 0) === 100, 'Percents must add up to 100');

const ruleOut = z.object({
  id: z.string(),
  name: z.string(),
  enabled: z.boolean(),
  priority: z.number(),
  matchField: z.string(),
  matchType: z.string(),
  pattern: z.string(),
  /** #388: what the rule does when it matches. */
  action: z.string(),
  categoryId: z.string().nullable(),
  tagId: z.string().nullable(),
  payeeId: z.string().nullable(),
  splitSpec: splitSpec.nullable(),
  /** Id of the earlier enabled rule that already matches everything this rule would (#94). */
  shadowedBy: z.string().nullable(),
});
const ruleBody = z
  .object({
    name: z.string().trim().min(1).max(100),
    enabled: z.boolean().default(true),
    priority: z.number().int().min(0).max(1000000).default(100),
    matchField: z.enum(['description', 'payee']),
    matchType: z.enum(['contains', 'starts_with', 'equals']),
    pattern: z.string().trim().min(1).max(500),
    action: z.enum(['category', 'tag', 'payee', 'split']).default('category'),
    categoryId: z.string().uuid().nullable().optional(),
    tagId: z.string().uuid().nullable().optional(),
    payeeId: z.string().uuid().nullable().optional(),
    splitSpec: splitSpec.nullable().optional(),
  })
  .strict();

/** The payload a rule needs depends on its action (#388). */
const payloadError = (b: { action: string; categoryId?: string | null | undefined; tagId?: string | null | undefined; payeeId?: string | null | undefined; splitSpec?: unknown }): string | null => {
  switch (b.action) {
    case 'category':
      return b.categoryId ? null : 'A category rule needs a category';
    case 'tag':
      return b.tagId ? null : 'A tag rule needs a tag';
    case 'payee':
      return b.payeeId ? null : 'A payee rule needs a payee';
    case 'split':
      return Array.isArray(b.splitSpec) ? null : 'A split rule needs a split spec';
    default:
      return 'Unknown action';
  }
};

const dto = (r: typeof importRules.$inferSelect, shadowedBy: string | null = null) => ({
  id: r.id,
  name: r.name,
  enabled: r.enabled,
  priority: r.priority,
  matchField: r.matchField,
  matchType: r.matchType,
  pattern: r.pattern,
  action: r.action,
  categoryId: r.categoryId,
  tagId: r.tagId,
  payeeId: r.payeeId,
  splitSpec: r.splitSpec as z.infer<typeof splitSpec> | null,
  shadowedBy,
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
  /** Existence checks for the payload a rule's action needs (#388). */
  const checkPayload = async (
    userId: string,
    b: {
      action: string;
      categoryId?: string | null | undefined;
      tagId?: string | null | undefined;
      payeeId?: string | null | undefined;
      splitSpec?: { categoryId: string; percent: number }[] | null | undefined;
    },
  ) => {
    if (b.categoryId) await checkCategory(userId, b.categoryId);
    for (const s of b.splitSpec ?? []) await checkCategory(userId, s.categoryId);
    if (b.tagId) {
      const [t] = await db
        .select({ id: tagsTable.id })
        .from(tagsTable)
        .where(and(eq(tagsTable.id, b.tagId), eq(tagsTable.userId, userId)));
      if (!t) throw new HttpError(422, 'Tag not found');
    }
    if (b.payeeId) {
      const [p] = await db
        .select({ id: payees.id })
        .from(payees)
        .where(and(eq(payees.id, b.payeeId), eq(payees.userId, userId)));
      if (!p) throw new HttpError(422, 'Payee not found');
    }
  };
  const checkDupName = async (userId: string, name: string, exceptId?: string) => {
    const rows = await db
      .select({ id: importRules.id })
      .from(importRules)
      .where(and(eq(importRules.userId, userId), eq(importRules.name, name)));
    if (rows.some((row) => row.id !== exceptId))
      throw new HttpError(409, 'A rule with this name already exists');
  };

  const listRules = async (userId: string) => {
    const rows = await db
      .select()
      .from(importRules)
      .where(eq(importRules.userId, userId))
      .orderBy(asc(importRules.priority), asc(importRules.createdAt), asc(importRules.id));
    const shadowed = findShadowed(rows);
    return rows.map((row) => dto(row, shadowed.get(row.id) ?? null));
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
    async (req) => listRules(requireUser(req).id),
  );

  r.post(
    '/import-rules/reorder',
    {
      schema: {
        tags: ['imports'],
        security: sessionSecurity,
        body: z.object({ ids: z.array(z.string().uuid()).min(1).max(1000) }).strict(),
        response: { 200: z.array(ruleOut) },
      },
    },
    async (req) => {
      const me = requireUser(req);
      const owned = await db
        .select({ id: importRules.id })
        .from(importRules)
        .where(eq(importRules.userId, me.id));
      const ids = req.body.ids;
      if (
        new Set(ids).size !== ids.length ||
        ids.length !== owned.length ||
        !owned.every((o) => ids.includes(o.id))
      )
        throw new HttpError(422, 'The order must list every import rule exactly once');
      await db.transaction(async (tx) => {
        for (const [i, id] of ids.entries())
          await tx
            .update(importRules)
            .set({ priority: (i + 1) * 10 })
            .where(and(eq(importRules.id, id), eq(importRules.userId, me.id)));
      });
      return listRules(me.id);
    },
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
      const err = payloadError(req.body);
      if (err) throw new HttpError(422, err);
      await checkPayload(me.id, req.body);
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
      const merged = {
        ...rule,
        ...req.body,
        action: req.body.action ?? rule.action,
        splitSpec: (req.body.splitSpec !== undefined ? req.body.splitSpec : rule.splitSpec) as
          | { categoryId: string; percent: number }[]
          | null,
      };
      const err = payloadError(merged);
      if (err) throw new HttpError(422, err);
      await checkPayload(me.id, merged);
      if (req.body.name) await checkDupName(me.id, req.body.name, rule.id);
      const [row] = await db
        .update(importRules)
        .set({ ...req.body, updatedAt: new Date().toISOString() })
        .where(eq(importRules.id, rule.id))
        .returning();
      return dto(row!);
    },
  );

  // #93: dry-run a (possibly unsaved) rule draft against existing transactions. Strictly read-only.
  r.post(
    '/import-rules/test',
    {
      schema: {
        tags: ['imports'],
        security: sessionSecurity,
        body: z
          .object({
            matchField: z.enum(['description', 'payee']),
            matchType: z.enum(['contains', 'starts_with', 'equals']),
            pattern: z.string().trim().min(1).max(500),
            categoryId: z.string().uuid().optional(),
            from: dateStr.optional(),
            to: dateStr.optional(),
          })
          .strict(),
        response: {
          200: z.object({
            total: z.number(),
            matches: z.array(
              z.object({
                id: z.string(),
                postedDate: z.string(),
                payee: z.string().nullable(),
                description: z.string().nullable(),
                amount: z.string(),
                currency: z.string(),
                category: z.string().nullable(),
              }),
            ),
            proposedCategory: z.object({ id: z.string(), name: z.string() }).nullable(),
          }),
        },
      },
    },
    async (req) => {
      const me = requireUser(req);
      const { matchField, matchType, pattern, categoryId, from, to } = req.body;
      let proposedCategory: { id: string; name: string } | null = null;
      if (categoryId) {
        const [cat] = await db
          .select({ id: categories.id, name: categories.name })
          .from(categories)
          .where(and(eq(categories.id, categoryId), eq(categories.userId, me.id)));
        if (!cat) throw new HttpError(422, 'Category not found');
        proposedCategory = cat;
      }
      const toDate = to ?? new Date().toISOString().slice(0, 10);
      const fromDate = from ?? `${Number(toDate.slice(0, 4)) - 1}${toDate.slice(4)}`;
      const rows = await db
        .select({
          id: transactions.id,
          postedDate: transactions.postedDate,
          description: transactions.description,
          payee: payees.name,
          amount: transactions.amount,
          currency: transactions.currency,
          category: categories.name,
        })
        .from(transactions)
        .leftJoin(payees, eq(payees.id, transactions.payeeId))
        .leftJoin(categories, eq(categories.id, transactions.categoryId))
        .where(
          and(
            eq(transactions.userId, me.id),
            isNull(transactions.deletedAt),
            gte(transactions.postedDate, fromDate),
            lte(transactions.postedDate, toDate),
          ),
        )
        .orderBy(desc(transactions.postedDate), desc(transactions.id));
      const hits = rows.filter((row) => ruleMatches({ matchField, matchType, pattern }, row));
      return {
        total: hits.length,
        matches: hits.slice(0, 50).map((h) => ({ ...h, amount: h.amount.toString() })),
        proposedCategory,
      };
    },
  );

  // #388: dry-run saved rules against the most recent manual transactions. Read-only preview of
  // what the rules would fill in if those transactions were entered again now.
  r.post(
    '/import-rules/dry-run',
    {
      schema: {
        tags: ['imports'],
        security: sessionSecurity,
        body: z.object({ limit: z.number().int().min(1).max(100).default(20) }).strict(),
        response: {
          200: z.object({
            scanned: z.number(),
            matches: z.array(
              z.object({
                id: z.string(),
                postedDate: z.string(),
                description: z.string().nullable(),
                payee: z.string().nullable(),
                amount: z.string(),
                currency: z.string(),
                before: z.object({
                  category: z.string().nullable(),
                  payee: z.string().nullable(),
                  tags: z.array(z.string()),
                }),
                after: z.object({
                  ruleId: z.string(),
                  ruleName: z.string(),
                  action: z.string(),
                  category: z.string().nullable(),
                  payee: z.string().nullable(),
                  tag: z.string().nullable(),
                  splits: z.array(
                    z.object({ category: z.string(), amount: z.string() }),
                  ),
                }),
              }),
            ),
          }),
        },
      },
    },
    async (req) => {
      const me = requireUser(req).id;
      const { limit } = req.body;
      const [rules, catMap] = await Promise.all([
        loadEnabledRules(db, me),
        loadCategoryMap(db, me),
      ]);
      const rows = await db
        .select({
          id: transactions.id,
          postedDate: transactions.postedDate,
          description: transactions.description,
          payee: payees.name,
          payeeId: transactions.payeeId,
          categoryId: transactions.categoryId,
          amount: transactions.amount,
          currency: transactions.currency,
        })
        .from(transactions)
        .leftJoin(payees, eq(payees.id, transactions.payeeId))
        .where(
          and(
            eq(transactions.userId, me),
            eq(transactions.kind, 'standard'),
            isNull(transactions.deletedAt),
          ),
        )
        .orderBy(desc(transactions.postedDate), desc(transactions.id))
        .limit(limit);
      const tagRows = rows.length
        ? await db
            .select({ transactionId: transactionTags.transactionId, name: tagsTable.name })
            .from(transactionTags)
            .innerJoin(tagsTable, eq(tagsTable.id, transactionTags.tagId))
            .where(
              inArray(
                transactionTags.transactionId,
                rows.map((row) => row.id),
              ),
            )
        : [];
      const tagsByTx = new Map<string, string[]>();
      for (const t of tagRows) {
        const list = tagsByTx.get(t.transactionId) ?? [];
        list.push(t.name);
        tagsByTx.set(t.transactionId, list);
      }
      const tagIdByName = new Map(
        (await db.select({ id: tagsTable.id, name: tagsTable.name }).from(tagsTable).where(eq(tagsTable.userId, me))).map((t) => [t.id, t.name]),
      );
      const payeeNames = new Map(
        (await db.select({ id: payees.id, name: payees.name }).from(payees).where(eq(payees.userId, me))).map((p) => [p.id, p.name]),
      );
      const matches = [];
      for (const row of rows) {
        const patch = applyRuleToDraft(
          {
            description: row.description,
            payeeName: row.payee ?? undefined,
            amount: row.amount,
            categoryId: row.categoryId,
            payeeId: row.payeeId,
            tagIds: [], // preview shows what the rule would add; existing tags make it a no-op anyway
          },
          rules,
          catMap,
        );
        if (!patch) continue;
        const rule = rules.find((rl) => rl.id === patch.ruleId)!;
        matches.push({
          id: row.id,
          postedDate: row.postedDate,
          description: row.description,
          payee: row.payee,
          amount: row.amount.toString(),
          currency: row.currency,
          before: {
            category: row.categoryId ? (catMap.get(row.categoryId)?.name ?? null) : null,
            payee: row.payee,
            tags: tagsByTx.get(row.id) ?? [],
          },
          after: {
            ruleId: patch.ruleId,
            ruleName: patch.ruleName,
            action: rule.action,
            category: patch.categoryId ? (catMap.get(patch.categoryId)?.name ?? null) : null,
            payee: patch.payeeId ? (payeeNames.get(patch.payeeId) ?? null) : null,
            tag:
              patch.tagIds && patch.tagIds.length > 0
                ? (tagIdByName.get(patch.tagIds[patch.tagIds.length - 1]!) ?? null)
                : null,
            splits: (patch.splits ?? []).map((sp) => ({
              category: catMap.get(sp.categoryId)?.name ?? '?',
              amount: sp.amount.toString(),
            })),
          },
        });
      }
      return { scanned: rows.length, matches };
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
