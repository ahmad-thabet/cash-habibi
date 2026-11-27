import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { totpCode } from './services/totp.js';
import { client, createTestEnv, type TestEnv } from './test/helpers.js';

/**
 * HTTP-level coverage for the two-factor flow. The TOTP primitives are unit-tested in
 * services/totp.test.ts; this file exercises the routes: setup, enable, login gating,
 * replay protection, recovery codes and disable.
 */
let env: TestEnv;
let c: ReturnType<typeof client>;
const API = '/api/v1';
const email = 'm10@example.com';
const password = 'correct horse battery';

const step = () => Math.floor(Date.now() / 1000 / 30);

async function login(body: Record<string, unknown>) {
  return c.req('POST', `${API}/auth/login`, { email, password, ...body });
}

beforeAll(async () => {
  env = await createTestEnv();
  c = client(env.app);
  const r = await c.req('POST', `${API}/auth/setup`, {
    email,
    password,
    displayName: 'M10',
    baseCurrency: 'JOD',
    timezone: 'Asia/Amman',
  });
  expect(r.statusCode, r.body).toBe(201);
});
afterAll(async () => env.close());

describe('TOTP over HTTP', () => {
  let secret: string;
  let recoveryCodes: string[];
  let enableCode: string;

  it('setup returns a secret and otpauth URL', async () => {
    const r = await c.req('POST', `${API}/auth/totp/setup`);
    expect(r.statusCode, r.body).toBe(200);
    const body = r.json();
    expect(body.secret).toMatch(/^[A-Z2-7]+$/);
    expect(body.otpauthUrl).toContain(`secret=${body.secret}`);
    secret = body.secret;
  });

  it('enable with a wrong code is rejected', async () => {
    const wrong = (Number(totpCode(secret, step())) + 1) % 1_000_000;
    const r = await c.req('POST', `${API}/auth/totp/enable`, {
      code: String(wrong).padStart(6, '0'),
    });
    expect(r.statusCode, r.body).toBe(422);
  });

  it('enable with the current code returns recovery codes', async () => {
    enableCode = totpCode(secret, step());
    const r = await c.req('POST', `${API}/auth/totp/enable`, { code: enableCode });
    expect(r.statusCode, r.body).toBe(200);
    recoveryCodes = r.json().recoveryCodes;
    expect(recoveryCodes).toHaveLength(8);
    expect((await c.req('GET', `${API}/me`, undefined, { csrf: false })).json().totpEnabled).toBe(
      true,
    );
  });

  it('enabling twice is a conflict', async () => {
    const r = await c.req('POST', `${API}/auth/totp/enable`, {
      code: totpCode(secret, step() + 1),
    });
    expect(r.statusCode, r.body).toBe(409);
  });

  it('login without a second factor is refused', async () => {
    const r = await login({});
    expect(r.statusCode, r.body).toBe(401);
    expect(r.body).toContain('Two-factor code required');
  });

  it('the code used at enable cannot be replayed at login', async () => {
    // enable recorded lastStep = the step its code belonged to, so that code is now a replay.
    const r = await login({ totpCode: enableCode });
    expect(r.statusCode, r.body).toBe(401);
  });

  it('a recovery code logs in once and is then consumed', async () => {
    const first = await login({ totpCode: recoveryCodes[0]! });
    expect(first.statusCode, first.body).toBe(200);
    const again = await login({ totpCode: recoveryCodes[0]! });
    expect(again.statusCode, again.body).toBe(401);
  });

  it('disable with a wrong password is refused', async () => {
    const r = await c.req('POST', `${API}/auth/totp/disable`, {
      password: 'not the password',
      code: recoveryCodes[1],
    });
    expect(r.statusCode, r.body).toBe(401);
  });

  it('disable with password and a recovery code turns 2FA off', async () => {
    const r = await c.req('POST', `${API}/auth/totp/disable`, { password, code: recoveryCodes[1] });
    expect(r.statusCode, r.body).toBe(204);
    expect((await c.req('GET', `${API}/me`, undefined, { csrf: false })).json().totpEnabled).toBe(
      false,
    );
    const plain = await login({});
    expect(plain.statusCode, plain.body).toBe(200);
  });
});
