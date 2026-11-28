import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

/**
 * App-level encryption for sensitive jsonb columns (AES-256-GCM, key from ENCRYPTION_KEY).
 * A stored value is `{ "v": 1, "enc": "<base64 iv|tag|ciphertext>" }`, so psql shows only ciphertext.
 * Plaintext values written before M7 (no "enc" marker) still read back and are encrypted on their next write.
 */
export interface Crypto {
  encrypt(value: unknown): { v: 1; enc: string };
  decrypt<T = unknown>(stored: unknown): T;
}

export function createCrypto(keyBase64: string): Crypto {
  const key = Buffer.from(keyBase64, 'base64');
  if (key.length !== 32) throw new Error('ENCRYPTION_KEY must decode to 32 bytes');
  return {
    encrypt(value) {
      const iv = randomBytes(12);
      const c = createCipheriv('aes-256-gcm', key, iv);
      const ct = Buffer.concat([c.update(JSON.stringify(value), 'utf8'), c.final()]);
      return { v: 1, enc: Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64') };
    },
    decrypt<T>(stored: unknown): T {
      const s = stored as { v?: number; enc?: string } | null;
      if (!s || typeof s !== 'object' || typeof s.enc !== 'string') return stored as T; // legacy plaintext
      const raw = Buffer.from(s.enc, 'base64');
      const d = createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12));
      d.setAuthTag(raw.subarray(12, 28));
      try {
        return JSON.parse(
          Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString('utf8'),
        ) as T;
      } catch {
        throw new Error('Cannot decrypt a stored value: wrong ENCRYPTION_KEY or corrupted data');
      }
    },
  };
}

let current: Crypto | undefined;
/** Set once at boot (buildApp) from ENCRYPTION_KEY. */
export const configureCrypto = (keyBase64: string): void => {
  current = createCrypto(keyBase64);
};
export function appCrypto(): Crypto {
  if (!current) throw new Error('Encryption is not configured');
  return current;
}
