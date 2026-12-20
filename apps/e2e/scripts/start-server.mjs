// Boots the API against a fresh, throwaway database and serves the built SPA.
// Used by Playwright's webServer; the database name is random per run so parallel runs never clash.
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

import { assertTestDbUrlAllowed } from '../../../scripts/e2e-db-guard.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const adminUrl =
  process.env.E2E_DATABASE_URL ??
  process.env.TEST_DATABASE_URL ??
  'postgres://ledger:ledger@127.0.0.1:5432/postgres';
// #499: throwaway databases default to disposable local Postgres; hosted dev needs an explicit opt-in.
assertTestDbUrlAllowed(adminUrl);
// #139: each Playwright worker starts its own server (own port, own database) with PORT set.
const port = process.env.PORT ?? '3100';
const name = `e2e_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

const admin = new pg.Client({ connectionString: adminUrl });
await admin.connect();
await admin.query(`CREATE DATABASE ${name}`);
await admin.end();

const url = new URL(adminUrl);
url.pathname = `/${name}`;
const testDir = await mkdtemp(path.join(tmpdir(), 'ledger-e2e-'));

const env = {
  ...process.env,
  // #135: only loopback and the test database host are reachable from the server.
  EGRESS_ALLOW: [process.env.EGRESS_ALLOW, url.hostname].filter(Boolean).join(','),
  DATABASE_URL: url.toString(),
  PORT: port,
  HOST: '127.0.0.1',
  APP_ORIGIN: `http://127.0.0.1:${port}`,
  SESSION_COOKIE_SECURE: 'false',
  ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
  WEB_DIST: path.join(root, 'apps/web/dist'),
  ATTACHMENTS_DIR: path.join(testDir, 'attachments'),
  LOGIN_RATE_LIMIT_MAX: '1000',
  // #139: backups go to a throwaway directory per server, never into the repository.
  BACKUP_DIR: path.join(testDir, 'backups'),
  // No outbound provider calls during e2e; rates are arranged through PUT /fx/rates.
  FX_FRANKFURTER_ENABLED: 'false',
  FX_ERAPI_ENABLED: 'false',
  PRICE_YAHOO_ENABLED: 'false',
  PRICE_COINGECKO_ENABLED: 'false',
  // #77: import rules UI is exercised by 64-import-rules.spec.ts.
  IMPORT_RULES_ENABLED: 'true',
  // #313: first-run setup requires this token; tests know it, a stranger does not.
  SETUP_TOKEN: 'e2e-setup-token-0000',
};

// #140: with E2E_IMAGE set, the same journeys run against that built container image (host network, so the
// database on 127.0.0.1 is reachable) instead of the dev build. The image brings its own web files and paths.
const IMAGE_VARS = [
  'DATABASE_URL',
  'PORT',
  'APP_ORIGIN',
  'SESSION_COOKIE_SECURE',
  'ENCRYPTION_KEY',
  'LOGIN_RATE_LIMIT_MAX',
  'FX_FRANKFURTER_ENABLED',
  'FX_ERAPI_ENABLED',
  'PRICE_YAHOO_ENABLED',
  'PRICE_COINGECKO_ENABLED',
  'IMPORT_RULES_ENABLED',
  'SETUP_TOKEN',
];
const child = process.env.E2E_IMAGE
  ? spawn(
      'docker',
      [
        'run',
        '--rm',
        '--network',
        'host',
        '--name',
        `ledger-e2e-${name}`,
        ...IMAGE_VARS.flatMap((k) => ['-e', `${k}=${env[k]}`]),
        '-e',
        'HOST=127.0.0.1',
        // The image defaults to relative data dirs; compose and real deployments set these volumes.
        '-e',
        'ATTACHMENTS_DIR=/data/attachments',
        '-e',
        'BACKUP_DIR=/data/backups',
        process.env.E2E_IMAGE,
      ],
      { stdio: 'inherit' },
    )
  : spawn(
      process.execPath,
      [
        '--import',
        path.join(path.dirname(fileURLToPath(import.meta.url)), 'egress-guard.mjs'),
        path.join(root, 'apps/api/dist/main.js'),
      ],
      { stdio: 'inherit', env },
    );

// Wait for the child to close before dropping its database and storage, even on test failure.
const cleanup = async () => {
  const c = new pg.Client({ connectionString: adminUrl });
  try {
    await c.connect();
    await c.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
  } finally {
    try {
      await c.end();
    } finally {
      await rm(testDir, { recursive: true, force: true });
    }
  }
};
let stopping = false;
const shutdown = () => {
  if (stopping) return;
  stopping = true;
  child.kill('SIGTERM');
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
child.on('error', (error) => console.error(error));
child.once('close', (code) => {
  void cleanup().then(
    () => process.exit(stopping ? 0 : (code ?? 1)),
    (error) => {
      console.error('Failed to clean up the disposable Playwright server', error);
      process.exit(1);
    },
  );
});
