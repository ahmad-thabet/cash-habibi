import { addDays, todayIn } from '@cash-habibi/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { exportJson, restoreJson } from './services/export.js';
import { client, createTestEnv, type TestEnv } from './test/helpers.js';

let env: TestEnv;
let c: ReturnType<typeof client>;
let acc: { id: string };
const API = '/api/v1';
const today = todayIn('Asia/Amman');

async function setup(e: TestEnv, cl: ReturnType<typeof client>, email: string) {
  expect(
    (
      await cl.req('POST', `${API}/auth/setup`, {
        email,
        password: 'correct horse battery',
        displayName: 'I',
        baseCurrency: 'JOD',
        timezone: 'Asia/Amman',
      })
    ).statusCode,
  ).toBe(201);
}
beforeAll(async () => {
  env = await createTestEnv();
  c = client(env.app);
  await setup(env, c, 'm4@example.com');
  acc = await post(`${API}/accounts`, {
    name: 'Bank',
    type: 'checking',
    currency: 'JOD',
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

async function upload(file: string, fields: Record<string, string>, filename = 'statement.csv') {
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

const mapping = {
  hasHeader: true,
  dateColumn: 'Date',
  dateFormat: 'DD/MM/YYYY',
  descriptionColumn: 'Details',
  externalIdColumn: 'Ref',
  amountColumn: 'Amount',
  decimalSeparator: '.',
  thousandsSeparator: ',',
};
const snapshot = async () => {
  const q = (sql: string) => env.database.pool.query(sql).then((r) => r.rows);
  return {
    tx: await q(
      'select id, amount::text, posted_date::text, description, external_id, deleted_at from transactions order by id',
    ),
    occ: await q(
      'select id, status, transaction_id, paid_on::text, actual_amount::text, matched_by, needs_review from payment_occurrences order by id',
    ),
  };
};

describe('import: parsing, dedupe, commit, revert', () => {
  let profile: { id: string };
  beforeAll(async () => {
    profile = await post(`${API}/import-profiles`, { name: 'Test bank', format: 'csv', mapping });
  });

  const FILE1 = [
    'Date,Details,Ref,Amount',
    '03/02/2026,Coffee Shop,R1,"-١٢٫٥٠٠"', // Arabic-Indic digits and decimal mark
    '04/02/2026,Salary,R2,"1,000.000"',
    '05/02/2026,Bad row,R3,abc',
    '31/02/2026,Impossible date,R4,5.000',
    '05/12/2025,Before opening,R5,-1.000',
    '06/02/2026,Groceries,R6,-20.250',
  ].join('\n');

  it('previews with row-level errors and does not change transactions', async () => {
    const before = await snapshot();
    const res = await upload(FILE1, { accountId: acc.id, profileId: profile.id });
    expect(res.statusCode, res.body).toBe(200);
    const j = res.json();
    expect(j.summary).toMatchObject({ rowsTotal: 6, willImport: 3, duplicates: 0, errors: 3 });
    expect(j.rows[0]).toMatchObject({ postedDate: '2026-02-03', amount: '-12500', status: 'ok' });
    expect(j.rows[1].amount).toBe('1000000');
    expect(
      j.rows
        .filter((r: { status: string }) => r.status === 'error')
        .map((r: { line: number }) => r.line),
    ).toEqual([4, 5, 6]);
    expect(await snapshot()).toEqual(before);
  });

  it('commit imports once, rejects a second commit and a re-upload; revert restores the DB exactly', async () => {
    const rule = await post(`${API}/scheduled-payments`, {
      name: 'Groceries',
      direction: 'expense',
      amount: '20250',
      currency: 'JOD',
      frequency: 'once',
      startDate: '2026-02-06',
      accountId: acc.id,
    });
    const occ = (await get(`/occurrences?scheduledPaymentId=${rule.id}`))[0];
    expect(occ).toBeTruthy();
    const before = await snapshot();
    const prev = (await upload(FILE1, { accountId: acc.id, profileId: profile.id })).json();
    const done = await post(`${API}/imports/${prev.batch.id}/commit`, undefined, 200);
    expect(done).toMatchObject({
      imported: 3,
      autoMatched: 1,
      batch: { status: 'committed', rowsImported: 3 },
    });
    expect((await get(`/accounts/${acc.id}/balance`)).balance).toBe(
      String(-12500 + 1000000 - 20250),
    );
    const linked = await get(`/occurrences/${occ.id}`);
    expect(linked).toMatchObject({ status: 'paid', matchedBy: 'auto', needsReview: true });
    await post(`${API}/imports/${prev.batch.id}/commit`, undefined, 409);
    expect((await upload(FILE1, { accountId: acc.id, profileId: profile.id })).statusCode).toBe(
      409,
    );

    const rev = await post(`${API}/imports/${prev.batch.id}/revert`, undefined, 200);
    expect(rev.removed).toBe(3);
    expect(await snapshot()).toEqual(before); // pre-import state, exactly
    await post(`${API}/imports/${prev.batch.id}/revert`, undefined, 409);
    // the file can be previewed and imported again after a revert
    const again = await upload(FILE1, { accountId: acc.id, profileId: profile.id });
    expect(again.statusCode).toBe(200);
    expect(again.json().summary.willImport).toBe(3);
    await post(`${API}/imports/${again.json().batch.id}/commit`, undefined, 200);
  });

  it('flags duplicates by external id and by hash, keeps real repeats', async () => {
    // external id R1 already imported (previous test); a manual tx matches by hash
    await post(`${API}/transactions`, {
      accountId: acc.id,
      amount: '-3000',
      postedDate: '2026-03-01',
      description: 'Taxi',
    });
    const f = [
      'Date,Details,Ref,Amount',
      '01/03/2026,Different text,R1,-5.000', // external id duplicate
      '01/03/2026,TAXI,,-3.000', // hash duplicate of the manual one (case-insensitive)
      '02/03/2026,Coffee,,-1.000', // two real coffees: both import
      '02/03/2026,Coffee,,-1.000',
    ].join('\n');
    const res = (await upload(f, { accountId: acc.id, profileId: profile.id })).json();
    // #400 (A13): only a bank reference is a hard duplicate; a hash match is a warning.
    expect(res.rows.map((r: { status: string }) => r.status)).toEqual([
      'duplicate',
      'warning',
      'ok',
      'ok',
    ]);
    await post(`${API}/imports/${res.batch.id}/commit`, undefined, 200);
    // a later file with three identical coffees: two already exist, so only one is new
    const f2 = [
      'Date,Details,Ref,Amount',
      '02/03/2026,Coffee,,-1.000',
      '02/03/2026,Coffee,,-1.000',
      '02/03/2026,Coffee,,-1.000',
    ].join('\n');
    const r2 = (await upload(f2, { accountId: acc.id, profileId: profile.id })).json();
    expect(r2.rows.map((r: { status: string }) => r.status)).toEqual(['warning', 'warning', 'ok']);
  });

  it('supports debit/credit columns, inverted signs, skipped preamble rows and semicolons', async () => {
    const m = {
      delimiter: ';',
      skipRows: 2,
      hasHeader: true,
      dateColumn: 'D',
      dateFormat: 'YYYY-MM-DD',
      descriptionColumn: 'T',
      debitColumn: 'Out',
      creditColumn: 'In',
      decimalSeparator: ',',
      thousandsSeparator: '.',
    };
    const f = [
      'Bank statement;;;',
      'Account 123;;;',
      'D;T;Out;In',
      '2026-04-01;Rent;1.500,000;',
      '2026-04-02;Refund;;12,500',
    ].join('\n');
    const res = (await upload(f, { accountId: acc.id, mapping: JSON.stringify(m) })).json();
    expect(res.rows.map((r: { amount: string }) => r.amount)).toEqual(['-1500000', '12500']);
    const inv = { ...mapping, amountColumn: 'Amount', signRule: 'inverted' };
    const r2 = (
      await upload('Date,Details,Ref,Amount\n01/04/2026,Card purchase,,5.000', {
        accountId: acc.id,
        mapping: JSON.stringify(inv),
      })
    ).json();
    expect(r2.rows[0].amount).toBe('-5000');
  });

  it('preserves OFX minor units, keeps an existing FITID on conflict and reverts only the requested batch', async () => {
    const kwd = await post(`${API}/accounts`, {
      name: 'Invented OFX bank',
      type: 'checking',
      currency: 'KWD',
      openingDate: '2027-01-01',
      openingBalance: '20000',
    });
    const prof = await post(`${API}/import-profiles`, { name: 'OFX', format: 'ofx', mapping: {} });
    const fields = { accountId: kwd.id, profileId: prof.id };
    const row = (date: string, amount: string, id: string) =>
      `<STMTTRN><DTPOSTED>${date}<TRNAMT>${amount}<FITID>${id}<NAME>Sample shop</STMTTRN>`;
    const file = (...rows: string[]) =>
      `<OFX><CURDEF>KWD<BANKTRANLIST>${rows.join('')}</BANKTRANLIST></OFX>`;
    const original = file(row('20270105', '-12.345', 'T001'), row('20270106', '1.000', 'T002'));
    const preview = (await upload(original, fields, 'source.ofx')).json();
    expect(preview.rows).toMatchObject([
      { externalId: 'T001', postedDate: '2027-01-05', amount: '-12345', status: 'ok' },
      { externalId: 'T002', postedDate: '2027-01-06', amount: '1000', status: 'ok' },
    ]);
    expect(await post(`${API}/imports/${preview.batch.id}/commit`, undefined, 200)).toMatchObject({
      imported: 2,
    });
    expect((await upload(original, fields, 'source.ofx')).statusCode).toBe(409);
    const followup = (
      await upload(
        file(row('20270105', '-9.999', 'T001'), row('20270107', '2.000', 'T003')),
        fields,
        'changed.ofx',
      )
    ).json();
    expect(followup.rows.map((x: { status: string }) => x.status)).toEqual(['duplicate', 'ok']);
    expect(
      await post(`${API}/imports/${followup.batch.id}/commit`, { includeWarnings: true }, 200),
    ).toMatchObject({ imported: 1 });
    const balance = () => get(`/accounts/${kwd.id}/balance?asOf=2027-01-31`);
    expect((await balance()).balance).toBe('10655');
    const rows = (await get(`/transactions?accountId=${kwd.id}`)).items;
    expect(rows.map((x: { amount: string }) => x.amount)).toContain('-12345');
    const edited = await c.req(
      'PATCH',
      `${API}/transactions/${rows.find((r: { amount: string }) => r.amount === '-12345').id}`,
      {
        description: 'Edited synthetic line',
        status: 'reconciled',
      },
    );
    expect(edited.statusCode, edited.body).toBe(200);
    expect(await post(`${API}/imports/${preview.batch.id}/revert`, undefined, 200)).toMatchObject({
      removed: 2,
    });
    expect((await balance()).balance).toBe('22000');
    expect((await get(`/transactions?accountId=${kwd.id}`)).items).toMatchObject([
      { amount: '2000' },
    ]);
  });

  it('reads QIF (date order required) and CAMT.053', async () => {
    const qif = '!Type:Bank\nD03/05/2026\nT-4.250\nPDemo Cafe\n^\n';
    expect((await upload(qif, { accountId: acc.id, format: 'qif' }, 'a.qif')).statusCode).toBe(422);
    const q = (
      await upload(qif, { accountId: acc.id, format: 'qif', dateOrder: 'dmy' }, 'a.qif')
    ).json();
    expect(q.rows[0]).toEqual(
      expect.objectContaining({ postedDate: '2026-05-03', amount: '-4250', status: 'ok' }),
    );
    const camt =
      '<Document><BkToCstmrStmt><Stmt><Ntry><Amt Ccy="JOD">9.000</Amt><CdtDbtInd>CRDT</CdtDbtInd><BookgDt><Dt>2026-05-04</Dt></BookgDt><AcctSvcrRef>REF9</AcctSvcrRef></Ntry><Ntry><Amt>x</Amt></Ntry></Stmt></BkToCstmrStmt></Document>';
    const c2 = (await upload(camt, { accountId: acc.id, format: 'camt' }, 'a.xml')).json();
    expect(c2.summary.errors).toBe(1);
    expect(c2.rows[0]).toEqual(
      expect.objectContaining({ amount: '9000', externalId: 'REF9', status: 'ok' }),
    );
  });

  it('rejects bad input', async () => {
    expect((await upload('', { accountId: acc.id, profileId: profile.id })).statusCode).toBe(422);
    expect(
      (
        await upload('a,b\n1,2', {
          accountId: acc.id,
          mapping: JSON.stringify({ dateColumn: 'Nope', amountColumn: 'x' }),
        })
      ).statusCode,
    ).toBe(422);
    expect((await upload('a,b\n1,2', { profileId: profile.id })).statusCode).toBe(422);
    const r = await c.req('POST', `${API}/imports/preview`, {});
    expect(r.statusCode).toBe(415);
  });
});

describe('export', () => {
  it('JSON export round-trips into a fresh database with no diff', async () => {
    // some variety: transfer, split, tag, valuation, manual fx rate
    const usd = await post(`${API}/accounts`, {
      name: 'USD',
      type: 'savings',
      currency: 'USD',
      openingBalance: '0',
      openingDate: '2026-01-01',
    });
    await post(`${API}/transfers`, {
      fromAccountId: acc.id,
      toAccountId: usd.id,
      postedDate: '2026-06-01',
      outAmount: '10000',
      inAmount: '141',
      fxRate: '0.141',
      feeAmount: '100',
    });
    const cats = (await get('/categories')).filter((x: { kind: string }) => x.kind === 'expense');
    const tag = await post(`${API}/tags`, { name: 'trip' });
    await post(`${API}/transactions`, {
      accountId: acc.id,
      amount: '-1000',
      postedDate: '2026-06-02',
      tagIds: [tag.id],
      splits: [
        { categoryId: cats[0].id, amount: '-400' },
        { categoryId: cats[1].id, amount: '-600' },
      ],
    });
    const house = await post(`${API}/accounts`, {
      name: 'House',
      type: 'property',
      currency: 'JOD',
      openingBalance: '0',
      openingDate: '2026-01-01',
    });
    await post(`${API}/accounts/${house.id}/valuations`, {
      valuedOn: '2026-06-01',
      value: '90000000',
    });
    await c.req('PUT', `${API}/fx/rates`, { currency: 'ILS', date: '2026-06-01', perUsd: '3.6' });
    await post(`${API}/scheduled-payments`, {
      name: 'Rent',
      direction: 'expense',
      amount: '50000',
      currency: 'JOD',
      frequency: 'monthly',
      startDate: addDays(today, 3),
      accountId: acc.id,
    });

    const docA = await exportJson(
      env.database.db,
      (await env.database.pool.query('select id from users')).rows[0].id,
    );
    expect(docA.version).toBe(1);
    expect(docA.tables.transactions!.length).toBeGreaterThan(5);
    expect(JSON.stringify(docA)).not.toContain('password');

    const b = await createTestEnv();
    try {
      const cb = client(b.app);
      await setup(b, cb, 'other@example.com');
      const userB = (await b.database.pool.query('select id from users')).rows[0].id;
      await restoreJson(b.database.db, userB, JSON.parse(JSON.stringify(docA)));
      const docB = await exportJson(b.database.db, userB);
      expect(docB).toEqual(docA);
      // restoring twice is stable too
      await restoreJson(b.database.db, userB, JSON.parse(JSON.stringify(docB)));
      expect(await exportJson(b.database.db, userB)).toEqual(docA);
      // the restored data is usable: balances match
      expect(
        (
          await cb.req('GET', `${API}/accounts/${acc.id}/balance`, undefined, { csrf: false })
        ).json().balance,
      ).toBe((await get(`/accounts/${acc.id}/balance`)).balance);
    } finally {
      await b.close();
    }
  });

  it('serves JSON and CSV over HTTP; CSV neutralizes formula injection', async () => {
    const j = await c.req('GET', `${API}/export/json`, undefined, { csrf: false });
    expect(j.statusCode).toBe(200);
    expect(j.json().version).toBe(1);
    await post(`${API}/transactions`, {
      accountId: acc.id,
      amount: '-100',
      postedDate: '2026-07-01',
      description: '=HYPERLINK("http://evil")',
    });
    const csv = await c.req('GET', `${API}/export/csv?resource=transactions`, undefined, {
      csrf: false,
    });
    expect(csv.statusCode).toBe(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.body.split('\r\n')[0]).toContain('posted_date');
    expect(csv.body).toContain(`"'=HYPERLINK(""http://evil"")"`);
    for (const resource of [
      'accounts',
      'scheduled_payments',
      'investment_events',
      'net_worth_snapshots',
    ]) {
      expect(
        (await c.req('GET', `${API}/export/csv?resource=${resource}`, undefined, { csrf: false }))
          .statusCode,
        resource,
      ).toBe(200);
    }
    expect(
      (await c.req('GET', `${API}/export/csv?resource=users`, undefined, { csrf: false }))
        .statusCode,
    ).toBe(400);
  });

  it('requires authentication', async () => {
    const anon = client(env.app);
    expect(
      (await anon.req('GET', `${API}/export/json`, undefined, { csrf: false })).statusCode,
    ).toBe(401);
  });
});
