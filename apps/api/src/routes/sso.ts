import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { sessionSecurity } from '../common.js';
import type { Config } from '../config.js';
import type { Database } from '../db/client.js';
import { requireAdmin, requireUser } from '../plugins/session.js';
import { recordEvent } from '../services/security.js';
import { HttpError } from '../problem.js';
import {
  ANON_CSRF_COOKIE,
  SESSION_COOKIE,
  SESSION_TTL_MS,
  createSession,
  deleteSession,
} from '../services/auth.js';
import {
  SsoError,
  beginLogin,
  callbackUrl,
  completeLogin,
  deleteSettings,
  getSettings,
  isLinked,
  localLoginAllowed,
  publicSettings,
  saveSettings,
  testDiscovery,
  unlinkIdentity,
} from '../services/sso.js';

const tags = ['sso'];
const SSO_COOKIE = 'ledger_sso';

/** #110: generic OpenID Connect sign-in. Every route answers 404 until SSO_ENABLED=true. */
export const ssoRoutes: FastifyPluginAsync<{ config: Config; database: Database }> = async (
  app,
  { config, database },
) => {
  const db = database.db;
  const r = app.withTypeProvider<ZodTypeProvider>();
  const limit = {
    rateLimit: { max: config.LOGIN_RATE_LIMIT_MAX, timeWindow: config.LOGIN_RATE_LIMIT_WINDOW },
  };
  const cookieOpts = (maxAgeMs?: number) => ({
    httpOnly: true,
    secure: config.SESSION_COOKIE_SECURE,
    sameSite: 'lax' as const,
    path: '/',
    ...(maxAgeMs ? { maxAge: Math.floor(maxAgeMs / 1000) } : {}),
  });
  const enabled = () => {
    if (!config.SSO_ENABLED) throw new HttpError(404, 'Not found');
  };

  // Public: what the login page needs to draw the button.
  r.get('/auth/sso/config', { schema: { tags } }, async (req, reply) => {
    reply.header('cache-control', 'no-store');
    if (!config.SSO_ENABLED) return { enabled: false, localLogin: true, linked: false };
    const s = await getSettings(db);
    return {
      enabled: !!s,
      buttonLabel: s?.buttonLabel ?? null,
      localLogin: await localLoginAllowed(db, config),
      linked: req.user ? await isLinked(db, req.user.id) : false,
    };
  });

  r.get(
    '/auth/sso/start',
    { config: limit, schema: { tags, querystring: z.object({ link: z.literal('1').optional() }) } },
    async (req, reply) => {
      enabled();
      const s = await getSettings(db);
      if (!s) return reply.redirect('/login?sso_error=not_configured');
      const linkUserId = req.query.link ? requireUser(req).id : undefined;
      try {
        const { url, sealed } = await beginLogin(config, s, linkUserId);
        reply.setCookie(SSO_COOKIE, sealed, cookieOpts(10 * 60 * 1000));
        return reply.redirect(url);
      } catch (e) {
        const code = e instanceof SsoError ? e.code : 'provider_error';
        return reply.redirect(`${linkUserId ? '/settings' : '/login'}?sso_error=${code}`);
      }
    },
  );

  r.get(
    '/auth/sso/callback',
    {
      config: limit,
      schema: {
        tags,
        querystring: z.object({
          code: z.string().max(2000).optional(),
          state: z.string().max(200).optional(),
          error: z.string().max(200).optional(),
        }),
      },
    },
    async (req, reply) => {
      enabled();
      reply.clearCookie(SSO_COOKIE, { path: '/' });
      const s = await getSettings(db);
      if (!s) return reply.redirect('/login?sso_error=not_configured');
      try {
        const { user, linked } = await completeLogin(
          db,
          config,
          s,
          req.query,
          req.cookies[SSO_COOKIE],
        );
        if (req.sessionToken) await deleteSession(db, req.sessionToken);
        const { token } = await createSession(db, user.id, {
          userAgent: req.headers['user-agent'],
          ip: req.ip,
        });
        reply.setCookie(SESSION_COOKIE, token, cookieOpts(SESSION_TTL_MS));
        reply.clearCookie(ANON_CSRF_COOKIE, { path: '/' });
        await recordEvent(db, user.id, 'sso_login', {
          userAgent: req.headers['user-agent'],
          ip: req.ip,
        });
        return reply.redirect(linked ? '/settings?sso=linked' : '/');
      } catch (e) {
        if (!(e instanceof SsoError)) throw e;
        return reply.redirect(`/login?sso_error=${e.code}`);
      }
    },
  );

  r.delete(
    '/auth/sso/identity',
    { schema: { tags, security: sessionSecurity } },
    async (req, reply) => {
      const me = requireUser(req);
      enabled();
      await unlinkIdentity(db, config, me);
      return reply.code(204).send();
    },
  );

  // Admin settings. The client secret is write-only: it is never returned.
  r.get('/auth/sso/settings', { schema: { tags, security: sessionSecurity } }, async (req) => {
    requireAdmin(req);
    enabled();
    const s = await getSettings(db);
    return { callbackUrl: callbackUrl(config), settings: s ? publicSettings(s) : null };
  });
  r.put(
    '/auth/sso/settings',
    {
      schema: {
        tags,
        security: sessionSecurity,
        body: z
          .object({
            issuer: z.string().url().max(500),
            clientId: z.string().min(1).max(300),
            clientSecret: z.string().min(1).max(1000).optional(),
            scopes: z.string().min(1).max(300).default('openid email profile'),
            buttonLabel: z.string().min(1).max(40).default('SSO'),
            autoProvision: z.boolean().default(true),
            allowedEmailDomain: z
              .string()
              .max(253)
              .regex(/^[A-Za-z0-9.-]+$/)
              .nullable()
              .default(null),
            localLoginDisabled: z.boolean().default(false),
          })
          .strict(),
      },
    },
    async (req) => {
      requireAdmin(req);
      enabled();
      return publicSettings(await saveSettings(db, req.body));
    },
  );
  r.post(
    '/auth/sso/settings/test',
    {
      config: limit,
      schema: {
        tags,
        security: sessionSecurity,
        body: z.object({ issuer: z.string().max(500) }).strict(),
      },
    },
    async (req) => {
      requireAdmin(req);
      enabled();
      try {
        await testDiscovery(req.body.issuer);
      } catch (e) {
        if (e instanceof SsoError)
          throw new HttpError(422, 'The provider did not answer correctly');
        throw e;
      }
      return { ok: true };
    },
  );
  r.delete(
    '/auth/sso/settings',
    { schema: { tags, security: sessionSecurity } },
    async (req, reply) => {
      requireAdmin(req);
      enabled();
      await deleteSettings(db);
      return reply.code(204).send();
    },
  );
};
