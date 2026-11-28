import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { sessionSecurity } from '../common.js';
import type { Config } from '../config.js';
import type { Database } from '../db/client.js';
import { requireUser } from '../plugins/session.js';
import { getProviderSettings, refreshFx, setProviderSettings } from '../services/providers.js';

const flags = z.object({
  fxFrankfurter: z.boolean(),
  fxErapi: z.boolean(),
  priceYahoo: z.boolean(),
  priceCoingecko: z.boolean(),
  lockedOff: z.array(z.string()),
});

export const settingsRoutes: FastifyPluginAsync<{ database: Database; config: Config }> = async (
  app,
  { database, config },
) => {
  const db = database.db;
  const r = app.withTypeProvider<ZodTypeProvider>();
  const tags = ['settings'];
  r.get(
    '/settings/providers',
    { schema: { tags, security: sessionSecurity, response: { 200: flags } } },
    async (req) => getProviderSettings(db, config, requireUser(req).id),
  );
  r.patch(
    '/settings/providers',
    {
      schema: {
        tags,
        security: sessionSecurity,
        body: z
          .object({
            fxFrankfurter: z.boolean(),
            fxErapi: z.boolean(),
            priceYahoo: z.boolean(),
            priceCoingecko: z.boolean(),
          })
          .partial()
          .strict(),
        response: { 200: flags },
      },
    },
    async (req) =>
      setProviderSettings(
        db,
        config,
        requireUser(req).id,
        Object.fromEntries(Object.entries(req.body).filter(([, v]) => v !== undefined)) as never,
      ),
  );
  r.post('/fx/refresh', { schema: { tags: ['fx'], security: sessionSecurity } }, async (req) =>
    refreshFx(db, await getProviderSettings(db, config, requireUser(req).id), requireUser(req).id),
  );
};
