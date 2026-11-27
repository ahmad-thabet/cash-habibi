import type { FastifyPluginAsync } from 'fastify';
import type { Database } from '../db/client.js';

export const healthRoutes: FastifyPluginAsync<{ database: Database }> = async (
  app,
  { database },
) => {
  app.get('/healthz', { schema: { hide: true } }, async () => ({ status: 'ok' }));
  app.get('/readyz', { schema: { hide: true } }, async (_req, reply) => {
    try {
      const r = await database.pool.query(
        `SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema = 'public' AND table_name IN ('users','sessions','currencies')`,
      );
      if ((r.rows[0]?.n ?? 0) < 3)
        return reply.code(503).send({ status: 'not ready', reason: 'schema missing' });
      return { status: 'ready' };
    } catch {
      return reply.code(503).send({ status: 'not ready', reason: 'database unreachable' });
    }
  });
};
