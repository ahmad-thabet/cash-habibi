import type { FastifyInstance, FastifyRequest } from 'fastify';
import fp from 'fastify-plugin';
import type { Database } from '../db/client.js';
import { HttpError } from '../problem.js';
import {
  ANON_CSRF_COOKIE,
  SESSION_COOKIE,
  csrfFor,
  findSessionUser,
  safeEqual,
  type UserRow,
} from '../services/auth.js';

declare module 'fastify' {
  interface FastifyRequest {
    user?: UserRow;
    sessionToken?: string;
  }
}

const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);

/** The secret the CSRF token is tied to: the session cookie, or the anonymous cookie before login. */
export const csrfSecret = (req: FastifyRequest): string | undefined =>
  req.cookies[SESSION_COOKIE] ?? req.cookies[ANON_CSRF_COOKIE];

/** Loads the session user and enforces CSRF on state-changing methods, for every route. */
export const sessionPlugin = fp<{ database: Database }>(
  async (app: FastifyInstance, { database }) => {
    app.addHook('preHandler', async (req) => {
      const token = req.cookies[SESSION_COOKIE];
      if (token) {
        const user = await findSessionUser(database.db, token);
        if (user) {
          req.user = user;
          req.sessionToken = token;
        }
      }
      if (!SAFE.has(req.method)) {
        const secret = csrfSecret(req);
        const header = req.headers['x-csrf-token'];
        if (!secret || typeof header !== 'string' || !safeEqual(header, csrfFor(secret))) {
          throw new HttpError(403, 'Missing or invalid CSRF token');
        }
      }
    });
  },
);

export function requireUser(req: FastifyRequest): UserRow {
  if (!req.user) throw new HttpError(401, 'Authentication required');
  return req.user;
}

/** Admin-only routes: account management, backups, and the shared FX table. */
export function requireAdmin(req: FastifyRequest): UserRow {
  const u = requireUser(req);
  if (u.role !== 'admin') throw new HttpError(403, 'Administrator access required');
  return u;
}
