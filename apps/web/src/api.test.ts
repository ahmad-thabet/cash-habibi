import { describe, expect, it, vi } from 'vitest';
import { api, ApiError, resetCsrf } from './api';

function mockFetch() {
  return vi.fn(async (url: string | URL | Request) => {
    const u = String(url);
    if (u.endsWith('/auth/csrf'))
      return new Response(JSON.stringify({ csrfToken: 'tok' }), { status: 200 });
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  });
}

describe('api client', () => {
  it('sends the CSRF token on writes and not on reads', async () => {
    resetCsrf();
    const f = mockFetch();
    await api('GET', '/me', undefined, f as unknown as typeof fetch);
    expect(f).toHaveBeenCalledTimes(1);
    await api('POST', '/auth/logout', undefined, f as unknown as typeof fetch);
    const call = f.mock.calls.at(-1) as unknown as [string, RequestInit];
    expect((call[1].headers as Record<string, string>)['x-csrf-token']).toBe('tok');
  });
  it('refuses writes while offline, before any request (#402)', async () => {
    resetCsrf();
    const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const f = mockFetch();
    await expect(api('POST', '/transactions', {}, f as unknown as typeof fetch)).rejects.toThrow(
      ApiError,
    );
    await expect(
      api('POST', '/transactions', {}, f as unknown as typeof fetch),
    ).rejects.toMatchObject({ status: 0 });
    expect(f).not.toHaveBeenCalled();
    onLine.mockRestore();
  });

  it('turns problem details into ApiError', async () => {
    resetCsrf();
    const f = vi.fn(async (url: string | URL | Request) =>
      String(url).endsWith('/auth/csrf')
        ? new Response(JSON.stringify({ csrfToken: 't' }))
        : new Response(JSON.stringify({ status: 409, detail: 'Setup is already complete' }), {
            status: 409,
          }),
    );
    await expect(
      api('POST', '/auth/setup', {}, f as unknown as typeof fetch),
    ).rejects.toMatchObject({ status: 409, message: 'Setup is already complete' });
  });
});
