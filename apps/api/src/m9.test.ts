import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { todayIn } from '@cash-habibi/core';
import { loadConfig } from './config.js';
import { runFxRefreshJob, runPriceRefreshJob } from './services/jobs.js';
import { providers } from './services/prices.js';
import { s3Storage, type S3Like } from './services/storage.js';
import { addAttachment, deleteAttachment, readAttachment } from './services/attachments.js';
import { client, createTestEnv, type TestEnv } from './test/helpers.js';

let env: TestEnv;
let c: ReturnType<typeof client>;
const API = '/api/v1';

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

beforeAll(async () => {
  env = await createTestEnv();
  c = client(env.app);
  await send('POST', `${API}/auth/setup`, {
    email: 'm9@example.com',
    password: 'correct horse battery',
    displayName: 'M',
    baseCurrency: 'USD',
    timezone: 'Asia/Amman',
  });
});
afterAll(async () => env.close());

const realFetch = providers.fetch;
afterAll(() => {
  providers.fetch = realFetch;
});

/** Stub fetch: frankfurter answers EUR, Yahoo answers one close for today. */
function stubNetwork() {
  const calls: string[] = [];
  providers.fetch = (async (u: string) => {
    calls.push(u);
    const today = todayIn('Asia/Amman');
    if (u.includes('frankfurter'))
      return new Response(JSON.stringify({ rates: { EUR: 0.9 } }), { status: 200 });
    if (u.includes('yahoo'))
      return new Response(
        JSON.stringify({
          chart: {
            result: [
              {
                timestamp: [Math.floor(Date.parse(today + 'T12:00:00Z') / 1000)],
                indicators: { quote: [{ close: [123.45] }] },
              },
            ],
          },
        }),
        { status: 200 },
      );
    return new Response('{}', { status: 500 });
  }) as typeof fetch;
  return calls;
}

