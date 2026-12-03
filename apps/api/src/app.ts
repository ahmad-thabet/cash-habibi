import cookie from '@fastify/cookie';
import rateLimit from '@fastify/rate-limit';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import fastifyStatic from '@fastify/static';
import fs from 'node:fs';
import path from 'node:path';
import Fastify, { type FastifyError, type FastifyInstance } from 'fastify';
import {
  hasZodFastifySchemaValidationErrors,
  jsonSchemaTransform,
  serializerCompiler,
  validatorCompiler,
} from 'fastify-type-provider-zod';
import type { Config } from './config.js';
import type { Database } from './db/client.js';
import { HttpError, problem } from './problem.js';
import { sessionPlugin } from './plugins/session.js';
import multipart from '@fastify/multipart';
import { reportRoutes } from './routes/reports.js';
import { peopleRoutes } from './routes/people.js';
import { billRoutes } from './routes/bills.js';
import { configureCrypto } from './services/crypto.js';
import { configureWebhooks } from './services/webhooks.js';
import { webhookRoutes } from './routes/webhooks.js';
import { securityRoutes } from './routes/security.js';
import { activityRoutes } from './routes/activity.js';
import { receiptRoutes } from './routes/receipts.js';
import { sharingRoutes } from './routes/sharing.js';
import { notificationRoutes } from './routes/notifications.js';
import { senders } from './services/notifications.js';
import { settingsRoutes } from './routes/settings.js';
import { userRoutes } from './routes/users.js';
import { goalRoutes } from './routes/goals.js';
import { backupRoutes } from './routes/backups.js';
import { attachmentRoutes } from './routes/attachments.js';
import { createStorage } from './services/storage.js';
import { investmentRoutes } from './routes/investments.js';
import { importRoutes } from './routes/imports.js';
import { budgetAlertRoutes } from './routes/budgetAlerts.js';
import { importRuleRoutes } from './routes/importRules.js';
import { savedFilterRoutes } from './routes/savedFilters.js';
import { demoRoutes } from './routes/demo.js';

import { accountRoutes } from './routes/accounts.js';
import { dashboardRoutes } from './routes/dashboard.js';
import { scheduledRoutes } from './routes/scheduled.js';
import { taxonomyRoutes } from './routes/taxonomy.js';
import { transactionRoutes } from './routes/transactions.js';
import { authRoutes } from './routes/auth.js';
import { ssoRoutes } from './routes/sso.js';
import { dashboardLayoutRoutes } from './routes/dashboardLayout.js';
import { loanRoutes } from './routes/loans.js';
import { accessTokenRoutes } from './routes/accessTokens.js';
import { healthRoutes } from './routes/health.js';
import { metaRoutes } from './routes/meta.js';
import { nativeAuthRoutes } from './routes/nativeAuth.js';
import { AuthError } from './services/auth.js';
import { testClockRoutes } from './routes/testClock.js';

export interface AppDeps {
  config: Config;
  database: Database;
  logger?: boolean;
}

