import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDays, todayIn } from '@ledger/core';
import { runReminders, senders, type Message } from './services/notifications.js';
import { totpCode } from './services/totp.js';
import { client, createTestEnv, type TestEnv } from './test/helpers.js';

let env: TestEnv;
let c: ReturnType<typeof client>;
const API = '/api/v1';
const PASSWORD = 'correct horse battery';

async function send(method: string, url: string, body?: unknown, status = method === 'POST' ? 201 : 200) {
  const r = await c.req(method, url, body);
  expect(r.statusCode, r.body).toBe(status);
  return r.statusCode === 204 ? null : r.json();
}
const stepNow = () => Math.floor(Date.now() / 30000);

beforeAll(async () => {
  env = await createTestEnv();
  c = client(env.app);
  await send('POST', `${API}/auth/setup`, { email: 'm7@example.com', password: PASSWORD, displayName: 'M', baseCurrency: 'USD', timezone: 'Asia/Amman' });
});
afterAll(async () => env.close());

describe('encryption at rest', () => {
  it('stores import profile mappings and channel settings only as ciphertext', async () => {
    const p = await send('POST', `${API}/import-profiles`, { name: 'Bank', mapping: { dateColumn: 'SecretColumnName' } });
    expect(p.mapping.dateColumn).toBe('SecretColumnName');
    const ch = await send('POST', `${API}/notification-channels`, { type: 'webhook', config: { url: 'https://hooks.example.test/abc-very-private', secret: 'topsecret' } });
    expect(ch).toMatchObject({ type: 'webhook', hasSecret: true });
    expect(JSON.stringify(ch)).not.toContain('topsecret');
    const raw = await env.database.pool.query('SELECT mapping::text AS m FROM import_profiles UNION ALL SELECT config::text FROM notification_channels');
    for (const row of raw.rows) {
      expect(row.m).not.toContain('SecretColumnName');
      expect(row.m).not.toContain('hooks.example.test');
      expect(row.m).not.toContain('topsecret');
    }
    // and it still reads back through the app
    const list = (await c.req('GET', `${API}/import-profiles`, undefined, { csrf: false })).json();
    expect(list[0].mapping.dateColumn).toBe('SecretColumnName');
  });
});

describe('two-factor sign-in', () => {
  let secret: string;
  let recovery: string[];
  it('enables with a valid code and returns recovery codes', async () => {
    const s = await send('POST', `${API}/auth/totp/setup`, {}, 200);
    secret = s.secret;
    expect(s.otpauthUrl).toContain('otpauth://totp/');
    expect((await c.req('POST', `${API}/auth/totp/enable`, { code: '000000' })).statusCode).toBe(422);
    recovery = (await send('POST', `${API}/auth/totp/enable`, { code: totpCode(secret, stepNow()) }, 200)).recoveryCodes;
    expect(recovery.length).toBeGreaterThanOrEqual(8);
    expect((await c.req('GET', `${API}/me`, undefined, { csrf: false })).json().totpEnabled).toBe(true);
  });
  it('requires a code at login, refuses a replayed code, and accepts each recovery code once', async () => {
    await send('POST', `${API}/auth/logout`, undefined, 204);
    const login = (code?: string) => c.req('POST', `${API}/auth/login`, { email: 'm7@example.com', password: PASSWORD, ...(code ? { totpCode: code } : {}) });
    expect((await login()).statusCode).toBe(401);
    expect((await login('123456')).statusCode).toBe(401);
    const good = totpCode(secret, stepNow() + 1);
    expect((await login(good)).statusCode, 'first use').toBe(200);
    await send('POST', `${API}/auth/logout`, undefined, 204);
    expect((await login(good)).statusCode, 'replay').toBe(401);
    expect((await login(recovery[0]!)).statusCode, 'recovery').toBe(200);
    await send('POST', `${API}/auth/logout`, undefined, 204);
    expect((await login(recovery[0]!)).statusCode, 'recovery reuse').toBe(401);
  });
  it('disables with the password and a recovery code', async () => {
    await c.req('POST', `${API}/auth/login`, { email: 'm7@example.com', password: PASSWORD, totpCode: recovery[1]! });
    expect((await c.req('POST', `${API}/auth/totp/disable`, { password: 'wrong password!', code: recovery[2]! })).statusCode).toBe(401);
    await send('POST', `${API}/auth/totp/disable`, { password: PASSWORD, code: recovery[2]! }, 204);
    expect((await c.req('GET', `${API}/me`, undefined, { csrf: false })).json().totpEnabled).toBe(false);
  });
});

