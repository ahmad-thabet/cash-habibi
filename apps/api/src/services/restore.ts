import { spawn } from 'node:child_process';
import { open, readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { sql } from 'drizzle-orm';
import type { Config } from '../config.js';
import type { Database } from '../db/client.js';
import { runMigrations } from '../db/migrate.js';
import { HttpError } from '../problem.js';
import { backupFolder, createBackup, getSettings } from './backup.js';
import { decodeBackup, readHeader, type BackupHeader } from './backupFile.js';

type RestoreConfig = Pick<Config, 'DATABASE_URL' | 'BACKUP_DIR' | 'APP_VERSION'>;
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
    canRestore: !newer && (!header.encrypted || passphraseOk === true),
    warnings: [...(newer ? ['newerSchema'] : []), 'encryptionKey', 'attachments', 'replacesAll'],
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
 * forward afterwards. If the load fails after the wipe, the safety backup named in the error is the way back.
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
      'This backup was made by a newer version of Ledger. Update Ledger first, then restore.',
    );
  try {
    await pgRun('pg_restore', ['--list'], dump);
  } catch {
    throw new HttpError(422, 'The backup file is damaged and cannot be restored');
  }
  const safety = await createBackup(db, config, userId, 'safety');
  if (safety.status !== 'ok')
    throw new HttpError(500, `Restore stopped: the safety backup failed (${safety.error})`);
  const client = await database.pool.connect();
  try {
    await client.query('drop schema if exists drizzle cascade');
    await client.query('drop schema if exists public cascade');
    await client.query('create schema public');
  } finally {
    client.release();
  }
  try {
    await pgRun(
      'pg_restore',
      ['--no-owner', '--exit-on-error', `--dbname=${config.DATABASE_URL}`],
      dump,
    );
  } catch (e) {
    throw new HttpError(
      500,
      `Restore failed after clearing the database. Restore the safety backup ${safety.fileName} from the backup folder. ${(e as Error).message}`,
    );
  }
  await runMigrations(database.pool);
  return { restored: true, safetyFile: safety.fileName, schemaVersion: header.schemaVersion };
}
