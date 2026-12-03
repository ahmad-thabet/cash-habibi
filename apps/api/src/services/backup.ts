import { spawn } from 'node:child_process';
import { mkdir, readdir, rename, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { and, desc, eq } from 'drizzle-orm';
import { v7 as uuidv7 } from 'uuid';
import { sql } from 'drizzle-orm';
import type { Config } from '../config.js';
import type { Db } from '../db/client.js';
import { backupRuns, backupSettings, notificationChannels, users } from '../db/schema.js';
import { HttpError } from '../problem.js';
import { appCrypto } from './crypto.js';
import { encodeBackup, keyFingerprint } from './backupFile.js';
import { sendTo } from './notifications.js';

export type BackupKind = 'scheduled' | 'manual' | 'safety';
const MAX_DUMP_BYTES = 512 * 1024 * 1024;
const DIR_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const FILE_RE = /^ledger-\d{8}T\d{6}Z(-[a-z]+)?\.ledgerbak$/;

export interface BackupSettingsInput {
  enabled?: boolean | undefined;
  frequency?: 'daily' | 'weekly' | undefined;
  retention?: number | undefined;
  directory?: string | undefined;
  encrypt?: boolean | undefined;
  passphrase?: string | undefined;
  acknowledgeUnencrypted?: boolean | undefined;
}

const defaults = {
  enabled: false,
  frequency: 'daily',
  retention: 7,
  directory: '',
  encrypt: true,
} as const;

export async function getSettings(db: Db, userId: string) {
  const [r] = await db.select().from(backupSettings).where(eq(backupSettings.userId, userId));
  return { ...defaults, ...(r ?? {}), hasPassphrase: Boolean(r?.passphrase) };
}

export async function putSettings(db: Db, userId: string, i: BackupSettingsInput) {
  const cur = await getSettings(db, userId);
  const next = {
    enabled: i.enabled ?? cur.enabled,
    frequency: i.frequency ?? cur.frequency,
    retention: i.retention ?? cur.retention,
    directory: i.directory ?? cur.directory,
    encrypt: i.encrypt ?? cur.encrypt,
  };
  if (next.directory && !DIR_RE.test(next.directory))
    throw new HttpError(422, 'Folder name may use letters, digits, dot, dash and underscore only');
  if (!next.encrypt && !i.acknowledgeUnencrypted && cur.encrypt)
    throw new HttpError(422, 'An unencrypted backup needs an explicit acknowledgement');
  if (i.passphrase !== undefined && i.passphrase.length < 12)
    throw new HttpError(422, 'Passphrase must be at least 12 characters');
  const hasPass = Boolean(i.passphrase) || cur.hasPassphrase;
  if (next.encrypt && next.enabled && !hasPass)
    throw new HttpError(422, 'Set a backup passphrase before enabling encrypted backups');
  const pass = i.passphrase ? { passphrase: appCrypto().encrypt(i.passphrase) } : {};
  await db
    .insert(backupSettings)
    .values({ userId, ...next, ...pass })
    .onConflictDoUpdate({
      target: backupSettings.userId,
      set: { ...next, ...pass, updatedAt: new Date().toISOString() },
    });
  return getSettings(db, userId);
}

export const backupFolder = (config: Pick<Config, 'BACKUP_DIR'>, directory: string) =>
  path.resolve(config.BACKUP_DIR, directory);

function runPgDump(url: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const p = spawn('pg_dump', ['-Fc', '--no-owner', `--dbname=${url}`], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const out: Buffer[] = [];
    let size = 0;
    let err = '';
    p.stdout.on('data', (b: Buffer) => {
      size += b.length;
      if (size > MAX_DUMP_BYTES) {
        p.kill();
        reject(new Error('Database is too large for an in-app backup'));
      } else out.push(b);
    });
    p.stderr.on('data', (b: Buffer) => (err += b.toString()));
    p.on('error', (e) => reject(new Error(`pg_dump could not start: ${e.message}`)));
    p.on('close', (code) =>
      code === 0
        ? resolve(Buffer.concat(out))
        : reject(new Error(`pg_dump failed: ${err.trim().slice(-300)}`)),
    );
  });
}

async function schemaVersion(db: Db): Promise<number> {
  const r = await db.execute<{ n: string }>(
    sql`select count(*)::text n from drizzle.__drizzle_migrations`,
  );
  return Number(r.rows[0]?.n ?? 0);
}

async function counts(db: Db): Promise<Record<string, number>> {
  const r = await db.execute<{ t: string; n: string }>(sql`
    select 'users' t, count(*)::text n from users
    union all select 'accounts', count(*)::text from accounts
    union all select 'transactions', count(*)::text from transactions
    union all select 'categories', count(*)::text from categories
    union all select 'payees', count(*)::text from payees
    union all select 'scheduledPayments', count(*)::text from scheduled_payments
    union all select 'investmentEvents', count(*)::text from investment_events`);
  return Object.fromEntries(r.rows.map((x) => [x.t, Number(x.n)]));
}

