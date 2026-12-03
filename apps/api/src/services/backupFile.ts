import { createCipheriv, createDecipheriv, createHmac, randomBytes, scryptSync } from 'node:crypto';

/**
 * `.ledgerbak` layout (ADR 0021): one JSON header line, then the payload (a pg_dump custom-format file,
 * AES-256-GCM encrypted when `header.encrypted`). The header holds only versions and counts, so a preview
 * can be shown without the passphrase.
 */
export const BACKUP_FORMAT = 'ledgerbak-1';

export interface BackupHeader {
  format: typeof BACKUP_FORMAT;
  createdAt: string;
  appVersion: string;
  schemaVersion: number;
  counts: Record<string, number>;
  encrypted: boolean;
  kdf?: { salt: string; iv: string; tag: string };
  /** Fingerprint of the ENCRYPTION_KEY in use when the backup was made (A16/#383); absent on older backups. */
  keyCheck?: string;
}

/**
 * HMAC fingerprint of the ENCRYPTION_KEY. Stored in the backup header so restore can refuse a backup
 * made under a different key before any write, instead of loading silently unreadable fields.
 */
export function keyFingerprint(encryptionKey: string): string {
  return createHmac('sha256', encryptionKey).update('ledger-backup-keycheck-v1').digest('base64');
}

const MAX_HEADER = 64 * 1024;
const key = (pass: string, salt: Buffer) => scryptSync(pass, salt, 32);

export function encodeBackup(
  meta: Omit<BackupHeader, 'format' | 'encrypted' | 'kdf'>,
  dump: Buffer,
  passphrase: string | null,
): Buffer {
  let header: BackupHeader = { format: BACKUP_FORMAT, ...meta, encrypted: false };
  let payload = dump;
  if (passphrase) {
    const salt = randomBytes(16);
    const iv = randomBytes(12);
    const c = createCipheriv('aes-256-gcm', key(passphrase, salt), iv);
    payload = Buffer.concat([c.update(dump), c.final()]);
    header = {
      ...header,
      encrypted: true,
      kdf: {
        salt: salt.toString('base64'),
        iv: iv.toString('base64'),
        tag: c.getAuthTag().toString('base64'),
      },
    };
  }
  return Buffer.concat([Buffer.from(JSON.stringify(header) + '\n', 'utf8'), payload]);
}

/** Reads the header and locates the payload. Throws a plain message for anything that is not a backup file. */
export function readHeader(file: Buffer): { header: BackupHeader; payload: Buffer } {
  const nl = file.indexOf(0x0a);
  if (nl < 2 || nl > MAX_HEADER) throw new Error('Not a ledger backup file');
  let header: BackupHeader;
  try {
    header = JSON.parse(file.subarray(0, nl).toString('utf8')) as BackupHeader;
  } catch {
    throw new Error('Not a ledger backup file');
  }
  if (header.format !== BACKUP_FORMAT || typeof header.schemaVersion !== 'number')
    throw new Error('Not a ledger backup file');
  if (header.encrypted && !header.kdf) throw new Error('Not a ledger backup file');
  return { header, payload: file.subarray(nl + 1) };
}

export function decodeBackup(
  file: Buffer,
  passphrase: string | null,
): { header: BackupHeader; dump: Buffer } {
  const { header, payload } = readHeader(file);
  if (!header.encrypted) return { header, dump: payload };
  if (!passphrase) throw new Error('This backup is encrypted: a passphrase is required');
  const k = header.kdf!;
  try {
    const d = createDecipheriv(
      'aes-256-gcm',
      key(passphrase, Buffer.from(k.salt, 'base64')),
      Buffer.from(k.iv, 'base64'),
    );
    d.setAuthTag(Buffer.from(k.tag, 'base64'));
    return { header, dump: Buffer.concat([d.update(payload), d.final()]) };
  } catch {
    throw new Error('Wrong passphrase or damaged backup file');
  }
}
