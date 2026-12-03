import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDays } from '@cash-habibi/core';
import { clock, freezeClock, resetClock, todayIn } from './clock.js';
import { providers } from './services/prices.js';
import { runReminders, senders, type Message } from './services/notifications.js';
import { totpCode } from './services/totp.js';
import { client, createTestEnv, type TestEnv } from './test/helpers.js';

let env: TestEnv;
let c: ReturnType<typeof client>;
const API = '/api/v1';
const PASSWORD = 'correct horse battery';

async function send(
  method: string,
  url: string,
  body?: unknown,
  status = method === 'POST' ? 201 : 200,
) {
  const r = await c.req(method, url, body);
  expect(r.statusCode, r.body).toBe(status);
  return r.statusCode === 204 ? null : r.json();
}
const stepNow = () => Math.floor(Date.now() / 30000);

beforeAll(async () => {
  env = await createTestEnv();
  c = client(env.app);
  await send('POST', `${API}/auth/setup`, {
    email: 'm7@example.com',
    password: PASSWORD,
    displayName: 'M',
    baseCurrency: 'USD',
    timezone: 'Asia/Amman',
  });
});
afterAll(async () => env.close());

describe('encryption at rest', () => {
  it('stores import profile mappings and channel settings only as ciphertext', async () => {
    const p = await send('POST', `${API}/import-profiles`, {
      name: 'Bank',
      mapping: { dateColumn: 'SecretColumnName' },
    });
    expect(p.mapping.dateColumn).toBe('SecretColumnName');
    const ch = await send('POST', `${API}/notification-channels`, {
      type: 'webhook',
      config: { url: 'https://hooks.example.test/abc-very-private', secret: 'topsecret' },
    });
    expect(ch).toMatchObject({ type: 'webhook', hasSecret: true });
    expect(JSON.stringify(ch)).not.toContain('topsecret');
    const raw = await env.database.pool.query(
      'SELECT mapping::text AS m FROM import_profiles UNION ALL SELECT config::text FROM notification_channels',
    );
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
    expect((await c.req('POST', `${API}/auth/totp/enable`, { code: '000000' })).statusCode).toBe(
      422,
    );
    recovery = (
      await send('POST', `${API}/auth/totp/enable`, { code: totpCode(secret, stepNow()) }, 200)
    ).recoveryCodes;
    expect(recovery.length).toBeGreaterThanOrEqual(8);
    expect((await c.req('GET', `${API}/me`, undefined, { csrf: false })).json().totpEnabled).toBe(
      true,
    );
  });
  it('requires a code at login, refuses a replayed code, and accepts each recovery code once', async () => {
    await send('POST', `${API}/auth/logout`, undefined, 204);
    const login = (code?: string) =>
      c.req('POST', `${API}/auth/login`, {
        email: 'm7@example.com',
        password: PASSWORD,
        ...(code ? { totpCode: code } : {}),
      });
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
    await c.req('POST', `${API}/auth/login`, {
      email: 'm7@example.com',
      password: PASSWORD,
      totpCode: recovery[1]!,
    });
    expect(
      (
        await c.req('POST', `${API}/auth/totp/disable`, {
          password: 'wrong password!',
          code: recovery[2]!,
        })
      ).statusCode,
    ).toBe(401);
    await send('POST', `${API}/auth/totp/disable`, { password: PASSWORD, code: recovery[2]! }, 204);
    expect((await c.req('GET', `${API}/me`, undefined, { csrf: false })).json().totpEnabled).toBe(
      false,
    );
  });
});

describe('attachments', () => {
  const PNG = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    Buffer.from('rest-of-image'),
  ]);
  let txId: string;
  const multipart = (filename: string, mime: string, data: Buffer) => {
    const b = '----ledgertest';
    const payload = Buffer.concat([
      Buffer.from(
        `--${b}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: ${mime}\r\n\r\n`,
      ),
      data,
      Buffer.from(`\r\n--${b}--\r\n`),
    ]);
    return { payload, contentType: `multipart/form-data; boundary=${b}` };
  };
  const upload = async (filename: string, mime: string, data: Buffer) => {
    const { payload, contentType } = multipart(filename, mime, data);
    return env.app.inject({
      method: 'POST',
      url: `${API}/transactions/${txId}/attachments`,
      payload,
      headers: {
        'content-type': contentType,
        cookie: [...c.cookies].map(([k, v]) => `${k}=${v}`).join('; '),
        'x-csrf-token': await c.csrf(),
      },
    });
  };
  beforeAll(async () => {
    const acc = await send('POST', `${API}/accounts`, {
      name: 'A',
      type: 'checking',
      currency: 'USD',
      openingBalance: '0',
      openingDate: '2026-01-01',
    });
    txId = (
      await send('POST', `${API}/transactions`, {
        accountId: acc.id,
        amount: '-100',
        postedDate: '2026-02-01',
      })
    ).id;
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
    expect(
      (
        await c.req('GET', `${API}/transactions/${txId}/attachments`, undefined, { csrf: false })
      ).json(),
    ).toHaveLength(1);
    // #136: an unknown transaction id is a 404, not an empty list.
    expect(
      (
        await c.req(
          'GET',
          `${API}/transactions/019f0000-0000-7000-8000-00000000dead/attachments`,
          undefined,
          {
            csrf: false,
          },
        )
      ).statusCode,
    ).toBe(404);
    await send('DELETE', `${API}/attachments/${a.id}`, undefined, 204);
    expect(
      (await c.req('GET', `${API}/attachments/${a.id}`, undefined, { csrf: false })).statusCode,
    ).toBe(404);
  });
  it('refuses disallowed types and content that does not match its type', async () => {
    expect((await upload('a.html', 'text/html', Buffer.from('<script>'))).statusCode).toBe(415);
    expect((await upload('a.png', 'image/png', Buffer.from('MZ not a png'))).statusCode).toBe(422);
  });
});

