import Fastify from 'fastify';
import { serializerCompiler, validatorCompiler } from 'fastify-type-provider-zod';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from './db/client.js';
import { expectedMigrations, healthRoutes } from './routes/health.js';
import { createTestEnv, type TestEnv } from './test/helpers.js';

let env: TestEnv;
beforeAll(async () => {
  env = await createTestEnv();
});
afterAll(() => env.close());

describe('health probes', () => {
  it('are up, expose only a status and version, and are documented', async () => {
    const live = await env.app.inject('/healthz');
    const ready = await env.app.inject('/readyz');
    expect([live.statusCode, ready.statusCode]).toEqual([200, 200]);
    expect(live.json()).toEqual({ status: 'ok', version: expect.any(String) });
    expect(ready.json()).toEqual({ status: 'ready' });
    const spec = (await env.app.inject('/api/docs/json')).json();
    expect(spec.paths['/healthz']).toBeDefined();
    expect(spec.paths['/readyz']).toBeDefined();
  });

  it('readiness fails while a migration is pending and recovers without a restart', async () => {
    const { pool } = env.database;
    const last = await pool.query(
      'SELECT id FROM drizzle.__drizzle_migrations ORDER BY id DESC LIMIT 1',
    );
    const row = await pool.query(
      'SELECT hash, created_at FROM drizzle.__drizzle_migrations WHERE id = $1',
      [last.rows[0].id],
    );
    expect(expectedMigrations()).toBeGreaterThan(0);
    await pool.query('DELETE FROM drizzle.__drizzle_migrations WHERE id = $1', [last.rows[0].id]);
    const down = await env.app.inject('/readyz');
    expect(down.statusCode).toBe(503);
    expect(down.json()).toEqual({ status: 'not ready' });
    expect((await env.app.inject('/healthz')).statusCode).toBe(200); // liveness is independent
    await pool.query(
      'INSERT INTO drizzle.__drizzle_migrations (hash, created_at) VALUES ($1, $2)',
      [row.rows[0].hash, row.rows[0].created_at],
    );
    expect((await env.app.inject('/readyz')).statusCode).toBe(200);
  });

  it('readiness fails with no detail while the database is down, then recovers', async () => {
    let up = false;
    const fake = {
      pool: {
        query: async () => {
          if (!up) throw new Error('connect ECONNREFUSED 10.0.0.1:5432 secret-host');
          return { rows: [{ tables: 3, applied: expectedMigrations() }] };
        },
      },
    } as unknown as Database;
    const app = Fastify();
    app.setValidatorCompiler(validatorCompiler);
    app.setSerializerCompiler(serializerCompiler);
    await app.register(healthRoutes, {
      database: fake,
      config: { APP_VERSION: 'test' } as unknown as import('./config.js').Config,
    });
    const res = await app.inject('/readyz');
    expect(res.statusCode).toBe(503);
    expect(res.body).toBe('{"status":"not ready"}');
    up = true;
    expect((await app.inject('/readyz')).statusCode).toBe(200);
    await app.close();
  });
});
