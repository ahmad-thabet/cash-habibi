import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { client, createTestEnv, type TestEnv } from './test/helpers.js';

let env: TestEnv;
let c: ReturnType<typeof client>;
const API = '/api/v1';

let jod: { id: string };
let usd: { id: string };

const HEADER = 'date,amount,direction,account,currency,category,payee,notes,tags';

beforeAll(async () => {
  env = await createTestEnv();
  c = client(env.app);
  expect(
    (
      await c.req('POST', `${API}/auth/setup`, {
        email: 'template@example.com',
        password: 'correct horse battery',
        displayName: 'T',
        baseCurrency: 'JOD',
        timezone: 'Asia/Amman',
      })
    ).statusCode,
  ).toBe(201);
  jod = await post(`${API}/accounts`, {
    name: 'Everyday Bank',
    type: 'checking',
    currency: 'JOD',
    openingBalance: '0',
    openingDate: '2026-01-01',
  });
  usd = await post(`${API}/accounts`, {
    name: 'USD Wallet',
    type: 'savings',
    currency: 'USD',
    openingBalance: '0',
    openingDate: '2026-01-01',
  });
});
afterAll(async () => env.close());

async function post(url: string, body?: unknown, status = 201) {
  const r = await c.req('POST', url, body);
  expect(r.statusCode, r.body).toBe(status);
  return r.json();
}
const get = async (url: string) =>
  (await c.req('GET', `${API}${url}`, undefined, { csrf: false })).json();

async function upload(file: string, fields: Record<string, string>, filename = 'book.csv') {
  const boundary = '----t' + Math.random().toString(16).slice(2);
  const parts: string[] = [];
  for (const [k, v] of Object.entries(fields))
    parts.push(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`);
  parts.push(
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: text/csv\r\n\r\n${file}\r\n--${boundary}--\r\n`,
  );
  const token = await c.csrf();
  return env.app.inject({
    method: 'POST',
    url: `${API}/imports/preview`,
    payload: Buffer.from(parts.join(''), 'utf8'),
    headers: {
      'content-type': `multipart/form-data; boundary=${boundary}`,
      'x-csrf-token': token,
      cookie: [...c.cookies].map(([k, v]) => `${k}=${v}`).join('; '),
    },
  });
}

const GOOD = [
  HEADER,
  '2026-02-01,12.500,expense,Everyday Bank,JOD,Coffee,Corner Bakery,Team lunch,food;work',
  '2026-02-02,"1,000.00",income,Everyday Bank,JOD,Salary,Acme Corp,January,',
  '2026-02-03,20.00,expense,USD Wallet,USD,Books,Bookstore,,gifts',
].join('\n');

