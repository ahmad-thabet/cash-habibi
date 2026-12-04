import type { FastifyInstance, FastifyRequest } from 'fastify';
import fp from 'fastify-plugin';
import type { Database } from '../db/client.js';
import type { Config } from '../config.js';
import { touchSession } from '../services/security.js';
import { HttpError } from '../problem.js';
import { findTokenUser, TOKEN_PREFIX, type TokenScope } from '../services/accessTokens.js';
import {
  ANON_CSRF_COOKIE,
  SESSION_COOKIE,
  csrfFor,
  findSessionUser,
  safeEqual,
  sha256Hex,
  type UserRow,
} from '../services/auth.js';
import {
  findNativeSessionUser,
  verifyNativeAccessToken,
} from '../services/nativeAuth.js';

declare module 'fastify' {
  interface FastifyRequest {
    user?: UserRow;
    sessionToken?: string;
    /** Set when the request was authenticated with a personal access token (#111). */
    tokenAuth?: { id: string; scope: TokenScope };
    /** Set when the request was authenticated with a native (mobile) access token (#434). */
    nativeSessionId?: string;
  }
}

const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);

/** The secret the CSRF token is tied to: the session cookie, or the anonymous cookie before login. */
export const csrfSecret = (req: FastifyRequest): string | undefined =>
  req.cookies[SESSION_COOKIE] ?? req.cookies[ANON_CSRF_COOKIE];

/** Token requests never reach account, token, SSO, backup or shared-FX management, whatever the owner's role. */
const TOKEN_DENIED = [
  /^\/api\/v1\/users(\/|$)/,
  /^\/api\/v1\/backups(\/|$)/,
  /^\/api\/v1\/auth(\/|$)/,
  /^\/api\/v1\/access-tokens(\/|$)/,
  // Sharing is session-only: tokens never grant, revoke or read shared accounts.
  /^\/api\/v1\/shared(\/|$)/,
  /^\/api\/v1\/accounts\/[^/]+\/shares(\/|$)/,
  // Receipt scanning is a session-only UI flow.
  /^\/api\/v1\/receipts(\/|$)/,
];
const tokenMayNot = (method: string, url: string): boolean => {
  const path = url.split('?')[0] ?? '';
  return (
    TOKEN_DENIED.some((re) => re.test(path)) ||
    (method !== 'GET' && method !== 'HEAD' && /^\/api\/v1\/(me|fx\/(rates|refresh))$/.test(path))
  );
};

/** Loads the session user (cookie) or token user (bearer) and enforces CSRF on state-changing methods. */
export const sessionPlugin = fp<{ database: Database; config: Config }>(
  async (app: FastifyInstance, { database, config }) => {
    const windows = new Map<string, { start: number; n: number }>();
    app.addHook('preHandler', async (req, reply) => {
      const token = req.cookies[SESSION_COOKIE];
      if (token) {
        const user = await findSessionUser(database.db, token);
        if (user) {
          req.user = user;
          req.sessionToken = token;
          await touchSession(database.db, sha256Hex(token));
        }
      }
      // Bearer is considered only when there is no session cookie, so CSRF is never skipped for a browser session.
      const bearer = /^Bearer (\S+)$/i.exec(req.headers.authorization ?? '')?.[1];
      if (!token && bearer?.startsWith(TOKEN_PREFIX)) {
        const found = await findTokenUser(database.db, bearer);
        if (!found) throw new HttpError(401, 'The access token is invalid, expired or revoked');
        const now = Date.now();
        const w = windows.get(found.tokenId);
        if (!w || now - w.start >= 60_000) windows.set(found.tokenId, { start: now, n: 1 });
        else if (++w.n > config.TOKEN_RATE_LIMIT_MAX) {
          reply.header('retry-after', Math.ceil((60_000 - (now - w.start)) / 1000));
          throw new HttpError(429, 'Too many requests for this access token');
        }
        if (tokenMayNot(req.method, req.url))
          throw new HttpError(403, 'Access tokens cannot use this endpoint');
        if (found.scope === 'read' && !SAFE.has(req.method))
          throw new HttpError(403, 'This access token is read-only');
        req.user = found.user;
        req.tokenAuth = { id: found.tokenId, scope: found.scope };
        return; // no cookie, so there is no ambient credential for CSRF to protect
      }
      // #434: a non-PAT bearer token is a native (mobile) access token.
      if (!token && bearer) {
        const claims = verifyNativeAccessToken(config.ENCRYPTION_KEY, bearer);
        const user = claims && (await findNativeSessionUser(database.db, claims.sessionId));
        if (!claims || !user)
          throw new HttpError(401, 'The access token is invalid, expired or revoked');
        req.user = user;
        req.nativeSessionId = claims.sessionId;
        return; // no cookie, so there is no ambient credential for CSRF to protect
      }
      // Native auth endpoints authenticate with a refresh token in the body, never a cookie,
      // so CSRF does not apply to them (there is no ambient credential to ride on).
      const nativeAuthPath = /^\/api\/v1\/auth\/native\//.test(req.url.split('?')[0] ?? '');
      if (!SAFE.has(req.method) && !nativeAuthPath) {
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
