import { mkdtempSync, existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { applyRetention, createBackup } from './services/backup.js';
import { readHeader } from './services/backupFile.js';
import { client, createTestEnv, type TestEnv } from './test/helpers.js';

// #100: scheduled backups. Fake data only. Needs pg_dump on PATH (CI has it; the image installs it).
let env: TestEnv;
let c: ReturnType<typeof client>;
const API = '/api/v1';
const dir = mkdtempSync(join(tmpdir(), 'ledger-bak-'));
const send = async (method: string, url: string, body?: unknown, status = 201) => {
  const r = await c.req(method, url, body, { csrf: method !== 'GET' });
  expect(r.statusCode, r.body).toBe(status);
  return r.json();
};

beforeAll(async () => {
  env = await createTestEnv({ BACKUP_DIR: dir, APP_VERSION: '1.8.0-test' });
  c = client(env.app);
  await send('POST', `${API}/auth/setup`, {
    email: 'backup@example.com',
    password: 'correct horse battery',
    displayName: 'B',
    baseCurrency: 'USD',
    timezone: 'UTC',
  });
  await send('POST', `${API}/accounts`, {
    name: 'Fake Vault Account',
    type: 'checking',
    currency: 'USD',
    openingBalance: '12345',
    openingDate: '2026-01-01',
  });
});
afterAll(async () => env.close());

describe('backups (#100)', () => {
  it('validates settings: passphrase length, explicit unencrypted acknowledgement, enable needs a passphrase', async () => {
    await send('PUT', `${API}/backups/settings`, { passphrase: 'short' }, 422);
    await send('PUT', `${API}/backups/settings`, { enabled: true }, 422);
    await send('PUT', `${API}/backups/settings`, { directory: '../escape' }, 422);
    await send('PUT', `${API}/backups/settings`, { encrypt: false }, 422);
    const s = await send(
      'PUT',
      `${API}/backups/settings`,
      { enabled: true, passphrase: 'correct horse battery', retention: 2 },
      200,
    );
    expect(s).toMatchObject({ enabled: true, encrypt: true, hasPassphrase: true, retention: 2 });
    expect(JSON.stringify(s)).not.toContain('correct horse');
  });

  it('writes an encrypted backup with a readable header, records the run and applies retention', async () => {
    const run = await send('POST', `${API}/backups/run`);
    expect(run.status).toBe('ok');
    const file = readFileSync(join(dir, run.fileName));
    const { header } = readHeader(file);
    expect(header).toMatchObject({ encrypted: true, appVersion: '1.8.0-test' });
    expect(header.counts.accounts).toBe(1);
    expect(file.includes('Fake Vault Account')).toBe(false);
    const st = await send('GET', `${API}/backups`, undefined, 200);
    expect(st.lastSuccess.fileName).toBe(run.fileName);
    expect(st.lastFailure).toBeNull();
    for (const n of [
      'ledger-20200101T000000Z.ledgerbak',
      'ledger-20200102T000000Z.ledgerbak',
      'ledger-20200103T000000Z.ledgerbak',
    ])
      writeFileSync(join(dir, n), 'x');
    await applyRetention(dir, 2);
    const left = readdirSync(dir).sort();
    expect(left).toHaveLength(2);
    expect(existsSync(join(dir, 'ledger-20200101T000000Z.ledgerbak'))).toBe(false);
  });

  it('records a failed run with the reason when the dump cannot run', async () => {
    const bad = {
      DATABASE_URL: 'postgres://nobody@127.0.0.1:1/none',
      BACKUP_DIR: dir,
      APP_VERSION: 'x',
      ENCRYPTION_KEY: env.config.ENCRYPTION_KEY,
    };
    const [u] = (await env.database.pool.query('select id from users limit 1')).rows;
    const res = await createBackup(env.database.db, bad, u.id, 'manual');
    expect(res.status).toBe('failed');
    const st = await send('GET', `${API}/backups`, undefined, 200);
    expect(st.lastFailure.error).toMatch(/pg_dump/);
  });
});
