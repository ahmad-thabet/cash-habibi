import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { idParam, sessionSecurity } from '../common.js';
import type { Database } from '../db/client.js';
import { webhooks } from '../db/schema.js';
import { requireUser } from '../plugins/session.js';
import {
  WEBHOOK_EVENTS,
  createWebhook,
  getWebhook,
  listDeliveries,
  testWebhook,
  updateWebhook,
  webhookDto,
} from '../services/webhooks.js';

const tags = ['webhooks'];
const events = z.array(z.enum(WEBHOOK_EVENTS)).min(1).max(WEBHOOK_EVENTS.length);
const url = z.string().trim().url().max(2000);

/** Outgoing webhooks (#112). Opt-in: nothing is sent until a webhook is created. */
export const webhookRoutes: FastifyPluginAsync<{ database: Database }> = async (
  app,
  { database },
) => {
  const db = database.db;
  const r = app.withTypeProvider<ZodTypeProvider>();
  r.get('/webhooks', { schema: { tags, security: sessionSecurity } }, async (req) => ({
    events: WEBHOOK_EVENTS,
    webhooks: (
      await db
        .select()
        .from(webhooks)
        .where(eq(webhooks.userId, requireUser(req).id))
        .orderBy(desc(webhooks.createdAt))
    ).map(webhookDto),
  }));
  r.post(
    '/webhooks',
    {
      schema: {
        tags,
        security: sessionSecurity,
        body: z.object({ url, events }).strict(),
      },
    },
    async (req, reply) => {
      const out = await createWebhook(db, requireUser(req).id, req.body);
      return reply.code(201).send(out);
    },
  );
  r.patch(
    '/webhooks/:id',
    {
      schema: {
        tags,
        security: sessionSecurity,
        params: idParam,
        body: z
          .object({
            url: url.optional(),
            events: events.optional(),
            enabled: z.boolean().optional(),
          })
          .strict(),
      },
    },
    async (req) => updateWebhook(db, requireUser(req).id, req.params.id, req.body),
  );
  r.delete(
    '/webhooks/:id',
    { schema: { tags, security: sessionSecurity, params: idParam } },
    async (req, reply) => {
      const w = await getWebhook(db, requireUser(req).id, req.params.id);
      await db.delete(webhooks).where(eq(webhooks.id, w.id));
      return reply.code(204).send();
    },
  );
  r.post(
    '/webhooks/:id/test',
    { schema: { tags, security: sessionSecurity, params: idParam } },
    async (req) => testWebhook(db, requireUser(req).id, req.params.id),
  );
  r.get(
    '/webhooks/:id/deliveries',
    { schema: { tags, security: sessionSecurity, params: idParam } },
    async (req) => listDeliveries(db, requireUser(req).id, req.params.id),
  );
};
