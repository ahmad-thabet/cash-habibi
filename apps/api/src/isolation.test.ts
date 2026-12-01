import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { users } from './db/schema.js';
import { addAttachment } from './services/attachments.js';
import { hashPassword } from './services/auth.js';
import { createStorage } from './services/storage.js';
import { client, createTestEnv, type Client, type TestEnv } from './test/helpers.js';

/**
 * #108: cross-user isolation audit. Two fake users; user B uses user A's ids on every route.
 * Every route in the app must be classified below, so a new route fails CI until it is covered.
 * Fake data only. See docs/isolation-audit.md for the inventory.
 */
const API = '/api/v1';
let env: TestEnv;
let a: Client;
let b: Client;
const anon = () => client(env.app);
const F: Record<string, string> = {}; // A's fixture ids by kind

/** Routes that are intentionally reachable without a session. */
const PUBLIC = new Set([
  'GET /api/v1/auth/csrf',
  'POST /api/v1/auth/setup',
  'POST /api/v1/auth/login',
  'GET /api/v1/auth/invite/:token',
  'POST /api/v1/auth/invite/accept',
  // SSO (#110): redirects and the login-button config; each checks its own state, and 404s unless SSO_ENABLED.
  'GET /api/v1/auth/sso/config',
  'GET /api/v1/auth/sso/start',
  'GET /api/v1/auth/sso/callback',
  // Static CSV templates with no user data, and logout (ends the caller's own session, if any).
  'GET /api/v1/import-template.csv',
  'GET /api/v1/people-import-template.csv',
  'GET /api/v1/import-sample.csv',
  'POST /api/v1/auth/logout',
]);
/** Routes outside /api/v1 (health, docs) are not data routes. */
const isDataRoute = (path: string) => path.startsWith('/api/v1/');

/** First path segment (or pair) to the fixture kind its :id belongs to. */
const KIND: [RegExp, string][] = [
  [/^\/api\/v1\/transactions\/bulk-edit\/:id/, 'batch'],
  [/^\/api\/v1\/transactions\/:id\/attachments/, 'tx'],
  [/^\/api\/v1\/transactions\/:id/, 'tx'],
  [/^\/api\/v1\/attachments\/:id/, 'att'],
  [/^\/api\/v1\/shared\/accounts\/:id/, 'account'],
  [/^\/api\/v1\/accounts\/:id/, 'account'],
  [/^\/api\/v1\/transfers\/:id/, 'transfer'],
  [/^\/api\/v1\/categories\/:id/, 'category'],
  [/^\/api\/v1\/payees\/:id/, 'payee'],
  [/^\/api\/v1\/tags\/:id/, 'tag'],
  [/^\/api\/v1\/scheduled-payments\/:id/, 'rule'],
  [/^\/api\/v1\/occurrences\/:id/, 'occurrence'],
  [/^\/api\/v1\/budgets\/:id/, 'budget'],
  [/^\/api\/v1\/saved-reports\/:id/, 'saved'],
  [/^\/api\/v1\/people\/:id/, 'person'],
  [/^\/api\/v1\/instruments\/:id/, 'instrument'],
  [/^\/api\/v1\/investment-events\/:id/, 'event'],
  [/^\/api\/v1\/import-rules\/:id/, 'importRule'],
  [/^\/api\/v1\/import-profiles\/:id/, 'profile'],
  [/^\/api\/v1\/imports\/:id/, 'import'],
  [/^\/api\/v1\/goals\/:id/, 'goal'],
  [/^\/api\/v1\/notification-channels\/:id/, 'channel'],
  [/^\/api\/v1\/users\/:id/, 'user'],
  [/^\/api\/v1\/access-tokens\/:id/, 'token'],
  [/^\/api\/v1\/webhooks\/:id/, 'webhook'],
  [/^\/api\/v1\/auth\/sessions\/:id/, 'session'],
];
/** Kinds with no cheap fixture: probed with an unknown id only (404 either way), listed so it is explicit. */
const NO_FIXTURE = new Set(['import']);
/** Account management, backups, SSO settings and the shared FX table: administrators only (a member gets 403). */
const isAdminRoute = (r: { method: string; path: string }) =>
  r.path.startsWith('/api/v1/users') ||
  r.path.startsWith('/api/v1/backups') ||
  r.path.startsWith('/api/v1/auth/sso/settings') ||
  (r.method === 'POST' && ['/api/v1/fx/rates', '/api/v1/fx/refresh'].includes(r.path));