async function notifyFailure(db: Db, userId: string, error: string) {
  const chans = await db
    .select()
    .from(notificationChannels)
    .where(and(eq(notificationChannels.userId, userId), eq(notificationChannels.isActive, true)));
  for (const c of chans)
    try {
      await sendTo(c, { title: 'Cash-habibi backup failed', body: error.slice(0, 300) });
    } catch {
      /* the failure is still shown in Settings */
    }
}

/** Writes one backup file, records the run, applies retention. Never throws for a failed dump: the run is recorded as failed. */
export async function createBackup(
  db: Db,
  config: Pick<Config, 'DATABASE_URL' | 'BACKUP_DIR' | 'APP_VERSION' | 'ENCRYPTION_KEY'>,
  userId: string,
  kind: BackupKind,
  now: Date = new Date(),
) {
  const s = await getSettings(db, userId);
  const id = uuidv7();
  const startedAt = now.toISOString();
  const encrypted = s.encrypt;
  const fail = async (error: string) => {
    await db.insert(backupRuns).values({
      id,
      userId,
      kind,
      status: 'failed',
      encrypted,
      error,
      startedAt,
      finishedAt: new Date().toISOString(),
    });
    if (kind !== 'manual') await notifyFailure(db, userId, error);
    return { id, status: 'failed' as const, error };
  };
  try {
    let pass: string | null = null;
    if (encrypted) {
      const [row] = await db.select().from(backupSettings).where(eq(backupSettings.userId, userId));
      if (!row?.passphrase) return fail('No backup passphrase is set');
      pass = appCrypto().decrypt<string>(row.passphrase);
    }
    const dump = await runPgDump(config.DATABASE_URL);
    const file = encodeBackup(
      {
        createdAt: startedAt,
        appVersion: config.APP_VERSION,
        schemaVersion: await schemaVersion(db),
        counts: await counts(db),
        keyCheck: keyFingerprint(config.ENCRYPTION_KEY),
      },
      dump,
      pass,
    );
    const dir = backupFolder(config, s.directory);
    await mkdir(dir, { recursive: true });
    const stamp = startedAt.replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
    const name = `ledger-${stamp}${kind === 'safety' ? '-safety' : ''}.ledgerbak`;
    await writeFile(path.join(dir, `${name}.tmp`), file, { mode: 0o600 });
    await rename(path.join(dir, `${name}.tmp`), path.join(dir, name));
    await db.insert(backupRuns).values({
      id,
      userId,
      kind,
      status: 'ok',
      fileName: name,
      sizeBytes: file.length,
      encrypted,
      startedAt,
      finishedAt: new Date().toISOString(),
    });
    await applyRetention(dir, s.retention);
    return { id, status: 'ok' as const, fileName: name, sizeBytes: file.length };
  } catch (e) {
    return fail((e as Error).message);
  }
}

/** Keeps the newest `keep` regular backups; safety backups are never deleted automatically. */
export async function applyRetention(dir: string, keep: number): Promise<void> {
  const names = (await readdir(dir))
    .filter((n) => FILE_RE.test(n) && !n.includes('-safety'))
    .sort();
  for (const n of names.slice(0, Math.max(0, names.length - keep))) await unlink(path.join(dir, n));
}

export async function listRuns(db: Db, userId: string, limit = 20) {
  return db
    .select()
    .from(backupRuns)
    .where(eq(backupRuns.userId, userId))
    .orderBy(desc(backupRuns.startedAt))
    .limit(limit);
}

export async function backupStatus(db: Db, userId: string) {
  const runs = await listRuns(db, userId, 20);
  const dto = (r: (typeof runs)[number]) => ({
    id: r.id,
    kind: r.kind,
    status: r.status,
    fileName: r.fileName,
    sizeBytes: r.sizeBytes,
    encrypted: r.encrypted,
    error: r.error,
    startedAt: r.startedAt,
  });
  return {
    settings: await getSettings(db, userId),
    lastSuccess: runs.find((r) => r.status === 'ok')
      ? dto(runs.find((r) => r.status === 'ok')!)
      : null,
    lastFailure: runs.find((r) => r.status === 'failed')
      ? dto(runs.find((r) => r.status === 'failed')!)
      : null,
    runs: runs.map(dto),
  };
}

/** Hourly tick: runs the backup for every user whose schedule is due. The last attempt, ok or failed, resets the clock so a broken setup is not retried hourly. */
export async function runBackupJob(
  db: Db,
  config: Pick<Config, 'DATABASE_URL' | 'BACKUP_DIR' | 'APP_VERSION' | 'ENCRYPTION_KEY'>,
  now: Date = new Date(),
): Promise<{ ran: string[] }> {
  const ran: string[] = [];
  const due = await db.select().from(backupSettings).where(eq(backupSettings.enabled, true));
  for (const s of due) {
    const [u] = await db.select({ id: users.id }).from(users).where(eq(users.id, s.userId));
    if (!u) continue;
    const [last] = await listRuns(db, s.userId, 1);
    const gap = (s.frequency === 'weekly' ? 7 : 1) * 24 * 60 * 60 * 1000 - 5 * 60 * 1000;
    if (last && now.getTime() - new Date(last.startedAt).getTime() < gap) continue;
    await createBackup(db, config, s.userId, 'scheduled', now);
    ran.push(s.userId);
  }
  return { ran };
}
