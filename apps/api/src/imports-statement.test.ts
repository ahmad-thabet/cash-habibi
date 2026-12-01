import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { client, createTestEnv, type TestEnv } from './test/helpers.js';

/**
 * #120: a CAMT.053 closing balance is reported against the account balance after the import.
 * Information only. Fake data only.
 */
let env: TestEnv;
let c: ReturnType<typeof client>;
const API = '/api/v1';

beforeAll(async () => {
  env = await createTestEnv();
  c = client(env.app);
  const s = await c.req('POST', `${API}/auth/setup`, {
    email: 'stmt@example.test',
    password: 'correct horse battery',
    displayName: 'S',
    baseCurrency: 'USD',
    timezone: 'UTC',
  });
  expect(s.statusCode).toBe(201);
}, 120_000);
afterAll(() => env.close());

const post = (url: string, body?: unknown) => c.req('POST', url, body);

const camt = (closing: string) => `<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.02"><BkToCstmrStmt><Stmt>
<Bal><Tp><CdOrPrtry><Cd>CLBD</Cd></CdOrPrtry></Tp><Amt Ccy="USD">${closing}</Amt><CdtDbtInd>CRDT</CdtDbtInd></Bal>
<Ntry><Amt Ccy="USD">50.00</Amt><CdtDbtInd>CRDT</CdtDbtInd><BookgDt><Dt>2026-02-01</Dt></BookgDt><NtryDtls><TxDtls><RltdPties><Cdtr><Nm>Fake In</Nm></Cdtr></RltdPties></TxDtls></NtryDtls></Ntry>
<Ntry><Amt Ccy="USD">20.00</Amt><CdtDbtInd>DBIT</CdtDbtInd><BookgDt><Dt>2026-02-02</Dt></BookgDt></Ntry>
</Stmt></BkToCstmrStmt></Document>`;

async function upload(file: string, fields: Record<string, string>) {
  const boundary = '----s' + Math.random().toString(16).slice(2);
  const parts = Object.entries(fields).map(
    ([k, v]) => `--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`,
  );
  parts.push(
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="s.xml"\r\nContent-Type: text/xml\r\n\r\n${file}\r\n--${boundary}--\r\n`,
  );
  const res = await env.app.inject({
    method: 'POST',
    url: `${API}/imports/preview`,
    payload: Buffer.from(parts.join(''), 'utf8'),
    headers: {
      'content-type': `multipart/form-data; boundary=${boundary}`,
      'x-csrf-token': await c.csrf(),
      cookie: [...c.cookies].map(([k, v]) => `${k}=${v}`).join('; '),
    },
  });
  return { statusCode: res.statusCode, body: res.json() as Record<string, unknown> };
}

describe('CAMT.053 closing balance (#120)', () => {
  it('reports whether the closing balance matches the account after import', async () => {
    const acc = (
      await post(`${API}/accounts`, {
        name: 'Fake statement account',
        type: 'checking',
        currency: 'USD',
        openingBalance: '10000',
        openingDate: '2026-01-01',
      })
    ).json() as { id: string };
    // $100.00 opening + $50.00 - $20.00 = $130.00. openingBalance is in minor units.
    const ok = await upload(camt('130.00'), { accountId: acc.id, format: 'camt' });
    expect(ok.statusCode).toBe(200);
    expect(ok.body.statement).toEqual({
      closingBalance: '13000',
      expectedBalance: '13000',
      matchesBalance: true,
    });

    const off = await upload(camt('999.00'), { accountId: acc.id, format: 'camt' });
    expect(off.statusCode).toBe(200);
    expect(off.body.statement).toEqual({
      closingBalance: '99900',
      expectedBalance: '13000',
      matchesBalance: false,
    });
  });

  it('reports no statement for formats without a closing balance', async () => {
    const acc = (
      await post(`${API}/accounts`, {
        name: 'Fake statement account 2',
        type: 'checking',
        currency: 'USD',
        openingBalance: '0',
        openingDate: '2026-01-01',
      })
    ).json() as { id: string };
    const qif = '!Type:Bank\nD03/04/2026\nT-5.00\nPFake\n^\n';
    const res = await upload(qif, { accountId: acc.id, format: 'qif', dateOrder: 'mdy' });
    expect(res.statusCode).toBe(200);
    expect(res.body.statement).toBeNull();
  });
});