const UNKNOWN = '019f0000-0000-7000-8000-00000000dead';

interface Route {
  method: string;
  path: string;
}
function listRoutes(): Route[] {
  const out: Route[] = [];
  for (const line of env.app.printRoutes({ commonPrefix: false }).split('\n')) {
    const m = /(\/\S*) \(([A-Z, ]+)\)/.exec(line);
    if (!m) continue;
    for (const method of m[2]!.split(', '))
      if (method !== 'HEAD') out.push({ method, path: m[1]! });
  }
  return out.filter((r) => isDataRoute(r.path));
}

const send = async (cl: Client, method: string, url: string, body?: unknown, status = 200) => {
  const r = await cl.req(method, url, body, { csrf: method !== 'GET' });
  expect(r.statusCode, `${method} ${url}: ${r.body}`).toBe(status);
  return r.json();
};

beforeAll(async () => {
  env = await createTestEnv();
  a = client(env.app);
  await send(
    a,
    'POST',
    `${API}/auth/setup`,
    {
      email: 'a@example.test',
      password: 'correct horse battery',
      displayName: 'A',
      baseCurrency: 'USD',
      timezone: 'UTC',
    },
    201,
  );
  // The app has no signup for a second user yet, so create B directly.
  await env.database.db.insert(users).values({
    id: '019f0000-0000-7000-8000-0000000000b2',
    email: 'b@example.test',
    passwordHash: await hashPassword('another horse battery'),
    baseCurrency: 'USD',
    timezone: 'UTC',
    role: 'member',
  });
  b = client(env.app);
  await send(b, 'POST', `${API}/auth/login`, {
    email: 'b@example.test',
    password: 'another horse battery',
  });

  const post = async (url: string, body: unknown) =>
    (await send(a, 'POST', `${API}${url}`, body, 201)) as { id: string };
  F.account = (
    await post('/accounts', {
      name: 'A Bank',
      type: 'checking',
      currency: 'USD',
      openingBalance: '100000',
      openingDate: '2026-01-01',
    })
  ).id;
  const acc2 = (
    await post('/accounts', {
      name: 'A Bank 2',
      type: 'checking',
      currency: 'USD',
      openingBalance: '0',
      openingDate: '2026-01-01',
    })
  ).id;
  F.broker = (
    await post('/accounts', {
      name: 'A Broker',
      type: 'brokerage',
      currency: 'USD',
      openingBalance: '0',
      openingDate: '2026-01-01',
    })
  ).id;
  F.category = (await post('/categories', { name: 'A Food', kind: 'expense' })).id;
  F.payee = (await post('/payees', { name: 'A Payee' })).id;
  F.tag = (await post('/tags', { name: 'a-tag' })).id;
  F.tx = (
    await post('/transactions', {
      accountId: F.account,
      postedDate: '2026-02-01',
      amount: '-500',
      description: 'A secret lunch',
      categoryId: F.category,
    })
  ).id;
  F.transfer = (
    await post('/transfers', {
      fromAccountId: F.account,
      toAccountId: acc2,
      postedDate: '2026-02-02',
      outAmount: '1000',
      inAmount: '1000',
    })
  ).id;
  F.rule = (
    await post('/scheduled-payments', {
      name: 'A Rent',
      direction: 'expense',
      amount: '6000',
      currency: 'USD',
      frequency: 'monthly',
      startDate: '2026-01-01',
      accountId: F.account,
    })
  ).id;
  F.budget = (
    await post('/budgets', {
      categoryId: F.category,
      currency: 'USD',
      amount: '10000',
      startsOn: '2026-02-01',
    })
  ).id;
  F.saved = (
    await post('/saved-reports', {
      name: 'A report',
      definition: {
        measure: 'spending',
        groupBy: 'month',
        preset: 'last_12_months',
        view: 'table',
      },
    })
  ).id;
  F.person = (await post('/people', { name: 'A Friend' })).id;
  F.instrument = (
    await post('/instruments', {
      symbol: 'FAKEA',
      name: 'Fake A Co',
      type: 'stock',
      currency: 'USD',
    })
  ).id;
  F.event = (
    await post('/investment-events', {
      accountId: F.broker,
      instrumentId: F.instrument,
      type: 'buy',
      tradeDate: '2026-02-03',
      quantity: '1',
      unitPrice: '10',
    })
  ).id;
  F.importRule = (
    await post('/import-rules', {
      name: 'A rule',
      matchField: 'description',
      matchType: 'contains',
      pattern: 'lunch',
      categoryId: F.category,
    })
  ).id;
  F.profile = (
    await post('/import-profiles', { name: 'A profile', format: 'csv', mapping: {} })
  ).id;
  F.goal = (
    await post('/goals', {
      name: 'A goal',
      targetAmount: '100000',
      currency: 'USD',
      accountIds: [F.account],
    })
  ).id;
  F.channel = (
    await post('/notification-channels', {
      type: 'webhook',
      config: { url: 'https://hooks.example.test/a-private' },
    })
  ).id;
  F.token = (await post('/access-tokens', { name: 'A token', scope: 'write' })).id;
  F.webhook = (
    (await send(
      a,
      'POST',
      `${API}/webhooks`,
      { url: 'http://10.0.0.9/a-private-hook', events: ['transaction.created'] },
      201,
    )) as { webhook: { id: string } }
  ).webhook.id;
  F.session = ((await send(a, 'GET', `${API}/auth/sessions`)) as { id: string }[])[0]!.id;
  const batch = (await send(a, 'POST', `${API}/transactions/bulk-edit`, {
    ids: [F.tx],
    payeeId: F.payee,
  })) as { batchId: string };
  F.batch = batch.batchId;
  const occ = (await send(a, 'GET', `${API}/occurrences?scheduledPaymentId=${F.rule}`)) as {
    id: string;
  }[];
  F.occurrence = occ[0]?.id ?? UNKNOWN;
  F.assertion = (
    (await send(
      a,
      'POST',
      `${API}/accounts/${F.account}/assertions`,
      { asOf: '2026-02-05', balance: '99000' },
      201,
    )) as { id: string }
  ).id;
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
  const me = (await send(a, 'GET', `${API}/me`)) as { id: string };
  F.att = (
    await addAttachment(
      env.database.db,
      createStorage(env.config),
      me.id,
      F.tx!,
      { filename: 'a-receipt.png', mime: 'image/png', data: png },
      1e7,
    )
  ).id;
  F.valuation = UNKNOWN;
}, 120_000);
afterAll(async () => env.close());

