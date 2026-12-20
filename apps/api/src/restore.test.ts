import { copyFileSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { activityLog, users } from './db/schema.js';
import { encodeBackup } from './services/backupFile.js';
import { mappingSchema, previewImport } from './services/imports.js';
import { previewRestore, restoreBackup } from './services/restore.js';
import { client, createTestEnv, type Client, type TestEnv } from './test/helpers.js';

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

  it('restores a backup into a separate disposable database and accepts new writes', async () => {
    const paths = ['source', 'target'].map((name) =>
      mkdtempSync(join(tmpdir(), `ledger-rst-${name}-`)),
    );
    let source: TestEnv | undefined;
    let target: TestEnv | undefined;
    try {
      source = await createTestEnv({ BACKUP_DIR: paths[0]! });
      target = await createTestEnv({ BACKUP_DIR: paths[1]! });
      const src = client(source.app);
      const dst = client(target.app);
      const other = client(source.app);
      const ownerEmail = 'restore-source@example.test';
      const guestEmail = 'restore-member@example.test';
      const password = randomUUID();
      const passphrase = randomUUID();
      const call = async <T>(
        who: Client,
        method: string,
        route: string,
        body?: unknown,
        status = 200,
      ) => {
        const res = await who.req(method, `${API}${route}`, body, { csrf: method !== 'GET' });
        expect(res.statusCode, res.body).toBe(status);
        return res.json() as T;
      };
      const createOwner = (who: Client, email: string) =>
        call(
          who,
          'POST',
          '/auth/setup',
          {
            email,
            password,
            displayName: 'Backup fixture owner',
            baseCurrency: 'USD',
            timezone: 'UTC',
          },
          201,
        );
      await createOwner(src, ownerEmail);
      await createOwner(dst, 'restore-temporary@example.test');
      await call(src, 'PUT', '/backups/settings', { passphrase });
      await call(dst, 'PUT', '/backups/settings', { passphrase });
      const invite = await call<{ token: string }>(
        src,
        'POST',
        '/users/invites',
        { email: guestEmail },
        201,
      );
      await call(
        other,
        'POST',
        '/auth/invite/accept',
        {
          token: invite.token,
          password,
          baseCurrency: 'USD',
          timezone: 'UTC',
        },
        201,
      );
      const account = (who: Client, currency: string) =>
        call<{ id: string }>(
          who,
          'POST',
          '/accounts',
          {
            name: `Backup fixture ${currency}`,
            type: 'checking',
            currency,
            openingDate: '2027-01-01',
            openingBalance: '100000',
          },
          201,
        );
      const usd = await account(src, 'USD');
      const jpy = await account(src, 'JPY');
      await account(other, 'KWD');
      await account(other, 'EUR');
      const txn = (who: Client, id: string, day: string, amount: string) =>
        call<{ id: string }>(
          who,
          'POST',
          '/transactions',
          { accountId: id, postedDate: day, amount },
          201,
        );
      for (let n = 0; n < 51; n++) await txn(src, usd.id, '2027-01-05', '-1234');
      const groceries = await call<{ id: string }>(
        src,
        'POST',
        '/categories',
        { name: 'Fixture groceries', kind: 'expense' },
        201,
      );
      const transport = await call<{ id: string }>(
        src,
        'POST',
        '/categories',
        { name: 'Fixture transport', kind: 'expense' },
        201,
      );
      for (let n = 0; n < 2; n++)
        await call(
          src,
          'POST',
          '/transactions',
          {
            accountId: usd.id,
            postedDate: '2027-01-07',
            amount: '-1000',
            splits: [
              { categoryId: groceries.id, amount: '-650' },
              { categoryId: transport.id, amount: '-350' },
            ],
          },
          201,
        );
      await call(src, 'PUT', '/fx/rates', { currency: 'JPY', date: '2027-01-01', perUsd: '150' });
      for (let n = 0; n < 3; n++)
        await call(
          src,
          'POST',
          '/transfers',
          {
            fromAccountId: usd.id,
            toAccountId: jpy.id,
            postedDate: '2027-01-08',
            outAmount: '1000',
            inAmount: '1500',
            fxRate: '150',
          },
          201,
        );
      await call(
        src,
        'POST',
        '/budgets',
        {
          categoryId: groceries.id,
          currency: 'USD',
          amount: '50000',
          startsOn: '2027-01-01',
        },
        201,
      );
      await call(
        src,
        'POST',
        '/scheduled-payments',
        {
          name: 'Fixture subscription',
          direction: 'expense',
          amount: '1199',
          currency: 'USD',
          frequency: 'monthly',
          startDate: '2027-01-18',
          accountId: usd.id,
        },
        201,
      );
      const owner = await call<{ id: string }>(src, 'GET', '/me');
      const imported = await previewImport(source.database.db, owner.id, {
        accountId: usd.id,
        filename: 'backup-fixture.csv',
        format: 'csv',
        file: Buffer.from('Date,Description,Amount\n2027-01-09,Fixture import,-4.50'),
        mapping: mappingSchema.parse({
          dateColumn: 'Date',
          descriptionColumn: 'Description',
          amountColumn: 'Amount',
        }),
      });
      expect(imported.rows[0]).toMatchObject({ amount: '-450', status: 'ok' });
      await call(src, 'POST', `/imports/${imported.batch.id}/commit`);
      const queryCounts = async (e: TestEnv) =>
        (
          await e.database.pool.query(`select
        (select count(*)::int from users) as users,
        (select count(*)::int from accounts) as accounts,
        (select count(*)::int from transactions) as transactions,
        (select count(*)::int from import_batches) as imports,
        (select count(*)::int from budgets) as budgets,
        (select count(*)::int from scheduled_payments) as scheduled
      `)
        ).rows[0];
      const report = (who: Client) =>
        call(who, 'GET', '/reports/spending?from=2027-01-01&to=2027-01-31&currency=USD');
      const snapshot = async (who: Client) =>
        (await call<{ id: string; balance: string }[]>(who, 'GET', '/accounts'))
          .map(({ id, balance }) => [id, balance])
          .sort();
      const submitted = await call<{ fileName: string }>(
        src,
        'POST',
        '/backups/run',
        undefined,
        201,
      );
      copyFileSync(join(paths[0]!, submitted.fileName), join(paths[1]!, submitted.fileName));
      const before = {
        counts: await queryCounts(source),
        owner: await snapshot(src),
        member: await snapshot(other),
        report: await report(src),
      };
      expect(before.counts).toMatchObject({
        users: 2,
        accounts: 4,
        transactions: 60,
        imports: 1,
        budgets: 1,
        scheduled: 1,
      });
      await call(dst, 'POST', '/backups/restore', {
        fileName: submitted.fileName,
        passphrase,
        confirm: 'RESTORE',
      });
      const restoredOwner = client(target.app);
      const restoredMember = client(target.app);
      await call(restoredOwner, 'POST', '/auth/login', { email: ownerEmail, password });
      await call(restoredMember, 'POST', '/auth/login', { email: guestEmail, password });
      expect({
        counts: await queryCounts(target),
        owner: await snapshot(restoredOwner),
        member: await snapshot(restoredMember),
        report: await report(restoredOwner),
      }).toEqual(before);
      expect((await txn(restoredOwner, usd.id, '2027-01-06', '-50')).id).toBeTruthy();
      expect(await queryCounts(target)).toMatchObject({ transactions: 61 });
      expect(
        await call(restoredOwner, 'POST', `/imports/${imported.batch.id}/revert`),
      ).toMatchObject({ removed: 1 });
      expect(await queryCounts(target)).toMatchObject({ transactions: 60 });
      expect(await queryCounts(source)).toEqual(before.counts);
    } finally {
      try {
        await target?.close();
      } finally {
        try {
          await source?.close();
        } finally {
          for (const dir of paths) rmSync(dir, { recursive: true, force: true });
        }
      }
    }
  }, 120_000);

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
