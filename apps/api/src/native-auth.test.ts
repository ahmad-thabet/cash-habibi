import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { totpCode } from './services/totp.js';
import { client, createTestEnv, type TestEnv } from './test/helpers.js';

/**
 * #434: native (mobile) token auth over HTTP: login, the 2FA challenge flow, refresh-token
 * rotation with family revocation on reuse, logout, session management, GET /meta, and a
 * regression check that cookie auth is unchanged.
 */
let env: TestEnv;
let c: ReturnType<typeof client>;
const API = '/api/v1';
const email = 'native@example.com';
const password = 'correct horse battery';
const step = () => Math.floor(Date.now() / 1000 / 30);

const bearer = (accessToken: string) => ({
  method: 'GET' as const,
  url: `${API}/me`,
  headers: { authorization: `Bearer ${accessToken}` },
});
const post = (url: string, payload: object) =>
  env.app.inject({ method: 'POST', url: `${API}${url}`, payload });

let accessToken: string;
let refreshToken: string;

beforeAll(async () => {
  env = await createTestEnv();
  c = client(env.app);
  const r = await c.req('POST', `${API}/auth/setup`, {
    email,
    password,
    displayName: 'Native',
    baseCurrency: 'JOD',
    timezone: 'Asia/Amman',
  });
  expect(r.statusCode, r.body).toBe(201);
});
afterAll(async () => env.close());

describe('GET /meta', () => {
  it('reports the server version and native-auth support, unauthenticated', async () => {
    const r = await env.app.inject(`${API}/meta`);
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ apiVersion: 'v1', features: { nativeAuth: true } });
    expect(typeof r.json().version).toBe('string');
  });
});

describe('native login and access tokens', () => {
  it('logs in with email and password and returns a token pair', async () => {
    const r = await post('/auth/native/login', { email, password, deviceName: 'Test phone' });
    expect(r.statusCode, r.body).toBe(200);
    const body = r.json();
    expect(body.user.email).toBe(email);
    expect(body.tokens.accessToken).toBeTruthy();
    expect(body.tokens.refreshToken).toBeTruthy();
    expect(body.tokens.accessTokenExpiresIn).toBeGreaterThan(0);
    accessToken = body.tokens.accessToken;
    refreshToken = body.tokens.refreshToken;
  });

  it('the access token authenticates as a bearer credential without CSRF', async () => {
    const r = await env.app.inject(bearer(accessToken));
    expect(r.statusCode).toBe(200);
    expect(r.json().email).toBe(email);
  });

  it('rejects a wrong password and a garbage bearer token', async () => {
    expect((await post('/auth/native/login', { email, password: 'wrong' })).statusCode).toBe(401);
    expect((await env.app.inject(bearer('not-a-token'))).statusCode).toBe(401);
  });

  it('cookie login is unchanged', async () => {
    const r = await c.req('POST', `${API}/auth/login`, { email, password });
    expect(r.statusCode, r.body).toBe(200);
    expect((await c.req('GET', `${API}/me`, undefined, { csrf: false })).statusCode).toBe(200);
  });
});

describe('refresh rotation and reuse detection', () => {
  let second: { accessToken: string; refreshToken: string };

  it('rotates the refresh token on use', async () => {
    const r = await post('/auth/native/refresh', { refreshToken });
    expect(r.statusCode, r.body).toBe(200);
    second = r.json();
    expect(second.refreshToken).not.toBe(refreshToken);
    expect((await env.app.inject(bearer(second.accessToken))).statusCode).toBe(200);
  });

  it('presenting the rotated-out token revokes the session family', async () => {
    // The old token is replayed (as a thief would): every session in the family dies.
    const replay = await post('/auth/native/refresh', { refreshToken });
    expect(replay.statusCode).toBe(401);
    // The replacement token is now dead too.
    expect((await post('/auth/native/refresh', { refreshToken: second.refreshToken })).statusCode).toBe(401);
    // And its access token stops working within its lifetime (immediately here).
    expect((await env.app.inject(bearer(second.accessToken))).statusCode).toBe(401);
  });

  it('rejects unknown refresh tokens', async () => {
    expect((await post('/auth/native/refresh', { refreshToken: 'nope' })).statusCode).toBe(401);
  });
});