describe('attachments', () => {
  const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('rest-of-image')]);
  let txId: string;
  const multipart = (filename: string, mime: string, data: Buffer) => {
    const b = '----ledgertest';
    const payload = Buffer.concat([Buffer.from(`--${b}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: ${mime}\r\n\r\n`), data, Buffer.from(`\r\n--${b}--\r\n`)]);
    return { payload, contentType: `multipart/form-data; boundary=${b}` };
  };
  const upload = async (filename: string, mime: string, data: Buffer) => {
    const { payload, contentType } = multipart(filename, mime, data);
    return env.app.inject({ method: 'POST', url: `${API}/transactions/${txId}/attachments`, payload, headers: { 'content-type': contentType, cookie: [...c.cookies].map(([k, v]) => `${k}=${v}`).join('; '), 'x-csrf-token': await c.csrf() } });
  };
  beforeAll(async () => {
    const acc = await send('POST', `${API}/accounts`, { name: 'A', type: 'checking', currency: 'USD', openingBalance: '0', openingDate: '2026-01-01' });
    txId = (await send('POST', `${API}/transactions`, { accountId: acc.id, amount: '-100', postedDate: '2026-02-01' })).id;
  });
  it('round-trips a file with safe download headers', async () => {
    const up = await upload('../../evil name.png', 'image/png', PNG);
    expect(up.statusCode, up.body).toBe(201);
    const a = up.json();
    expect(a.filename).not.toContain('/');
    const dl = await c.req('GET', `${API}/attachments/${a.id}`, undefined, { csrf: false });
    expect(dl.statusCode).toBe(200);
    expect(Buffer.from(dl.rawPayload).equals(PNG)).toBe(true);
    expect(dl.headers['content-disposition']).toMatch(/^attachment;/);
    expect(dl.headers['x-content-type-options']).toBe('nosniff');
    expect((await c.req('GET', `${API}/transactions/${txId}/attachments`, undefined, { csrf: false })).json()).toHaveLength(1);
    await send('DELETE', `${API}/attachments/${a.id}`, undefined, 204);
    expect((await c.req('GET', `${API}/attachments/${a.id}`, undefined, { csrf: false })).statusCode).toBe(404);
  });
  it('refuses disallowed types and content that does not match its type', async () => {
    expect((await upload('a.html', 'text/html', Buffer.from('<script>'))).statusCode).toBe(415);
    expect((await upload('a.png', 'image/png', Buffer.from('MZ not a png'))).statusCode).toBe(422);
  });
});

describe('reminders', () => {
  it('fires at remind_days_before and on the due date, once each, and retries after a failed delivery', async () => {
    const acc = await send('POST', `${API}/accounts`, { name: 'R', type: 'checking', currency: 'USD', openingBalance: '0', openingDate: '2026-01-01' });
    const today = todayIn('Asia/Amman');
    const due = addDays(today, 3);
    await send('POST', `${API}/scheduled-payments`, { name: 'Rent', direction: 'expense', amount: '50000', currency: 'USD', frequency: 'once', startDate: due, accountId: acc.id, remindDaysBefore: 3 });
    const got: Message[] = [];
    let fail = true;
    const old = senders.webhook;
    senders.webhook = async (_c, m) => { if (fail) throw new Error('down'); got.push(m); };
    try {
      expect((await runReminders(env.database.db)).sent, 'delivery failed, nothing logged').toBe(0);
      fail = false;
      expect((await runReminders(env.database.db)).sent).toBe(1);
      expect(got[0]!.title).toContain('Upcoming');
      expect((await runReminders(env.database.db)).sent, 'no repeat').toBe(0);
      const onDue = new Date(Date.now() + 3 * 86_400_000);
      expect((await runReminders(env.database.db, onDue)).sent).toBe(1);
      expect(got[1]!.title).toContain('Due today');
      expect((await runReminders(env.database.db, onDue)).sent).toBe(0);
    } finally { senders.webhook = old; }
  });
});
