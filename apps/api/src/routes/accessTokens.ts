import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { recordEvent } from '../services/security.js';
import { idParam, sessionSecurity } from '../common.js';
import type { Database } from '../db/client.js';
import { requireUser } from '../plugins/session.js';
import { createToken, listTokens, revokeToken } from '../services/accessTokens.js';

const tags = ['access-tokens'];

/** Settings > Access tokens. Session only: a token can never list, create or revoke tokens. */
export const accessTokenRoutes: FastifyPluginAsync<{ database: Database }> = async (
  app,
  { database },
) => {
  const db = database.db;
  const r = app.withTypeProvider<ZodTypeProvider>();
  r.get('/access-tokens', { schema: { tags, security: sessionSecurity } }, async (req) =>
    listTokens(db, requireUser(req)),
  );
  r.post(
    '/access-tokens',
    {
      schema: {
        tags,
        security: sessionSecurity,
        body: z
          .object({
            name: z.string().trim().min(1).max(80),
            scope: z.enum(['read', 'write']).default('read'),
            expiresInDays: z.number().int().min(1).max(3650).optional(),
          })
          .strict(),
      },
    },
    async (req, reply) => {
      const me = requireUser(req);
      const out = await createToken(db, me, req.body);
      await recordEvent(db, me.id, 'token_created', {
        userAgent: req.headers['user-agent'],
        ip: req.ip,
      });
      return reply.code(201).send(out);
    },
  );
  r.delete(
    '/access-tokens/:id',
    { schema: { tags, security: sessionSecurity, params: idParam } },
    async (req, reply) => {
      const me = requireUser(req);
      await revokeToken(db, me, req.params.id);
      await recordEvent(db, me.id, 'token_revoked', {
        userAgent: req.headers['user-agent'],
        ip: req.ip,
      });
      return reply.code(204).send();
    },
  );
};