const fill = (path: string, kindFixture: string | undefined) =>
  path
    .replace(':shareId', UNKNOWN)
    .replace(':entryId', UNKNOWN)
    .replace(':assertionId', F.assertion!)
    .replace(':code', 'EUR')
    .replace(':id', kindFixture ?? UNKNOWN);
const kindOf = (path: string) => KIND.find(([re]) => re.test(path))?.[1];
const QUERY =
  'from=2020-01-01&to=2030-12-31&asOf=2026-06-01&month=2026-06&year=2026&currency=USD&period=month';

describe('route classification', () => {
  it('answers no anonymous request on any non-public route', async () => {
    const bad: string[] = [];
    for (const r of listRoutes()) {
      const key = `${r.method} ${r.path}`;
      if (PUBLIC.has(key)) continue;
      const res = await anon().req(
        r.method,
        fill(r.path, undefined) + (r.method === 'GET' ? `?${QUERY}` : ''),
        r.method === 'GET' ? undefined : {},
        { csrf: r.method !== 'GET' },
      );
      // Body or query validation can answer 400/422 before the handler's session check. The handler never ran, so
      // nothing is exposed; the B-session tests below cover those routes with valid sessions.
      if (![400, 401, 422].includes(res.statusCode)) bad.push(`${key} -> ${res.statusCode}`);
    }
    expect(bad).toEqual([]);
  });

  it('every :id route maps to a fixture kind (a new route must be added to the audit)', () => {
    const unmapped = listRoutes()
      .filter((r) => r.path.includes(':') && !PUBLIC.has(`${r.method} ${r.path}`))
      .filter((r) => !kindOf(r.path) && !r.path.includes('/settings/currencies/:code'))
      .map((r) => `${r.method} ${r.path}`);
    expect(unmapped).toEqual([]);
  });
});

