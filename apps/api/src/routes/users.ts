import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { idParam, sessionSecurity } from '../common.js';
import type { Database } from '../db/client.js';
import { requireAdmin } from '../plugins/session.js';
import { createInvite, listAdminActions, listUsers, updateUser } from '../services/users.js';

const tags = ['users'];

/** Account management for administrators. Accounts only: no route here reads another user's ledger. */
export const userRoutes: FastifyPluginAsync<{ database: Database }> = async (app, { database }) => {
  const db = database.db;
  const r = app.withTypeProvider<ZodTypeProvider>();
  r.get('/users', { schema: { tags, security: sessionSecurity } }, async (req) => {
    requireAdmin(req);
    return listUsers(db);
  });
  r.post(
    '/users/invites',
    {
      schema: {
        tags,
        security: sessionSecurity,
        body: z.object({
          email: z.string().email().max(254),
          role: z.enum(['admin', 'member']).default('member'),
          expiresInDays: z.number().int().min(1).max(30).default(7),
        }),
      },
    },
    async (req, reply) => reply.code(201).send(await createInvite(db, requireAdmin(req), req.body)),
  );
  r.patch(
    '/users/:id',
    {
      schema: {
        tags,
        security: sessionSecurity,
        params: idParam,
        body: z
          .object({
            isActive: z.boolean().optional(),
            role: z.enum(['admin', 'member']).optional(),
          })
          .strict(),
      },
    },
    async (req) => updateUser(db, requireAdmin(req), req.params.id, req.body),
  );
  r.get('/users/actions', { schema: { tags, security: sessionSecurity } }, async (req) => {
    requireAdmin(req);
    return listAdminActions(db);
  });
};
