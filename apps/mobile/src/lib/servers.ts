import { storeKey, type KeyValueStore } from './secure-store';

/**
 * #436: the saved-server list and per-server session tokens, on top of the secure store.
 * The list itself is not a secret but lives in the same store so there is exactly one
 * place that knows about server state.
 */
export interface SavedServer {
  url: string;
  addedAt: string;
  lastUsedAt?: string;
}

export interface SessionTokens {
  accessToken: string;
  refreshToken: string;
}

const LIST_KEY = 'servers.v1';
const tokensKey = (url: string) => `tokens.${storeKey(url)}`;

export class ServerStore {
  constructor(private readonly store: KeyValueStore) {}

  async list(): Promise<SavedServer[]> {
    const raw = await this.store.getItem(LIST_KEY);
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw) as unknown;
      return Array.isArray(parsed) ? (parsed as SavedServer[]) : [];
    } catch {
      return [];
    }
  }

  /** Adds or updates a server (matched by URL) and marks it just-used. */
  async save(url: string): Promise<SavedServer[]> {
    const list = await this.list();
    const now = new Date().toISOString();
    const existing = list.find((s) => s.url === url);
    const next = [
      { url, addedAt: existing?.addedAt ?? now, lastUsedAt: now },
      ...list.filter((s) => s.url !== url),
    ];
    await this.store.setItem(LIST_KEY, JSON.stringify(next));
    return next;
  }

  async remove(url: string): Promise<void> {
    const list = await this.list();
    await this.store.setItem(LIST_KEY, JSON.stringify(list.filter((s) => s.url !== url)));
    await this.store.deleteItem(tokensKey(url));
  }

  async saveTokens(url: string, tokens: SessionTokens): Promise<void> {
    await this.store.setItem(tokensKey(url), JSON.stringify(tokens));
  }

  async tokens(url: string): Promise<SessionTokens | null> {
    const raw = await this.store.getItem(tokensKey(url));
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw) as SessionTokens;
      return typeof parsed.accessToken === 'string' && typeof parsed.refreshToken === 'string'
        ? parsed
        : null;
    } catch {
      return null;
    }
  }

  async clearTokens(url: string): Promise<void> {
    await this.store.deleteItem(tokensKey(url));
  }
}
