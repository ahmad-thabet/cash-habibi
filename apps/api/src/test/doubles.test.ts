import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { SsoError, verifyIdToken } from '../services/sso.js';
import { providers } from '../services/prices.js';
import { startDoubles, type Doubles } from './doubles.js';

let d: Doubles;
beforeAll(async () => {
  d = await startDoubles();
});
afterAll(() => d.close());
beforeEach(() => d.reset());

describe('service doubles', () => {
  it('answers FX and price calls through the provider seam, with failure modes', async () => {
    const restore = d.useProviders();
    try {
      const ok = await providers.fetch('https://api.frankfurter.dev/v1/latest?from=USD&to=EUR,GBP');
      expect(await ok.json()).toEqual({ base: 'USD', rates: { EUR: 0.9, GBP: 0.8 } });
      const y = await providers.fetch('https://query1.finance.yahoo.com/v8/finance/chart/FAKEA');
      expect(((await y.json()) as { chart: unknown }).chart).toBeTruthy();
      d.fx.mode = 'fail';
      expect((await providers.fetch('https://open.er-api.com/v6/latest/USD')).status).toBe(500);
      d.fx.mode = 'malformed';
      await expect(
        providers.fetch('https://open.er-api.com/v6/latest/USD').then((r) => r.json()),
      ).rejects.toThrow();
    } finally {
      restore();
    }
  });

  it('captures notifications and webhooks, and serves a canned OCR reply', async () => {
    await fetch(`${d.base}/sink/ntfy/demo`, { method: 'POST', body: 'hello' });
    d.hook.status = 500;
    const r = await fetch(`${d.base}/hook`, { method: 'POST', body: '{"a":1}' });
    expect(r.status).toBe(500);
    expect(d.sink[0]?.body).toBe('hello');
    expect(d.hooks).toHaveLength(1);
    const ocr = await fetch(`${d.base}/ocr`, { method: 'POST', body: 'x' });
    expect(((await ocr.json()) as { text: string }).text).toContain('TOTAL');
  });

  it('mock OIDC: valid in ok mode, rejected in every negative mode', async () => {
    const jwks = (await (await fetch(`${d.issuer}/jwks`)).json()) as Parameters<
      typeof verifyIdToken
    >[1];
    const login = async () => {
      const verifier = 'v'.repeat(43);
      const challenge = (await import('node:crypto'))
        .createHash('sha256')
        .update(verifier)
        .digest('base64url');
      const a = new URL(`${d.issuer}/authorize`);
      a.searchParams.set('client_id', d.oidc.clientId);
      a.searchParams.set('redirect_uri', 'http://127.0.0.1/cb');
      a.searchParams.set('state', 's1');
      a.searchParams.set('nonce', 'n1');
      a.searchParams.set('code_challenge', challenge);
      const red = await fetch(a, { redirect: 'manual' });
      const back = new URL(red.headers.get('location')!);
      const t = await fetch(`${d.issuer}/token`, {
        method: 'POST',
        body: new URLSearchParams({
          code: back.searchParams.get('code')!,
          code_verifier: verifier,
          client_secret: d.oidc.clientSecret,
        }),
      });
      return {
        state: back.searchParams.get('state'),
        token: ((await t.json()) as { id_token: string }).id_token,
      };
    };
    const expect_ = { issuer: d.issuer, clientId: d.oidc.clientId, nonce: 'n1' };
    const good = await login();
    expect(good.state).toBe('s1');
    expect(verifyIdToken(good.token, jwks, expect_).sub).toBe('demo-sub');
    for (const mode of [
      'bad-nonce',
      'bad-audience',
      'bad-issuer',
      'bad-signature',
      'expired',
    ] as const) {
      d.oidc.mode = mode;
      const bad = await login();
      expect(() => verifyIdToken(bad.token, jwks, expect_), mode).toThrow(SsoError);
    }
    d.oidc.mode = 'bad-state';
    expect((await login()).state).toBe('tampered');
  });
});
