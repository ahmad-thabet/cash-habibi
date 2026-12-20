import { ApiError, NetworkError, TimeoutError, createClient, createHttp, type ApiClient } from '@cash-habibi/api-client';

import type { AddFormState, AddRequest } from '../add/add-form';
import { submitAdd } from '../add/data';
import type { ServerStore, SessionTokens } from '../lib/servers';

/**
 * #437: the auth session as a small state machine, free of React and RN so the whole
 * lifecycle is unit-testable. Screens subscribe to state; every API call goes through
 * @cash-habibi/api-client (#435).
 *
 *   signedOut --login--> signingIn --ok------> signedIn
 *       ^                  |--totp_required--> twoFactor --ok--> signedIn
 *       |                  |--bad------------> signedOut (with an error for the screen)
 *       +---- revoked/expired refresh, or logout ------------------------------+
 *
 * Silent refresh: the api-client rotates the refresh token on a 401; the callback here
 * persists the rotated pair. A 401 from the refresh endpoint itself means the session was
 * revoked or expired server-side, so tokens are wiped and the app signs out.
 */
export interface SessionUser {
  id: string;
  email: string;
  displayName: string | null;
  totpEnabled: boolean;
}

export type AuthState =
  | { kind: 'signedOut' }
  | { kind: 'signingIn' }
  | { kind: 'twoFactor'; challenge: string; email: string }
  | { kind: 'signedIn'; user: SessionUser };

export type AuthError =
  | 'wrong-credentials'
  | 'wrong-code'
  | 'too-many-attempts'
  | 'unreachable'
  | 'server-error';

export type AuthResult = { ok: true } | { ok: false; error: AuthError };

type QuickAddDraft = { form: AddFormState; uncertain: boolean };
type QuickAddSave =
  | { kind: 'saved' | 'signIn' | 'uncertain' | 'ignored' }
  | { kind: 'rejected'; message: string };

type Listener = (state: AuthState) => void;

interface NativeTokenResponse {
  user: SessionUser;
  tokens: { accessToken: string; accessTokenExpiresIn: number; refreshToken: string };
}

export class AuthSession {
  state: AuthState = { kind: 'signedOut' };
  private tokens: SessionTokens | null = null;
  // In memory only, scoped to this server session and the original user ID.
  private pendingAdd?: { owner: string; draft: QuickAddDraft } | undefined;
  private savingAdd = false;
  private readonly listeners = new Set<Listener>();
  private readonly http;
  private readonly client;

