/**
 * Local service doubles (#135). One loopback HTTP server stands in for every third party the API talks to, so
 * tests never leave the machine (the egress guard fails anything else). All data is fake.
 *
 *   const d = await startDoubles();
 *   d.useProviders();                        // FX and price calls now hit the double
 *   d.fx.rates = { EUR: 0.9 };               // control what it answers
 *   d.fx.mode = 'fail' | 'malformed' | 'ok'; // and how
 *   await d.close();
 *
 * Routes: /fx/frankfurter/*, /fx/erapi/*, /prices/yahoo/*, /prices/coingecko/*, POST /ocr,
 * POST /sink/webhook, POST /sink/ntfy/:topic (notification sink), POST /hook (webhook receiver),
 * and a mock OpenID provider under /oidc (discovery, jwks, authorize, token).
 */
import {
  createHash,
  createSign,
  generateKeyPairSync,
  randomBytes,
  type KeyObject,
} from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { providers } from '../services/prices.js';
import { sign } from '../services/webhooks.js';

export type Mode = 'ok' | 'fail' | 'malformed';
export type OidcMode =
  'ok' | 'bad-state' | 'bad-nonce' | 'bad-audience' | 'bad-issuer' | 'bad-signature' | 'expired';

export interface Captured {
  method: string;
  url: string;
  headers: Record<string, string | string[] | undefined>;
  body: string;
}

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');

export interface Doubles {
  base: string;
  /** Issuer URL to configure as the OpenID provider. */
  issuer: string;
  fx: { mode: Mode; delayMs: number; rates: Record<string, number> };
  prices: { mode: Mode; delayMs: number; close: number; coinPrice: number };
  ocr: { mode: Mode; text: string };
  sink: Captured[];
  hooks: Captured[];
  hook: { status: number };
  oidc: { mode: OidcMode; clientId: string; clientSecret: string; claims: Record<string, unknown> };
  /** Every request the double received, newest last. */
  requests: string[];
  /** The webhook signature the app computes, for a receiver to compare against. */
  hmacOf(secret: string, timestamp: string, body: string): string;
  /** Points the FX and price providers (which use fixed public URLs) at this double. */
  useProviders(): () => void;
  reset(): void;
  close(): Promise<void>;
}

