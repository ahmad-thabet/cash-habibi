import {
  createHash,
  createSign,
  generateKeyPairSync,
  randomBytes,
  type KeyObject,
} from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { localLoginAllowed } from './services/sso.js';
import { client, createTestEnv, type Client, type TestEnv } from './test/helpers.js';

// #110: generic OIDC sign-in against a mock provider. Fake users, fake provider, no real credentials.
const API = '/api/v1';
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');

let env: TestEnv;
let idp: Server;
let issuer = '';
let privateKey: KeyObject;
let jwk: Record<string, unknown>;
const pending = new Map<string, { claims: Record<string, unknown>; challenge: string }>();
let signWithOtherKey = false;

beforeAll(async () => {
  const pair = generateKeyPairSync('rsa', { modulusLength: 2048 });
  privateKey = pair.privateKey;
  jwk = { ...pair.publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'RS256', use: 'sig' };
  idp = createServer((req, res) => {
    const url = new URL(req.url ?? '/', issuer);
    const json = (o: unknown) => {
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(o));
    };
    if (url.pathname === '/.well-known/openid-configuration')
      return json({
        issuer,
        authorization_endpoint: `${issuer}/authorize`,
        token_endpoint: `${issuer}/token`,
        jwks_uri: `${issuer}/jwks`,
      });
    if (url.pathname === '/jwks') return json({ keys: [jwk] });
    if (url.pathname === '/token' && req.method === 'POST') {
      let raw = '';
      req.on('data', (c) => (raw += c));
      req.on('end', () => {
        const f = new URLSearchParams(raw);
        const p = pending.get(f.get('code') ?? '');
        const pkce = createHash('sha256')
          .update(f.get('code_verifier') ?? '')
          .digest('base64url');
        if (!p || f.get('client_secret') !== 'fake-secret' || pkce !== p.challenge) {
          res.statusCode = 400;
          return json({ error: 'invalid_grant' });
        }
        const key = signWithOtherKey
          ? generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey
          : privateKey;
        const head = b64({ alg: 'RS256', kid: 'k1' });
        const body = b64(p.claims);
        const sig = createSign('sha256').update(`${head}.${body}`).sign(key).toString('base64url');
        json({ id_token: `${head}.${body}.${sig}` });
      });
      return;
    }
    res.statusCode = 404;
    res.end();
  });
  await new Promise<void>((ok) => idp.listen(0, '127.0.0.1', ok));
  issuer = `http://127.0.0.1:${(idp.address() as AddressInfo).port}`;
  env = await createTestEnv({ SSO_ENABLED: 'true' });
});
afterAll(async () => {
  await env.close();
  await new Promise((ok) => idp.close(ok));
});

const call = async (cl: Client, method: string, url: string, body?: unknown, status = 200) => {
  const r = await cl.req(method, url, body, { csrf: method !== 'GET' });
  expect(r.statusCode, `${method} ${url}: ${r.body}`).toBe(status);
  return r.statusCode === 204 ? null : r.json();
};

/** Runs the browser steps: start, (provider authenticates), callback. Returns the final redirect. */
async function ssoLogin(
  cl: Client,
  claims: Record<string, unknown>,
  opts: { link?: boolean; claimOverride?: Record<string, unknown>; state?: string } = {},
) {
  const start = await cl.req(
    'GET',
    `${API}/auth/sso/start${opts.link ? '?link=1' : ''}`,
    undefined,
    {
      csrf: false,
    },
  );
  expect(start.statusCode).toBe(302);
  const auth = new URL(start.headers.location as string);
  expect(auth.searchParams.get('code_challenge_method')).toBe('S256');
  const code = randomBytes(8).toString('hex');
  pending.set(code, {
    challenge: auth.searchParams.get('code_challenge') ?? '',
    claims: {
      iss: issuer,
      aud: 'fake-client',
      exp: Math.floor(Date.now() / 1000) + 600,
      nonce: auth.searchParams.get('nonce'),
      ...claims,
      ...opts.claimOverride,
    },
  });
  const cb = await cl.req(
    'GET',
    `${API}/auth/sso/callback?code=${code}&state=${opts.state ?? auth.searchParams.get('state')}`,
    undefined,
    { csrf: false },
  );
  expect(cb.statusCode).toBe(302);
  return cb.headers.location as string;
}

const admin = () => client(env.app);
let adm: Client;

