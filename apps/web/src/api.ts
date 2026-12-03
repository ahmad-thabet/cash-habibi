import i18n from './i18n';

export interface User {
  id: string;
  email: string;
  displayName: string | null;
  baseCurrency: string;
  locale: string;
  timezone: string;
  weekendDays: number[];
  weekStartsOn: number;
  totpEnabled?: boolean;
  role?: 'admin' | 'member';
  notificationAmounts?: boolean;
  /** #391: null until the first-run guide is finished or skipped. */
  onboardedAt?: string | null;
  /** #392: date display format, ISO by default. */
  dateFormat?: 'ymd' | 'dmy' | 'mdy';
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** The message to show for a failed API call: the server's problem detail, or a fallback. */
export const apiErrorMessage = (e: unknown, fallback: string): string =>
  e instanceof ApiError ? e.message : fallback;

let csrfToken: string | undefined;

async function getCsrf(fetchFn: typeof fetch): Promise<string> {
  if (!csrfToken) {
    const res = await fetchFn('/api/v1/auth/csrf', { credentials: 'same-origin' });
    csrfToken = ((await res.json()) as { csrfToken: string }).csrfToken;
  }
  return csrfToken;
}

/** Forget the cached token: it is tied to the session cookie, which changes on login and logout. */
export const resetCsrf = (): void => {
  csrfToken = undefined;
};

/** #402: a write attempted offline is refused with a clear message, never silently queued. */
const refuseOfflineWrites = (method: string): void => {
  if (method !== 'GET' && typeof navigator !== 'undefined' && !navigator.onLine)
    throw new ApiError(0, i18n.t('offlineWriteBlocked'));
};

export async function api<T>(
  method: string,
  path: string,
  body?: unknown,
  fetchFn: typeof fetch = fetch,
): Promise<T> {
  refuseOfflineWrites(method);
  const headers: Record<string, string> = { accept: 'application/json' };
  if (method !== 'GET') {
    headers['x-csrf-token'] = await getCsrf(fetchFn);
    if (body !== undefined) headers['content-type'] = 'application/json';
  }
  const res = await fetchFn(`/api/v1${path}`, {
    method,
    headers,
    credentials: 'same-origin',
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  if (!res.ok) {
    let detail = res.statusText;
    try {
      detail = ((await res.json()) as { detail?: string }).detail ?? detail;
    } catch {
      /* not JSON */
    }
    throw new ApiError(res.status, detail);
  }
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export const fetchMe = (): Promise<User | null> =>
  api<User>('GET', '/me')
    .then((u) => {
      setUserTimezone(u.timezone);
      return u;
    })
    .catch((e: unknown) => {
      if (e instanceof ApiError && e.status === 401) return null;
      throw e;
    });

/** Multipart upload (import preview). The browser sets the multipart boundary; CSRF is sent as a header. */
import { setUserTimezone } from './dates';
export async function upload<T>(path: string, form: FormData): Promise<T> {
  refuseOfflineWrites('POST');
  const res = await fetch(`/api/v1${path}`, {
    method: 'POST',
    headers: { 'x-csrf-token': await getCsrf(fetch), accept: 'application/json' },
    credentials: 'same-origin',
    body: form,
  });
  if (!res.ok) {
    let detail = res.statusText;
    try {
      detail = ((await res.json()) as { detail?: string }).detail ?? detail;
    } catch {
      /* not JSON */
    }
    throw new ApiError(res.status, detail);
  }
  return (await res.json()) as T;
}
