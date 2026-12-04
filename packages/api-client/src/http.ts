/**
 * Low-level HTTP transport for Cash-habibi clients: JSON in and out, RFC 9457 problem
 * details as typed errors, and a per-request timeout. Pure TS with no framework imports,
 * so it runs the same in React Native, Node and browsers.
 */

/** RFC 9457 problem-details body, as the API's error handler sends it. */
export interface ProblemDetails {
  type?: string;
  title?: string;
  status?: number;
  detail?: string;
  errors?: unknown;
  [extension: string]: unknown;
}

/** The server answered with a non-2xx status. `problem` is set when it sent problem+json. */
export class ApiError extends Error {
  readonly problem: ProblemDetails | undefined;

  constructor(
    readonly status: number,
    problem: ProblemDetails | undefined,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
    this.problem = problem;
  }
}

/** The request took longer than the configured timeout and was aborted. */
export class TimeoutError extends Error {
  constructor(readonly timeoutMs: number) {
    super(`Request timed out after ${timeoutMs}ms`);
    this.name = 'TimeoutError';
  }
}

/** The request never got a response: offline, DNS, TLS, refused. */
export class NetworkError extends Error {
  constructor(cause: unknown) {
    super('The server could not be reached', { cause });
    this.name = 'NetworkError';
  }
}

export interface HttpOptions {
  /** Injectable for tests; defaults to the global fetch. */
  fetchFn?: typeof fetch;
  /** Per-request timeout in milliseconds. Defaults to 15s. */
  timeoutMs?: number;
}

export interface Http {
  /** Fetches JSON. Resolves undefined for 204/empty bodies; throws Api/Timeout/NetworkError otherwise. */
  request<T>(url: string, init?: RequestInit): Promise<T>;
}

export function createHttp(options: HttpOptions = {}): Http {
  const fetchFn = options.fetchFn ?? fetch;
  const timeoutMs = options.timeoutMs ?? 15_000;
  return {
    async request<T>(url: string, init?: RequestInit): Promise<T> {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      let res: Response;
      try {
        res = await fetchFn(url, { ...init, signal: controller.signal });
      } catch (err) {
        if (controller.signal.aborted) throw new TimeoutError(timeoutMs);
        throw new NetworkError(err);
      } finally {
        clearTimeout(timer);
      }
      if (res.status === 204) return undefined as T;
      const isProblem = (res.headers.get('content-type') ?? '').includes('application/problem+json');
      if (!res.ok) {
        let problem: ProblemDetails | undefined;
        if (isProblem) {
          try {
            problem = (await res.json()) as ProblemDetails;
          } catch {
            problem = undefined;
          }
        }
        throw new ApiError(
          res.status,
          problem,
          problem?.detail ?? problem?.title ?? `Request failed with status ${res.status}`,
        );
      }
      const text = await res.text();
      if (text === '') return undefined as T;
      return JSON.parse(text) as T;
    },
  };
}
