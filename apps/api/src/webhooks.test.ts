import { createHmac } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { client, createTestEnv, type TestEnv } from './test/helpers.js';
import { delivery, flushWebhooks, isAlwaysBlocked, sign } from './services/webhooks.js';

// #112: outgoing webhooks. Fake receivers only; the network seam is replaced, nothing leaves the process.
let env: TestEnv;
let c: ReturnType<typeof client>;
const API = '/api/v1';
const send = async (method: string, url: string, body?: unknown, status = 201) => {
  const r = await c.req(method, url, body);
  expect(r.statusCode, r.body).toBe(status);
  return r.statusCode === 204 ? null : r.json();
};
type Call = { url: string; headers: Record<string, string>; body: string };
let calls: Call[] = [];
let answer = 200;

beforeAll(async () => {
  env = await createTestEnv();
  c = client(env.app);
  await send('POST', `${API}/auth/setup`, {
    email: 'hooks@example.com',
    password: 'correct horse battery',
    displayName: 'H',
    baseCurrency: 'USD',
    timezone: 'UTC',
  });
  delivery.retryDelaysMs = [1, 1];
  delivery.send = async (url, headers, body) => {
    calls.push({ url, headers, body });
    return answer;
  };
});
beforeEach(() => {
  calls = [];
  answer = 200;
});
afterAll(async () => env.close());

describe('outgoing webhooks (#112)', () => {
  it('blocks link-local and metadata addresses', async () => {
    expect(isAlwaysBlocked('169.254.169.254')).toBe(true);
    expect(isAlwaysBlocked('fe80::1')).toBe(true);
    expect(isAlwaysBlocked('metadata.google.internal')).toBe(true);
    expect(isAlwaysBlocked('192.168.1.10')).toBe(false);
    await send(
      'POST',
      `${API}/webhooks`,
      { url: 'http://169.254.169.254/x', events: ['transaction.created'] },
      422,
    );
  });

  it('shows the secret once, signs payloads, logs deliveries and retries', async () => {
    const created = await send('POST', `${API}/webhooks`, {
      url: 'http://192.168.1.50:9000/hook',
      events: ['transaction.created'],
    });
    expect(created.secret).toMatch(/^whsec_/);
    expect(JSON.stringify(created.webhook)).not.toContain(created.secret);
    const list = await send('GET', `${API}/webhooks`, undefined, 200);
    expect(JSON.stringify(list)).not.toContain(created.secret);

    const acct = await send('POST', `${API}/accounts`, {
      name: 'Fake Bank',
      type: 'checking',
      currency: 'USD',
      openingBalance: '0',
      openingDate: '2026-01-01',
    });
    const tx = { accountId: acct.id, postedDate: '2026-02-01', amount: '-1250', kind: 'standard' };
    await send('POST', `${API}/transactions`, tx);
    await flushWebhooks();
    expect(calls).toHaveLength(1);
    const call = calls[0]!;
    const body = JSON.parse(call.body);
    expect(body).toMatchObject({
      version: 1,
      type: 'transaction.created',
      data: { amount: '-1250', currency: 'USD' },
    });
    const expected = createHmac('sha256', created.secret)
      .update(`${call.headers['x-ledger-timestamp']}.${call.body}`)
      .digest('hex');
    expect(call.headers['x-ledger-signature']).toBe(`sha256=${expected}`);
    expect(sign(created.secret, call.headers['x-ledger-timestamp']!, call.body)).toBe(
      `sha256=${expected}`,
    );

    // A failing receiver is retried (3 tries), logged as failed, and counted.
    answer = 500;
    await send('POST', `${API}/transactions`, tx);
    await flushWebhooks();
    expect(calls).toHaveLength(1 + 3);
    const log = await send(
      'GET',
      `${API}/webhooks/${created.webhook.id}/deliveries`,
      undefined,
      200,
    );
    expect(log.map((d: { status: string }) => d.status).sort()).toEqual(['failed', 'ok']);
    expect(log.find((d: { status: string }) => d.status === 'failed').attempts).toBe(3);

    // Unsubscribed events send nothing; a switched-off hook sends nothing.
    calls = [];
    answer = 200;
    await send('PATCH', `${API}/webhooks/${created.webhook.id}`, { enabled: false }, 200);
    await send('POST', `${API}/transactions`, tx);
    await flushWebhooks();
    expect(calls).toHaveLength(0);
  });

  it('switches a hook off after repeated failures and supports a test delivery', async () => {
    const created = await send('POST', `${API}/webhooks`, {
      url: 'http://10.0.0.5/h2',
      events: ['transaction.created'],
    });
    const t = await send('POST', `${API}/webhooks/${created.webhook.id}/test`, undefined, 200);
    expect(t.ok).toBe(true);
    const acct = (await send('GET', `${API}/accounts`, undefined, 200))[0];
    answer = 503;
    for (let i = 0; i < 5; i++) {
      await send('POST', `${API}/transactions`, {
        accountId: acct.id,
        postedDate: '2026-02-02',
        amount: '-100',
        kind: 'standard',
      });
      await flushWebhooks();
    }
    const list = await send('GET', `${API}/webhooks`, undefined, 200);
    const mine = list.webhooks.find((w: { id: string }) => w.id === created.webhook.id);
    expect(mine.enabled).toBe(false);
    expect(mine.disabledReason).toContain('failed deliveries');
  });
});
