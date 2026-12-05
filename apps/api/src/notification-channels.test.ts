import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { senders } from './services/notifications.js';
import { client, createTestEnv, type TestEnv } from './test/helpers.js';

// Notification channels get the same URL guard as outgoing webhooks (#112): no credentials in the
// URL, never link-local or cloud-metadata addresses, and delivery never follows redirects.
let env: TestEnv;
let c: ReturnType<typeof client>;
const API = '/api/v1';

async function send(method: string, url: string, body?: unknown, status = 201) {
  const r = await c.req(method, url, body);
  expect(r.statusCode, r.body).toBe(status);
  return r.statusCode === 204 ? null : r.json();
}

beforeAll(async () => {
  env = await createTestEnv();
  c = client(env.app);
  await send('POST', `${API}/auth/setup`, {
    email: 'channels@example.com',
    password: 'correct horse battery',
    displayName: 'C',
    baseCurrency: 'USD',
    timezone: 'UTC',
  });
});
afterAll(async () => env.close());

describe('notification channel URL guard', () => {
  it('rejects link-local, metadata and credential-bearing channel URLs', async () => {
    await send(
      'POST',
      `${API}/notification-channels`,
      { type: 'webhook', config: { url: 'http://169.254.169.254/latest/meta-data' } },
      422,
    );
    await send(
      'POST',
      `${API}/notification-channels`,
      { type: 'webhook', config: { url: 'http://user:pw@192.0.2.10/hook' } },
      422,
    );
    await send(
      'POST',
      `${API}/notification-channels`,
      { type: 'ntfy', config: { server: 'http://fe80::1', topic: 'alerts' } },
      422,
    );
  });

  it('accepts public and private-LAN URLs, rejects a patch to a blocked one', async () => {
    const ch = await send('POST', `${API}/notification-channels`, {
      type: 'webhook',
      config: { url: 'http://192.168.1.50:9000/hook' },
    });
    await send(
      'PATCH',
      `${API}/notification-channels/${ch.id}`,
      { config: { url: 'http://169.254.169.254/x' } },
      422,
    );
  });

  it('delivery never follows redirects', async () => {
    const seen: { url: string; redirect?: string | undefined }[] = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (url: unknown, init?: { redirect?: string }) => {
      seen.push({ url: String(url), redirect: init?.redirect });
      return new Response('ok', { status: 200 });
    }) as typeof fetch;
    try {
      await senders.webhook({ url: 'http://192.168.1.50/hook' }, { title: 't', body: 'b' });
      await senders.ntfy(
        { server: 'http://192.168.1.50:9000', topic: 'alerts' },
        { title: 't', body: 'b' },
      );
    } finally {
      globalThis.fetch = realFetch;
    }
    expect(seen).toHaveLength(2);
    for (const call of seen) expect(call.redirect).toBe('manual');
  });
});
