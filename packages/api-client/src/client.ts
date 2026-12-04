import { ApiError, createHttp, type HttpOptions } from './http.js';

/**
 * The authenticated client for /api/v1. Adds the bearer header, JSON bodies, and
 * refresh-on-401: when a request is rejected as unauthorized, the client's refresh
 * callback runs once (concurrent 401s share it), and the request is retried exactly once
 * with the new token. `refresh` is expected to store the new access token wherever
 * `getAccessToken` reads it, and return null when the session is unrecoverable.
 */
export interface ClientOptions extends HttpOptions {
  /** Absolute API root, e.g. `https://ledger.example.com/api/v1`. */
  baseUrl: string;
  getAccessToken: () => string | null;
  /** Called on a 401 to rotate the session. Returns the new access token, or null. */
  refresh?: () => Promise<string | null>;
}

export interface ApiClient {
  request<T>(method: string, path: string, body?: unknown): Promise<T>;
  get<T>(path: string): Promise<T>;
  post<T>(path: string, body?: unknown): Promise<T>;
  put<T>(path: string, body?: unknown): Promise<T>;
  patch<T>(path: string, body?: unknown): Promise<T>;
  delete<T>(path: string): Promise<T>;
}

export function createClient(options: ClientOptions): ApiClient {
  const http = createHttp(options);
  const baseUrl = options.baseUrl.replace(/\/+$/, '');
  // Single-flight: every 401 that arrives while a refresh is in flight awaits the same one.
  let refreshing: Promise<string | null> | undefined;

  async function request<T>(method: string, path: string, body?: unknown, retried = false): Promise<T> {
    const headers: Record<string, string> = { accept: 'application/json' };
    const token = options.getAccessToken();
    if (token) headers.authorization = `Bearer ${token}`;
    if (body !== undefined) headers['content-type'] = 'application/json';
    try {
      return await http.request<T>(`${baseUrl}${path}`, {
        method,
        headers,
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
    } catch (err) {
      if (err instanceof ApiError && err.status === 401 && options.refresh && !retried) {
        refreshing ??= options.refresh().finally(() => {
          refreshing = undefined;
        });
        if (await refreshing) return request(method, path, body, true);
      }
      throw err;
    }
  }

  return {
    request: <T>(method: string, path: string, body?: unknown) => request<T>(method, path, body),
    get: <T>(path: string) => request<T>('GET', path),
    post: <T>(path: string, body?: unknown) => request<T>('POST', path, body),
    put: <T>(path: string, body?: unknown) => request<T>('PUT', path, body),
    patch: <T>(path: string, body?: unknown) => request<T>('PATCH', path, body),
    delete: <T>(path: string) => request<T>('DELETE', path),
  };
}
