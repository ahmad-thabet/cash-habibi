import { ApiError, createHttp } from '@cash-habibi/api-client';

/**
 * #436: is this server one this build of the app can talk to? Reads GET /api/v1/meta
 * (added in #434) and checks the advertised API version against what the app supports.
 */
export const SUPPORTED_API_VERSIONS = ['v1'] as const;

export interface ServerMeta {
  version: string;
  apiVersion: string;
  features?: Record<string, unknown>;
}

export type Compatibility =
  | { ok: true; meta: ServerMeta }
  | { ok: false; reason: 'unreachable' | 'not-cash-habibi' | 'api-version'; apiVersion?: string };

export async function checkCompatibility(
  baseUrl: string,
  fetchImpl: typeof fetch = fetch,
  timeoutMs = 10_000,
): Promise<Compatibility> {
  const http = createHttp({ fetchFn: fetchImpl, timeoutMs });
  let meta: ServerMeta;
  try {
    meta = await http.request<ServerMeta>(`${baseUrl}/api/v1/meta`, {
      headers: { accept: 'application/json' },
    });
  } catch (err) {
    if (err instanceof ApiError) return { ok: false, reason: 'not-cash-habibi' };
    return { ok: false, reason: 'unreachable' };
  }
  if (typeof meta?.version !== 'string' || typeof meta?.apiVersion !== 'string')
    return { ok: false, reason: 'not-cash-habibi' };
  if (!(SUPPORTED_API_VERSIONS as readonly string[]).includes(meta.apiVersion))
    return { ok: false, reason: 'api-version', apiVersion: meta.apiVersion };
  return { ok: true, meta };
}
