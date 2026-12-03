import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { client, createTestEnv, type TestEnv } from './test/helpers.js';

/**
 * #400 (A13): two real same-day same-amount purchases import both; a later file repeating them
 * is warned, not silently skipped; warnings import only on an explicit includeWarnings; a
 * bank-reference (external id) match is always skipped.
 */

let env: TestEnv;
let c: ReturnType<typeof client>;
const API = '/api/v1';

beforeAll(async () => {
  env = await createTestEnv();
  c = client(env.app);
  expect(
    (
      await c.req('POST', `${API}/auth/setup`, {
        email: 'dups@example.test',
        password: 'correct horse battery',
        displayName: 'D',
        baseCurrency: 'USD',
        timezone: 'UTC',
      })
    ).statusCode,
  ).toBe(201);
}, 120_000);
afterAll(() => env.close());

const post = (url: string, body?: unknown) => c.req('POST', url, body);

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

const HEADER = 'Date,Details,Ref,Amount';
const TWO_COFFEES = ['03/02/2026,Fake coffee,,−12.50', '03/02/2026,Fake coffee,,−12.50'];

describe('import duplicate semantics (#400)', () => {
  it('imports both coffees, warns on repeat rows, imports them only on includeWarnings', async () => {
    const acc = (
      await post(`${API}/accounts`, {
        name: 'Fake dup account',
        type: 'checking',
        currency: 'USD',
        openingBalance: '0',
        openingDate: '2026-01-01',
      })
    ).json();
    const profile = (
      await post(`${API}/import-profiles`, {
        name: 'Fake dup bank',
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
    const up = (file: string) => upload(file, { accountId: acc.id, profileId: profile.id });

    // First import: both coffees are new, both import.
    const f1 = [HEADER, ...TWO_COFFEES].join('\n');
    const p1 = (await up(f1)).json();
    expect(p1.summary.willImport).toBe(2);
    expect(p1.summary.warnings ?? 0).toBe(0);
    const c1 = await post(`${API}/imports/${p1.batch.id}/commit`);
    expect(c1.statusCode).toBe(200);
    expect(c1.json().imported).toBe(2);

    // A different file repeating the same rows: warnings, not silent skips.
    const f2 = [HEADER, ...TWO_COFFEES, '04/02/2026,Fake tea,,−8.00'].join('\n');
    const p2 = (await up(f2)).json();
    const statuses = p2.rows.map((r: { status: string }) => r.status);
    expect(statuses.filter((s: string) => s === 'warning')).toHaveLength(2);
    expect(statuses.filter((s: string) => s === 'ok')).toHaveLength(1);
    expect(p2.summary.warnings).toBe(2);
    expect(p2.rows[0].reason).toMatch(/possible duplicate/i);

    // Default commit skips the warnings; only the tea imports.
    const c2 = await post(`${API}/imports/${p2.batch.id}/commit`);
    expect(c2.statusCode).toBe(200);
    expect(c2.json().imported).toBe(1);

    // Repeating again, with includeWarnings: the coffees import a second time.
    const f3 = [HEADER, ...TWO_COFFEES].join('\n') + '\n';
    const p3 = (await up(f3)).json();
    const c3 = await post(`${API}/imports/${p3.batch.id}/commit`, { includeWarnings: true });
    expect(c3.statusCode).toBe(200);
    expect(c3.json().imported).toBe(2);

    // A bank-reference duplicate is never imported, even with includeWarnings.
    const f4 = [HEADER, '05/02/2026,Fake book,B1,−30.00'].join('\n');
    const p4 = (await up(f4)).json();
    expect((await post(`${API}/imports/${p4.batch.id}/commit`)).json().imported).toBe(1);
    const p5 = (await up(f4 + '\n')).json();
    expect(p5.rows[0].status).toBe('duplicate');
    const c5 = await post(`${API}/imports/${p5.batch.id}/commit`, { includeWarnings: true });
    expect(c5.json().imported).toBe(0);
  }, 120_000);
});
