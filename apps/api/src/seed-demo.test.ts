import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import { afterAll, describe, expect, inject, it } from 'vitest';
import { buildApp } from './app.js';
import { loadConfig } from './config.js';
import { createDatabase } from './db/client.js';
import { seedDemo } from './db/seed-demo.js';
import { client, TEST_SETUP_TOKEN } from './test/helpers.js';

// #339: seed:demo must populate every report state the Reports page can show, so the baseline
// journeys and latency measurements run on realistic data. Providers stay disabled, so the EUR
// account has no rate (missing-rate warning) and the DEMO tickers stay unpriced.
describe('seed:demo coverage (#339)', () => {
  const dbs: string[] = [];
  afterAll(async () => {
    const admin = new pg.Client({ connectionString: inject('adminDatabaseUrl') });
    await admin.connect();
    for (const db of dbs) await admin.query(`DROP DATABASE IF EXISTS ${db} WITH (FORCE)`);
    await admin.end();
  });

  it('seeds budgets, a saved report, unpriced positions and a missing-rate currency', async () => {
    const admin = new pg.Client({ connectionString: inject('adminDatabaseUrl') });
    await admin.connect();
    const name = `t_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    dbs.push(name);
    await admin.query(`CREATE DATABASE ${name}`);
    await admin.end();
    const u = new URL(inject('adminDatabaseUrl'));
    u.pathname = `/${name}`;
    const url = u.toString();

    const env = {
      DATABASE_URL: url,
      SETUP_TOKEN: TEST_SETUP_TOKEN,
      SESSION_COOKIE_SECURE: 'false',
      ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
      ATTACHMENTS_DIR: mkdtempSync(join(tmpdir(), 'ledger-att-')),
      LOGIN_RATE_LIMIT_MAX: '1000',
    };
    const { email, password } = await seedDemo(env, 3);

    const database = createDatabase(url);
    const config = loadConfig(env);
    const app = await buildApp({ config, database, logger: false });
    await app.ready();
    try {
      const c = client(app);
      const login = await c.req('POST', '/api/v1/auth/login', { email, password });
      expect(login.statusCode).toBe(200);

      const budgets = await c.req('GET', '/api/v1/budgets');
      expect(budgets.statusCode).toBe(200);
      expect(budgets.json().length).toBeGreaterThan(0);

      const nw = await c.req(
        'GET',
        '/api/v1/reports/net-worth?from=2026-01-01&to=2026-12-31&currency=USD',
      );
      expect(nw.statusCode).toBe(200);
      const point = nw.json().points.at(-1) as {
        unpricedPositions: number;
        missingRates: string[];
      };
      expect(point.unpricedPositions).toBeGreaterThan(0);
      expect(point.missingRates).toContain('EUR');

      const saved = await c.req('GET', '/api/v1/saved-reports');
      expect(saved.statusCode).toBe(200);
      expect(saved.json().map((r: { name: string }) => r.name)).toContain(
        'Demo spending by category',
      );

      const balances = await c.req('GET', '/api/v1/reports/balances-by-currency?currency=USD');
      expect(balances.statusCode).toBe(200);
      expect(balances.json().balances.length).toBeGreaterThan(0);
    } finally {
      await app.close();
      await database.close();
    }
  }, 120_000);
});
