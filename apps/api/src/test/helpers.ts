import type { FastifyInstance } from 'fastify';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import { inject } from 'vitest';
import { buildApp } from '../app.js';
import { loadConfig, type Config } from '../config.js';
import { createDatabase, type Database } from '../db/client.js';
import { runMigrations } from '../db/migrate.js';
import { seedReferenceData } from '../db/seed.js';

export interface TestEnv {
  app: FastifyInstance;
  database: Database;
  url: string;
  config: Config;
  /** The test database this env created; close() drops it (#85). */
  name: string;
  close(): Promise<void>;
}

/** A fresh, fully migrated and seeded database per test file, with the app on top of it. */
export async function createTestEnv(overrides: Record<string, string> = {}): Promise<TestEnv> {
  const admin = new pg.Client({ connectionString: inject('adminDatabaseUrl') });
  await admin.connect();
  const name = `t_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  await admin.query(`CREATE DATABASE ${name}`);
  await admin.end();
  const u = new URL(inject('adminDatabaseUrl'));
  u.pathname = `/${name}`;
  const url = u.toString();
  const database = createDatabase(url);
  await runMigrations(database.pool);
  await seedReferenceData(database.db);
  const config = loadConfig({
    DATABASE_URL: url,
    SESSION_COOKIE_SECURE: 'false',
    ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
    ATTACHMENTS_DIR: mkdtempSync(join(tmpdir(), 'ledger-att-')),
    LOGIN_RATE_LIMIT_MAX: '1000',
    ...overrides,
  });
  const app = await buildApp({ config, database, logger: Boolean(process.env.TEST_LOG) });
  await app.ready();
  return {
    app,
    database,
    url,
    config,
    name,
    close: async () => {
      await app.close();
      await database.close();
      // #85: drop the database this env created so Neon never fills up with t_* databases again.
      const admin = new pg.Client({ connectionString: inject('adminDatabaseUrl') });
      await admin.connect();
      try {
        await admin.query(`DROP DATABASE ${name} WITH (FORCE)`);
      } finally {
        await admin.end();
      }
    },
  };
}

export interface Client {
  cookies: Map<string, string>;
  csrf(): Promise<string>;
  req(
    method: string,
    url: string,
    body?: unknown,
    opts?: { csrf?: boolean | string },
  ): Promise<Awaited<ReturnType<FastifyInstance['inject']>>>;
}

/** Cookie-jar client around app.inject that mimics the SPA: fetch CSRF, send it on writes. */
export function client(app: FastifyInstance): Client {
  const cookies = new Map<string, string>();
  const header = () => [...cookies].map(([k, v]) => `${k}=${v}`).join('; ');
  const absorb = (res: Awaited<ReturnType<FastifyInstance['inject']>>) => {
    for (const c of res.cookies) {
      if (c.value === '' || (c.maxAge !== undefined && c.maxAge <= 0)) cookies.delete(c.name);
      else cookies.set(c.name, c.value);
    }
  };
  const self: Client = {
    cookies,
    async csrf() {
      const res = await app.inject({
        method: 'GET',
        url: '/api/v1/auth/csrf',
        headers: { cookie: header() },
      });
      absorb(res);
      return res.json().csrfToken as string;
    },
    async req(method, url, body, opts = {}) {
      const headers: Record<string, string> = {};
      if (opts.csrf !== false)
        headers['x-csrf-token'] = typeof opts.csrf === 'string' ? opts.csrf : await self.csrf();
      headers.cookie = header();
      const res = await app.inject({
        method: method as 'GET',
        url,
        headers,
        ...(body !== undefined ? { payload: body as object } : {}),
      });
      absorb(res);
      return res;
    },
  };
  return self;
}