describe('admin-only routes', () => {
  it('answer 403 to a member and are never reached by a member', async () => {
    const bad: string[] = [];
    for (const r of listRoutes().filter(isAdminRoute)) {
      const url = fill(r.path, F.user ?? UNKNOWN) + (r.method === 'GET' ? `?${QUERY}` : '');
      const res = await b.req(r.method, url, r.method === 'GET' ? undefined : {}, {
        csrf: r.method !== 'GET',
      });
      // A body that fails validation may answer 400 first; an admin check that ran answers 403.
      if (![400, 403, 422].includes(res.statusCode))
        bad.push(`${r.method} ${r.path} -> ${res.statusCode}`);
      if (res.statusCode === 400 || res.statusCode === 422) {
        const again = await b.req(r.method, url, r.method === 'GET' ? undefined : validBody(r), {
          csrf: r.method !== 'GET',
        });
        if (again.statusCode !== 403)
          bad.push(`${r.method} ${r.path} valid body -> ${again.statusCode}`);
      }
    }
    expect(bad).toEqual([]);
  });
});

/** Smallest valid body per admin write route, so the 403 is proven even when validation runs first. */
function validBody(r: { method: string; path: string }): unknown {
  if (r.path === '/api/v1/users/invites') return { email: 'c@example.test' };
  if (r.path.startsWith('/api/v1/users/')) return { isActive: true };
  if (r.path === '/api/v1/auth/sso/settings' && r.method === 'PUT')
    return { issuer: 'https://idp.example.test', clientId: 'x', clientSecret: 'x' };
  if (r.path === '/api/v1/auth/sso/settings/test') return { issuer: 'https://idp.example.test' };
  if (r.path === '/api/v1/fx/rates') return { currency: 'EUR', date: '2026-01-01', perUsd: '0.9' };
  if (r.path === '/api/v1/backups/settings') return { enabled: false };
  if (r.path === '/api/v1/backups/restore' || r.path === '/api/v1/backups/restore/preview')
    return { fileName: 'x.ledgerbak', passphrase: 'x' };
  return {};
}