describe('ledger template import', () => {
  it('serves the downloadable CSV template', async () => {
    const r = await c.req('GET', `${API}/import-template.csv`, undefined, { csrf: false });
    expect(r.statusCode).toBe(200);
    expect(r.headers['content-disposition']).toContain('ledger-import-template.csv');
    expect(r.body).toContain(HEADER);
  });

  it('serves the downloadable people-entries CSV template', async () => {
    const r = await c.req('GET', `${API}/people-import-template.csv`, undefined, { csrf: false });
    expect(r.statusCode).toBe(200);
    expect(r.headers['content-disposition']).toContain('people-import-template.csv');
    expect(r.body).toContain('person,kind,amount,currency,date,notes');
  });

  it('previews rows across accounts and says what it will create', async () => {
    const r = await upload(GOOD, { format: 'ledger-template' });
    expect(r.statusCode, r.body).toBe(200);
    const body = r.json();
    expect(body.summary).toMatchObject({ rowsTotal: 3, willImport: 3, duplicates: 0, errors: 0 });
    expect(body.summary.creates.categories).toEqual([
      { name: 'Coffee', kind: 'expense' },
      { name: 'Books', kind: 'expense' },
    ]);
    expect(body.summary.creates.payees).toEqual(['Corner Bakery', 'Acme Corp', 'Bookstore']);
    expect(body.summary.creates.tags).toEqual(['food', 'work', 'gifts']);
    const rows = body.rows as { status: string; accountId: string; amount: string }[];
    expect(rows.map((x) => x.amount)).toEqual(['-12500', '1000000', '-2000']);
    expect(rows[0]!.accountId).toBe(jod.id);
    expect(rows[2]!.accountId).toBe(usd.id);
  });

  it('commits: creates taxonomy, signs by direction, links tags', async () => {
    const preview = (await upload(GOOD, { format: 'ledger-template' })).json();
    const commit = await c.req('POST', `${API}/imports/${preview.batch.id}/commit`, {});
    expect(commit.statusCode, commit.body).toBe(200);
    expect(commit.json()).toMatchObject({ imported: 3, autoMatched: 0 });

    const cats = (await get('/categories')) as { id: string; name: string; kind: string }[];
    expect(cats.some((x) => x.name === 'Coffee' && x.kind === 'expense')).toBe(true);
    expect((await get('/payees')) as { name: string }[]).toEqual(
      expect.arrayContaining([expect.objectContaining({ name: 'Corner Bakery' })]),
    );
    const tx = (
      (await get('/transactions?limit=100')) as {
        items: {
          description: string;
          amount: string;
          categoryId: string | null;
          notes: string | null;
          currency: string;
          tagIds: string[];
        }[];
      }
    ).items;
    const lunch = tx.find((x) => x.description === 'Corner Bakery')!;
    expect(lunch).toMatchObject({ amount: '-12500', notes: 'Team lunch', currency: 'JOD' });
    expect(lunch.categoryId).toBe(cats.find((x) => x.name === 'Coffee')!.id);
    const salary = tx.find((x) => x.description === 'Acme Corp')!;
    expect(salary.amount).toBe('1000000');
    const books = tx.find((x) => x.description === 'Bookstore')!;
    expect(books.currency).toBe('USD');
  });

  it('converts a currency mismatch into the account currency instead of rejecting (#63)', async () => {
    expect(
      (
        await c.req('PUT', `${API}/fx/rates`, {
          currency: 'JOD',
          date: '2026-02-01',
          perUsd: '0.709',
        })
      ).statusCode,
    ).toBe(200);
    const file = [
      HEADER,
      '2026-02-05,20.00,expense,Everyday Bank,USD,Coffee,Corner Bakery,Fx lunch,',
    ].join('\n');
    const r = await upload(file, { format: 'ledger-template' }, 'fx.csv');
    expect(r.statusCode, r.body).toBe(200);
    const body = r.json();
    expect(body.summary).toMatchObject({ willImport: 1, errors: 0 });
    const row = body.rows[0]!;
    expect(row.amount).toBe('-14180'); // 20.00 USD x 0.709 = 14.180 JOD
    expect(row.foreignAmount).toBe('-2000');
    expect(row.foreignCurrency).toBe('USD');
    const commit = await c.req('POST', `${API}/imports/${body.batch.id}/commit`, {});
    expect(commit.statusCode, commit.body).toBe(200);
    const tx = (
      (await get('/transactions?limit=100')) as {
        items: {
          notes: string | null;
          currency: string;
          amount: string;
          foreignAmount: string | null;
          foreignCurrency: string | null;
        }[];
      }
    ).items.find((x) => x.notes === 'Fx lunch')!;
    expect(tx).toMatchObject({
      currency: 'JOD',
      amount: '-14180',
      foreignAmount: '-2000',
      foreignCurrency: 'USD',
    });
  });

  it('flags a clear error when no rate exists for a mismatched currency (#63)', async () => {
    const file = [
      HEADER,
      '2026-02-06,10.00,expense,Everyday Bank,EUR,Coffee,Corner Bakery,No rate here,',
    ].join('\n');
    const r = await upload(file, { format: 'ledger-template' }, 'fx2.csv');
    expect(r.statusCode, r.body).toBe(200);
    const body = r.json();
    expect(body.summary.errors).toBe(1);
    expect(body.rows[0]!.reason).toMatch(/exchange rate/);
  });

  it('rejects the same file after commit, and flags the same rows in a changed file as duplicates', async () => {
    const again = await upload(GOOD, { format: 'ledger-template' }, 'book2.csv');
    expect(again.statusCode).toBe(409);
    // Same rows, different notes: a different file, but every row matches an existing transaction.
    const changed = GOOD.replace('Team lunch', 'Team lunch!!');
    const r = await upload(changed, { format: 'ledger-template' }, 'book3.csv');
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json().summary).toMatchObject({
      // #400 (A13): hash-matched rows are warnings the owner can override, not hard duplicates.
      rowsTotal: 3,
      willImport: 0,
      warnings: 3,
      errors: 0,
    });
  });

  it('reports row-level problems and creates nothing on preview', async () => {
    const file = [
      HEADER,
      '2026-02-01,5.000,expense,Narnia Bank,JOD,,,,', // unknown account
      '2026-02-01,5.000,expense,Everyday Bank,EUR,,,,', // currency mismatch with no rate to convert
      '31/01/2026,5.000,expense,Everyday Bank,JOD,,,,', // bad date
      '2025-12-31,5.000,expense,Everyday Bank,JOD,,,,', // before opening date
      '2026-02-01,5.000,expense,Everyday Bank,JOD,Salary,,,', // income category on an expense row
      '2026-02-01,5.000,expense,Everyday Bank,JOD,,,,', // the one good row
    ].join('\n');
    const r = await upload(file, { format: 'ledger-template' }, 'errors.csv');
    expect(r.statusCode, r.body).toBe(200);
    const body = r.json();
    expect(body.summary).toMatchObject({ rowsTotal: 6, willImport: 1, errors: 5 });
    const reasons = (body.rows as { status: string; reason?: string }[])
      .filter((x) => x.status === 'error')
      .map((x) => x.reason!);
    expect(reasons).toEqual([
      expect.stringContaining('Unknown account'),
      expect.stringContaining('exchange rate'),
      expect.stringContaining('Invalid date'),
      expect.stringContaining('Before the opening date'),
      expect.stringContaining('income category'),
    ]);
    // Preview never writes taxonomy.
    const cats = (await get('/categories')) as { name: string }[];
    expect(cats.some((x) => x.name === 'Narnia')).toBe(false);
  });

  it('rejects an empty file and a header missing a required column', async () => {
    expect((await upload('', { format: 'ledger-template' })).statusCode).toBe(422);
    const bad = await upload('date,amount,direction,account\n2026-01-01,1,expense,Bank', {
      format: 'ledger-template',
    });
    expect(bad.statusCode).toBe(422);
    expect(bad.body).toContain('missing required column');
  });

  it('reverts a committed template batch across accounts', async () => {
    const before = ((await get('/transactions?limit=100')) as { items: unknown[] }).items;
    const fresh = [
      HEADER,
      '2026-03-01,7.500,expense,Everyday Bank,JOD,Coffee,Corner Bakery,Again,',
      '2026-03-02,9.99,expense,USD Wallet,USD,Books,Bookstore,,',
    ].join('\n');
    const p2 = (await upload(fresh, { format: 'ledger-template' }, 'march.csv')).json();
    expect(p2.summary.willImport).toBe(2);
    const commit = await c.req('POST', `${API}/imports/${p2.batch.id}/commit`, {});
    expect(commit.statusCode).toBe(200);
    const revert = await c.req('POST', `${API}/imports/${p2.batch.id}/revert`, {});
    expect(revert.statusCode, revert.body).toBe(200);
    expect(revert.json()).toMatchObject({ removed: 2 });
    const after = ((await get('/transactions?limit=100')) as { items: unknown[] }).items;
    expect(after.length).toBe(before.length);
  });
});

