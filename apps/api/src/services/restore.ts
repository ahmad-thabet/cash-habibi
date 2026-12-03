import { spawn } from 'node:child_process';
import { open, readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { asc, sql } from 'drizzle-orm';
import { v7 as uuidv7 } from 'uuid';
import type { Config } from '../config.js';
import type { Database } from '../db/client.js';
import { runMigrations } from '../db/migrate.js';
import { activityLog, users } from '../db/schema.js';
import { HttpError } from '../problem.js';
import { backupFolder, createBackup, getSettings } from './backup.js';
import { decodeBackup, keyFingerprint, readHeader, type BackupHeader } from './backupFile.js';

type RestoreConfig = Pick<Config, 'DATABASE_URL' | 'BACKUP_DIR' | 'APP_VERSION' | 'ENCRYPTION_KEY'>;
const FILE_RE = /^ledger-\d{8}T\d{6}Z(-[a-z]+)?\.ledgerbak$/;
export const RESTORE_CONFIRMATION = 'RESTORE';

async function readHead(file: string): Promise<BackupHeader | null> {
  const fh = await open(file, 'r');
  try {
    const buf = Buffer.alloc(64 * 1024);
    const { bytesRead } = await fh.read(buf, 0, buf.length, 0);
    return readHeader(buf.subarray(0, bytesRead)).header;
  } catch {
    return null;
  } finally {
    await fh.close();
  }
}

/** Backup files in the user's backup folder, newest first, with their headers (no passphrase needed). */
export async function listBackupFiles(db: Database['db'], config: RestoreConfig, userId: string) {
  const dir = backupFolder(config, (await getSettings(db, userId)).directory);
  const names = await readdir(dir)
    .then((all) => all.filter((n) => FILE_RE.test(n)))
    .catch(() => [] as string[]);
  const out = [];
  for (const n of names.sort().reverse()) {
    const header = await readHead(path.join(dir, n));
    if (header) out.push({ fileName: n, sizeBytes: (await stat(path.join(dir, n))).size, header });
  }
  return out;
}

async function currentSchemaVersion(db: Database['db']): Promise<number> {
  const r = await db.execute<{ n: string }>(
    sql`select count(*)::text n from drizzle.__drizzle_migrations`,
  );
  return Number(r.rows[0]?.n ?? 0);
}

async function loadFile(
  db: Database['db'],
  config: RestoreConfig,
  userId: string,
  fileName: string,
) {
  if (!FILE_RE.test(fileName)) throw new HttpError(422, 'Unknown backup file');
  const dir = backupFolder(config, (await getSettings(db, userId)).directory);
  try {
    return await readFile(path.join(dir, fileName));
  } catch {
    throw new HttpError(404, 'Backup file not found');
  }
}

/** Validation preview: version, date, counts, and whether the file can be restored. Opens the payload only when a passphrase is given. */
export async function previewRestore(
  db: Database['db'],
  config: RestoreConfig,
  userId: string,
  fileName: string,
  passphrase: string | null,
) {
  const file = await loadFile(db, config, userId, fileName);
  let header: BackupHeader;
  try {
    header = readHeader(file).header;
  } catch (e) {
    throw new HttpError(422, (e as Error).message);
  }
  const current = await currentSchemaVersion(db);
  const newer = header.schemaVersion > current;
  // A16: a backup made under another ENCRYPTION_KEY must be refused, not restored into garbage.
  // Old backups without the fingerprint keep the generic "same key" warning.
  const keyOk = header.keyCheck ? header.keyCheck === keyFingerprint(config.ENCRYPTION_KEY) : null;
  let passphraseOk: boolean | null = null;
  if (header.encrypted && passphrase) {
    try {
      decodeBackup(file, passphrase);
      passphraseOk = true;
    } catch {
      passphraseOk = false;
    }
  }
  return {
    fileName,
    header,
    currentSchemaVersion: current,
    newerThanApp: newer,
    needsPassphrase: header.encrypted,
    passphraseOk,
    keyOk,
    canRestore: !newer && keyOk !== false && (!header.encrypted || passphraseOk === true),
    warnings: [
      ...(newer ? ['newerSchema'] : []),
      ...(keyOk === false ? ['encryptionKeyMismatch'] : keyOk === null ? ['encryptionKey'] : []),
      'attachments',
      'replacesAll',
    ],
  };
}

function pgRun(cmd: string, args: string[], input?: Buffer): Promise<string> {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { stdio: [input ? 'pipe' : 'ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    p.stdout!.on('data', (b: Buffer) => (out += b.toString()));
    p.stderr!.on('data', (b: Buffer) => (err += b.toString()));
    p.on('error', (e) => reject(new Error(`${cmd} could not start: ${e.message}`)));
    p.on('close', (code) =>
      code === 0 ? resolve(out) : reject(new Error(`${cmd} failed: ${err.trim().slice(-300)}`)),
    );
    if (input) {
      p.stdin!.on('error', () => undefined);
      p.stdin!.end(input);
    }
  });
}

/**
 * Replaces the whole database with a backup. Order: typed confirmation, newer-schema refusal, passphrase check,
 * archive check, automatic safety backup of the current state, then wipe and load. Older backups are migrated
 * forward afterwards. The wipe and load run in one transaction, so a failed load changes nothing.
 */
export async function restoreBackup(
  database: Database,
  config: RestoreConfig,
  userId: string,
  i: { fileName: string; passphrase: string | null; confirm: string },
) {
  if (i.confirm !== RESTORE_CONFIRMATION)
    throw new HttpError(422, `Type ${RESTORE_CONFIRMATION} to confirm the restore`);
  const db = database.db;
  const file = await loadFile(db, config, userId, i.fileName);
  let header: BackupHeader;
  let dump: Buffer;
  try {
    ({ header, dump } = decodeBackup(file, i.passphrase));
  } catch (e) {
    throw new HttpError(422, (e as Error).message);
  }
  if (header.schemaVersion > (await currentSchemaVersion(db)))
    throw new HttpError(
      422,
      'This backup was made by a newer version of Cash-habibi. Update Cash-habibi first, then restore.',
    );
  if (header.keyCheck && header.keyCheck !== keyFingerprint(config.ENCRYPTION_KEY))
    throw new HttpError(
      422,
      'This backup was made with a different ENCRYPTION_KEY. Restoring it would make encrypted fields unreadable. Set the ENCRYPTION_KEY the backup was made with, then restore.',
    );
  try {
    await pgRun('pg_restore', ['--list'], dump);
  } catch {
    throw new HttpError(422, 'The backup file is damaged and cannot be restored');
  }
  const safety = await createBackup(db, config, userId, 'safety');
  if (safety.status !== 'ok')
    throw new HttpError(500, `Restore stopped: the safety backup failed (${safety.error})`);
  // One transaction: clear the old schemas and load the dump, so a failure leaves the current data untouched.
  // The dump is converted to SQL and loaded with psql, which also lets a newer pg_dump client talk to this server.
  try {
    const sqlText = (await pgRun('pg_restore', ['--no-owner', '-f', '-'], dump))
      .split('\n')
      .filter((l) => l !== 'SET transaction_timeout = 0;')
      .join('\n');
    const script = `drop schema if exists drizzle cascade;\ndrop schema if exists public cascade;\ncreate schema public;\n${sqlText}`;
    await pgRun(
      'psql',
      ['-X', '-q', '--single-transaction', '-v', 'ON_ERROR_STOP=1', '-f', '-', config.DATABASE_URL],
      Buffer.from(script, 'utf8'),
    );
  } catch (e) {
    throw new HttpError(
      500,
      `Restore failed and nothing was changed. A safety backup was saved as ${safety.fileName}. ${(e as Error).message}`,
    );
  }
  await runMigrations(database.pool);
  // One log entry for the whole restore (#383). The dump loads its rows before it recreates the
  // activity triggers, so the load itself does not flood the log. The entry lands in the restored
  // database, attributed to its owner (the restoring admin may not exist in the backup's user set).
  const [owner] = await db.select({ id: users.id }).from(users).orderBy(asc(users.createdAt)).limit(1);
  if (owner)
    await db.insert(activityLog).values({
      id: uuidv7(),
      userId: owner.id,
      entityType: 'backup',
      entityId: owner.id,
      action: 'update',
      actor: 'user',
      after: {
        restoredFrom: i.fileName,
        safetyFile: safety.fileName,
        schemaVersion: header.schemaVersion,
      },
    });
  return { restored: true, safetyFile: safety.fileName, schemaVersion: header.schemaVersion };
}
