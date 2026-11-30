import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { appCrypto, userCrypto } from './services/crypto.js';
import { client, createTestEnv, type TestEnv } from './test/helpers.js';

/**
 * #136: encryption at rest. Read the raw stored bytes of every user-secret column and prove the sentinel values
 * are not in them, then prove each user has their own key. Fake sentinels only.
 */
const API = '/api/v1';
const S = {
  hook: 'SENTINEL-HOOK-URL-private',
  secret: 'SENTINEL-CHANNEL-SECRET',
  map: 'SENTINEL-MAPPING-COLUMN',
};
let env: TestEnv;
let c: ReturnType<typeof client>;
let hookSecret = '';
let userId = '';

const send = async (method: string, url: string, body?: unknown, status = 201) => {
  const r = await c.req(method, url, body);
  expect(r.statusCode, r.body).toBe(status);
  return r.json();
};

beforeAll(async () => {
  env = await createTestEnv();
  c = client(env.app);
  await send('POST', `${API}/auth/setup`, {
    email: 'enc@example.test',
    password: 'correct horse battery',
    displayName: 'Enc',
    baseCurrency: 'USD',
    timezone: 'UTC',
  });
  userId = ((await send('GET', `${API}/me`, undefined, 200)) as { id: string }).id;
  hookSecret = (
    (await send('POST', `${API}/webhooks`, {
      url: 'http://10.0.0.9/hook',
      events: ['transaction.created'],
    })) as { secret: string }
  ).secret;
  await send('POST', `${API}/notification-channels`, {
    type: 'webhook',
    config: { url: `https://hooks.example.test/${S.hook}`, secret: S.secret },
  });
  await send('POST', `${API}/import-profiles`, {
    name: 'Enc profile',
    format: 'csv',
    mapping: { descriptionColumn: S.map },
  });
}, 120_000);
afterAll(() => env.close());

describe('encryption at rest', () => {
  it('sensitive columns hold ciphertext, never the plaintext', async () => {
    const q = (sql: string) =>
      env.database.pool.query(sql).then((r) => r.rows.map((x) => JSON.stringify(x)).join('\n'));
    const raw = [
      await q('SELECT secret::text AS v FROM webhooks'),
      await q('SELECT config::text AS v FROM notification_channels'),
      await q('SELECT mapping::text AS v FROM import_profiles'),
    ].join('\n');
    expect(raw).toContain('enc'); // stored in the envelope form
    for (const plain of [hookSecret, S.hook, S.secret, S.map])
      expect(raw, `plaintext "${plain.slice(0, 12)}..." found at rest`).not.toContain(plain);
  });

  it('each user has their own key', () => {
    const a = userCrypto(userId).encrypt('same value');
    const b = userCrypto('019f0000-0000-7000-8000-0000000000b2').encrypt('same value');
    expect(a.enc).not.toBe(b.enc);
    expect(userCrypto(userId).decrypt(a)).toBe('same value');
    expect(() => userCrypto('019f0000-0000-7000-8000-0000000000b2').decrypt(a)).toThrow();
    expect(() => appCrypto().decrypt(a)).toThrow();
  });
});
