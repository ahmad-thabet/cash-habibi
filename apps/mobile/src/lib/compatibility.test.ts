import { describe, expect, it } from 'vitest';

import { checkCompatibility } from './compatibility';

const metaFetch = (status: number, body: unknown): typeof fetch =>
  (async () =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    })) as typeof fetch;

describe('checkCompatibility', () => {
  it('accepts a server on a supported API version', async () => {
    const r = await checkCompatibility(
      'https://ledger.example.com',
      metaFetch(200, { version: 'v1.21.0', apiVersion: 'v1', features: { nativeAuth: true } }),
    );
    expect(r).toEqual({
      ok: true,
      meta: { version: 'v1.21.0', apiVersion: 'v1', features: { nativeAuth: true } },
    });
  });

  it('rejects an unsupported API version as api-version with what the server sent', async () => {
    const r = await checkCompatibility(
      'https://ledger.example.com',
      metaFetch(200, { version: 'v2.0.0', apiVersion: 'v2' }),
    );
    expect(r).toEqual({ ok: false, reason: 'api-version', apiVersion: 'v2' });
  });

  it('maps a non-meta answer to not-cash-habibi', async () => {
    expect(await checkCompatibility('https://x.test', metaFetch(200, { hello: 1 }))).toEqual({
      ok: false,
      reason: 'not-cash-habibi',
    });
    expect(await checkCompatibility('https://x.test', metaFetch(404, {}))).toEqual({
      ok: false,
      reason: 'not-cash-habibi',
    });
  });

  it('maps a network failure to unreachable', async () => {
    const dead = (async () => {
      throw new TypeError('fetch failed');
    }) as typeof fetch;
    expect(await checkCompatibility('https://x.test', dead)).toEqual({
      ok: false,
      reason: 'unreachable',
    });
  });
});
