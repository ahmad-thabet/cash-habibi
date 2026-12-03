// Upgrade test (#138): build the previous release tag from source (no image is published), seed it with fake data
// through its own API, start the current build on the same database, and check nothing was lost or changed.
// Usage: node scripts/upgrade-test.mjs [previous-tag]   (default: latest v* tag)
// Needs TEST_DATABASE_URL (server admin URL). Creates and drops a throwaway database.
import console from 'node:console';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { Buffer } from 'node:buffer';
import { setTimeout } from 'node:timers';
import { fileURLToPath, URL } from 'node:url';
import { createRequire } from 'node:module';
// fetch is a Node global; declare it for the linter.
/* global fetch */

// pg is a dependency of the API package, not of the repo root.
const pg = createRequire(
  path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../apps/api/package.json'),
)('pg');

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sh = (cmd, args, cwd = root) => execFileSync(cmd, args, { cwd, stdio: 'inherit' });
const out = (cmd, args) => execFileSync(cmd, args, { cwd: root, encoding: 'utf8' }).trim();
const adminUrl = process.env.TEST_DATABASE_URL;
if (!adminUrl) throw new Error('TEST_DATABASE_URL is required');

const tag =
  process.argv[2] ?? out('git', ['tag', '--list', 'v*', '--sort=-v:refname']).split('\n')[0];
if (!tag) throw new Error('no previous tag found');
const work = mkdtempSync(path.join(tmpdir(), 'ledger-prev-'));
const name = `upg_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
const dbUrl = new URL(adminUrl);
dbUrl.pathname = `/${name}`;
let server;

async function admin(sql) {
  const c = new pg.Client({ connectionString: adminUrl });
  await c.connect();
  try {
    await c.query(sql);
  } finally {
    await c.end();
  }
}

const baseEnv = (port) => ({
  ...process.env,
  DATABASE_URL: dbUrl.toString(),
  PORT: String(port),
  HOST: '127.0.0.1',
  APP_ORIGIN: `http://127.0.0.1:${port}`,
  SESSION_COOKIE_SECURE: 'false',
  ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
  LOGIN_RATE_LIMIT_MAX: '1000',
  // #313: first-run setup is token-gated; the previous release enforces this too.
  SETUP_TOKEN: 'upgrade-test-setup-token',
  LOG_LEVEL: 'warn',
  FX_FRANKFURTER_ENABLED: 'false',
  FX_ERAPI_ENABLED: 'false',
  PRICE_YAHOO_ENABLED: 'false',
  PRICE_COINGECKO_ENABLED: 'false',
});

