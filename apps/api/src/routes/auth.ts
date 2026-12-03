import { eq, sql } from 'drizzle-orm';
import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { sessionSecurity } from '../common.js';
import type { Config } from '../config.js';
import type { Database } from '../db/client.js';
import { currencies, users } from '../db/schema.js';
import { csrfSecret, requireUser } from '../plugins/session.js';
import { HttpError } from '../problem.js';
import { userCrypto } from '../services/crypto.js';
import { recordEvent, revokeOtherSessions } from '../services/security.js';
import { localLoginAllowed } from '../services/sso.js';
import { acceptInvite, inviteInfo } from '../services/users.js';
import { checkSecondFactor } from '../services/totp.js';
import { newRecoveryCodes, newTotpSecret, otpauthUrl, verifyTotp } from '../services/totp.js';
import {
  ANON_CSRF_COOKIE,
  SESSION_COOKIE,
  SESSION_TTL_MS,
  authenticate,
  createSession,
  sha256Hex,
  csrfFor,
  deleteSession,
  isValidTimeZone,
  newToken,
  publicUser,
  requireSetupToken,
  setupFirstUser,
  verifyPassword,
} from '../services/auth.js';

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

const tz = z.string().refine(isValidTimeZone, 'Unknown IANA timezone');
const currency = z.string().regex(/^[A-Z]{3}$/, 'ISO 4217 code');

