// Capture the README screenshots (#147): boots the app on a throwaway database seeded with the
// deterministic demo data (pnpm seed:demo), signs in as the demo owner, and saves dashboard,
// reports and Settings screenshots in English and Arabic (RTL) to docs/assets/.
// Needs the production builds: pnpm build (apps/api/dist and apps/web/dist).
// Usage: pnpm --filter @cash-habibi/e2e exec node scripts/capture-readme.mjs
// Test database: TEST_DATABASE_URL/E2E_DATABASE_URL as usual - the throwaway database is dropped at the end.
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { chromium } from '@playwright/test';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const outDir = path.join(root, 'docs/assets');
const adminUrl =
  process.env.E2E_DATABASE_URL ??
  process.env.TEST_DATABASE_URL ??
  'postgres://ledger:ledger@127.0.0.1:5432/postgres';
const port = process.env.PORT ?? '3190';
const origin = `http://127.0.0.1:${port}`;
const name = `e2e_readme_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

const admin = new pg.Client({ connectionString: adminUrl });
await admin.connect();
await admin.query(`CREATE DATABASE ${name}`);
await admin.end();
const url = new URL(adminUrl);
url.pathname = `/${name}`;
const dbUrl = url.toString();

const dropDb = async () => {
  try {
    const c = new pg.Client({ connectionString: adminUrl });
    await c.connect();
    await c.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    await c.end();
  } catch {
    // best effort
  }
};

const run = (cmd, args, env) =>
  new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { stdio: 'inherit', env, cwd: root });
    p.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`${cmd} exited ${code}`))));
  });

// 1. Deterministic demo data into the throwaway database.
await run('pnpm', ['--filter', '@cash-habibi/api', 'exec', 'tsx', 'src/db/seed-demo.ts'], {
  ...process.env,
  DATABASE_URL: dbUrl,
  ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
});

// FX providers are disabled in this environment; give the demo instance manual monthly rates so
// net worth and cross-currency reports render. Fixed, fake values.
const fx = new pg.Client({ connectionString: dbUrl });
await fx.connect();
for (let i = 0; i < 26; i++) {
  const d = new Date();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() - i);
  const date = d.toISOString().slice(0, 10);
  for (const [currency, perUsd] of [
    ['EUR', '1.08'],
    ['JOD', '0.709'],
  ]) {
    await fx.query(
      "insert into fx_rates (currency, rate_date, per_usd, source) values ($1, $2, $3, 'manual') on conflict (currency, rate_date) do nothing",
      [currency, date, perUsd],
    );
  }
}
await fx.end();

// 2. Boot the production build against it, mirroring scripts/start-server.mjs.
const server = spawn(process.execPath, [path.join(root, 'apps/api/dist/main.js')], {
  stdio: 'inherit',
  env: {
    ...process.env,
    EGRESS_ALLOW: url.hostname,
    DATABASE_URL: dbUrl,
    PORT: port,
    HOST: '127.0.0.1',
    APP_ORIGIN: origin,
    SESSION_COOKIE_SECURE: 'false',
    ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
    WEB_DIST: path.join(root, 'apps/web/dist'),
    ATTACHMENTS_DIR: path.join(tmpdir(), `ledger-readme-attachments-${name}`),
    BACKUP_DIR: path.join(tmpdir(), `ledger-readme-backups-${name}`),
    LOGIN_RATE_LIMIT_MAX: '1000',
    FX_FRANKFURTER_ENABLED: 'false',
    FX_ERAPI_ENABLED: 'false',
    PRICE_YAHOO_ENABLED: 'false',
    PRICE_COINGECKO_ENABLED: 'false',
  },
});

let browser;
try {
  for (let i = 0; i < 60; i++) {
    const up = await fetch(`${origin}/healthz`).then((r) => r.ok).catch(() => false);
    if (up) break;
    await new Promise((r) => setTimeout(r, 1000));
    if (i === 59) throw new Error('server did not come up');
  }

  browser = await chromium.launch();
  const context = await browser.newContext({
    baseURL: origin,
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 2,
  });
  // The README shows the dark UI; the demo owner's profile is light by default in headless runs.
  await context.addInitScript(() => window.localStorage.setItem('ledger.theme', 'dark'));
  const page = await context.newPage();

  await page.goto('/login');
  await page.getByLabel('Email').fill('demo@example.com');
  await page.getByLabel(/^Password/).fill('demo-password-not-secret');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForURL(/\/$/);

  const shot = async (file) => {
    await page.waitForLoadState('networkidle');
    await page.screenshot({ path: path.join(outDir, file) });
    console.log(`captured ${file}`);
  };

  await page.goto('/');
  await shot('dashboard.png');
  await page.goto('/reports');
  await shot('reports.png');
  await page.goto('/settings');
  await shot('settings.png');

  // Arabic (RTL): switch in Settings and wait for the profile write to land.
  const saved = page.waitForResponse(
    (r) => r.url().includes('/api/v1/me') && r.request().method() === 'PATCH',
  );
  await page.getByRole('combobox', { name: 'Language' }).selectOption('ar');
  await saved;
  await page.goto('/');
  await shot('dashboard-ar.png');
  await page.goto('/reports');
  await shot('reports-ar.png');
  await page.goto('/settings');
  await shot('settings-ar.png');
} finally {
  await browser?.close();
  server.kill('SIGTERM');
  await dropDb();
}
console.log(`README screenshots written to ${outDir}`);
