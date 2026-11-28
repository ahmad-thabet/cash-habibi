import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { client, createTestEnv, type TestEnv } from './test/helpers.js';

let env: TestEnv;
let c: ReturnType<typeof client>;
const API = '/api/v1';

async function send(method: string, url: string, body?: unknown, status = 200) {
  const r = await c.req(method, url, body);
  expect(r.statusCode, r.body).toBe(status);
  return r.statusCode === 204 ? null : r.json();
}

beforeAll(async () => {
  env = await createTestEnv();
  c = client(env.app);
  await send('POST', `${API}/auth/setup`, {
    email: 'currency-selection@example.com',
    password: 'correct horse battery',
    displayName: 'C',
    baseCurrency: 'USD',
    timezone: 'Asia/Amman',
  }, 201);
}, 120_000);

afterAll(async () => {
  await env.close();
});

describe('user-managed currencies (Settings)', () => {
  it('starts empty, so pickers list every active currency', async () => {
    const sel = await send('GET', `${API}/settings/currencies`);
    expect(sel.codes).toEqual([]);
    const all = await send('GET', `${API}/currencies`);
    const picker = await send('GET', `${API}/currencies?selectedOnly=true`);
    expect(picker.length).toBe(all.length);
  });

  it('adds a currency and narrows the picker list', async () => {
    let r = await send('POST', `${API}/settings/currencies`, { code: 'EUR' });
    expect(r.codes).toEqual(['EUR']);
    r = await send('POST', `${API}/settings/currencies`, { code: 'USD' });
    expect(r.codes).toEqual(['EUR', 'USD']);
    const picker = await send('GET', `${API}/currencies?selectedOnly=true`);
    expect(picker.map((x: { code: string }) => x.code)).toEqual(['EUR', 'USD']);
    // The full list stays untouched.
    const all = await send('GET', `${API}/currencies`);
    expect(all.length).toBeGreaterThan(2);
  });

  it('rejects an unknown currency', async () => {
    await send('POST', `${API}/settings/currencies`, { code: 'XXX' }, 400);
  });

  it('blocks removing a currency that is still in use', async () => {
    // USD is the base currency: removing it must fail with a clear message.
    const r = await c.req('DELETE', `${API}/settings/currencies/USD`);
    expect(r.statusCode).toBe(409);
    expect(r.body).toMatch(/base currency/);
    const sel = await send('GET', `${API}/settings/currencies`);
    expect(sel.codes).toContain('USD');
  });

  it('blocks removal once an account uses the currency, allows it otherwise', async () => {
    // EUR selected above but unused so far: removal succeeds.
    let r = await send('DELETE', `${API}/settings/currencies/EUR`);
    expect(r.codes).toEqual(['USD']);
    // Add back and create an account in EUR: removal now 409s.
    await send('POST', `${API}/settings/currencies`, { code: 'EUR' });
    await send(
      'POST',
      `${API}/accounts`,
      {
        name: 'Euro',
        type: 'savings',
        currency: 'EUR',
        openingBalance: '0',
        openingDate: '2026-01-01',
      },
      201,
    );
    const blocked = await c.req('DELETE', `${API}/settings/currencies/EUR`);
    expect(blocked.statusCode).toBe(409);
    expect(blocked.body).toMatch(/accounts/);
    r = await send('GET', `${API}/settings/currencies`);
    expect(r.codes).toContain('EUR');
  });
});
