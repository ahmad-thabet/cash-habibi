import {
  test as base,
  expect,
  request as pwRequest,
  type APIRequestContext,
  type Page,
} from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { createHmac } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * #139 journey harness.
 * - One server and one database per Playwright worker (own port), so workers never share data and a retry
 *   sees a clean worker. The first user of a worker database is its admin.
 * - One fresh user per test, created through an invite, so tests never see each other's data.
 * - Seed and verify through the API (`api`), in exact minor units; use the UI only for the journey under test.
 * Fake generated data only.
 */
export const PASSWORD = 'correct horse battery';
/** #313: must match SETUP_TOKEN in scripts/start-server.mjs. */
export const SETUP_TOKEN = 'e2e-setup-token-0000';
const PORT_BASE = 3200;
const here = path.dirname(fileURLToPath(import.meta.url));

// The API helper returns the server's JSON as the caller's chosen type; journeys assert on exact values.
/* eslint-disable @typescript-eslint/no-explicit-any */
export interface Api {
  get<T = any>(url: string): Promise<T>;
  post<T = any>(url: string, body?: unknown): Promise<T>;
  put<T = any>(url: string, body?: unknown): Promise<T>;
  patch<T = any>(url: string, body?: unknown): Promise<T>;
  del(url: string): Promise<void>;
  /** Raw call that does not assert success, for negative checks. */
  raw(method: string, url: string, body?: unknown): Promise<{ status: number; body: any }>;
}
/* eslint-enable @typescript-eslint/no-explicit-any */

export interface TestUser {
  email: string;
  password: string;
  api: Api;
  /** The request context holding the user's session cookies. */
  request: APIRequestContext;
}

function apiFor(ctx: APIRequestContext): Api {
  const csrf = async () =>
    ((await (await ctx.get('/api/v1/auth/csrf')).json()) as { csrfToken: string }).csrfToken;
  const call = async (method: string, url: string, body?: unknown) => {
    const headers: Record<string, string> = {};
    if (method !== 'GET') headers['x-csrf-token'] = await csrf();
    return ctx.fetch(`/api/v1${url}`, {
      method,
      headers,
      ...(body === undefined ? {} : { data: body }),
    });
  };
  const ok = async (method: string, url: string, body?: unknown) => {
    const r = await call(method, url, body);
    expect(r.ok(), `${method} ${url}: ${r.status()} ${await r.text()}`).toBeTruthy();
    return r.status() === 204 ? null : r.json();
  };
  return {
    get: (u) => ok('GET', u),
    post: (u, b) => ok('POST', u, b),
    put: (u, b) => ok('PUT', u, b),
    patch: (u, b) => ok('PATCH', u, b),
    del: async (u) => void (await ok('DELETE', u)),
    raw: async (m, u, b) => {
      const r = await call(m, u, b);
      const text = await r.text();
      let parsed: unknown = text;
      try {
        parsed = text ? JSON.parse(text) : null;
      } catch {
        /* not JSON */
      }
      return { status: r.status(), body: parsed };
    },
  };
}

/** RFC 6238 code for a base32 secret, used by the 2FA journeys (30 s step, 6 digits, SHA-1). */
export function totpCode(secretBase32: string, atMs = Date.now()): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const ch of secretBase32.replace(/=+$/, '').toUpperCase())
    bits += alphabet.indexOf(ch).toString(2).padStart(5, '0');
  const key = Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(atMs / 30_000)));
  const h = createHmac('sha1', key).update(counter).digest();
  const o = h[h.length - 1]! & 0xf;
  const n = ((h[o]! & 0x7f) << 24) | (h[o + 1]! << 16) | (h[o + 2]! << 8) | h[o + 3]!;
  return String(n % 1_000_000).padStart(6, '0');
}

interface WorkerFixtures {
  server: { url: string; admin: TestUser };
}
interface TestFixtures {
  user: TestUser;
  /** A page already signed in as `user`. */
  app: Page;
}

let seq = 0;

/** Creates another user in the worker's database through an invite (used by multi-user journeys). */
export async function createUser(server: {
  url: string;
  admin: TestUser;
}): Promise<TestUser & { id: string }> {
  const email = `u-${Date.now().toString(36)}-${seq++}@example.test`;
  const invite = (await server.admin.api.post('/users/invites', { email })) as { token: string };
  const ctx = await pwRequest.newContext({ baseURL: server.url });
  const api = apiFor(ctx);
  const created = await api.post('/auth/invite/accept', {
    token: invite.token,
    password: PASSWORD,
    baseCurrency: 'USD',
    timezone: 'Asia/Amman',
  });
  // #391: journeys test features, not the first-run guide - mark the user onboarded so the
  // guide dialog never intercepts UI clicks. The guide itself is covered by 87-onboarding.spec.
  await api.patch('/me', { onboarded: true });
  return { id: created.id, email, password: PASSWORD, api, request: ctx };
}

export const test = base.extend<TestFixtures, WorkerFixtures>({
  server: [
    // eslint-disable-next-line no-empty-pattern
    async ({}, use, workerInfo) => {
      const port = String(PORT_BASE + workerInfo.workerIndex);
      const url = `http://127.0.0.1:${port}`;
      const child: ChildProcess = spawn(
        process.execPath,
        [path.join(here, '../../scripts/start-server.mjs')],
        {
          env: { ...process.env, PORT: port },
          stdio: process.env.E2E_SERVER_LOGS ? 'inherit' : ['ignore', 'ignore', 'inherit'], // server logs are noise; set E2E_SERVER_LOGS=1 to see them
        },
      );
      let up = false;
      for (let i = 0; i < 240 && !up; i++) {
        try {
          up = (await fetch(`${url}/readyz`)).ok;
        } catch {
          /* not up yet */
        }
        // Readiness poll of the server under test, not a wait inside a test step.
        // eslint-disable-next-line no-restricted-syntax
        if (!up) await new Promise((r) => setTimeout(r, 500));
      }
      if (!up) {
        child.kill('SIGTERM');
        throw new Error(`journey server on port ${port} did not become ready`);
      }
      const ctx = await pwRequest.newContext({ baseURL: url });
      const admin = apiFor(ctx);
      await admin.post('/auth/setup', {
        email: `admin-w${workerInfo.workerIndex}@example.test`,
        password: PASSWORD,
        displayName: 'Worker admin',
        baseCurrency: 'USD',
        timezone: 'Asia/Amman',
        setupToken: SETUP_TOKEN,
      });
      // #391: keep the first-run guide out of admin-driven journeys (see createUser).
      await admin.patch('/me', { onboarded: true });
      await use({
        url,
        admin: {
          email: `admin-w${workerInfo.workerIndex}@example.test`,
          password: PASSWORD,
          api: admin,
          request: ctx,
        },
      });
      await ctx.dispose();
      const done = new Promise((r) => child.once('exit', r));
      child.kill('SIGTERM');
      await done;
    },
    { scope: 'worker', timeout: 180_000 },
  ],

  baseURL: async ({ server }, use) => use(server.url),

  user: async ({ server }, use) => {
    const user = await createUser(server);
    await use(user);
    await user.request.dispose();
  },

  app: async ({ browser, user, server }, use) => {
    const state = await user.request.storageState();
    const context = await browser.newContext({
      baseURL: server.url,
      storageState: state,
      timezoneId: 'Asia/Amman',
    });
    const page = await context.newPage();
    await use(page);
    await context.close();
  },
});

export { expect };
