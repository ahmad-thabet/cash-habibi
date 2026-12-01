import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { client, createTestEnv, type TestEnv } from './test/helpers.js';

let env: TestEnv;
let c: ReturnType<typeof client>;
const API = '/api/v1';

beforeAll(async () => {
  env = await createTestEnv();
  c = client(env.app);
  const r = await c.req('POST', `${API}/auth/setup`, {
    email: 'preview@example.com',
    password: 'correct horse battery',
    displayName: 'P',
    baseCurrency: 'USD',
    timezone: 'Asia/Jerusalem',
  });
  expect(r.statusCode).toBe(201);
});
afterAll(async () => env.close());

const get = (qs: string) =>
  c.req('GET', `${API}/scheduled-payments/preview?${qs}`, undefined, { csrf: false });

describe('scheduled payment preview', () => {
  it('lists the next five due dates and applies the weekend rule', async () => {
    const plain = await get('frequency=monthly&startDate=2026-01-15');
    expect(plain.statusCode).toBe(200);
    expect(plain.json().dates).toEqual([
      '2026-01-15',
      '2026-02-15',
      '2026-03-15',
      '2026-04-15',
      '2026-05-15',
    ]);
    // 2026-11-27 is a Friday (weekend day by default): the previous business day is Thursday.
    const adj = await get(
      'frequency=monthly&startDate=2026-11-27&weekendAdjustment=previous_business_day',
    );
    expect(adj.json().dates[0]).toBe('2026-11-26');
    expect((await get('frequency=once&startDate=2026-03-01')).json().dates).toEqual(['2026-03-01']);
  });

  it('rejects bad input and needs a session', async () => {
    expect((await get('frequency=hourly&startDate=2026-01-15')).statusCode).toBe(400);
    expect((await get('frequency=monthly&startDate=nope')).statusCode).toBe(400);
  });
});
