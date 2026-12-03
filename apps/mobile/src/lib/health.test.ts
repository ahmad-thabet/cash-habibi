import { describe, expect, it } from 'vitest';

import { checkServer } from './health';

const jsonResponse = (status: number, body: unknown): Response =>
  new Response(typeof body === 'string' ? body : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });

describe('checkServer', () => {
  it('returns the server version on a healthy Cash-habibi server', async () => {
    const fetchImpl = async () => jsonResponse(200, { status: 'ok', version: 'v1.20.0' });
    expect(await checkServer('https://demo.example.com', fetchImpl)).toEqual({
      ok: true,
      version: 'v1.20.0',
    });
  });

  it('calls the /healthz endpoint on the given origin', async () => {
    let calledUrl = '';
    const fetchImpl = async (input: RequestInfo | URL) => {
      calledUrl = String(input);
      return jsonResponse(200, { status: 'ok', version: 'v1.0.0' });
    };
    await checkServer('https://demo.example.com', fetchImpl);
    expect(calledUrl).toBe('https://demo.example.com/healthz');
  });

  it('maps a non-200 response to bad-status', async () => {
    const fetchImpl = async () => jsonResponse(503, { status: 'not ready' });
    expect(await checkServer('https://demo.example.com', fetchImpl)).toEqual({
      ok: false,
      reason: 'bad-status',
    });
  });

  it('maps a non-JSON response to not-cash-habibi', async () => {
    const fetchImpl = async () => new Response('<html>hello</html>', { status: 200 });
    expect(await checkServer('https://demo.example.com', fetchImpl)).toEqual({
      ok: false,
      reason: 'not-cash-habibi',
    });
  });

  it('maps a JSON response without the health shape to not-cash-habibi', async () => {
    const fetchImpl = async () => jsonResponse(200, { hello: 'world' });
    expect(await checkServer('https://demo.example.com', fetchImpl)).toEqual({
      ok: false,
      reason: 'not-cash-habibi',
    });
  });

  it('maps a network failure to unreachable', async () => {
    const fetchImpl = async () => {
      throw new TypeError('fetch failed');
    };
    expect(await checkServer('https://demo.example.com', fetchImpl)).toEqual({
      ok: false,
      reason: 'unreachable',
    });
  });
});
