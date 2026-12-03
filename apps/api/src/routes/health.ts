import type { FastifyPluginAsync } from 'fastify';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import type { Database } from '../db/client.js';
import type { Config } from '../config.js';
import { migrationsFolder } from '../db/migrate.js';

/** How many migrations ship with this build (one journal entry each). Read once; the folder never changes at runtime. */
let expectedCache: number | undefined;
export function expectedMigrations(): number {
  if (expectedCache === undefined) {
    const journal = JSON.parse(
      readFileSync(path.join(migrationsFolder, 'meta', '_journal.json'), 'utf8'),
    ) as { entries: unknown[] };
    expectedCache = journal.entries.length;
  }
  return expectedCache;
}

const statusSchema = <T extends string>(v: T) => z.object({ status: z.literal(v) }).strict();

/**
 * Probes (#134). Unauthenticated and outside /api/v1. Liveness answers with a status and the
 * build version (#401), and nothing else: no configuration, counts or error text, so it leaks
 * nothing. Readiness reports only its own state. Readiness recovers on its own once the database
 * is back or the migrations finish; no restart is needed.
 */
export const healthRoutes: FastifyPluginAsync<{ database: Database; config: Config }> = async (
  app,
  { database, config },
) => {
  app.get(
    '/healthz',
    {
      schema: {
        tags: ['health'],
        summary: 'Liveness: the process is up',
        response: {
          200: z.object({ status: z.literal('ok'), version: z.string() }).strict(),
        },
      },
    },
    async () => ({ status: 'ok', version: config.APP_VERSION }),
  );
  app.get(
    '/readyz',
    {
      schema: {
        tags: ['health'],
        summary: 'Readiness: the database is reachable and every migration is applied',
        response: { 200: statusSchema('ready'), 503: statusSchema('not ready') },
      },
    },
    async (_req, reply) => {
      try {
        const r = await database.pool.query(
          `SELECT
             (SELECT count(*)::int FROM information_schema.tables
               WHERE table_schema = 'public' AND table_name IN ('users','sessions','currencies')) AS tables,
             (SELECT count(*)::int FROM drizzle.__drizzle_migrations) AS applied`,
        );
        const row = r.rows[0] as { tables?: number; applied?: number } | undefined;
        if ((row?.tables ?? 0) < 3 || (row?.applied ?? 0) < expectedMigrations())
          return reply.code(503).send({ status: 'not ready' });
        return { status: 'ready' };
      } catch {
        return reply.code(503).send({ status: 'not ready' });
      }
    },
  );
};