describe('user B with user A ids', () => {
  it('gets 404 (never 2xx, never 403) on every :id route and changes nothing', async () => {
    const before = await snapshot(a);
    const bad: string[] = [];
    for (const r of listRoutes()) {
      if (!r.path.includes(':') || r.path.includes('/settings/currencies/:code') || isAdminRoute(r))
        continue;
      const kind = kindOf(r.path);
      if (!kind) continue;
      const url =
        fill(r.path, NO_FIXTURE.has(kind) ? undefined : F[kind]) +
        (r.method === 'GET' ? `?${QUERY}` : '');
      const res = await b.req(
        r.method,
        url,
        r.method === 'GET' || r.method === 'DELETE' ? undefined : {},
        { csrf: r.method !== 'GET' },
      );
      // Validation can reject an empty body before the lookup (400/422); that leaks nothing. 404 is the proof.
      const ok =
        r.method === 'GET' || r.method === 'DELETE'
          ? res.statusCode === 404
          : [400, 404, 422].includes(res.statusCode);
      if (!ok) bad.push(`${r.method} ${r.path} -> ${res.statusCode} ${res.body.slice(0, 120)}`);
      expect(res.body).not.toContain('A secret lunch');
      expect(res.body).not.toContain('a-receipt');
    }
    expect(bad).toEqual([]);
    expect(await snapshot(a)).toEqual(before);
  }, 120_000);

  it('sees none of A in any list, report or export', async () => {
    const needles = [
      ...Object.values(F).filter((v) => v !== UNKNOWN),
      'A secret lunch',
      'A Bank',
      'A Food',
      'A Friend',
      'a-receipt',
    ];
    const bad: string[] = [];
    for (const r of listRoutes()) {
      if (r.method !== 'GET' || r.path.includes(':') || PUBLIC.has(`GET ${r.path}`)) continue;
      const res = await b.req('GET', `${r.path}?${QUERY}`, undefined, { csrf: false });
      if (res.statusCode >= 500) bad.push(`${r.path} -> ${res.statusCode}`);
      for (const n of needles) if (res.body.includes(n)) bad.push(`${r.path} leaks "${n}"`);
    }
    expect(bad).toEqual([]);
  }, 120_000);

  it('cannot reference A rows when creating or editing its own', async () => {
    const attempts: [string, string, unknown][] = [
      ['POST', '/transactions', { accountId: F.account, postedDate: '2026-03-01', amount: '-1' }],
      [
        'POST',
        '/transfers',
        {
          fromAccountId: F.account,
          toAccountId: F.account,
          postedDate: '2026-03-01',
          outAmount: '1',
          inAmount: '1',
        },
      ],
      [
        'POST',
        '/scheduled-payments',
        {
          name: 'x',
          direction: 'expense',
          amount: '1',
          currency: 'USD',
          frequency: 'monthly',
          startDate: '2026-01-01',
          accountId: F.account,
        },
      ],
      [
        'POST',
        '/budgets',
        { categoryId: F.category, currency: 'USD', amount: '1', startsOn: '2026-02-01' },
      ],
      [
        'POST',
        '/goals',
        { name: 'x', targetAmount: '1', currency: 'USD', accountIds: [F.account] },
      ],
      [
        'POST',
        '/import-rules',
        {
          name: 'x',
          matchField: 'description',
          matchType: 'contains',
          pattern: 'x',
          categoryId: F.category,
        },
      ],
      [
        'POST',
        '/investment-events',
        {
          accountId: F.broker,
          instrumentId: F.instrument,
          type: 'buy',
          tradeDate: '2026-02-03',
          quantity: '1',
          unitPrice: '1',
        },
      ],
      ['POST', `/categories/${F.category}/merge`, { targetId: F.category }],
    ];
    const bad: string[] = [];
    for (const [m, u, body] of attempts) {
      const res = await b.req(m, `${API}${u}`, body);
      if (res.statusCode < 400 || res.statusCode >= 500) bad.push(`${m} ${u} -> ${res.statusCode}`);
    }
    // A bulk edit naming A's transaction updates nothing.
    const bulk = await b.req('POST', `${API}/transactions/bulk-edit`, {
      ids: [F.tx],
      payeeId: null,
    });
    expect(bulk.json().updated ?? 0).toBe(0);
    expect(bad).toEqual([]);
  });
});

/** A's data as seen by A, for before/after comparison. */
async function snapshot(cl: Client) {
  const out: Record<string, unknown> = {};
  for (const p of [
    '/accounts',
    '/transactions',
    '/categories',
    '/payees',
    '/tags',
    '/scheduled-payments',
    '/budgets',
    '/saved-reports',
    '/people',
    '/instruments',
    '/investment-events',
    '/import-rules',
    '/import-profiles',
    '/goals',
    '/notification-channels',
    '/access-tokens',
    '/webhooks',
    '/transactions/bulk-edits',
  ])
    out[p] = (await cl.req('GET', `${API}${p}`, undefined, { csrf: false })).json();
  return out;
}
