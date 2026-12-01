import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { expect, test } from './fixtures';

// pg_dump refuses a server newer than itself, so the journey only runs when the client matches the database.
// pg ships no types here; the journey only runs one query with it.
interface PgClient {
  connect(): Promise<void>;
  query(q: string): Promise<{ rows: { server_version_num: string }[] }>;
  end(): Promise<void>;
}
const { Client } = createRequire(import.meta.url)('pg') as {
  Client: new (o: { connectionString: string | undefined }) => PgClient;
};

async function clientMatchesServer(): Promise<boolean> {
  try {
    const dump = Number(/(\d+)\./.exec(execFileSync('pg_dump', ['--version']).toString())?.[1]);
    const client = new Client({ connectionString: process.env.E2E_DATABASE_URL });
    await client.connect();
    const v = await client.query('show server_version_num');
    await client.end();
    return dump >= Math.floor(Number(v.rows[0]?.server_version_num) / 10000);
  } catch {
    return false;
  }
}

const PASS = 'correct horse battery';

// #139 journey: an encrypted backup, a change, a restore after a wrong confirmation is refused, and every balance
// back to the exact minor units. Restore replaces the worker's database, so this runs as the worker admin and
// only touches the admin's own data. Needs pg_dump and pg_restore on PATH (CI has them).
test.describe('backup and restore journey', () => {
  test('back up, change data, restore, balances identical', async ({ server }) => {
    test.skip(!(await clientMatchesServer()), 'pg_dump is older than the test database server');
    const admin = server.admin.api;
    await admin.put('/backups/settings', { passphrase: PASS });
    const acc = await admin.post('/accounts', {
      name: 'Journey backup account',
      type: 'checking',
      currency: 'USD',
      openingBalance: '123456',
      openingDate: '2026-01-01',
    });
    await admin.post('/transactions', {
      accountId: acc.id,
      postedDate: '2026-02-01',
      amount: '-7777',
    });
    const balances = async () => {
      const list = (await admin.get('/accounts')) as { id: string; name: string }[];
      const out: string[][] = [];
      for (const a of list)
        out.push([a.name, (await admin.get(`/accounts/${a.id}/balance`)).balance]);
      return out.sort();
    };
    const before = await balances();
    expect(before).toContainEqual(['Journey backup account', '115679']);

    const run = await admin.post('/backups/run');
    expect(run.fileName).toBeTruthy();
    await admin.post('/accounts', {
      name: 'Journey after backup',
      type: 'checking',
      currency: 'USD',
      openingBalance: '999',
      openingDate: '2026-01-01',
    });
    expect(await balances()).not.toEqual(before);

    const pv = await admin.post('/backups/restore/preview', {
      fileName: run.fileName,
      passphrase: PASS,
    });
    expect(pv).toMatchObject({ canRestore: true, passphraseOk: true });
    const wrong = await admin.raw('POST', '/backups/restore', {
      fileName: run.fileName,
      passphrase: PASS,
      confirm: 'nope',
    });
    expect(wrong.status).toBe(422);
    expect(await balances()).not.toEqual(before); // nothing was restored yet

    const done = await admin.post('/backups/restore', {
      fileName: run.fileName,
      passphrase: PASS,
      confirm: 'RESTORE',
    });
    expect(done.restored).toBe(true);
    expect(await balances()).toEqual(before);
  });
});
