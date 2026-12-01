import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { dateStr, idParam, sessionSecurity } from '../common.js';
import type { Database } from '../db/client.js';
import { requireUser } from '../plugins/session.js';
import {
  grantShare,
  listShares,
  listSharedWithMe,
  revokeShare,
  sharedAccount,
  sharedTransactions,
} from '../services/sharing.js';

const tags = ['sharing'];

/**
 * Read-only account sharing (#116). Viewers only ever use the /shared routes, which are GET-only and check a live
 * share on every call. Nothing else in the API is aware of shares, so a viewer cannot reach any other data.
 */
export const sharingRoutes: FastifyPluginAsync<{ database: Database }> = async (
  app,
  { database },
) => {
  const db = database.db;
  const r = app.withTypeProvider<ZodTypeProvider>();

  r.get(
    '/accounts/:id/shares',
    { schema: { tags, security: sessionSecurity, params: idParam } },
    async (req) => listShares(db, requireUser(req).id, req.params.id),
  );
  r.post(
    '/accounts/:id/shares',
    {
      schema: {
        tags,
        security: sessionSecurity,
        params: idParam,
        body: z
          .object({
            email: z.string().email().max(254),
            expiresOn: dateStr.optional(),
            includeNotes: z.boolean().optional(),
            includeAttachments: z.boolean().optional(),
          })
          .strict(),
      },
    },
    async (req, reply) =>
      reply.code(201).send(await grantShare(db, requireUser(req).id, req.params.id, req.body)),
  );
  r.delete(
    '/accounts/:id/shares/:shareId',
    {
      schema: {
        tags,
        security: sessionSecurity,
        params: z.object({ id: z.string().uuid(), shareId: z.string().uuid() }),
      },
    },
    async (req, reply) => {
      await revokeShare(db, requireUser(req).id, req.params.id, req.params.shareId);
      return reply.code(204).send();
    },
  );

  r.get('/shared/accounts', { schema: { tags, security: sessionSecurity } }, async (req) =>
    listSharedWithMe(db, requireUser(req).id),
  );
  r.get(
    '/shared/accounts/:id',
    { schema: { tags, security: sessionSecurity, params: idParam } },
    async (req) => sharedAccount(db, requireUser(req).id, req.params.id),
  );
  r.get(
    '/shared/accounts/:id/transactions',
    {
      schema: {
        tags,
        security: sessionSecurity,
        params: idParam,
        querystring: z.object({
          limit: z.coerce.number().int().min(1).max(200).default(50),
          cursor: z.string().max(200).optional(),
        }),
      },
    },
    async (req) => sharedTransactions(db, requireUser(req).id, req.params.id, req.query),
  );
};
