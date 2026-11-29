import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { sessionSecurity } from '../common.js';
import type { Database } from '../db/client.js';
import { requireUser } from '../plugins/session.js';
import { ACTIVITY_ENTITIES, listActivity } from '../services/activity.js';

/** The user's own activity log (#117). Reads are not logged and nobody else's entries are ever returned. */
export const activityRoutes: FastifyPluginAsync<{ database: Database }> = async (
  app,
  { database },
) => {
  const db = database.db;
  const r = app.withTypeProvider<ZodTypeProvider>();
  r.get(
    '/activity',
    {
      schema: {
        tags: ['activity'],
        security: sessionSecurity,
        querystring: z.object({
          entityType: z.enum(ACTIVITY_ENTITIES).optional(),
          actor: z.enum(['user', 'import']).optional(),
          from: z.string().datetime({ offset: true }).optional(),
          to: z.string().datetime({ offset: true }).optional(),
          before: z.string().datetime({ offset: true }).optional(),
          limit: z.coerce.number().int().min(1).max(200).default(50),
        }),
      },
    },
    async (req) => listActivity(db, requireUser(req).id, req.query),
  );
};
