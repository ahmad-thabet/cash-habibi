import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';

/**
 * App-level encryption for sensitive jsonb columns (AES-256-GCM, key from ENCRYPTION_KEY).
 * A stored value is `{ "v": 1, "enc": "<base64 iv|tag|ciphertext>" }`, so psql shows only ciphertext.
 * Plaintext values written before M7 (no "enc" marker) still read back and are encrypted on their next write.
 */
export interface Crypto {
  encrypt(value: unknown): { v: 1 | 2; enc: string };
  decrypt<T = unknown>(stored: unknown): T;
}

/**
 * Per-user keys (#109 follow-up): a user's secrets are sealed with a key derived (HKDF-SHA256) from
 * ENCRYPTION_KEY and the user id, stored as `{ v: 2 }`, so one user's data key never opens another's.
 * Values stored as `{ v: 1 }` (instance key, written before per-user keys) still read back and are
 * re-sealed under the user key on their next write.
 */
export interface AppCrypto extends Crypto {
  forUser(userId: string): Crypto;
}

function seal(key: Buffer, v: 1 | 2, value: unknown) {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([c.update(JSON.stringify(value), 'utf8'), c.final()]);
  return { v, enc: Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64') };
}
function open<T>(key: Buffer, enc: string): T {
  const raw = Buffer.from(enc, 'base64');
  const d = createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12));
  d.setAuthTag(raw.subarray(12, 28));
  try {
    return JSON.parse(Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString('utf8')) as T;
  } catch {
    throw new Error('Cannot decrypt a stored value: wrong ENCRYPTION_KEY or corrupted data');
  }
}

export function createCrypto(keyBase64: string): AppCrypto {
  const key = Buffer.from(keyBase64, 'base64');
  if (key.length !== 32) throw new Error('ENCRYPTION_KEY must decode to 32 bytes');
  const userKey = (id: string) =>
    Buffer.from(hkdfSync('sha256', key, 'ledger-user-keys', `user:${id}`, 32));
  return {
    encrypt: (value) => seal(key, 1, value),
    decrypt<T>(stored: unknown): T {
      const s = stored as { v?: number; enc?: string } | null;
      if (!s || typeof s !== 'object' || typeof s.enc !== 'string') return stored as T; // legacy plaintext
      if (s.v === 2) throw new Error('This value is sealed with a user key: use the user crypto');
      return open<T>(key, s.enc);
    },
    forUser(userId) {
      const k = userKey(userId);
      return {
        encrypt: (value) => seal(k, 2, value),
        decrypt<T>(stored: unknown): T {
          const s = stored as { v?: number; enc?: string } | null;
          if (!s || typeof s !== 'object' || typeof s.enc !== 'string') return stored as T;
          return open<T>(s.v === 2 ? k : key, s.enc);
        },
      };
    },
  };
}

let current: AppCrypto | undefined;
/** Set once at boot (buildApp) from ENCRYPTION_KEY. */
export const configureCrypto = (keyBase64: string): void => {
  current = createCrypto(keyBase64);
};
export function appCrypto(): AppCrypto {
  if (!current) throw new Error('Encryption is not configured');
  return current;
}
/** Crypto for one user's secrets (per-user key). */
export const userCrypto = (userId: string): Crypto => appCrypto().forUser(userId);