export const authRoutes: FastifyPluginAsync<{ config: Config; database: Database }> = async (
  app,
  { config, database },
) => {
  const db = database.db;
  const r = app.withTypeProvider<ZodTypeProvider>();

  const cookieOpts = (maxAgeMs?: number) => ({
    httpOnly: true,
    secure: config.SESSION_COOKIE_SECURE,
    sameSite: 'lax' as const,
    path: '/',
    ...(maxAgeMs ? { maxAge: Math.floor(maxAgeMs / 1000) } : {}),
  });

  const startSession = async (req: FastifyRequest, reply: FastifyReply, userId: string) => {
    const { token } = await createSession(db, userId, {
      userAgent: req.headers['user-agent'],
      ip: req.ip,
    });
    reply.setCookie(SESSION_COOKIE, token, cookieOpts(SESSION_TTL_MS));
    reply.clearCookie(ANON_CSRF_COOKIE, { path: '/' });
    await recordEvent(db, userId, 'login', {
      userAgent: req.headers['user-agent'],
      ip: req.ip,
    });
    return token;
  };

  r.get(
    '/auth/csrf',
    { schema: { response: { 200: z.object({ csrfToken: z.string() }) }, tags: ['auth'] } },
    async (req, reply) => {
      let secret = csrfSecret(req);
      if (!secret) {
        secret = newToken();
        reply.setCookie(ANON_CSRF_COOKIE, secret, cookieOpts());
      }
      reply.header('cache-control', 'no-store');
      return { csrfToken: csrfFor(secret) };
    },
  );

  // #351: lets /setup show "already done" instead of asking for a token that can never work.
  // Public and boolean-only: the 403/409 answers on POST /auth/setup already reveal the same fact.
  r.get(
    '/auth/setup-status',
    { schema: { response: { 200: z.object({ complete: z.boolean() }) }, tags: ['auth'] } },
    async () => {
      const existing = await db.select({ n: sql<number>`count(*)::int` }).from(users);
      return { complete: (existing[0]?.n ?? 0) > 0 };
    },
  );

  r.post(
    '/auth/setup',
    {
      schema: {
        tags: ['auth'],
        body: z.object({
          email: z.string().email().max(254),
          password: z.string().min(12).max(256),
          displayName: z.string().min(1).max(100).optional(),
          baseCurrency: currency.default('USD'),
          timezone: tz.default(config.TZ_DEFAULT),
          // #313: first-run setup is gated on the setup token; see requireSetupToken.
          setupToken: z.string().max(128).optional(),
        }),
        response: { 201: userSchema },
      },
    },
    async (req, reply) => {
      await requireSetupToken(db, config.SETUP_TOKEN, req.body.setupToken);
      const user = await setupFirstUser(db, req.body);
      await startSession(req, reply, user.id);
      return reply.code(201).send(publicUser(user));
    },
  );

  r.post(
    '/auth/login',
    {
      config: {
        rateLimit: { max: config.LOGIN_RATE_LIMIT_MAX, timeWindow: config.LOGIN_RATE_LIMIT_WINDOW },
      },
      schema: {
        tags: ['auth'],
        body: z.object({
          email: z.string().max(254),
          password: z.string().max(256),
          totpCode: z.string().max(20).optional(),
        }),
        response: { 200: userSchema },
      },
    },
    async (req, reply) => {
      if (!(await localLoginAllowed(db, config)))
        throw new HttpError(403, 'Local login is disabled. Sign in with SSO.');
      const meta = { userAgent: req.headers['user-agent'], ip: req.ip };
      const user = await authenticate(db, req.body.email, req.body.password);
      if (!user) {
        // A failed attempt is recorded for the account it targeted, when there is one.
        const [target] = await db
          .select({ id: users.id })
          .from(users)
          .where(eq(users.email, req.body.email.toLowerCase()));
        if (target) await recordEvent(db, target.id, 'login_failed', meta);
        throw new HttpError(401, 'Invalid email or password');
      }
      if (user.totpEnabledAt) {
        if (!req.body.totpCode) throw new HttpError(401, 'Two-factor code required');
        if (!(await checkSecondFactor(db, user, req.body.totpCode))) {
          await recordEvent(db, user.id, 'login_failed', meta);
          throw new HttpError(401, 'Invalid two-factor code');
        }
      }
      if (req.sessionToken) await deleteSession(db, req.sessionToken);
      await startSession(req, reply, user.id);
      return publicUser(user);
    },
  );

  // ---- #109: invite links. Public, rate limited, tokens are single use and stored hashed.
  const inviteLimit = {
    rateLimit: { max: config.LOGIN_RATE_LIMIT_MAX, timeWindow: config.LOGIN_RATE_LIMIT_WINDOW },
  };
  r.get(
    '/auth/invite/:token',
    {
      config: inviteLimit,
      schema: { tags: ['auth'], params: z.object({ token: z.string().min(20).max(100) }) },
    },
    async (req) => inviteInfo(db, req.params.token),
  );
  r.post(
    '/auth/invite/accept',
    {
      config: inviteLimit,
      schema: {
        tags: ['auth'],
        body: z.object({
          token: z.string().min(20).max(100),
          password: z.string().min(12).max(256),
          displayName: z.string().min(1).max(100).optional(),
          baseCurrency: currency.default('USD'),
          timezone: tz.default(config.TZ_DEFAULT),
        }),
        response: { 201: userSchema },
      },
    },
    async (req, reply) => {
      const { token, ...rest } = req.body;
      const user = await acceptInvite(db, token, rest);
      if (req.sessionToken) await deleteSession(db, req.sessionToken);
      await startSession(req, reply, user.id);
      return reply.code(201).send(publicUser(user));
    },
  );

  // ---- optional TOTP (M7). Setup stores an encrypted pending secret; enabling proves the user can generate codes.
  r.post(
    '/auth/totp/setup',
    {
      schema: {
        tags: ['auth'],
        security: sessionSecurity,
        response: { 200: z.object({ secret: z.string(), otpauthUrl: z.string() }) },
      },
    },
    async (req) => {
      const me = requireUser(req);
      if (me.totpEnabledAt)
        throw new HttpError(409, 'Two-factor authentication is already enabled');
      const secret = newTotpSecret();
      await db
        .update(users)
        .set({ totpSecret: userCrypto(me.id).encrypt(secret), updatedAt: new Date().toISOString() })
        .where(eq(users.id, me.id));
      return { secret, otpauthUrl: otpauthUrl(secret, me.email) };
    },
  );
  r.post(
    '/auth/totp/enable',
    {
      schema: {
        tags: ['auth'],
        security: sessionSecurity,
        body: z.object({ code: z.string().max(20) }),
        response: { 200: z.object({ recoveryCodes: z.array(z.string()) }) },
      },
    },
    async (req) => {
      const me = requireUser(req);
      if (me.totpEnabledAt)
        throw new HttpError(409, 'Two-factor authentication is already enabled');
      if (!me.totpSecret) throw new HttpError(409, 'Start setup first');
      const step = verifyTotp(
        userCrypto(me.id).decrypt<string>(me.totpSecret),
        req.body.code,
        Date.now(),
        null,
      );
      if (step === null) throw new HttpError(422, 'That code is not valid');
      const rec = newRecoveryCodes();
      await db
        .update(users)
        .set({
          totpEnabledAt: new Date().toISOString(),
          totpLastStep: step,
          totpRecovery: rec.hashes,
          updatedAt: new Date().toISOString(),
        })
        .where(eq(users.id, me.id));
      // Changing a 2FA setting signs out every other session.
      const keep = req.sessionToken ? sha256Hex(req.sessionToken) : undefined;
      await recordEvent(db, me.id, 'totp_enabled', {
        userAgent: req.headers['user-agent'],
        ip: req.ip,
      });
      await revokeOtherSessions(db, me.id, keep, 'sessions_revoked', {
        userAgent: req.headers['user-agent'],
        ip: req.ip,
      });
      return { recoveryCodes: rec.codes };
    },
  );
  r.post(
    '/auth/totp/disable',
    {
      config: {
        rateLimit: { max: config.LOGIN_RATE_LIMIT_MAX, timeWindow: config.LOGIN_RATE_LIMIT_WINDOW },
      },
      schema: {
        tags: ['auth'],
        security: sessionSecurity,
        body: z.object({ password: z.string().max(256), code: z.string().max(20) }),
        response: { 204: z.null() },
      },
    },
    async (req, reply) => {
      const me = requireUser(req);
      if (!me.totpEnabledAt) throw new HttpError(409, 'Two-factor authentication is not enabled');
      if (!(await verifyPassword(me.passwordHash, req.body.password)))
        throw new HttpError(401, 'Wrong password');
      if (!(await checkSecondFactor(db, me, req.body.code)))
        throw new HttpError(401, 'Invalid two-factor code');
      await db
        .update(users)
        .set({
          totpSecret: null,
          totpEnabledAt: null,
          totpLastStep: null,
          totpRecovery: null,
          updatedAt: new Date().toISOString(),
        })
        .where(eq(users.id, me.id));
      const keep = req.sessionToken ? sha256Hex(req.sessionToken) : undefined;
      const meta = { userAgent: req.headers['user-agent'], ip: req.ip };
      await recordEvent(db, me.id, 'totp_disabled', meta);
      await revokeOtherSessions(db, me.id, keep, 'sessions_revoked', meta);
      return reply.code(204).send(null);
    },
  );

  r.post(
    '/auth/logout',
    { schema: { tags: ['auth'], response: { 204: z.null() } } },
    async (req, reply) => {
      if (req.sessionToken) await deleteSession(db, req.sessionToken);
      reply.clearCookie(SESSION_COOKIE, { path: '/' });
      return reply.code(204).send(null);
    },
  );

  r.get(
    '/me',
    { schema: { tags: ['auth'], security: [{ session: [] }], response: { 200: userSchema } } },
    async (req) => publicUser(requireUser(req)),
  );

  r.patch(
    '/me',
    {
      schema: {
        tags: ['auth'],
        security: [{ session: [] }],
        body: z
          .object({
            displayName: z.string().min(1).max(100).nullable(),
            baseCurrency: currency,
            locale: z.string().min(2).max(20),
            timezone: tz,
            weekendDays: z
              .array(z.number().int().min(0).max(6))
              .max(6)
              .refine((d) => new Set(d).size === d.length, 'Duplicate day'),
            weekStartsOn: z.number().int().min(0).max(6),
            notificationAmounts: z.boolean(),
            // #391: the first-run guide marks itself done; it can only be set, never unset.
            onboarded: z.literal(true),
            // #392: display format for dates.
            dateFormat: z.enum(['ymd', 'dmy', 'mdy']),
          })
          .partial()
          .strict(),
        response: { 200: userSchema },
      },
    },
    async (req) => {
      const me = requireUser(req);
      const patch = req.body;
      if (patch.baseCurrency) {
        const c = await db
          .select({ code: currencies.code })
          .from(currencies)
          .where(eq(currencies.code, patch.baseCurrency));
        if (c.length === 0) throw new HttpError(422, `Unknown currency: ${patch.baseCurrency}`);
      }
      const { onboarded, ...rest } = patch;
      const set = {
        ...rest,
        ...(onboarded ? { onboardedAt: new Date().toISOString() } : {}),
        updatedAt: new Date().toISOString(),
      };
      const [updated] = await db.update(users).set(set).where(eq(users.id, me.id)).returning();
      if (!updated) throw new HttpError(404, 'User not found');
      return publicUser(updated);
    },
  );
};
