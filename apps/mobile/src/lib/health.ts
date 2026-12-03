/**
 * Checks a normalized server URL against the unauthenticated liveness endpoint.
 * /healthz answers `{ status: "ok", version: "vX.Y.Z" }` on a Cash-habibi server.
 */
export type ServerCheck =
  | { ok: true; version: string }
  | { ok: false; reason: 'unreachable' | 'bad-status' | 'not-cash-habibi' };

export async function checkServer(
  baseUrl: string,
  fetchImpl: typeof fetch = fetch,
  timeoutMs = 10_000,
): Promise<ServerCheck> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let res: Response;
  try {
    res = await fetchImpl(`${baseUrl}/healthz`, {
      signal: controller.signal,
      headers: { accept: 'application/json' },
    });
  } catch {
    return { ok: false, reason: 'unreachable' };
  } finally {
    clearTimeout(timer);
  }
  if (!res.ok) return { ok: false, reason: 'bad-status' };
  let body: unknown;
  try {
    body = await res.json();
  } catch {
    return { ok: false, reason: 'not-cash-habibi' };
  }
  if (
    typeof body === 'object' &&
    body !== null &&
    (body as { status?: unknown }).status === 'ok' &&
    typeof (body as { version?: unknown }).version === 'string'
  ) {
    return { ok: true, version: (body as { version: string }).version };
  }
  return { ok: false, reason: 'not-cash-habibi' };
}
