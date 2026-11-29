import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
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
    async (req, reply) => reply.code(201).send(await createToken(db, requireUser(req), req.body)),
  );
  r.delete(
    '/access-tokens/:id',
    { schema: { tags, security: sessionSecurity, params: idParam } },
    async (req, reply) => {
      await revokeToken(db, requireUser(req), req.params.id);
      return reply.code(204).send();
    },
  );
};
