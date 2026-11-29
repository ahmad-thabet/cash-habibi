import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { sessionSecurity } from '../common.js';
import type { Config } from '../config.js';
import type { Database } from '../db/client.js';
import { requireUser } from '../plugins/session.js';
import { backupStatus, createBackup, putSettings } from '../services/backup.js';

// Instance-wide: today every account is the owner. Limit to the owner when multi-user lands (ADR 0021).
export const backupRoutes: FastifyPluginAsync<{ database: Database; config: Config }> = async (
  app,
  { database, config },
) => {
  const db = database.db;
  const r = app.withTypeProvider<ZodTypeProvider>();
  const tags = ['backups'];
  r.get('/backups', { schema: { tags, security: sessionSecurity } }, async (req) =>
    backupStatus(db, requireUser(req).id),
  );
  r.put(
    '/backups/settings',
    {
      schema: {
        tags,
        security: sessionSecurity,
        body: z.object({
          enabled: z.boolean().optional(),
          frequency: z.enum(['daily', 'weekly']).optional(),
          retention: z.number().int().min(1).max(365).optional(),
          directory: z.string().max(64).optional(),
          encrypt: z.boolean().optional(),
          passphrase: z.string().max(256).optional(),
          acknowledgeUnencrypted: z.boolean().optional(),
        }),
      },
    },
    async (req) => putSettings(db, requireUser(req).id, req.body),
  );
  r.post('/backups/run', { schema: { tags, security: sessionSecurity } }, async (req, reply) => {
    const res = await createBackup(db, config, requireUser(req).id, 'manual');
    return reply.code(res.status === 'ok' ? 201 : 422).send(res);
  });
};