describe('reminders', () => {
  it('fires at remind_days_before and on the due date, once each, and retries after a failed delivery', async () => {
    const acc = await send('POST', `${API}/accounts`, {
      name: 'R',
      type: 'checking',
      currency: 'USD',
      openingBalance: '0',
      openingDate: '2026-01-01',
    });
    // #136: a frozen clock, so the test cannot straddle midnight.
    freezeClock('2026-03-10T09:00:00Z');
    const today = todayIn('Asia/Amman');
    const due = addDays(today, 3);
    await send('POST', `${API}/scheduled-payments`, {
      name: 'Rent',
      direction: 'expense',
      amount: '50000',
      currency: 'USD',
      frequency: 'once',
      startDate: due,
      accountId: acc.id,
      remindDaysBefore: 3,
    });
    const got: Message[] = [];
    let fail = true;
    const old = senders.webhook;
    senders.webhook = async (_c, m) => {
      if (fail) throw new Error('down');
      got.push(m);
    };
    try {
      expect((await runReminders(env.database.db)).sent, 'delivery failed, nothing logged').toBe(0);
      fail = false;
      expect((await runReminders(env.database.db)).sent).toBe(1);
      expect(got[0]!.title).toContain('Upcoming');
      expect((await runReminders(env.database.db)).sent, 'no repeat').toBe(0);
      const onDue = new Date(clock.ms() + 3 * 86_400_000);
      expect((await runReminders(env.database.db, onDue)).sent).toBe(1);
      expect(got[1]!.title).toContain('Due today');
      expect((await runReminders(env.database.db, onDue)).sent).toBe(0);
    } finally {
      senders.webhook = old;
      resetClock();
    }
  });
  it('keeps amounts out of reminder text when the user turns them off (#390)', async () => {
    const acc = await send('POST', `${API}/accounts`, {
      name: 'R2',
      type: 'checking',
      currency: 'USD',
      openingBalance: '0',
      openingDate: '2026-01-01',
    });
    freezeClock('2026-03-10T09:00:00Z');
    const due = todayIn('Asia/Amman');
    await send('POST', `${API}/scheduled-payments`, {
      name: 'PrivacyRent',
      direction: 'expense',
      amount: '424242',
      currency: 'USD',
      frequency: 'once',
      startDate: due,
      accountId: acc.id,
      remindDaysBefore: 0,
    });
    const got: Message[] = [];
    const old = senders.webhook;
    senders.webhook = async (_c, m) => {
      got.push(m);
    };
    try {
      await send('PATCH', `${API}/me`, { notificationAmounts: false });
      expect((await runReminders(env.database.db)).sent).toBe(1);
      expect(got[0]!.body).not.toContain('424242');
      expect(got[0]!.body).toContain('PrivacyRent');
    } finally {
      senders.webhook = old;
      await send('PATCH', `${API}/me`, { notificationAmounts: true });
      resetClock();
    }
  });
});