describe('sample import file', () => {
  it('serves ~400 deterministic fake rows with a few marked bad rows', async () => {
    const r = await c.req('GET', `${API}/import-sample.csv`, undefined, { csrf: false });
    expect(r.statusCode).toBe(200);
    expect(r.headers['content-type']).toContain('text/csv');
    const lines = (r.body as string).trim().split('\r\n');
    expect(lines[0]).toBe(HEADER);
    expect(lines.length).toBeGreaterThanOrEqual(400);
    const bad = lines.filter((l) => l.includes('SAMPLE BAD ROW'));
    expect(bad.length).toBe(5);
    // deterministic
    const r2 = await c.req('GET', `${API}/import-sample.csv`, undefined, { csrf: false });
    expect(r2.body).toBe(r.body);
  });

  it('uses one consistent currency per sample account (#63)', async () => {
    const r = await c.req('GET', `${API}/import-sample.csv`, undefined, { csrf: false });
    const lines = (r.body as string).trim().split('\n').slice(1);
    const curByAcc = new Map<string, string>();
    for (const l of lines) {
      const cols = l.split(',');
      const acc = cols[3]!;
      const cur = cols[4]!;
      if (!acc || cur === 'XXX') continue; // deliberate bad rows
      const seen = curByAcc.get(acc);
      if (seen) expect(seen, `account ${acc}`).toBe(cur);
      else curByAcc.set(acc, cur);
    }
    expect([...curByAcc.keys()].sort()).toEqual(['Cash Wallet', 'Everyday Bank']);
  });
});
