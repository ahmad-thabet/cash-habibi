import { mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { activityLog, users } from './db/schema.js';
import { encodeBackup } from './services/backupFile.js';
import { previewRestore, restoreBackup } from './services/restore.js';
import { client, createTestEnv, type TestEnv } from './test/helpers.js';

// #100 part 2: restore. Fake data only. Needs pg_dump and pg_restore on PATH (CI has them; the image installs them).
let env: TestEnv;
let c: ReturnType<typeof client>;
const API = '/api/v1';
const PASS = 'correct horse battery';
const dir = mkdtempSync(join(tmpdir(), 'ledger-rst-'));
const send = async (method: string, url: string, body?: unknown, status = 201) => {
  const r = await c.req(method, url, body, { csrf: method !== 'GET' });
  expect(r.statusCode, r.body).toBe(status);
  return r.json();
};
const balances = async () =>
  (await send('GET', `${API}/accounts`, undefined, 200))
    .map((a: { name: string; balance: string }) => [a.name, a.balance])
    .sort();

beforeAll(async () => {
  env = await createTestEnv({ BACKUP_DIR: dir });
  c = client(env.app);
  await send('POST', `${API}/auth/setup`, {
    email: 'restore@example.com',
    password: 'correct horse battery',
    displayName: 'R',
    baseCurrency: 'USD',
    timezone: 'UTC',
  });
  await send('PUT', `${API}/backups/settings`, { passphrase: PASS }, 200);
});
afterAll(async () => env.close());

describe('restore (#100)', () => {
  it('round-trips: back up, change data, restore, and every balance is identical in minor units', async () => {
    const acc = await send('POST', `${API}/accounts`, {
      name: 'Fake Checking',
      type: 'checking',
      currency: 'USD',
      openingBalance: '123456',
      openingDate: '2026-01-01',
    });
    await send('POST', `${API}/transactions`, {
      accountId: acc.id,
      postedDate: '2026-02-01',
      amount: '-7777',
      currency: 'USD',
    });
    const before = await balances();
    const run = await send('POST', `${API}/backups/run`);

    await send('POST', `${API}/accounts`, {
      name: 'Fake Extra',
      type: 'checking',
      currency: 'USD',
      openingBalance: '999',
      openingDate: '2026-01-01',
    });
    expect(await balances()).not.toEqual(before);

    const files = await send('GET', `${API}/backups/files`, undefined, 200);
    expect(files[0].fileName).toBe(run.fileName);
    const pv = await send(
      'POST',
      `${API}/backups/restore/preview`,
      {
        fileName: run.fileName,
        passphrase: PASS,
      },
      200,
    );
    expect(pv).toMatchObject({ canRestore: true, passphraseOk: true, newerThanApp: false });
    expect(pv.header.counts.accounts).toBe(1);

    await send(
      'POST',
      `${API}/backups/restore`,
      { fileName: run.fileName, passphrase: PASS, confirm: 'nope' },
      422,
    );
    const done = await send(
      'POST',
      `${API}/backups/restore`,
      { fileName: run.fileName, passphrase: PASS, confirm: 'RESTORE' },
      200,
    );
    expect(done.restored).toBe(true);
    expect(readdirSync(dir).some((n) => n.includes('-safety'))).toBe(true);
    expect(await balances()).toEqual(before);

    // #383: one activity entry records the restore inside the restored database.
    const entries = await env.database.db
      .select()
      .from(activityLog)
      .where(eq(activityLog.entityType, 'backup'));
    expect(entries).toHaveLength(1);
    expect(entries[0]!.after).toMatchObject({ restoredFrom: run.fileName });
  });

  it('refuses a backup made under a different ENCRYPTION_KEY before any write (A16/#383)', async () => {
    const run = await send('POST', `${API}/backups/run`);
    const before = await balances();
    const [admin] = await env.database.db.select({ id: users.id }).from(users).limit(1);
    const wrongKey = { ...env.config, ENCRYPTION_KEY: Buffer.alloc(32, 9).toString('base64') };

    const pv = await previewRestore(env.database.db, wrongKey, admin!.id, run.fileName, PASS);
    expect(pv.canRestore).toBe(false);
    expect(pv.warnings).toContain('encryptionKeyMismatch');

    const safetyBefore = readdirSync(dir).filter((n) => n.includes('-safety')).length;
    await expect(
      restoreBackup(env.database, wrongKey, admin!.id, {
        fileName: run.fileName,
        passphrase: PASS,
        confirm: 'RESTORE',
      }),
    ).rejects.toThrow(/ENCRYPTION_KEY/);
    // Nothing was written: no new safety backup, balances untouched.
    expect(readdirSync(dir).filter((n) => n.includes('-safety'))).toHaveLength(safetyBefore);
    expect(await balances()).toEqual(before);
  });

  it('refuses a wrong passphrase and a backup from a newer schema, without touching the data', async () => {
    const before = await balances();
    const run = (await send('GET', `${API}/backups/files`, undefined, 200)).find(
      (f: { fileName: string }) => !f.fileName.includes('-safety'),
    );
    await send(
      'POST',
      `${API}/backups/restore`,
      { fileName: run.fileName, passphrase: 'wrong wrong wrong', confirm: 'RESTORE' },
      422,
    );
    const newer = encodeBackup(
      {
        createdAt: '2099-01-01T00:00:00.000Z',
        appVersion: '9.9.9',
        schemaVersion: 9999,
        counts: {},
      },
      Buffer.from('x'),
      null,
    );
    writeFileSync(join(dir, 'ledger-20990101T000000Z.ledgerbak'), newer);
    const pv = await send(
      'POST',
      `${API}/backups/restore/preview`,
      {
        fileName: 'ledger-20990101T000000Z.ledgerbak',
      },
      200,
    );
    expect(pv).toMatchObject({ newerThanApp: true, canRestore: false });
    await send(
      'POST',
      `${API}/backups/restore`,
      { fileName: 'ledger-20990101T000000Z.ledgerbak', passphrase: null, confirm: 'RESTORE' },
      422,
    );
    await send('POST', `${API}/backups/restore/preview`, { fileName: '../etc/passwd' }, 422);
    expect(await balances()).toEqual(before);
  });
});
