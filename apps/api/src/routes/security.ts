import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { sessionSecurity } from '../common.js';
import type { Database } from '../db/client.js';
import { requireAdmin, requireUser } from '../plugins/session.js';
import { idParam } from '../common.js';
import { sha256Hex } from '../services/auth.js';
import {
  listEvents,
  listSessions,
  revokeOtherSessions,
  revokeSession,
} from '../services/security.js';
import { getUserRow } from '../services/users.js';

const tags = ['security'];

/** Sessions and security events (#118). IP addresses are returned only to the user who owns them. */
export const securityRoutes: FastifyPluginAsync<{ database: Database }> = async (
  app,
  { database },
) => {
  const db = database.db;
  const r = app.withTypeProvider<ZodTypeProvider>();
  const meta = (req: { headers: { 'user-agent'?: string | undefined }; ip: string }) => ({
    userAgent: req.headers['user-agent'],
    ip: req.ip,
  });
  const current = (req: { sessionToken?: string | undefined }) =>
    req.sessionToken ? sha256Hex(req.sessionToken) : undefined;

  r.get('/auth/sessions', { schema: { tags, security: sessionSecurity } }, async (req) =>
    listSessions(db, requireUser(req).id, current(req)),
  );
  r.delete(
    '/auth/sessions/:id',
    {
      schema: {
        tags,
        security: sessionSecurity,
        params: z.object({ id: z.string().min(8).max(128) }),
      },
    },
    async (req, reply) => {
      await revokeSession(db, requireUser(req).id, req.params.id, meta(req));
      return reply.code(204).send();
    },
  );
  r.delete('/auth/sessions', { schema: { tags, security: sessionSecurity } }, async (req) => {
    const me = requireUser(req);
    const keep = current(req);
    if (!keep) return { revoked: 0 };
    return { revoked: await revokeOtherSessions(db, me.id, keep, 'sessions_revoked', meta(req)) };
  });
  r.get('/auth/security-events', { schema: { tags, security: sessionSecurity } }, async (req) =>
    listEvents(db, requireUser(req).id, true),
  );

  // Administrators: authentication events and forced sign-out of a user. Never financial data, never IP addresses.
  r.get(
    '/users/:id/security-events',
    { schema: { tags, security: sessionSecurity, params: idParam } },
    async (req) => {
      requireAdmin(req);
      const u = await getUserRow(db, req.params.id);
      return listEvents(db, u.id, false);
    },
  );
  r.post(
    '/users/:id/sign-out',
    { schema: { tags, security: sessionSecurity, params: idParam } },
    async (req) => {
      requireAdmin(req);
      const u = await getUserRow(db, req.params.id);
      return { revoked: await revokeOtherSessions(db, u.id, undefined, 'forced_sign_out') };
    },
  );
};