export async function buildApp({
  config,
  database,
  logger = false,
}: AppDeps): Promise<FastifyInstance> {
  configureCrypto(config.ENCRYPTION_KEY);
  configureWebhooks({ blockPrivate: config.WEBHOOK_BLOCK_PRIVATE });
  const app = Fastify({
    logger: logger
      ? { level: 'info', redact: ['req.headers.cookie', 'req.headers.authorization'] }
      : false,
    trustProxy: true,
  });
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  await app.register(cookie);
  await app.register(rateLimit, { global: false });
  await app.register(multipart, { limits: { fileSize: 10 * 1024 * 1024, files: 2, fields: 10 } });
  await app.register(swagger, {
    openapi: {
      info: { title: 'Cash-habibi API', version: '0.0.0' },
      components: {
        securitySchemes: {
          session: { type: 'apiKey', in: 'cookie', name: 'ledger_sid' },
          // #111: personal access tokens (Settings > Access tokens). Read or read-write scope; cannot manage users, tokens, SSO, backups or shared FX.
          bearer: {
            type: 'http',
            scheme: 'bearer',
            description: 'Personal access token starting with ldg_pat_',
          },
        },
      },
    },
    transform: jsonSchemaTransform,
  });
  await app.register(swaggerUi, { routePrefix: '/api/docs' });

  app.setErrorHandler((err: FastifyError, req, reply) => {
    let status = err.statusCode ?? 500;
    let body;
    if (hasZodFastifySchemaValidationErrors(err)) {
      status = 400;
      body = problem(400, 'Request validation failed', {
        errors: err.validation.map((v) => ({ path: v.instancePath, message: v.message })),
      });
    } else if (err instanceof HttpError || err instanceof AuthError) {
      status = err.status;
      body = problem(
        status,
        err.message,
        (err as HttpError).extra ?? {},
      );
    } else if (status === 429) {
      body = problem(429, 'Too many requests, slow down');
    } else if (status >= 400 && status < 500) {
      body = problem(status, err.message);
    } else {
      req.log.error({ err }, 'unhandled error');
      status = 500;
      body = problem(500);
    }
    return reply
      .code(status)
      .header('content-type', 'application/problem+json')
      .send({ ...body, instance: req.url.split('?')[0] });
  });

  const webDist =
    config.WEB_DIST && fs.existsSync(path.join(config.WEB_DIST, 'index.html'))
      ? config.WEB_DIST
      : undefined;
  if (webDist)
    await app.register(fastifyStatic, { root: webDist, wildcard: false, index: ['index.html'] });

  app.setNotFoundHandler((req, reply) => {
    const isApi = req.url.startsWith('/api/') || req.url === '/healthz' || req.url === '/readyz' || req.url.startsWith('/__test/');
    // Single-page app: unknown non-API GET paths get index.html so client-side routes work.
    if (
      webDist &&
      req.method === 'GET' &&
      !isApi &&
      (req.headers.accept ?? '').includes('text/html')
    ) {
      return reply.type('text/html').sendFile('index.html');
    }
    return reply
      .code(404)
      .header('content-type', 'application/problem+json')
      .send({ ...problem(404, 'Route not found'), instance: req.url.split('?')[0] });
  });

  app.addHook('onSend', async (_req, reply) => {
    reply.header('x-content-type-options', 'nosniff');
    reply.header('referrer-policy', 'same-origin');
    reply.header('x-frame-options', 'DENY');
    // Strict CSP for the SPA. /api/docs needs inline assets from swagger-ui, so it is exempt.
    if (!reply.request.url.startsWith('/api/docs')) {
      reply.header(
        'content-security-policy',
        "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
      );
    }
  });

  await app.register(sessionPlugin, { database, config });
  await app.register(healthRoutes, { database, config });
  if (config.TEST_CLOCK_CONTROL) await app.register(testClockRoutes);
  await app.register(metaRoutes, { prefix: '/api/v1', config });
  await app.register(authRoutes, { prefix: '/api/v1', config, database });
  await app.register(nativeAuthRoutes, { prefix: '/api/v1', config, database });
  await app.register(ssoRoutes, { prefix: '/api/v1', config, database });
  await app.register(dashboardLayoutRoutes, { prefix: '/api/v1', database });
  await app.register(webhookRoutes, { prefix: '/api/v1', database });
  await app.register(securityRoutes, { prefix: '/api/v1', database });
  await app.register(activityRoutes, { prefix: '/api/v1', database });
  await app.register(receiptRoutes, { prefix: '/api/v1', database, config });
  await app.register(sharingRoutes, { prefix: '/api/v1', database });
  await app.register(loanRoutes, { prefix: '/api/v1', database });
  await app.register(accessTokenRoutes, { prefix: '/api/v1', database });
  for (const plugin of [
    accountRoutes,
    taxonomyRoutes,
    scheduledRoutes,
    goalRoutes,
    userRoutes,
    dashboardRoutes,
  ])
    await app.register(plugin, { prefix: '/api/v1', database });
  await app.register(transactionRoutes, { prefix: '/api/v1', database, config });
  await app.register(importRoutes, { prefix: '/api/v1', database, config });
  await app.register(budgetAlertRoutes, { prefix: '/api/v1', database, config });
  await app.register(importRuleRoutes, { prefix: '/api/v1', database, config });
  await app.register(savedFilterRoutes, { prefix: '/api/v1', database });
  await app.register(demoRoutes, { prefix: '/api/v1', database });
  await app.register(investmentRoutes, { prefix: '/api/v1', database, config });
  await app.register(reportRoutes, { prefix: '/api/v1', database });
  await app.register(peopleRoutes, { prefix: '/api/v1', database });
  await app.register(billRoutes, { prefix: '/api/v1', database });
  senders.smtpUrl = config.SMTP_URL;
  senders.from = config.SMTP_FROM;
  await app.register(settingsRoutes, { prefix: '/api/v1', database, config });
  await app.register(backupRoutes, { prefix: '/api/v1', database, config });
  await app.register(notificationRoutes, { prefix: '/api/v1', database });
  await app.register(attachmentRoutes, {
    prefix: '/api/v1',
    database,
    config,
    storage: createStorage(config),
  });
  return app;
}
