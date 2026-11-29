import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import {
  currencyCode,
  dateStr,
  idParam,
  positiveMinorStr,
  sessionSecurity,
  uuidStr,
} from '../common.js';
import type { Database } from '../db/client.js';
import { requireUser } from '../plugins/session.js';
import { createGoal, listGoals, updateGoal } from '../services/goals.js';

const goalIn = z.object({
  name: z.string().trim().min(1).max(200),
  targetAmount: positiveMinorStr,
  currency: currencyCode,
  targetDate: dateStr.nullable().optional(),
  accountIds: z.array(uuidStr).min(1).max(20),
});
const goalPatch = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  targetAmount: positiveMinorStr.optional(),
  targetDate: dateStr.nullable().optional(),
  accountIds: z.array(uuidStr).min(1).max(20).optional(),
  isArchived: z.boolean().optional(),
});
const listQuery = z.object({ includeArchived: z.enum(['true', 'false']).default('false') });
const tags = ['goals'];

/** Savings goals (#105). Goals are archived, never deleted. */
export const goalRoutes: FastifyPluginAsync<{ database: Database }> = async (app, { database }) => {
  const db = database.db;
  const r = app.withTypeProvider<ZodTypeProvider>();
  r.get(
    '/goals',
    { schema: { tags, security: sessionSecurity, querystring: listQuery } },
    async (req) => listGoals(db, requireUser(req).id, req.query.includeArchived === 'true'),
  );
  r.post(
    '/goals',
    { schema: { tags, security: sessionSecurity, body: goalIn } },
    async (req, reply) =>
      reply.code(201).send(
        await createGoal(db, requireUser(req).id, {
          ...req.body,
          targetAmount: BigInt(req.body.targetAmount),
          targetDate: req.body.targetDate ?? null,
        }),
      ),
  );
  r.patch(
    '/goals/:id',
    { schema: { tags, security: sessionSecurity, params: idParam, body: goalPatch } },
    async (req) => {
      const { targetAmount, ...rest } = req.body;
      return updateGoal(db, requireUser(req).id, req.params.id, {
        ...rest,
        ...(targetAmount !== undefined ? { targetAmount: BigInt(targetAmount) } : {}),
      });
    },
  );
};
