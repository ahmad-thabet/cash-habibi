import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { client, createTestEnv, type Client, type TestEnv } from './test/helpers.js';

// #119: receipt scanning against a fake OCR sidecar. Synthetic text only.
const API = '/api/v1';
const pw = 'correct horse battery';
let ocr: Server;
let reply: { code: number; body: string } = { code: 200, body: '{}' };
let on: TestEnv;
let off: TestEnv;
let a: Client;
let b: Client;

async function setup(env: TestEnv) {
  const c = client(env.app);
  const r = await c.req('POST', `${API}/auth/setup`, {
    email: 'a@example.test',
    password: pw,
    baseCurrency: 'USD',
    timezone: 'UTC',
  });
  expect(r.statusCode).toBe(201);
  return c;
}
async function scan(c: Client, env: TestEnv, mime = 'image/png', size = 10) {
  const boundary = '----t' + Math.random().toString(16).slice(2);
  const head = `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="r.bin"\r\nContent-Type: ${mime}\r\n\r\n`;
  const payload = Buffer.concat([
    Buffer.from(head),
    Buffer.alloc(size, 1),
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  return env.app.inject({
    method: 'POST',
    url: `${API}/receipts/scan`,
    payload,
    headers: {
      'content-type': `multipart/form-data; boundary=${boundary}`,
      'x-csrf-token': await c.csrf(),
      cookie: [...c.cookies].map(([k, v]) => `${k}=${v}`).join('; '),
    },
  });
}

beforeAll(async () => {
  ocr = createServer((_q, res) => {
    res.writeHead(reply.code, { 'content-type': 'application/json' }).end(reply.body);
  });
  await new Promise<void>((ok) => ocr.listen(0, '127.0.0.1', ok));
  const url = `http://127.0.0.1:${(ocr.address() as AddressInfo).port}`;
  on = await createTestEnv({ RECEIPT_OCR_ENABLED: 'true', RECEIPT_OCR_URL: url });
  off = await createTestEnv();
  a = await setup(on);
  b = await setup(off);
});
afterAll(async () => {
  ocr.close();
  await on.close();
  await off.close();
});

describe('receipt scanning (#119)', () => {
  it('is off by default and the scan route does not exist', async () => {
    const s = await b.req('GET', `${API}/receipts/status`, undefined, { csrf: false });
    expect(s.json().enabled).toBe(false);
    expect((await scan(b, off)).statusCode).toBe(404);
  });

  it('returns a flagged draft and creates nothing', async () => {
    reply = {
      code: 200,
      body: JSON.stringify({ text: 'FAKE MARKET\n2026-03-04\nTOTAL USD 10.80' }),
    };
    const r = await scan(a, on);
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({
      merchant: { value: 'FAKE MARKET' },
      date: { value: '2026-03-04', confidence: 'high' },
      total: { value: '1080', confidence: 'high' },
      currency: { value: 'USD' },
      readable: true,
    });
    const tx = await a.req('GET', `${API}/transactions`, undefined, { csrf: false });
    expect(JSON.stringify(tx.json())).not.toContain('FAKE MARKET');
  });

  it('answers a clear error when the sidecar fails, and rejects bad files', async () => {
    reply = { code: 500, body: '{}' };
    expect((await scan(a, on)).statusCode).toBe(502);
    reply = { code: 200, body: JSON.stringify({ text: 'x' }) };
    expect((await scan(a, on, 'text/html')).statusCode).toBe(415);
    expect((await scan(a, on)).json().readable).toBe(false);
  });
});