describe('scheduled FX refresh job', () => {
  it('refreshes once per interval, skips until the interval elapses, and never overwrites manual rates', async () => {
    await send('POST', `${API}/accounts`, {
      name: 'Euro account',
      type: 'checking',
      currency: 'EUR',
      openingBalance: '0',
      openingDate: '2026-01-01',
    });
    const calls = stubNetwork();
    const me = (await c.req('GET', `${API}/me`, undefined, { csrf: false })).json() as {
      id: string;
    };
    const today = todayIn('Asia/Amman');
    // a manual ILS row proves provider writes never clobber manual ones; EUR comes from the stub
    await send('PUT', `${API}/fx/rates`, { currency: 'EUR', date: today, perUsd: '0.91' });
    const first = await runFxRefreshJob(
      env.database.db,
      env.config,
      new Date(`${today}T10:00:00Z`),
    );
    expect(first.failed).toEqual([]);
    expect(first.refreshed).toEqual([me.id]);
    const rows = (
      await env.database.pool.query(
        'SELECT source FROM fx_rates WHERE currency = $1 AND rate_date = $2',
        ['EUR', today],
      )
    ).rows;
    expect(rows[0]!.source).toBe('manual'); // frankfurter's 0.9 must not replace the manual 0.91
    // latest + one history-range fetch (the Euro account's opening date predates any stored rate)
    expect(calls.filter((u) => u.includes('frankfurter')).length).toBe(2);
    // second run inside the interval: skipped, no network
    const second = await runFxRefreshJob(
      env.database.db,
      env.config,
      new Date(`${today}T11:00:00Z`),
    );
    expect(second.skipped).toEqual([me.id]);
    expect(calls.filter((u) => u.includes('frankfurter')).length).toBe(2);
    // interval elapsed: runs again
    const later = await runFxRefreshJob(
      env.database.db,
      env.config,
      new Date(Date.parse(`${today}T10:00:00Z`) + 25 * 3600 * 1000),
    );
    expect(later.refreshed).toEqual([me.id]);
    expect(calls.filter((u) => u.includes('frankfurter')).length).toBe(4);
  });

  it('honours a provider the user turned off', async () => {
    await send('PATCH', `${API}/settings/providers`, { fxFrankfurter: false, fxErapi: false });
    const calls = stubNetwork();
    const me = (await c.req('GET', `${API}/me`, undefined, { csrf: false })).json() as {
      id: string;
    };
    await env.database.pool.query('DELETE FROM job_state WHERE name = $1', ['fx_refresh']);
    const run = await runFxRefreshJob(
      env.database.db,
      { ...env.config, FX_REFRESH_INTERVAL_HOURS: 0 },
      new Date(),
    );
    expect(run.refreshed).toEqual([me.id]);
    expect(calls.length).toBe(0); // every provider off: no outbound call at all
    await send('PATCH', `${API}/settings/providers`, { fxFrankfurter: true, fxErapi: true });
  });

  it('records a failure instead of marking the run when every provider is down, and recovers on the next tick', async () => {
    await send('POST', `${API}/accounts`, {
      name: 'Pound account',
      type: 'savings',
      currency: 'GBP',
      openingBalance: '0',
      openingDate: '2026-01-01',
    });
    const me = (await c.req('GET', `${API}/me`, undefined, { csrf: false })).json() as {
      id: string;
    };
    await env.database.pool.query('DELETE FROM job_state WHERE name = $1', ['fx_refresh']);
    // full outage: both providers 500 -> failed, never marked, so the interval does not lock the user out
    providers.fetch = (async () => new Response('{}', { status: 500 })) as typeof fetch;
    const down = await runFxRefreshJob(
      env.database.db,
      { ...env.config, FX_REFRESH_INTERVAL_HOURS: 24 },
      new Date(),
    );
    expect(down.refreshed).toEqual([]);
    expect(down.failed).toHaveLength(1);
    expect(down.failed[0]!.error).toContain('providers unreachable');
    // providers recover: the very next tick refreshes, even though the 24h interval has not elapsed
    providers.fetch = (async (u: string) => {
      if (String(u).includes('frankfurter'))
        return new Response(JSON.stringify({ rates: { GBP: 0.79 } }), { status: 200 });
      return new Response('{}', { status: 500 });
    }) as typeof fetch;
    const back = await runFxRefreshJob(
      env.database.db,
      { ...env.config, FX_REFRESH_INTERVAL_HOURS: 24 },
      new Date(),
    );
    expect(back.failed).toEqual([]);
    expect(back.refreshed).toEqual([me.id]);
    const rows = (
      await env.database.pool.query(
        "SELECT source FROM fx_rates WHERE currency = 'GBP' AND rate_date = $1",
        [todayIn('Asia/Amman')],
      )
    ).rows;
    expect(rows[0]!.source).toBe('frankfurter');
  });
});

describe('scheduled price refresh job', () => {
  it('refreshes provider-backed instruments once per interval and skips manual ones', async () => {
    const inst = await send('POST', `${API}/instruments`, {
      symbol: 'AAA',
      name: 'AAA Corp',
      type: 'stock',
      currency: 'USD',
      priceSource: 'yahoo',
    });
    await send('POST', `${API}/instruments`, {
      symbol: 'MAN',
      name: 'Manual Co',
      type: 'stock',
      currency: 'USD',
      priceSource: 'manual',
    });
    const calls = stubNetwork();
    const me = (await c.req('GET', `${API}/me`, undefined, { csrf: false })).json() as {
      id: string;
    };
    const today = todayIn('Asia/Amman');
    const first = await runPriceRefreshJob(
      env.database.db,
      env.config,
      new Date(`${today}T10:00:00Z`),
    );
    expect(first.failed).toEqual([]);
    expect(first.refreshed).toEqual([me.id]);
    const rows = (
      await env.database.pool.query(
        'SELECT close, source FROM prices WHERE instrument_id = $1 AND price_date = $2',
        [inst.id, today],
      )
    ).rows;
    expect(rows.length).toBe(1);
    expect(rows[0]!.source).toBe('yahoo');
    const again = await runPriceRefreshJob(
      env.database.db,
      env.config,
      new Date(`${today}T11:00:00Z`),
    );
    expect(again.skipped).toEqual([me.id]);
    expect(calls.filter((u) => u.includes('yahoo')).length).toBe(1);
    const manual = (
      await env.database.pool.query(
        'SELECT count(*)::int AS n FROM prices WHERE instrument_id IN (SELECT id FROM instruments WHERE symbol = $1)',
        ['MAN'],
      )
    ).rows[0]!.n;
    expect(manual).toBe(0);
  });
});