describe('sessions management and logout', () => {
  let sessionId: string;

  it('lists active sessions and marks the current one', async () => {
    const login = await post('/auth/native/login', { email, password, deviceName: 'Tablet' });
    expect(login.statusCode, login.body).toBe(200);
    const tokens = login.json().tokens;
    const r = await env.app.inject({
      method: 'GET',
      url: `${API}/auth/native/sessions`,
      headers: { authorization: `Bearer ${tokens.accessToken}` },
    });
    expect(r.statusCode, r.body).toBe(200);
    const sessions = r.json();
    const current = sessions.find((s: { current: boolean }) => s.current);
    expect(current.deviceName).toBe('Tablet');
    sessionId = current.id;
    accessToken = tokens.accessToken;
    refreshToken = tokens.refreshToken;
  });

  it('revoking the current session kills its access token', async () => {
    const del = await env.app.inject({
      method: 'DELETE',
      url: `${API}/auth/native/sessions/${sessionId}`,
      headers: { authorization: `Bearer ${accessToken}` },
    });
    expect(del.statusCode, del.body).toBe(204);
    expect((await env.app.inject(bearer(accessToken))).statusCode).toBe(401);
  });

  it('logout revokes the refresh token', async () => {
    const login = await post('/auth/native/login', { email, password });
    const tokens = login.json().tokens;
    expect((await post('/auth/native/logout', { refreshToken: tokens.refreshToken })).statusCode).toBe(204);
    expect((await post('/auth/native/refresh', { refreshToken: tokens.refreshToken })).statusCode).toBe(401);
    expect((await env.app.inject(bearer(tokens.accessToken))).statusCode).toBe(401);
  });

  it('refuses to revoke a session that is not found', async () => {
    const login = await post('/auth/native/login', { email, password });
    const r = await env.app.inject({
      method: 'DELETE',
      url: `${API}/auth/native/sessions/00000000-0000-0000-0000-000000000000`,
      headers: { authorization: `Bearer ${login.json().tokens.accessToken}` },
    });
    expect(r.statusCode).toBe(404);
  });
});

describe('two-factor native login', () => {
  let challenge: string;
  let secret: string;

  it('enables TOTP for the account', async () => {
    const setup = await c.req('POST', `${API}/auth/totp/setup`);
    secret = setup.json().secret;
    // Enable with the previous window's code, so the current window's code is not a
    // replay when the login below spends it (spent steps are recorded on the account).
    const enable = await c.req('POST', `${API}/auth/totp/enable`, {
      code: totpCode(secret, step() - 1),
    });
    expect(enable.statusCode, enable.body).toBe(200);
  });

  it('password-only login returns a 2FA challenge instead of tokens', async () => {
    const r = await post('/auth/native/login', { email, password });
    expect(r.statusCode).toBe(401);
    expect(r.json().code).toBe('totp_required');
    challenge = r.json().challenge;
    expect(challenge).toBeTruthy();
  });

  it('a wrong second factor is rejected and the challenge cannot mint tokens', async () => {
    const wrong = (Number(totpCode(secret, step())) + 1) % 1_000_000;
    const r = await post('/auth/native/2fa', { challenge, code: String(wrong).padStart(6, '0') });
    expect(r.statusCode).toBe(401);
  });

  it('the right code completes login and issues tokens', async () => {
    const r = await post('/auth/native/2fa', { challenge, code: totpCode(secret, step()) });
    expect(r.statusCode, r.body).toBe(200);
    expect((await env.app.inject(bearer(r.json().tokens.accessToken))).statusCode).toBe(200);
  });

  it('a bogus challenge is rejected', async () => {
    const r = await post('/auth/native/2fa', { challenge: 'bogus', code: '000000' });
    expect(r.statusCode).toBe(401);
  });
});
