import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { todayIn } from '@cash-habibi/core';
import { client, createTestEnv, type TestEnv } from './test/helpers.js';

// #398: FX exposure by currency with a what-if rate shock. Fake data only.
let env: TestEnv;
let c: ReturnType<typeof client>;
const API = '/api/v1';
const send = async (method: string, url: string, body?: unknown, status = 201) => {
  const r = await c.req(method, url, body, { csrf: method !== 'GET' });
  expect(r.statusCode, r.body).toBe(status);
  return r.json();
};

const today = todayIn('Asia/Amman');

beforeAll(async () => {
  env = await createTestEnv();
  c = client(env.app);
  await send('POST', `${API}/auth/setup`, {
    email: 'fx-exposure@example.com',
    password: 'correct horse battery',
    displayName: 'X',
    baseCurrency: 'USD',
    timezone: 'Asia/Amman',
  });
  const mk = (name: string, currency: string, opening: string) =>
    send('POST', `${API}/accounts`, {
      name,
      type: 'checking',
      currency,
      openingBalance: opening,
      openingDate: '2020-01-01',
    });
  await mk('Fake USD Bank', 'USD', '300000');
  await mk('Fake EUR Bank', 'EUR', '100000');
  await mk('Fake SEK Bank', 'SEK', '70000'); // no rate on purpose
  // 1 EUR = 2 USD at today's rate.
  await send('PUT', `${API}/fx/rates`, { currency: 'EUR', date: today, perUsd: '0.5' }, 200);
});
afterAll(async () => env.close());

describe('FX exposure', () => {
  it('groups balances by currency, converts at today rate and shares the total', async () => {
    const r = await send('GET', `${API}/reports/fx-exposure`, undefined, 200);
    expect(r.baseCurrency).toBe('USD');
    expect(r.asOf).toBe(today);
    expect(r.pct).toBeNull();
    expect(r.missingCurrencies).toEqual(['SEK']);
    const usd = r.rows.find((x: { currency: string }) => x.currency === 'USD');
    const eur = r.rows.find((x: { currency: string }) => x.currency === 'EUR');
    const jod = r.rows.find((x: { currency: string }) => x.currency === 'SEK');
    expect(usd.inBase).toBe('300000');
    expect(eur.inBase).toBe('200000'); // 100000 minor EUR at 0.5 EUR/USD
    expect(jod.inBase).toBeNull();
    // Total covers only currencies with a rate: 500000; shares 60% / 40% in basis points.
    expect(r.totalBase).toBe('500000');
    expect(usd.shareBps).toBe(6000);
    expect(eur.shareBps).toBe(4000);
    // No shock requested: shocked equals current, delta is zero.
    expect(eur.shockedInBase).toBe('200000');
    expect(eur.delta).toBe('0');
  });

  it('applies a what-if rate shock to non-base currencies only', async () => {
    const r = await send('GET', `${API}/reports/fx-exposure?pct=-10`, undefined, 200);
    const usd = r.rows.find((x: { currency: string }) => x.currency === 'USD');
    const eur = r.rows.find((x: { currency: string }) => x.currency === 'EUR');
    expect(usd.shockedInBase).toBe('300000');
    expect(usd.delta).toBe('0');
    expect(eur.shockedInBase).toBe('180000'); // 200000 * 90 / 100
    expect(eur.delta).toBe('-20000');
  });

  it('rejects an out-of-range shock', async () => {
    await send('GET', `${API}/reports/fx-exposure?pct=-100`, undefined, 400);
  });
});
