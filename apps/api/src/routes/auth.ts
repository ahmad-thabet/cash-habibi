import { eq } from 'drizzle-orm';
import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { Config } from '../config.js';
import type { Database } from '../db/client.js';
import { currencies, users } from '../db/schema.js';
import { HttpError } from '../problem.js';
import {
  ANON_CSRF_COOKIE,
  SESSION_COOKIE,
  SESSION_TTL_MS,
  authenticate,
  createSession,
  csrfFor,
  deleteSession,
  findSessionUser,
  isValidTimeZone,
  newToken,
  publicUser,
  safeEqual,
  setupFirstUser,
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
});

const tz = z.string().refine(isValidTimeZone, 'Unknown IANA timezone');
const currency = z.string().regex(/^[A-Z]{3}$/, 'ISO 4217 code');
const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);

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

  /** The secret the CSRF token is tied to: the session cookie, or the anonymous cookie before login. */
  const csrfSecret = (req: FastifyRequest): string | undefined =>
    req.cookies[SESSION_COOKIE] ?? req.cookies[ANON_CSRF_COOKIE];

  // Load the session for every request and enforce CSRF on state-changing methods.
  app.addHook('preHandler', async (req) => {
    const token = req.cookies[SESSION_COOKIE];
    if (token) {
      const user = await findSessionUser(db, token);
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

  const requireUser = (req: FastifyRequest) => {
    if (!req.user) throw new HttpError(401, 'Authentication required');
    return req.user;
  };

  const startSession = async (req: FastifyRequest, reply: FastifyReply, userId: string) => {
    const { token } = await createSession(db, userId, {
      userAgent: req.headers['user-agent'],
      ip: req.ip,
    });
    reply.setCookie(SESSION_COOKIE, token, cookieOpts(SESSION_TTL_MS));
    reply.clearCookie(ANON_CSRF_COOKIE, { path: '/' });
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
        }),
        response: { 201: userSchema },
      },
    },
    async (req, reply) => {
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
        body: z.object({ email: z.string().max(254), password: z.string().max(256) }),
        response: { 200: userSchema },
      },
    },
    async (req, reply) => {
      const user = await authenticate(db, req.body.email, req.body.password);
      if (!user) throw new HttpError(401, 'Invalid email or password');
      if (req.sessionToken) await deleteSession(db, req.sessionToken);
      await startSession(req, reply, user.id);
      return publicUser(user);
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
      const set = { ...patch, updatedAt: new Date().toISOString() };
      const [updated] = await db.update(users).set(set).where(eq(users.id, me.id)).returning();
      if (!updated) throw new HttpError(404, 'User not found');
      return publicUser(updated);
    },
  );
};