async function start(dir, port) {
  server = spawn(process.execPath, [path.join(dir, 'apps/api/dist/main.js')], {
    env: baseEnv(port),
    stdio: 'inherit',
  });
  for (let i = 0; i < 120; i++) {
    try {
      if ((await fetch(`http://127.0.0.1:${port}/readyz`)).ok) return;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`server from ${dir} did not become ready`);
}
async function stop() {
  if (!server) return;
  const done = new Promise((r) => server.once('exit', r));
  server.kill('SIGTERM');
  await done;
  server = undefined;
}

/** Minimal cookie-jar client with CSRF, like the SPA. */
function client(port) {
  const jar = new Map();
  const base = `http://127.0.0.1:${port}/api/v1`;
  const call = async (method, url, body, csrf) => {
    const headers = {
      cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; '),
      origin: `http://127.0.0.1:${port}`,
    };
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (csrf) headers['x-csrf-token'] = csrf;
    const res = await fetch(base + url, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    for (const c of res.headers.getSetCookie()) {
      const [kv] = c.split(';');
      const i = kv.indexOf('=');
      jar.set(kv.slice(0, i), kv.slice(i + 1));
    }
    const text = await res.text();
    if (!res.ok) throw new Error(`${method} ${url} -> ${res.status} ${text}`);
    return text ? JSON.parse(text) : null;
  };
  return {
    async get(url) {
      return call('GET', url);
    },
    async send(method, url, body) {
      const { csrfToken } = await call('GET', '/auth/csrf');
      return call(method, url, body, csrfToken);
    },
  };
}

async function snapshot(c) {
  const accounts = await c.get('/accounts');
  const tx = await c.get('/transactions?limit=200');
  const nw = await c.get('/reports/net-worth');
  return { accounts, tx, nw };
}

async function rowCounts() {
  const c = new pg.Client({ connectionString: dbUrl.toString() });
  await c.connect();
  try {
    const t = await c.query(
      `select table_name from information_schema.tables where table_schema='public' and table_type='BASE TABLE' order by 1`,
    );
    const counts = {};
    for (const { table_name } of t.rows)
      counts[table_name] = (await c.query(`select count(*)::int n from "${table_name}"`)).rows[0].n;
    return counts;
  } finally {
    await c.end();
  }
}

try {
  console.log(`upgrade test from ${tag}`);
  sh('git', ['worktree', 'add', '--detach', work, tag]);
  sh('pnpm', ['install', '--frozen-lockfile'], work);
  // The previous release predates the rename: read its package scope from the worktree
  // instead of assuming the current one (#177).
  const prevScope = JSON.parse(
    readFileSync(path.join(work, 'packages/core/package.json'), 'utf8'),
  ).name.split('/')[0];
  sh('pnpm', ['--filter', `${prevScope}/core`, 'build'], work);
  sh('pnpm', ['--filter', `${prevScope}/api`, 'build'], work);
  sh('pnpm', ['--filter', '@cash-habibi/core', 'build']);
  sh('pnpm', ['--filter', '@cash-habibi/api', 'build']);
  await admin(`CREATE DATABASE ${name}`);

  const port = 3140;
  await start(work, port);
  const c = client(port);
  await c.send('POST', '/auth/setup', {
    setupToken: 'upgrade-test-setup-token',
    email: 'upgrade@example.com',
    password: 'correct horse battery',
    displayName: 'Upgrade',
    baseCurrency: 'ILS',
    timezone: 'UTC',
  });
  const cat = await c.send('POST', '/categories', { name: 'Fake groceries', kind: 'expense' });
  const acc = await c.send('POST', '/accounts', {
    name: 'Fake checking',
    type: 'checking',
    currency: 'ILS',
    openingBalance: '100000',
    openingDate: '2026-01-01',
  });
  for (let i = 1; i <= 25; i++)
    await c.send('POST', '/transactions', {
      accountId: acc.id,
      amount: String(-1000 * i),
      postedDate: `2026-02-${String((i % 27) + 1).padStart(2, '0')}`,
      categoryId: cat.id,
      description: `Fake purchase ${i}`,
    });
  const before = await snapshot(c);
  const countsBefore = await rowCounts();
  await stop();

  await start(root, port + 1);
  const c2 = client(port + 1);
  await c2.send('POST', '/auth/login', {
    email: 'upgrade@example.com',
    password: 'correct horse battery',
  });
  const after = await snapshot(c2);
  const countsAfter = await rowCounts();

  const problems = [];
  for (const [t, n] of Object.entries(countsBefore))
    if (countsAfter[t] === undefined) problems.push(`table ${t} disappeared`);
    else if (countsAfter[t] < n)
      problems.push(`table ${t}: ${n} rows before, ${countsAfter[t]} after`);
  // Data must survive the upgrade, but a new release may add fields to API
  // responses (e.g. accounts.is_demo in v1.19.0). Compare only the keys the
  // old release returned; additive keys are fine.
  const pickKeys = (after, before) => {
    if (Array.isArray(before))
      return (after ?? []).map((a, i) => pickKeys(a, before[i] ?? {}));
    if (before && typeof before === 'object') {
      const out = {};
      for (const key of Object.keys(before)) out[key] = pickKeys(after?.[key], before[key]);
      return out;
    }
    return after;
  };
  for (const k of ['accounts', 'tx', 'nw'])
    if (JSON.stringify(before[k]) !== JSON.stringify(pickKeys(after[k], before[k])))
      problems.push(`${k} differ after upgrade`);
  if (problems.length) throw new Error(problems.join('\n'));
  console.log(
    `upgrade from ${tag} ok: ${Object.keys(countsBefore).length} tables kept, data identical`,
  );
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
} finally {
  await stop();
  try {
    await admin(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
  } catch {
    /* best effort */
  }
  try {
    sh('git', ['worktree', 'remove', '--force', work]);
  } catch {
    rmSync(work, { recursive: true, force: true });
  }
}
