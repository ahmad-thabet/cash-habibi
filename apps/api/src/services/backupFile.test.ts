import { describe, expect, it } from 'vitest';
import { decodeBackup, encodeBackup, readHeader } from './backupFile.js';

const meta = {
  createdAt: '2026-01-01T00:00:00.000Z',
  appVersion: '1.8.0',
  schemaVersion: 11,
  counts: { accounts: 2 },
};
const dump = Buffer.from('PGDMP fake dump bytes with FAKE-SECRET-NAME');

describe('backup file format (#100)', () => {
  it('round-trips encrypted, hides the payload and previews without the passphrase', () => {
    const f = encodeBackup(meta, dump, 'correct horse battery');
    expect(f.includes('FAKE-SECRET-NAME')).toBe(false);
    expect(readHeader(f).header).toMatchObject({
      encrypted: true,
      schemaVersion: 11,
      counts: { accounts: 2 },
    });
    expect(decodeBackup(f, 'correct horse battery').dump.equals(dump)).toBe(true);
  });
  it('rejects a wrong passphrase, a missing passphrase and tampering', () => {
    const f = encodeBackup(meta, dump, 'correct horse battery');
    expect(() => decodeBackup(f, 'nope')).toThrow(/Wrong passphrase/);
    expect(() => decodeBackup(f, null)).toThrow(/passphrase is required/);
    const t = Buffer.from(f);
    t.writeUInt8(t[t.length - 1]! ^ 1, t.length - 1);
    expect(() => decodeBackup(t, 'correct horse battery')).toThrow(/Wrong passphrase or damaged/);
  });
  it('round-trips unencrypted and refuses non-backup files', () => {
    expect(decodeBackup(encodeBackup(meta, dump, null), null).dump.equals(dump)).toBe(true);
    expect(() => readHeader(Buffer.from('hello world'))).toThrow(/Not a ledger backup/);
    expect(() => readHeader(Buffer.from('{"format":"x"}\nabc'))).toThrow(/Not a ledger backup/);
  });
});
