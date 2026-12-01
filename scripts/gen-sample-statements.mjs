// Generates the synthetic sample statements in samples/statements (#135): CSV, OFX, QIF and CAMT.053.
// Fully fake and deterministic: a fixed seed, the DEMO payee names below, and account numbers from the reserved
// fake range 9990000001-9990000099 (never a real account). Build core first (pnpm --filter @cash-habibi/core build).
//   node scripts/gen-sample-statements.mjs          write the files
//   node scripts/gen-sample-statements.mjs --check  fail if the committed files differ from a fresh run
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import console from 'node:console';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { rng } from '../packages/core/dist/testkit.js';

const out = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../samples/statements');
const ACCOUNT = '9990000001';
const PAYEES = [
  'DEMO MARKET',
  'SAMPLE CAFE',
  'EXAMPLE UTILITIES',
  'DEMO TRANSIT',
  'SAMPLE PAYROLL',
  'TEST PHARMACY',
];
const r = rng(135);
const pad = (n) => String(n).padStart(2, '0');

// 12 rows in 2026-01, amounts in minor units (cents), negative = expense.
const rows = Array.from({ length: 12 }, (_, i) => {
  const payee = PAYEES[r.int(0, PAYEES.length - 1)];
  const income = payee === 'SAMPLE PAYROLL';
  const cents = income ? r.int(150_000, 300_000) : -r.int(150, 20_000);
  return {
    id: `FAKE${String(i + 1).padStart(4, '0')}`,
    date: `2026-01-${pad(i * 2 + 1)}`,
    payee,
    cents,
  };
});
const money = (c) =>
  `${c < 0 ? '-' : ''}${Math.floor(Math.abs(c) / 100)}.${pad(Math.abs(c) % 100)}`;
const compact = (d) => d.replaceAll('-', '');

const csv =
  ['Date,Description,Amount', ...rows.map((x) => `${x.date},${x.payee},${money(x.cents)}`)].join(
    '\n',
  ) + '\n';

const ofx = `OFXHEADER:100
DATA:OFXSGML
VERSION:102
SECURITY:NONE
ENCODING:USASCII
CHARSET:1252
COMPRESSION:NONE
OLDFILEUID:NONE
NEWFILEUID:NONE

<OFX>
<BANKMSGSRSV1><STMTTRNRS><STMTRS>
<CURDEF>USD
<BANKACCTFROM><BANKID>999000<ACCTID>${ACCOUNT}<ACCTTYPE>CHECKING</BANKACCTFROM>
<BANKTRANLIST>
<DTSTART>20260101
<DTEND>20260131
${rows
  .map(
    (x) =>
      `<STMTTRN><TRNTYPE>${x.cents < 0 ? 'DEBIT' : 'CREDIT'}<DTPOSTED>${compact(x.date)}<TRNAMT>${money(x.cents)}<FITID>${x.id}<NAME>${x.payee}</STMTTRN>`,
  )
  .join('\n')}
</BANKTRANLIST>
</STMTRS></STMTTRNRS></BANKMSGSRSV1>
</OFX>
`;

const qif =
  '!Type:Bank\n' +
  rows
    .map((x) => `D${pad(1)}/${x.date.slice(8)}/2026\nT${money(x.cents)}\nP${x.payee}\n^`)
    .join('\n') +
  '\n';

const camt = `<?xml version="1.0" encoding="UTF-8"?>
<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.02">
  <BkToCstmrStmt>
    <Stmt>
      <Id>FAKE-STMT-0001</Id>
      <Acct><Id><Othr><Id>${ACCOUNT}</Id></Othr></Id><Ccy>USD</Ccy></Acct>
${rows
  .map(
    (x) => `      <Ntry>
        <NtryRef>${x.id}</NtryRef>
        <Amt Ccy="USD">${money(Math.abs(x.cents))}</Amt>
        <CdtDbtInd>${x.cents < 0 ? 'DBIT' : 'CRDT'}</CdtDbtInd>
        <BookgDt><Dt>${x.date}</Dt></BookgDt>
        <NtryDtls><TxDtls><RmtInf><Ustrd>${x.payee}</Ustrd></RmtInf></TxDtls></NtryDtls>
      </Ntry>`,
  )
  .join('\n')}
    </Stmt>
  </BkToCstmrStmt>
</Document>
`;

const files = {
  'sample.csv': csv,
  'sample.ofx': ofx,
  'sample.qif': qif,
  'sample.camt053.xml': camt,
};
if (process.argv.includes('--check')) {
  let bad = 0;
  for (const [name, text] of Object.entries(files)) {
    let have = '';
    try {
      have = readFileSync(path.join(out, name), 'utf8');
    } catch {
      /* missing counts as different */
    }
    if (have !== text) {
      console.error(`${name} is out of date; run node scripts/gen-sample-statements.mjs`);
      bad++;
    }
  }
  process.exit(bad ? 1 : 0);
}
mkdirSync(out, { recursive: true });
for (const [name, text] of Object.entries(files)) writeFileSync(path.join(out, name), text);
console.log(`wrote ${Object.keys(files).length} files to ${out}`);
