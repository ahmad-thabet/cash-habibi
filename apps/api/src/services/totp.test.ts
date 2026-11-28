import { describe, expect, it } from 'vitest';
import { base32Decode, base32Encode, newRecoveryCodes, totpCode, verifyTotp } from './totp.js';

// RFC 6238 appendix B, SHA-1, secret "12345678901234567890"
const secret = base32Encode(Buffer.from('12345678901234567890'));
describe('totp', () => {
  it('matches the RFC 6238 test vectors', () => {
    expect(totpCode(secret, Math.floor(59 / 30), 8)).toBe('94287082');
    expect(totpCode(secret, Math.floor(1111111109 / 30), 8)).toBe('07081804');
    expect(totpCode(secret, Math.floor(20000000000 / 30), 8)).toBe('65353130');
  });
  it('base32 round-trips', () => {
    expect(base32Decode(base32Encode(Buffer.from('hello world')))).toEqual(
      Buffer.from('hello world'),
    );
    expect(() => base32Decode('1!')).toThrow();
  });
  it('accepts one step of drift, refuses far codes and malformed input', () => {
    const t = 1_700_000_000_000,
      step = Math.floor(t / 30000);
    const code = (s: number) => totpCode(secret, s);
    expect(verifyTotp(secret, code(step), t, null)).toBe(step);
    expect(verifyTotp(secret, code(step - 1), t, null)).toBe(step - 1);
    expect(verifyTotp(secret, code(step + 1), t, null)).toBe(step + 1);
    expect(verifyTotp(secret, code(step + 3), t, null)).toBeNull();
    expect(verifyTotp(secret, '12345', t, null)).toBeNull();
    expect(verifyTotp(secret, 'abcdef', t, null)).toBeNull();
  });
  it('refuses a replayed step', () => {
    const t = 1_700_000_000_000,
      step = Math.floor(t / 30000);
    expect(verifyTotp(secret, totpCode(secret, step), t, step)).toBeNull();
    expect(verifyTotp(secret, totpCode(secret, step), t, step - 1)).toBe(step);
  });
  it('recovery codes are unique and only their hashes are kept', () => {
    const { codes, hashes } = newRecoveryCodes();
    expect(new Set(codes).size).toBe(8);
    expect(hashes.join()).not.toContain(codes[0]);
  });
});