describe('s3 storage driver', () => {
  /** In-memory stand-in for an S3-compatible service, driven through the real SDK commands. */
  function fakeS3() {
    const objects = new Map<string, Buffer>();
    const client: S3Like = {
      send: (async (cmd: {
        constructor: { name: string };
        input: { Key?: string; Body?: Buffer };
      }) => {
        const key = cmd.input.Key!;
        if (cmd.constructor.name === 'PutObjectCommand') {
          objects.set(key, cmd.input.Body!);
          return {};
        }
        if (cmd.constructor.name === 'GetObjectCommand') {
          const data = objects.get(key);
          if (!data) throw Object.assign(new Error('NoSuchKey'), { name: 'NoSuchKey' });
          return { Body: { transformToByteArray: async () => data } };
        }
        if (cmd.constructor.name === 'DeleteObjectCommand') {
          objects.delete(key);
          return {};
        }
        throw new Error(`unexpected command ${cmd.constructor.name}`);
      }) as S3Like['send'],
    };
    return { client, objects };
  }

  it('round-trips an attachment through put/get/remove', async () => {
    const { client: s3, objects } = fakeS3();
    const storage = s3Storage(s3, 'ledger-attachments');
    const acc = (await c.req('GET', `${API}/accounts`, undefined, { csrf: false })).json()[0] as {
      id: string;
    };
    const tx = await send('POST', `${API}/transactions`, {
      accountId: acc.id,
      amount: '-1000',
      postedDate: todayIn('Asia/Amman'),
      description: 'receipt',
    });
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
    const me = (await c.req('GET', `${API}/me`, undefined, { csrf: false })).json() as {
      id: string;
    };
    const row = await addAttachment(
      env.database.db,
      storage,
      me.id,
      tx.id,
      { filename: 'receipt.png', mime: 'image/png', data: png },
      10 * 1024 * 1024,
    );
    expect([...objects.keys()].length).toBe(1);
    const got = await readAttachment(env.database.db, storage, me.id, row.id);
    expect(got.data.equals(png)).toBe(true);
    await deleteAttachment(env.database.db, storage, me.id, row.id);
    expect([...objects.keys()].length).toBe(0);
  });

  it('config requires endpoint, bucket and keys when STORAGE_DRIVER=s3', () => {
    const base = {
      DATABASE_URL: 'postgres://x',
      ENCRYPTION_KEY: Buffer.alloc(32, 1).toString('base64'),
      SESSION_COOKIE_SECURE: 'false',
    };
    expect(() => loadConfig({ ...base, STORAGE_DRIVER: 's3' })).toThrow(/S3_ENDPOINT/);
    const cfg = loadConfig({
      ...base,
      STORAGE_DRIVER: 's3',
      S3_ENDPOINT: 'http://127.0.0.1:3900',
      S3_BUCKET: 'b',
      S3_ACCESS_KEY_ID: 'k',
      S3_SECRET_ACCESS_KEY: 's',
    });
    expect(cfg.STORAGE_DRIVER).toBe('s3');
    expect(cfg.S3_REGION).toBe('garage');
    expect(loadConfig(base).STORAGE_DRIVER).toBe('local');
  });
});
