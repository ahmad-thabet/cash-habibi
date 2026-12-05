import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { eq } from 'drizzle-orm';
import { v7 as uuidv7 } from 'uuid';
import { z } from 'zod';
import { idParam, sessionSecurity } from '../common.js';
import type { Database } from '../db/client.js';
import { notificationChannels } from '../db/schema.js';
import { requireUser } from '../plugins/session.js';
import { userCrypto } from '../services/crypto.js';
import {
  assertChannelUrl,
  assertConfig,
  channelConfig,
  channelDto,
  getChannel,
  listChannels,
  sendTo,
} from '../services/notifications.js';

const type = z.enum(['webhook', 'ntfy', 'email']);
const cfg = z.record(z.string(), z.string().max(2000));
const out = z.object({
  id: z.string(),
  type: z.string(),
  isActive: z.boolean(),
  config: z.record(z.string(), z.string().optional()),
  hasSecret: z.boolean(),
});

export const notificationRoutes: FastifyPluginAsync<{ database: Database }> = async (
  app,
  { database },
) => {
  const db = database.db;
  const r = app.withTypeProvider<ZodTypeProvider>();
  const tags = ['notifications'];

  r.get(
    '/notification-channels',
    { schema: { tags, security: sessionSecurity, response: { 200: z.array(out) } } },
    async (req) => (await listChannels(db, requireUser(req).id)).map(channelDto),
  );

  r.post(
    '/notification-channels',
    {
      schema: {
        tags,
        security: sessionSecurity,
        body: z.object({ type, config: cfg, isActive: z.boolean().optional() }),
        response: { 201: out },
      },
    },
    async (req, reply) => {
      const me = requireUser(req);
      assertConfig(req.body.type, req.body.config);
      await assertChannelUrl(req.body.type, req.body.config);
      const [row] = await db
        .insert(notificationChannels)
        .values({
          id: uuidv7(),
          userId: me.id,
          type: req.body.type,
          config: userCrypto(me.id).encrypt(req.body.config),
          isActive: req.body.isActive ?? true,
        })
        .returning();
      return reply.code(201).send(channelDto(row!));
    },
  );

  r.patch(
    '/notification-channels/:id',
    {
      schema: {
        tags,
        security: sessionSecurity,
        params: idParam,
        body: z.object({ config: cfg.optional(), isActive: z.boolean().optional() }),
        response: { 200: out },
      },
    },
    async (req) => {
      const me = requireUser(req);
      const c = await getChannel(db, me.id, req.params.id);
      // Secrets are never returned, so a patch that omits them keeps the stored ones.
      const merged = req.body.config
        ? { ...channelConfig(c), ...req.body.config }
        : channelConfig(c);
      assertConfig(c.type as 'webhook' | 'ntfy' | 'email', merged);
      await assertChannelUrl(c.type as 'webhook' | 'ntfy' | 'email', merged);
      const [row] = await db
        .update(notificationChannels)
        .set({
          config: userCrypto(c.userId).encrypt(merged),
          ...(req.body.isActive === undefined ? {} : { isActive: req.body.isActive }),
          updatedAt: new Date().toISOString(),
        })
        .where(eq(notificationChannels.id, c.id))
        .returning();
      return channelDto(row!);
    },
  );

  r.delete(
    '/notification-channels/:id',
    { schema: { tags, security: sessionSecurity, params: idParam } },
    async (req, reply) => {
      const c = await getChannel(db, requireUser(req).id, req.params.id);
      await db.delete(notificationChannels).where(eq(notificationChannels.id, c.id));
      return reply.code(204).send();
    },
  );

  r.post(
    '/notification-channels/:id/test',
    {
      schema: {
        tags,
        security: sessionSecurity,
        params: idParam,
        response: { 200: z.object({ ok: z.boolean(), error: z.string().nullable() }) },
      },
    },
    async (req) => {
      const c = await getChannel(db, requireUser(req).id, req.params.id);
      try {
        await sendTo(c, { title: 'Cash-habibi test', body: 'This is a test notification.' });
        return { ok: true, error: null };
      } catch (e) {
        return { ok: false, error: (e as Error).message };
      }
    },
  );
};
