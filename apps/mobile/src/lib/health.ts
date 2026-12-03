import { ApiError, createHttp } from '@cash-habibi/api-client';

/**
 * Checks a normalized server URL against the unauthenticated liveness endpoint.
 * /healthz answers `{ status: "ok", version: "vX.Y.Z" }` on a Cash-habibi server.
 * The transport (timeout, typed errors) comes from @cash-habibi/api-client, the one
 * package every API call in this app goes through (#435).
 */
export type ServerCheck =
  | { ok: true; version: string }
  | { ok: false; reason: 'unreachable' | 'bad-status' | 'not-cash-habibi' };

export async function checkServer(
  baseUrl: string,
  fetchImpl: typeof fetch = fetch,
  timeoutMs = 10_000,
): Promise<ServerCheck> {
  const http = createHttp({ fetchFn: fetchImpl, timeoutMs });
  let body: { status?: unknown; version?: unknown };
  try {
    body = await http.request(`${baseUrl}/healthz`, {
      headers: { accept: 'application/json' },
    });
  } catch (err) {
    if (err instanceof ApiError) return { ok: false, reason: 'bad-status' };
    // A 200 that is not JSON is some other server answering on that URL.
    if (err instanceof SyntaxError) return { ok: false, reason: 'not-cash-habibi' };
    return { ok: false, reason: 'unreachable' };
  }
  if (body?.status === 'ok' && typeof body.version === 'string')
    return { ok: true, version: body.version };
  return { ok: false, reason: 'not-cash-habibi' };
}
