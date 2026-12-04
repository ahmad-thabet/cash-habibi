import { eq } from 'drizzle-orm';
import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { Config } from '../config.js';
import type { Database } from '../db/client.js';
import { users } from '../db/schema.js';
import { requireUser } from '../plugins/session.js';
import { HttpError } from '../problem.js';
import { authenticate, publicUser } from '../services/auth.js';
import {
  createNativeSession,
  issueTwoFactorChallenge,
  listNativeSessions,
  revokeByRefreshToken,
  revokeNativeSession,
  rotateRefreshToken,
  verifyTwoFactorChallenge,
} from '../services/nativeAuth.js';
import { recordEvent } from '../services/security.js';
import { checkSecondFactor } from '../services/totp.js';

/**
 * #434: token auth for native (mobile) clients. These endpoints authenticate with a refresh
 * token in the request body (never a cookie), so the session plugin exempts /auth/native/*
 * from CSRF. All other endpoints accept the issued access token as a bearer credential.
 */
export const nativeAuthRoutes: FastifyPluginAsync<{ config: Config; database: Database }> = async (
  app,
  { config, database },
) => {
  const db = database.db;
  const r = app.withTypeProvider<ZodTypeProvider>();
  const key = config.ENCRYPTION_KEY;

  const userSchema = z.object({
    id: z.string().uuid(),
    email: z.string(),
    displayName: z.string().nullable(),
    baseCurrency: z.string(),
    locale: z.string(),
    timezone: z.string(),
    weekendDays: z.array(z.number().int()),
    weekStartsOn: z.number().int(),
    totpEnabled: z.boolean(),
    role: z.enum(['admin', 'member']),
    notificationAmounts: z.boolean(),
    onboardedAt: z.string().nullable(),
    dateFormat: z.enum(['ymd', 'dmy', 'mdy']),
  });
  const tokenSchema = z.object({
    accessToken: z.string(),
    accessTokenExpiresIn: z.number().int(),
    refreshToken: z.string(),
  });
  const sessionResponse = z.object({ user: userSchema, tokens: tokenSchema });
  const loginRateLimit = {
    max: config.LOGIN_RATE_LIMIT_MAX,
    timeWindow: config.LOGIN_RATE_LIMIT_WINDOW,
  };

  r.post(
    '/auth/native/login',
    {
      config: { rateLimit: loginRateLimit },
      schema: {
        tags: ['auth'],
        body: z.object({
          email: z.string().max(254),
          password: z.string().max(256),
          deviceName: z.string().max(100).optional(),
        }),
        response: { 200: sessionResponse },
      },
    },
    async (req) => {
      const meta = { userAgent: req.headers['user-agent'], ip: req.ip };
      const user = await authenticate(db, req.body.email, req.body.password);
      if (!user) {
        const [target] = await db
          .select({ id: users.id })
          .from(users)
          .where(eq(users.email, req.body.email.toLowerCase()));
        if (target) await recordEvent(db, target.id, 'login_failed', meta);
        throw new HttpError(401, 'Invalid email or password');
      }
      if (user.totpEnabledAt !== null) {
        // The password is right, so the client gets a short-lived challenge to spend
        // with a second factor at /auth/native/2fa.
        throw new HttpError(401, 'Two-factor code required', {
          code: 'totp_required',
          challenge: issueTwoFactorChallenge(key, user.id),
        });
      }
      await recordEvent(db, user.id, 'login', meta);
      const tokens = await createNativeSession(db, key, user.id, req.body.deviceName);
      return { user: publicUser(user), tokens };
    },
  );

  r.post(
    '/auth/native/2fa',
    {
      config: { rateLimit: loginRateLimit },
      schema: {
        tags: ['auth'],
        body: z.object({
          challenge: z.string().max(512),
          code: z.string().max(64),
          deviceName: z.string().max(100).optional(),
        }),
        response: { 200: sessionResponse },
      },
    },
    async (req) => {
      const meta = { userAgent: req.headers['user-agent'], ip: req.ip };
      const userId = verifyTwoFactorChallenge(key, req.body.challenge);
      if (!userId) throw new HttpError(401, 'The sign-in challenge expired; sign in again');
      const [user] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
      if (!user || !user.isActive) throw new HttpError(401, 'Invalid email or password');
      if (!(await checkSecondFactor(db, user, req.body.code))) {
        await recordEvent(db, user.id, 'login_failed', meta);
        throw new HttpError(401, 'Invalid two-factor code');
      }
      await recordEvent(db, user.id, 'login', meta);
      const tokens = await createNativeSession(db, key, user.id, req.body.deviceName);
      return { user: publicUser(user), tokens };
    },
  );

  r.post(
    '/auth/native/refresh',
    {
      schema: {
        tags: ['auth'],
        body: z.object({ refreshToken: z.string().max(256) }),
        response: { 200: tokenSchema },
      },
    },
    async (req) => {
      const result = await rotateRefreshToken(db, key, req.body.refreshToken);
      if (result.kind === 'reused')
        throw new HttpError(401, 'This refresh token was used before; every session on this device was signed out');
      if (result.kind === 'invalid')
        throw new HttpError(401, 'The refresh token is invalid, expired or revoked');
      return result.tokens;
    },
  );

  r.post(
    '/auth/native/logout',
    {
      schema: {
        tags: ['auth'],
        body: z.object({ refreshToken: z.string().max(256) }),
        response: { 204: z.null() },
      },
    },
    async (req, reply) => {
      await revokeByRefreshToken(db, req.body.refreshToken);
      return reply.code(204).send(null);
    },
  );

  const sessionView = z.object({
    id: z.string().uuid(),
    deviceName: z.string().nullable(),
    createdAt: z.string(),
    lastUsedAt: z.string(),
    current: z.boolean(),
  });

  r.get(
    '/auth/native/sessions',
    { schema: { tags: ['auth'], response: { 200: z.array(sessionView) } } },
    async (req) => {
      const user = requireUser(req);
      return listNativeSessions(db, user.id, req.nativeSessionId);
    },
  );

  r.delete(
    '/auth/native/sessions/:id',
    { schema: { tags: ['auth'], params: z.object({ id: z.string().uuid() }), response: { 204: z.null() } } },
    async (req, reply) => {
      const user = requireUser(req);
      if (!(await revokeNativeSession(db, user.id, req.params.id)))
        throw new HttpError(404, 'Session not found');
      await recordEvent(db, user.id, 'session_revoked', {
        userAgent: req.headers['user-agent'],
        ip: req.ip,
      });
      return reply.code(204).send(null);
    },
  );
};
