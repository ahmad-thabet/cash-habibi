import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { client, createTestEnv, type TestEnv } from './test/helpers.js';

/**
 * #136: concurrent identical requests. Exactly one wins and the rest get a clean 409 (or the same success for
 * idempotent reads); nothing answers 5xx and no row is duplicated. Fake data only.
 */
let env: TestEnv;
let c: ReturnType<typeof client>;
const API = '/api/v1';

beforeAll(async () => {
  env = await createTestEnv();
  c = client(env.app);
  const s = await c.req('POST', `${API}/auth/setup`, {
    email: 'conc@example.test',
    password: 'correct horse battery',
    displayName: 'C',
    baseCurrency: 'USD',
    timezone: 'UTC',
  });
  expect(s.statusCode).toBe(201);
}, 120_000);
afterAll(() => env.close());

const post = (url: string, body?: unknown) => c.req('POST', url, body);
const count = async (sql: string) => (await env.database.pool.query(sql)).rows[0].n as number;

async function upload(file: string, fields: Record<string, string>) {
  const boundary = '----c' + Math.random().toString(16).slice(2);
  const parts = Object.entries(fields).map(
    ([k, v]) => `--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`,
  );
  parts.push(
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="s.csv"\r\nContent-Type: text/csv\r\n\r\n${file}\r\n--${boundary}--\r\n`,
  );
  return env.app.inject({
    method: 'POST',
    url: `${API}/imports/preview`,
    payload: Buffer.from(parts.join(''), 'utf8'),
    headers: {
      'content-type': `multipart/form-data; boundary=${boundary}`,
      'x-csrf-token': await c.csrf(),
      cookie: [...c.cookies].map(([k, v]) => `${k}=${v}`).join('; '),
    },
  });
}

describe('concurrent requests', () => {
  it('five identical account creations: one 201, four 409, one row', async () => {
    const body = {
      name: 'Fake race account',
      type: 'checking',
      currency: 'USD',
      openingBalance: '0',
      openingDate: '2026-01-01',
    };
    const res = await Promise.all(Array.from({ length: 5 }, () => post(`${API}/accounts`, body)));
    expect(res.map((r) => r.statusCode).sort()).toEqual([201, 409, 409, 409, 409]);
    expect(
      await count(`select count(*)::int n from accounts where name = 'Fake race account'`),
    ).toBe(1);
  });

  it('stress: repeated concurrent creations never answer 5xx (#297)', async () => {
    // Widens the race window: the loser's insert must hit the unique index and map to 409.
    for (let round = 0; round < 8; round++) {
      const name = `Fake race account ${round}`;
      const body = {
        name,
        type: 'checking',
        currency: 'USD',
        openingBalance: '0',
        openingDate: '2026-01-01',
      };
      const res = await Promise.all(Array.from({ length: 5 }, () => post(`${API}/accounts`, body)));
      expect(res.map((r) => r.statusCode).sort()).toEqual([201, 409, 409, 409, 409]);
      expect(await count(`select count(*)::int n from accounts where name = '${name}'`)).toBe(1);
    }
  });

  it('five concurrent commits of one import batch import the rows once', async () => {
    const acc = (
      await post(`${API}/accounts`, {
        name: 'Fake import account',
        type: 'checking',
        currency: 'USD',
        openingBalance: '0',
        openingDate: '2026-01-01',
      })
    ).json();
    const profile = (
      await post(`${API}/import-profiles`, {
        name: 'Fake bank',
        format: 'csv',
        mapping: {
          hasHeader: true,
          dateColumn: 'Date',
          dateFormat: 'DD/MM/YYYY',
          descriptionColumn: 'Details',
          externalIdColumn: 'Ref',
          amountColumn: 'Amount',
          decimalSeparator: '.',
          thousandsSeparator: ',',
        },
      })
    ).json();
    const file = [
      'Date,Details,Ref,Amount',
      '03/02/2026,Fake coffee,C1,-12.50',
      '04/02/2026,Fake salary,C2,1000.00',
    ].join('\n');
    const prev = (await upload(file, { accountId: acc.id, profileId: profile.id })).json();
    const res = await Promise.all(
      Array.from({ length: 5 }, () => post(`${API}/imports/${prev.batch.id}/commit`)),
    );
    const codes = res.map((r) => r.statusCode);
    expect(codes.filter((s) => s === 200)).toHaveLength(1);
    expect(codes.filter((s) => s !== 200).every((s) => s === 409)).toBe(true);
    expect(
      await count(`select count(*)::int n from transactions where external_id in ('C1','C2')`),
    ).toBe(2);

    // and a concurrent double revert undoes it once
    const rev = await Promise.all(
      Array.from({ length: 3 }, () => post(`${API}/imports/${prev.batch.id}/revert`)),
    );
    const rc = rev.map((r) => r.statusCode);
    expect(rc.filter((s) => s === 200)).toHaveLength(1);
    expect(rc.filter((s) => s !== 200).every((s) => s === 409)).toBe(true);
    expect(
      await count(
        `select count(*)::int n from transactions where external_id in ('C1','C2') and deleted_at is null`,
      ),
    ).toBe(0);
  });
  it('stress: repeated concurrent commits never double-import (#294)', async () => {
    for (let round = 0; round < 8; round++) {
      const acc = (
        await post(`${API}/accounts`, {
          name: `Fake stress account ${round}`,
          type: 'checking',
          currency: 'USD',
          openingBalance: '0',
          openingDate: '2026-01-01',
        })
      ).json();
      const profile = (
        await post(`${API}/import-profiles`, {
          name: `Fake stress bank ${round}`,
          format: 'csv',
          mapping: {
            hasHeader: true,
            dateColumn: 'Date',
            dateFormat: 'DD/MM/YYYY',
            descriptionColumn: 'Details',
            externalIdColumn: 'Ref',
            amountColumn: 'Amount',
            decimalSeparator: '.',
            thousandsSeparator: ',',
          },
        })
      ).json();
      const refs = [`R${round}-1`, `R${round}-2`];
      const file = [
        'Date,Details,Ref,Amount',
        `03/02/2026,Fake coffee,${refs[0]},-12.50`,
        `04/02/2026,Fake salary,${refs[1]},1000.00`,
      ].join('\n');
      const prev = (await upload(file, { accountId: acc.id, profileId: profile.id })).json();
      const res = await Promise.all(
        Array.from({ length: 5 }, () => post(`${API}/imports/${prev.batch.id}/commit`)),
      );
      const codes = res.map((r) => r.statusCode);
      expect(codes.filter((x) => x === 200)).toHaveLength(1);
      expect(codes.filter((x) => x !== 200).every((x) => x === 409)).toBe(true);
      expect(
        await count(
          `select count(*)::int n from transactions where external_id in ('${refs[0]}','${refs[1]}')`,
        ),
      ).toBe(2);
    }
  }, 120_000);

});
