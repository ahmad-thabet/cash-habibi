import { createHmac, randomBytes } from 'node:crypto';
import { and, eq, isNull, lt, or, sql } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { users } from '../db/schema.js';
import { sha256Hex, type UserRow } from './auth.js';
import { userCrypto } from './crypto.js';
import { clock } from '../clock.js';

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32Encode(buf: Buffer): string {
  let bits = 0,
    value = 0,
    out = '';
  for (const b of buf) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(s: string): Buffer {
  let bits = 0,
    value = 0;
  const out: number[] = [];
  for (const ch of s.replace(/=+$/, '').toUpperCase()) {
    const i = ALPHABET.indexOf(ch);
    if (i < 0) throw new Error('Invalid base32');
    value = (value << 5) | i;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

export const newTotpSecret = (): string => base32Encode(randomBytes(20));
export const STEP_SECONDS = 30;

/** RFC 6238 over HMAC-SHA1 (RFC 4226 truncation). */
export function totpCode(secretBase32: string, step: number, digits = 6): string {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(step));
  const h = createHmac('sha1', base32Decode(secretBase32)).update(msg).digest();
  const o = h[h.length - 1]! & 15;
  const n = ((h[o]! & 0x7f) << 24) | (h[o + 1]! << 16) | (h[o + 2]! << 8) | h[o + 3]!;
  return (n % 10 ** digits).toString().padStart(digits, '0');
}

/** Accepts the current step and one either side (clock drift). A step at or below `lastStep` is a replay and is refused. */
export function verifyTotp(
  secretBase32: string,
  code: string,
  nowMs: number,
  lastStep: number | null,
): number | null {
  if (!/^\d{6}$/.test(code)) return null;
  const now = Math.floor(nowMs / 1000 / STEP_SECONDS);
  for (const step of [now, now - 1, now + 1]) {
    if (lastStep !== null && step <= lastStep) continue;
    if (totpCode(secretBase32, step) === code) return step;
  }
  return null;
}

export const otpauthUrl = (secret: string, account: string, issuer = 'Cash-habibi'): string =>
  `otpauth://totp/${encodeURIComponent(issuer)}:${encodeURIComponent(account)}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;

export function newRecoveryCodes(n = 8): { codes: string[]; hashes: string[] } {
  const codes = Array.from({ length: n }, () => randomBytes(5).toString('hex'));
  return { codes, hashes: codes.map((c) => sha256Hex(c)) };
}

/** A fresh TOTP code (never reused) or an unused recovery code, which is consumed. */
export async function checkSecondFactor(db: Db, user: UserRow, code: string): Promise<boolean> {
  if (!user.totpSecret) return false;
  const step = verifyTotp(
    userCrypto(user.id).decrypt<string>(user.totpSecret),
    code.trim(),
    clock.ms(),
    user.totpLastStep,
  );
  if (step !== null) {
    // The step is recorded atomically so two requests cannot both spend the same code.
    const r = await db
      .update(users)
      .set({ totpLastStep: step })
      .where(
        and(eq(users.id, user.id), or(isNull(users.totpLastStep), lt(users.totpLastStep, step))),
      )
      .returning({ id: users.id });
    return r.length === 1;
  }
  const hash = sha256Hex(code.trim().toLowerCase());
  const hashes = (user.totpRecovery as string[] | null) ?? [];
  if (!hashes.includes(hash)) return false;
  const r = await db
    .update(users)
    .set({ totpRecovery: hashes.filter((h) => h !== hash) })
    .where(
      and(eq(users.id, user.id), sql`${users.totpRecovery} = ${JSON.stringify(hashes)}::jsonb`),
    )
    .returning({ id: users.id });
  return r.length === 1;
}
