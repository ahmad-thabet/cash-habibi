import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { Config } from '../config.js';

/**
 * #434: API-version/feature negotiation for native clients. Public and coarse: the same
 * facts /healthz and the login flow already reveal, so it leaks nothing.
 */
export const metaRoutes: FastifyPluginAsync<{ config: Config }> = async (app, { config }) => {
  const r = app.withTypeProvider<ZodTypeProvider>();
  r.get(
    '/meta',
    {
      schema: {
        tags: ['meta'],
        summary: 'Server version and feature flags for API clients',
        response: {
          200: z
            .object({
              version: z.string(),
              apiVersion: z.literal('v1'),
              features: z.object({ nativeAuth: z.boolean() }),
            })
            .strict(),
        },
      },
    },
    async (_req, reply) => {
      reply.header('cache-control', 'no-store');
      return { version: config.APP_VERSION, apiVersion: 'v1' as const, features: { nativeAuth: true } };
    },
  );
};