describe('OIDC sign-in (#110)', () => {
  it('lets an admin configure the provider; the secret is write-only and stored encrypted', async () => {
    adm = admin();
    await call(
      adm,
      'POST',
      `${API}/auth/setup`,
      {
        email: 'owner@example.test',
        password: 'correct horse battery',
        baseCurrency: 'USD',
        timezone: 'UTC',
      },
      201,
    );
    expect((await call(adm, 'GET', `${API}/auth/sso/config`)).enabled).toBe(false);
    await call(adm, 'POST', `${API}/auth/sso/settings/test`, { issuer });
    await call(adm, 'POST', `${API}/auth/sso/settings/test`, { issuer: issuer + '/nope' }, 422);
    const saved = await call(adm, 'PUT', `${API}/auth/sso/settings`, {
      issuer,
      clientId: 'fake-client',
      clientSecret: 'fake-secret',
      buttonLabel: 'Fake IdP',
    });
    expect(JSON.stringify(saved)).not.toContain('fake-secret');
    const row = await env.database.pool.query('select client_secret from auth_settings');
    expect(JSON.stringify(row.rows[0].client_secret)).not.toContain('fake-secret');
    const cfg = await call(client(env.app), 'GET', `${API}/auth/sso/config`);
    expect(cfg).toMatchObject({ enabled: true, buttonLabel: 'Fake IdP', localLogin: true });
  });

  it('rejects bad tokens and state with a clear code, never a redirect loop', async () => {
    const cl = client(env.app);
    const base = { sub: 'bad-1', email: 'bad@example.test', email_verified: true };
    expect(await ssoLogin(cl, base, { claimOverride: { nonce: 'other' } })).toBe(
      '/login?sso_error=token_invalid',
    );
    expect(await ssoLogin(cl, base, { claimOverride: { aud: 'someone-else' } })).toBe(
      '/login?sso_error=token_invalid',
    );
    expect(await ssoLogin(cl, base, { claimOverride: { iss: 'https://evil.example.test' } })).toBe(
      '/login?sso_error=token_invalid',
    );
    expect(await ssoLogin(cl, base, { claimOverride: { exp: 1000 } })).toBe(
      '/login?sso_error=token_invalid',
    );
    signWithOtherKey = true;
    expect(await ssoLogin(cl, base)).toBe('/login?sso_error=token_invalid');
    signWithOtherKey = false;
    expect(await ssoLogin(cl, base, { state: 'forged' })).toBe('/login?sso_error=invalid_state');
    const n = await env.database.pool.query(
      "select count(*)::int n from users where email = 'bad@example.test'",
    );
    expect(n.rows[0].n).toBe(0);
  });

  it('auto-provisions a member on first sign-in and links by subject afterwards, not by email', async () => {
    const cl = client(env.app);
    expect(
      await ssoLogin(cl, {
        sub: 'sub-a',
        email: 'Alice@Example.test',
        email_verified: true,
        name: 'Alice',
      }),
    ).toBe('/');
    const me = await call(cl, 'GET', `${API}/me`);
    expect(me).toMatchObject({ email: 'alice@example.test', role: 'member' });
    // The provider now reports a different email for the same subject: same account.
    const cl2 = client(env.app);
    expect(
      await ssoLogin(cl2, { sub: 'sub-a', email: 'changed@example.test', email_verified: false }),
    ).toBe('/');
    expect((await call(cl2, 'GET', `${API}/me`)).email).toBe('alice@example.test');
    // A different subject claiming Alice's email is refused: she is already linked to this issuer.
    expect(
      await ssoLogin(client(env.app), {
        sub: 'sub-evil',
        email: 'alice@example.test',
        email_verified: true,
      }),
    ).toBe('/login?sso_error=identity_conflict');
  });

  it('matches an existing user by VERIFIED email only', async () => {
    const cl = client(env.app);
    expect(
      await ssoLogin(cl, { sub: 'sub-o', email: 'owner@example.test', email_verified: false }),
    ).toBe('/login?sso_error=email_unverified');
    expect(await ssoLogin(cl, { sub: 'sub-o' })).toBe('/login?sso_error=email_unverified');
  });

  it('blocks disabling local login until an admin has signed in with SSO, then enforces it', async () => {
    const body = {
      issuer,
      clientId: 'fake-client',
      scopes: 'openid email profile',
      buttonLabel: 'Fake IdP',
      autoProvision: true,
      allowedEmailDomain: null,
      localLoginDisabled: true,
    };
    await call(adm, 'PUT', `${API}/auth/sso/settings`, body, 422);
    // The owner links the identity from the profile, which counts as a successful SSO sign-in.
    expect(
      await ssoLogin(
        adm,
        { sub: 'sub-o', email: 'owner@example.test', email_verified: true },
        { link: true },
      ),
    ).toBe('/settings?sso=linked');
    await call(adm, 'PUT', `${API}/auth/sso/settings`, body);
    const login = await client(env.app).req('POST', `${API}/auth/login`, {
      email: 'owner@example.test',
      password: 'correct horse battery',
    });
    expect(login.statusCode).toBe(403);
    expect(await localLoginAllowed(env.database.db, env.config)).toBe(false);
    // Break-glass variable brings local login back without database access.
    expect(
      await localLoginAllowed(env.database.db, { ...env.config, LOCAL_LOGIN_FORCE: true }),
    ).toBe(true);
    // Unlinking is blocked while local login is off.
    await call(adm, 'DELETE', `${API}/auth/sso/identity`, undefined, 409);
    // A disabled account cannot sign in through SSO either.
    const users = await call(adm, 'GET', `${API}/users`);
    const alice = users.find((u: { email: string }) => u.email === 'alice@example.test');
    await call(adm, 'PATCH', `${API}/users/${alice.id}`, { isActive: false });
    expect(
      await ssoLogin(client(env.app), {
        sub: 'sub-a',
        email: 'alice@example.test',
        email_verified: true,
      }),
    ).toBe('/login?sso_error=disabled');
  });

  it('removing the provider turns local login back on', async () => {
    await call(adm, 'DELETE', `${API}/auth/sso/settings`, undefined, 204);
    expect(await localLoginAllowed(env.database.db, env.config)).toBe(true);
    await call(client(env.app), 'POST', `${API}/auth/login`, {
      email: 'owner@example.test',
      password: 'correct horse battery',
    });
  });
});