  constructor(
    readonly serverUrl: string,
    private readonly store: ServerStore,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {
    this.http = createHttp({ fetchFn: fetchImpl });
    this.client = createClient({
      baseUrl: `${serverUrl}/api/v1`,
      fetchFn: fetchImpl,
      getAccessToken: () => this.tokens?.accessToken ?? null,
      refresh: () => this.rotateRefresh(),
    });
  }

  /** The authenticated /api/v1 client; the money screens (#438+) read through it. */
  get api(): ApiClient {
    return this.client;
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    listener(this.state);
    return () => this.listeners.delete(listener);
  }

  get quickAdd(): QuickAddDraft | undefined {
    return this.state.kind === 'signedIn' && this.pendingAdd?.owner === this.state.user.id
      ? this.pendingAdd.draft
      : undefined;
  }

  rememberQuickAdd(form: AddFormState): void {
    if (this.state.kind !== 'signedIn' || this.savingAdd || this.quickAdd?.uncertain) return;
    this.pendingAdd = { owner: this.state.user.id, draft: { form: { ...form }, uncertain: false } };
  }

  discardQuickAdd(): void {
    this.pendingAdd = undefined;
  }

  async submitQuickAdd(request: AddRequest): Promise<QuickAddSave> {
    const draft = this.quickAdd;
    if (!draft || this.savingAdd) return { kind: 'ignored' };
    if (draft.uncertain) return { kind: 'uncertain' };
    const pending = this.pendingAdd!;
    this.savingAdd = true;
    try {
      await submitAdd(this.api, request);
      if (this.pendingAdd === pending) this.discardQuickAdd();
      return { kind: 'saved' };
    } catch (err) {
      if (err instanceof ApiError && err.status === 401 && this.state.kind === 'signedOut') {
        return { kind: 'signIn' };
      }
      if (err instanceof ApiError && err.status < 500) return { kind: 'rejected', message: err.message };
      // A missing or failed response cannot tell us whether the server committed the write.
      // Keep it for review and don't resend it, even after signing in again.
      if (this.pendingAdd === pending) pending.draft = { ...draft, uncertain: true };
      return { kind: 'uncertain' };
    } finally {
      this.savingAdd = false;
    }
  }

  private set(state: AuthState): void {
    if (state.kind === 'signedIn' && this.pendingAdd?.owner !== state.user.id) this.discardQuickAdd();
    this.state = state;
    for (const l of this.listeners) l(state);
  }

  private async persist(tokens: SessionTokens): Promise<void> {
    this.tokens = tokens;
    await this.store.saveTokens(this.serverUrl, tokens);
  }

  /** Refresh-token rotation behind the api-client's single-flight. */
  private async rotateRefresh(): Promise<string | null> {
    const current = this.tokens;
    if (!current) return null;
    try {
      const next = await this.http.request<{ accessToken: string; refreshToken: string }>(
        `${this.serverUrl}/api/v1/auth/native/refresh`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json', accept: 'application/json' },
          body: JSON.stringify({ refreshToken: current.refreshToken }),
        },
      );
      await this.persist({ accessToken: next.accessToken, refreshToken: next.refreshToken });
      return next.accessToken;
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        // The server revoked or expired this session: sign out and wipe.
        await this.wipe();
        this.set({ kind: 'signedOut' });
      }
      return null;
    }
  }

  private async wipe(): Promise<void> {
    this.tokens = null;
    await this.store.clearTokens(this.serverUrl);
  }

  private static mapError(err: unknown, fallback: AuthError): AuthError {
    if (err instanceof ApiError) {
      if (err.status === 429) return 'too-many-attempts';
      if (err.status === 401) return fallback;
    }
    if (err instanceof NetworkError || err instanceof TimeoutError) return 'unreachable';
    return 'server-error';
  }

  /** Restores a persisted session after an app restart. */
  async restore(): Promise<void> {
    const stored = await this.store.tokens(this.serverUrl);
    if (!stored) {
      this.set({ kind: 'signedOut' });
      return;
    }
    this.tokens = stored;
    try {
      const user = await this.client.get<SessionUser>('/me');
      this.set({ kind: 'signedIn', user });
    } catch (err) {
      // A network failure keeps the tokens (the next launch retries); anything else the
      // refresh path already handled, including wiping a revoked session.
      if (!(err instanceof NetworkError) && !(err instanceof TimeoutError))
        this.set({ kind: 'signedOut' });
    }
  }

  async login(email: string, password: string, deviceName?: string): Promise<AuthResult> {
    this.set({ kind: 'signingIn' });
    try {
      const res = await this.http.request<NativeTokenResponse>(
        `${this.serverUrl}/api/v1/auth/native/login`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json', accept: 'application/json' },
          body: JSON.stringify({ email, password, ...(deviceName ? { deviceName } : {}) }),
        },
      );
      await this.persist({ accessToken: res.tokens.accessToken, refreshToken: res.tokens.refreshToken });
      this.set({ kind: 'signedIn', user: res.user });
      return { ok: true };
    } catch (err) {
      if (err instanceof ApiError && err.status === 401 && err.problem?.code === 'totp_required') {
        this.set({ kind: 'twoFactor', challenge: String(err.problem.challenge), email });
        return { ok: true };
      }
      this.set({ kind: 'signedOut' });
      return { ok: false, error: AuthSession.mapError(err, 'wrong-credentials') };
    }
  }

  async submitTwoFactor(code: string, deviceName?: string): Promise<AuthResult> {
    if (this.state.kind !== 'twoFactor') return { ok: false, error: 'server-error' };
    const { challenge } = this.state;
    try {
      const res = await this.http.request<NativeTokenResponse>(
        `${this.serverUrl}/api/v1/auth/native/2fa`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json', accept: 'application/json' },
          body: JSON.stringify({ challenge, code, ...(deviceName ? { deviceName } : {}) }),
        },
      );
      await this.persist({ accessToken: res.tokens.accessToken, refreshToken: res.tokens.refreshToken });
      this.set({ kind: 'signedIn', user: res.user });
      return { ok: true };
    } catch (err) {
      return { ok: false, error: AuthSession.mapError(err, 'wrong-code') };
    }
  }

  /** Signs out: tells the server (best effort), then wipes tokens and any cached state. */
  async logout(): Promise<void> {
    this.discardQuickAdd();
    const current = this.tokens;
    if (current) {
      try {
        await this.http.request(`${this.serverUrl}/api/v1/auth/native/logout`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', accept: 'application/json' },
          body: JSON.stringify({ refreshToken: current.refreshToken }),
        });
      } catch {
        // Signing out locally must never fail because the server is unreachable.
      }
    }
    await this.wipe();
    this.set({ kind: 'signedOut' });
  }
}