describe('providers and FX refresh', () => {
  const realFetch = providers.fetch;
  afterAll(() => {
    providers.fetch = realFetch;
  });
  const reply = (body: unknown, status = 200) =>
    Promise.resolve(new Response(JSON.stringify(body), { status }));
  it('falls back from Frankfurter to open.er-api, leaves pegs and manual rates alone, and reports what no provider covers', async () => {
    await send('POST', `${API}/accounts`, {
      name: 'Euro',
      type: 'savings',
      currency: 'EUR',
      openingBalance: '0',
      openingDate: '2026-01-01',
    });
    await send('POST', `${API}/accounts`, {
      name: 'Yen',
      type: 'savings',
      currency: 'JPY',
      openingBalance: '0',
      openingDate: '2026-01-01',
    });
    await send('POST', `${API}/accounts`, {
      name: 'Dinar',
      type: 'savings',
      currency: 'JOD',
      openingBalance: '0',
      openingDate: '2026-01-01',
    });
    const urls: string[] = [];
    providers.fetch = (async (u: string) => {
      urls.push(String(u));
      if (String(u).includes('frankfurter')) return reply({ rates: { EUR: 0.92 } });
      return reply({ result: 'success', rates: { JPY: 150 } });
    }) as typeof fetch;
    const r = await send('POST', `${API}/fx/refresh`, {}, 200);
    expect(r.updated).toMatchObject({ EUR: '0.9200000000', JPY: '150.0000000000' });
    expect(r.missing).toEqual([]);
    expect(urls.some((u) => u.includes('JOD'))).toBe(false);
    const src = await env.database.pool.query(
      "SELECT currency, source FROM fx_rates WHERE currency IN ('EUR','JPY') ORDER BY currency",
    );
    expect(src.rows).toEqual([
      { currency: 'EUR', source: 'frankfurter' },
      { currency: 'JPY', source: 'erapi' },
    ]);
    // a manual rate for today survives a refresh
    await send('PUT', `${API}/fx/rates`, { currency: 'EUR', date: r.date, perUsd: '0.5' }, 200);
    await send('POST', `${API}/fx/refresh`, {}, 200);
    expect(
      (
        await env.database.pool.query(
          "SELECT per_usd::text AS p, source FROM fx_rates WHERE currency='EUR' AND rate_date=$1",
          [r.date],
        )
      ).rows[0],
    ).toEqual({ p: '0.5000000000', source: 'manual' });
  });
  it('honours the settings toggles, and reports a currency nobody covers instead of guessing', async () => {
    expect(
      await send(
        'PATCH',
        `${API}/settings/providers`,
        { fxFrankfurter: false, fxErapi: false },
        200,
      ),
    ).toMatchObject({ fxFrankfurter: false, fxErapi: false, priceYahoo: true });
    let called = 0;
    providers.fetch = (async () => {
      called++;
      return reply({}, 500);
    }) as typeof fetch;
    await send('POST', `${API}/accounts`, {
      name: 'Franc',
      type: 'savings',
      currency: 'CHF',
      openingBalance: '0',
      openingDate: '2026-01-01',
    });
    const r = await send('POST', `${API}/fx/refresh`, {}, 200);
    expect(called).toBe(0);
    expect(r.missing).toContain('CHF');
    expect(
      (await c.req('GET', `${API}/settings/providers`, undefined, { csrf: false })).json(),
    ).toMatchObject({ fxFrankfurter: false });
  });
  it('answers 503 on a manual refresh when every provider is unreachable', async () => {
    await send('PATCH', `${API}/settings/providers`, { fxFrankfurter: true, fxErapi: true });
    providers.fetch = (async () => reply({}, 500)) as typeof fetch;
    const r = await c.req('POST', `${API}/fx/refresh`, {});
    expect(r.statusCode, r.body).toBe(503);
    expect(r.json().detail).toContain('CHF');
  });
  it("backfills history from a currency's oldest activity so past-date conversions work", async () => {
    await send('PATCH', `${API}/settings/providers`, { fxFrankfurter: true, fxErapi: true });
    const acc = await send('POST', `${API}/accounts`, {
      name: 'Krona',
      type: 'savings',
      currency: 'SEK',
      openingBalance: '0',
      openingDate: '2026-01-05',
    });
    const me = (await c.req('GET', `${API}/me`, undefined, { csrf: false })).json() as {
      id: string;
    };
    await env.database.pool.query(
      "INSERT INTO transactions (id, user_id, account_id, currency, amount, posted_date, kind) VALUES (gen_random_uuid(), $1, $2, 'SEK', -5000, '2026-01-06', 'standard')",
      [me.id, acc.id],
    );
    providers.fetch = (async (u: string) => {
      const url = String(u);
      if (url.includes('/v1/2026-01-05..'))
        return reply({ rates: { '2026-01-05': { SEK: 10.1 }, '2026-01-06': { SEK: 10.2 } } });
      if (url.includes('/latest')) return reply({ rates: { SEK: 10.5 } });
      return reply({}, 500);
    }) as typeof fetch;
    const r = await send('POST', `${API}/fx/refresh`, {}, 200);
    expect(r.updated.SEK).toBe('10.5000000000');
    expect(r.backfilled.SEK).toBe(2);
    // a conversion at the old date now resolves instead of reporting a missing rate
    const q = await c.req('GET', `${API}/fx/rate?from=SEK&to=USD&date=2026-01-06`, undefined, {
      csrf: false,
    });
    expect(q.statusCode, q.body).toBe(200);
    // history now reaches back far enough: a later refresh makes no SEK range call
    let rangeCalls = 0;
    const prev = providers.fetch;
    providers.fetch = (async (u: string) => {
      if (/\d{4}-\d{2}-\d{2}\.\./.test(String(u)) && String(u).includes('to=SEK')) rangeCalls++;
      return prev(u);
    }) as typeof fetch;
    await send('POST', `${API}/fx/refresh`, {}, 200);
    expect(rangeCalls).toBe(0);
  });
});
