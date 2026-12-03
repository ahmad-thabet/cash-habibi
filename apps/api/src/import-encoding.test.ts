import { describe, expect, it } from 'vitest';
import { decodeStatement } from './services/imports.js';

// #400 (A12): statement decoding - BOMs, BOM-less UTF-16, Arabic windows-1256, manual override.
// Pure unit tests, no database.

const utf16le = (s: string, bom = true) =>
  Buffer.concat([...(bom ? [Buffer.from([0xff, 0xfe])] : []), Buffer.from(s, 'utf16le')]);
const utf16be = (s: string, bom = true) => {
  const le = Buffer.from(s, 'utf16le');
  for (let i = 0; i + 1 < le.length; i += 2) {
    const a = le[i]!;
    le[i] = le[i + 1]!;
    le[i + 1] = a;
  }
  return Buffer.concat([...(bom ? [Buffer.from([0xfe, 0xff])] : []), le]);
};

describe('decodeStatement (#400)', () => {
  it('decodes plain UTF-8', () => {
    const r = decodeStatement(Buffer.from('Date,Amount\n2025-12-31,10.00\n', 'utf8'));
    expect(r.encoding).toBe('utf-8');
    expect(r.text).toContain('2025-12-31');
  });

  it('decodes UTF-8 with BOM and strips it', () => {
    const r = decodeStatement(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('a,b')]));
    expect(r.encoding).toBe('utf-8');
    expect(r.text.charCodeAt(0)).not.toBe(0xfeff);
  });

  it('decodes UTF-16LE and UTF-16BE from their BOMs', () => {
    expect(decodeStatement(utf16le('Date,Amount\n31/12/2025,1.234,50')).encoding).toBe('utf-16le');
    expect(decodeStatement(utf16be('Date,Amount')).encoding).toBe('utf-16be');
    expect(decodeStatement(utf16le('x,y')).text).toBe('x,y');
  });

  it('detects BOM-less UTF-16LE from the NUL pattern', () => {
    const r = decodeStatement(utf16le('Date,Amount,Description\n2025-12-31,42.00,Coffee', false));
    expect(r.encoding).toBe('utf-16le');
    expect(r.text).toContain('Coffee');
  });

  it('detects windows-1256 when the text is Arabic', () => {
    // 'مشتريات' in windows-1256, with CRLF and ASCII around it
    const buf = Buffer.concat([
      Buffer.from('Date,Description\r\n2025-12-31,'),
      Buffer.from([0xe3, 0xd4, 0xca, 0xd1, 0xed, 0xc7, 0xca]),
      Buffer.from('\r\n'),
    ]);
    const r = decodeStatement(buf);
    expect(r.encoding).toBe('windows-1256');
    expect(r.text).toContain('مشتريات');
  });

  it('falls back to windows-1252 for Latin text', () => {
    const r = decodeStatement(Buffer.concat([Buffer.from('caf'), Buffer.from([0xe9])]));
    expect(r.encoding).toBe('windows-1252');
    expect(r.text).toContain('café');
  });

  it('lets an explicit override win over detection', () => {
    const buf = utf16le('a,b');
    const r = decodeStatement(buf, 'windows-1252');
    expect(r.encoding).toBe('windows-1252');
  });
});