export async function startDoubles(): Promise<Doubles> {
  const pair = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const other = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;
  const jwk = { ...pair.publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'RS256', use: 'sig' };
  const codes = new Map<string, { nonce: string; challenge: string; aud: string }>();
  let base = '';

  const d = {
    fx: {
      mode: 'ok' as Mode,
      delayMs: 0,
      rates: { EUR: 0.9, GBP: 0.8, JPY: 150 } as Record<string, number>,
    },
    prices: { mode: 'ok' as Mode, delayMs: 0, close: 100, coinPrice: 50_000 },
    ocr: { mode: 'ok' as Mode, text: 'DEMO MARKET\n2 x Item A 4.50\nTOTAL 9.00' },
    sink: [] as Captured[],
    hooks: [] as Captured[],
    hook: { status: 200 },
    oidc: {
      mode: 'ok' as OidcMode,
      clientId: 'fake-client',
      clientSecret: 'fake-secret',
      claims: { sub: 'demo-sub', email: 'demo@example.test', name: 'Demo User' } as Record<
        string,
        unknown
      >,
    },
    requests: [] as string[],
  };

  const read = (req: IncomingMessage) =>
    new Promise<string>((ok) => {
      let raw = '';
      req.on('data', (c) => (raw += c));
      req.on('end', () => ok(raw));
    });
  const send = (res: ServerResponse, status: number, body: unknown, type = 'application/json') => {
    res.statusCode = status;
    res.setHeader('content-type', type);
    res.end(typeof body === 'string' ? body : JSON.stringify(body));
  };
  const capture = (req: IncomingMessage, body: string): Captured => ({
    method: req.method ?? 'GET',
    url: req.url ?? '',
    headers: req.headers,
    body,
  });
  const idToken = (claims: Record<string, unknown>, key: KeyObject) => {
    const head = b64({ alg: 'RS256', kid: 'k1' });
    const body = b64(claims);
    const sig = createSign('sha256').update(`${head}.${body}`).sign(key).toString('base64url');
    return `${head}.${body}.${sig}`;
  };
  const timed = async <T>(ms: number, f: () => T): Promise<T> => {
    if (ms) await new Promise((r) => setTimeout(r, ms));
    return f();
  };

  const server: Server = createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? '/', base || 'http://127.0.0.1');
      const p = url.pathname;
      d.requests.push(`${req.method} ${p}`);
      const body = req.method === 'POST' ? await read(req) : '';

      if (p.startsWith('/fx/')) {
        await timed(d.fx.delayMs, () => 0);
        if (d.fx.mode === 'fail') return send(res, 500, { error: 'down' });
        if (d.fx.mode === 'malformed') return send(res, 200, '{"rates": [oops', 'text/plain');
        if (p === '/fx/erapi/v6/latest/USD')
          return send(res, 200, { result: 'success', rates: { USD: 1, ...d.fx.rates } });
        if (p === '/fx/frankfurter/v1/latest') {
          const want = (url.searchParams.get('to') ?? '').split(',').filter(Boolean);
          const rates = Object.fromEntries(
            want.filter((c) => c in d.fx.rates).map((c) => [c, d.fx.rates[c]]),
          );
          return send(res, 200, { base: 'USD', rates });
        }
        if (p.startsWith('/fx/frankfurter/v1/')) {
          const cur = url.searchParams.get('to') ?? '';
          const [from, to] = p.split('/').pop()!.split('..');
          const out: Record<string, Record<string, number>> = {};
          const rate = d.fx.rates[cur];
          if (rate !== undefined && from && to)
            for (let t = Date.parse(from); t <= Date.parse(to); t += 86_400_000)
              out[new Date(t).toISOString().slice(0, 10)] = { [cur]: rate };
          return send(res, 200, { base: 'USD', rates: out });
        }
      }
      if (p.startsWith('/prices/')) {
        await timed(d.prices.delayMs, () => 0);
        if (d.prices.mode === 'fail') return send(res, 503, { error: 'down' });
        if (d.prices.mode === 'malformed') return send(res, 200, 'not json', 'text/plain');
        if (p.startsWith('/prices/yahoo/')) {
          const now = Math.floor(Date.now() / 1000);
          return send(res, 200, {
            chart: {
              result: [
                {
                  timestamp: [now - 86_400, now],
                  indicators: { quote: [{ close: [d.prices.close, d.prices.close] }] },
                },
              ],
            },
          });
        }
        if (p === '/prices/coingecko/api/v3/simple/price') {
          const id = url.searchParams.get('ids') ?? '';
          const cur = (url.searchParams.get('vs_currencies') ?? 'usd').toLowerCase();
          return send(res, 200, { [id]: { [cur]: d.prices.coinPrice } });
        }
      }
      if (p === '/ocr' && req.method === 'POST') {
        if (d.ocr.mode === 'fail') return send(res, 500, { error: 'ocr down' });
        if (d.ocr.mode === 'malformed') return send(res, 200, { text: 42 });
        return send(res, 200, { text: d.ocr.text });
      }
      if (p === '/sink/webhook' || p.startsWith('/sink/ntfy/')) {
        d.sink.push(capture(req, body));
        return send(res, 200, { ok: true });
      }
      if (p === '/hook') {
        d.hooks.push(capture(req, body));
        return send(res, d.hook.status, { ok: d.hook.status < 400 });
      }
      if (p.startsWith('/oidc/')) {
        const issuer = `${base}/oidc`;
        if (p === '/oidc/.well-known/openid-configuration')
          return send(res, 200, {
            issuer,
            authorization_endpoint: `${issuer}/authorize`,
            token_endpoint: `${issuer}/token`,
            jwks_uri: `${issuer}/jwks`,
          });
        if (p === '/oidc/jwks') return send(res, 200, { keys: [jwk] });
        if (p === '/oidc/authorize') {
          const code = randomBytes(12).toString('hex');
          codes.set(code, {
            nonce: url.searchParams.get('nonce') ?? '',
            challenge: url.searchParams.get('code_challenge') ?? '',
            aud: url.searchParams.get('client_id') ?? '',
          });
          const back = new URL(url.searchParams.get('redirect_uri') ?? '');
          back.searchParams.set('code', code);
          back.searchParams.set(
            'state',
            d.oidc.mode === 'bad-state' ? 'tampered' : (url.searchParams.get('state') ?? ''),
          );
          res.statusCode = 302;
          res.setHeader('location', back.toString());
          return res.end();
        }
        if (p === '/oidc/token' && req.method === 'POST') {
          const f = new URLSearchParams(body);
          const c = codes.get(f.get('code') ?? '');
          const pkce = createHash('sha256')
            .update(f.get('code_verifier') ?? '')
            .digest('base64url');
          if (!c || f.get('client_secret') !== d.oidc.clientSecret || pkce !== c.challenge)
            return send(res, 400, { error: 'invalid_grant' });
          codes.delete(f.get('code') ?? '');
          const m = d.oidc.mode;
          const nowS = Math.floor(Date.now() / 1000);
          const claims = {
            iss: m === 'bad-issuer' ? 'https://elsewhere.example.test' : issuer,
            aud: m === 'bad-audience' ? 'someone-else' : c.aud,
            nonce: m === 'bad-nonce' ? 'wrong-nonce' : c.nonce,
            iat: nowS,
            exp: m === 'expired' ? nowS - 3600 : nowS + 600,
            ...d.oidc.claims,
          };
          return send(res, 200, {
            id_token: idToken(claims, m === 'bad-signature' ? other : pair.privateKey),
          });
        }
      }
      return send(res, 404, { error: 'not found' });
    })();
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const hosts: [string, string][] = [
    ['https://api.frankfurter.dev/', `${base}/fx/frankfurter/`],
    ['https://open.er-api.com/', `${base}/fx/erapi/`],
    ['https://query1.finance.yahoo.com/', `${base}/prices/yahoo/`],
    ['https://api.coingecko.com/', `${base}/prices/coingecko/`],
  ];

  return Object.assign(d, {
    base,
    issuer: `${base}/oidc`,
    hmacOf: sign,
    useProviders() {
      const prev = providers.fetch;
      providers.fetch = (input, init) => {
        let u = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        for (const [from, to] of hosts) if (u.startsWith(from)) u = to + u.slice(from.length);
        return fetch(u, init);
      };
      return () => {
        providers.fetch = prev;
      };
    },
    reset() {
      d.fx.mode = 'ok';
      d.fx.delayMs = 0;
      d.prices.mode = 'ok';
      d.prices.delayMs = 0;
      d.ocr.mode = 'ok';
      d.oidc.mode = 'ok';
      d.hook.status = 200;
      d.sink.length = 0;
      d.hooks.length = 0;
      d.requests.length = 0;
    },
    close: () => new Promise<void>((ok) => server.close(() => ok())),
  });
}
