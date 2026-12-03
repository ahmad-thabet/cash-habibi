import { describe, expect, it, vi } from 'vitest';
import { createClient } from './client.js';
import { ApiError, NetworkError, TimeoutError, createHttp } from './http.js';

/** A fetch mock returning the given responses in order (or the same one, when given one). */
function mockFetch(
  ...responses: Array<{ status: number; body?: unknown; problem?: boolean } | Error>
) {
  let i = 0;
  return vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => {
    const r = responses[Math.min(i++, responses.length - 1)]!;
    if (r instanceof Error) throw r;
    const headers = new Headers();
    if (r.body !== undefined)
      headers.set('content-type', r.problem ? 'application/problem+json' : 'application/json');
    return new Response(r.body === undefined ? null : JSON.stringify(r.body), {
      status: r.status,
      headers,
    });
  }) as unknown as typeof fetch;
}

const problemBody = {
  type: 'about:blank',
  title: 'Unauthorized',
  status: 401,
  detail: 'The access token is invalid, expired or revoked',
};

describe('createHttp', () => {
  it('parses JSON and resolves undefined for 204', async () => {
    const http = createHttp({ fetchFn: mockFetch({ status: 200, body: { ok: 1 } }, { status: 204 }) });
    expect(await http.request<{ ok: number }>('https://x.test/a')).toEqual({ ok: 1 });
    expect(await http.request('https://x.test/b')).toBeUndefined();
  });

  it('maps problem+json to ApiError with the parsed problem', async () => {
    const http = createHttp({ fetchFn: mockFetch({ status: 401, body: problemBody, problem: true }) });
    const err = await http.request('https://x.test').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    const apiErr = err as ApiError;
    expect(apiErr.status).toBe(401);
    expect(apiErr.problem?.detail).toBe(problemBody.detail);
    expect(apiErr.message).toBe(problemBody.detail);
  });

  it('maps non-problem errors to ApiError with the status', async () => {
    const http = createHttp({ fetchFn: mockFetch({ status: 500 }) });
    const err = await http.request('https://x.test').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).status).toBe(500);
    expect((err as ApiError).problem).toBeUndefined();
  });

  it('maps fetch rejection to NetworkError', async () => {
    const http = createHttp({ fetchFn: mockFetch(new TypeError('fetch failed')) });
    const err = await http.request('https://x.test').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(NetworkError);
  });

  it('aborts slow requests with TimeoutError', async () => {
    const slow = ((_url: string | URL | Request, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () =>
          reject(new DOMException('The operation was aborted', 'AbortError')),
        );
      })) as typeof fetch;
    const http = createHttp({ fetchFn: slow, timeoutMs: 20 });
    const err = await http.request('https://x.test').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(TimeoutError);
  });
});

describe('createClient', () => {
  const base = { baseUrl: 'https://ledger.test/api/v1', getAccessToken: () => 'tok-1' };

  it('joins base URL and path, sends the bearer header and JSON bodies', async () => {
    const f = mockFetch({ status: 200, body: { id: 7 } });
    const client = createClient({ ...base, fetchFn: f });
    await client.post('/accounts', { name: 'Cash' });
    expect(f).toHaveBeenCalledWith('https://ledger.test/api/v1/accounts', {
      method: 'POST',
      headers: { accept: 'application/json', authorization: 'Bearer tok-1', 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Cash' }),
      signal: expect.any(AbortSignal),
    });
  });

  it('omits the bearer header when there is no token', async () => {
    const f = mockFetch({ status: 200, body: {} });
    const client = createClient({ ...base, getAccessToken: () => null, fetchFn: f });
    await client.get('/meta');
    const init = vi.mocked(f).mock.calls[0]![1]!;
    expect((init.headers as Record<string, string>).authorization).toBeUndefined();
  });

  it('on 401 refreshes once and retries with the new token', async () => {
    let token: string | null = 'stale';
    const f = mockFetch({ status: 401, body: problemBody, problem: true }, { status: 200, body: { ok: true } });
    const refresh = vi.fn(async () => {
      token = 'fresh';
      return 'fresh';
    });
    const client = createClient({ baseUrl: base.baseUrl, getAccessToken: () => token, refresh, fetchFn: f });
    const res = await client.get<{ ok: boolean }>('/me');
    expect(res.ok).toBe(true);
    expect(refresh).toHaveBeenCalledTimes(1);
    const second = vi.mocked(f).mock.calls[1]![1]!;
    expect((second.headers as Record<string, string>).authorization).toBe('Bearer fresh');
  });

  it('runs one refresh for concurrent 401s and retries both', async () => {
    let token: string | null = 'stale';
    const f = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      const auth = (init?.headers as Record<string, string>).authorization;
      return auth === 'Bearer fresh'
        ? new Response('{"ok":true}', { status: 200, headers: { 'content-type': 'application/json' } })
        : new Response(JSON.stringify(problemBody), {
            status: 401,
            headers: { 'content-type': 'application/problem+json' },
          });
    }) as unknown as typeof fetch;
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const refresh = vi.fn(async () => {
      await gate; // hold both callers inside the refresh
      token = 'fresh';
      return 'fresh';
    });
    const client = createClient({ baseUrl: base.baseUrl, getAccessToken: () => token, refresh, fetchFn: f });
    const p1 = client.get('/a');
    const p2 = client.get('/b');
    // Both requests have hit their 401 and are parked on the single in-flight refresh.
    await vi.waitFor(() => {
      expect(f).toHaveBeenCalledTimes(2);
      expect(refresh).toHaveBeenCalledTimes(1);
    });
    release();
    await expect(Promise.all([p1, p2])).resolves.toEqual([{ ok: true }, { ok: true }]);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('does not retry more than once', async () => {
    const f = mockFetch({ status: 401, body: problemBody, problem: true });
    const refresh = vi.fn(async () => 'still-bad');
    const client = createClient({ ...base, refresh, fetchFn: f });
    const err = await client.get('/me').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(f).toHaveBeenCalledTimes(2);
  });

  it('surfaces the 401 when refresh cannot recover the session', async () => {
    const f = mockFetch({ status: 401, body: problemBody, problem: true });
    const client = createClient({ ...base, refresh: async () => null, fetchFn: f });
    const err = await client.get('/me').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).status).toBe(401);
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('without a refresh callback a 401 is just an ApiError', async () => {
    const f = mockFetch({ status: 401, body: problemBody, problem: true });
    const client = createClient({ ...base, fetchFn: f });
    await expect(client.get('/me')).rejects.toBeInstanceOf(ApiError);
  });
});
