import { describe, expect, it } from 'vitest';
import { createCrypto } from './crypto.js';

const k = (n: number) => Buffer.alloc(32, n).toString('base64');
describe('crypto', () => {
  it('round-trips and never stores plaintext', () => {
    const c = createCrypto(k(1));
    const stored = c.encrypt({ date: 'Posting Date', amount: 'Amt' });
    expect(JSON.stringify(stored)).not.toContain('Posting');
    expect(c.decrypt(stored)).toEqual({ date: 'Posting Date', amount: 'Amt' });
  });
  it('uses a fresh nonce each time', () => {
    const c = createCrypto(k(1));
    expect(c.encrypt('x').enc).not.toBe(c.encrypt('x').enc);
  });
  it('fails loudly with the wrong key or tampered data', () => {
    const stored = createCrypto(k(1)).encrypt({ a: 1 });
    expect(() => createCrypto(k(2)).decrypt(stored)).toThrow(/wrong ENCRYPTION_KEY/);
    const bad = {
      v: 1 as const,
      enc: Buffer.from(
        Buffer.from(stored.enc, 'base64').map((b, i) => (i === 30 ? b ^ 1 : b)),
      ).toString('base64'),
    };
    expect(() => createCrypto(k(1)).decrypt(bad)).toThrow();
  });
  it('reads legacy plaintext values', () => {
    expect(createCrypto(k(1)).decrypt({ date: 'd' })).toEqual({ date: 'd' });
  });
  it('rejects a key of the wrong length', () => {
    expect(() => createCrypto(Buffer.alloc(16).toString('base64'))).toThrow();
  });
});
