import { describe, expect, it } from 'vitest';
import {
  ledgerTemplateCsv,
  parseCsv,
  parseLedgerTemplate,
  parseOfx,
  sampleLedgerCsv,
} from './importing.js';
import { rng, type Rng } from './testkit.js';

/**
 * #136 parser robustness: seeded mutations of valid files (cut, flipped bytes, NULs, quotes, huge cells, BOMs,
 * mixed line endings) must never crash a parser. Bad input becomes a plain Error with a message or a row-level
 * error, never a TypeError or a hang. Fake data only. (The importer reads CSV and OFX today; QIF and CAMT have no
 * parser yet, so the generated samples for them are not exercised here.)
 */
const sampleOfx = `OFXHEADER:100
DATA:OFXSGML
<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><CURDEF>USD
<BANKTRANLIST>
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20260101<TRNAMT>-144.40<FITID>FAKE0001<NAME>DEMO MARKET</STMTTRN>
<STMTTRN><TRNTYPE>CREDIT<DTPOSTED>20260103<TRNAMT>2175.08<FITID>FAKE0002<NAME>SAMPLE PAYROLL</STMTTRN>
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20260105<TRNAMT>-17.50<FITID>FAKE0003<NAME>SAMPLE CAFE<MEMO>lunch</STMTTRN>
</BANKTRANLIST>
</STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>
`;
const SEEDS = [ledgerTemplateCsv(), sampleLedgerCsv(), sampleOfx];

function mutate(r: Rng, text: string): string {
  let s = text;
  const n = r.int(1, 6);
  for (let i = 0; i < n; i++) {
    const at = r.int(0, Math.max(0, s.length - 1));
    switch (r.int(0, 8)) {
      case 0:
        s = s.slice(0, at); // truncated file
        break;
      case 1:
        s = s.slice(0, at) + String.fromCharCode(r.int(0, 255)) + s.slice(at + 1);
        break;
      case 2:
        s = s.slice(0, at) + '\u0000' + s.slice(at);
        break;
      case 3:
        s = s.slice(0, at) + '"' + s.slice(at); // unbalanced quote
        break;
      case 4:
        s = s.slice(0, at) + 'x'.repeat(r.int(1000, 50_000)) + s.slice(at);
        break;
      case 5:
        s = '\uFEFF' + s;
        break;
      case 6:
        s = s.replace(/\n/g, r.bool() ? '\r\n' : '\r');
        break;
      case 7:
        s = s.slice(0, at) + s.slice(at + r.int(1, 40)); // dropped span
        break;
      default:
        s = s.slice(0, at) + '<STMTTRN><TRNAMT>' + s.slice(at);
    }
  }
  return s;
}

describe('parser robustness', () => {
  it('parseCsv and parseOfx never throw on mutated files', () => {
    const r = rng(136);
    for (let i = 0; i < 300; i++) {
      const text = mutate(r, r.pick(SEEDS));
      expect(() => parseCsv(text), `csv case ${i}`).not.toThrow();
      const ofx = parseOfx(text);
      for (const t of ofx.transactions) {
        expect(t.date, `ofx case ${i}`).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        expect(typeof t.amount).toBe('string');
      }
    }
  });

  it('the ledger template reader returns row-level errors or a plain Error, never a crash', () => {
    const r = rng(137);
    let rowErrors = 0;
    for (let i = 0; i < 300; i++) {
      const text = mutate(r, r.bool() ? ledgerTemplateCsv() : sampleLedgerCsv());
      let rows: ReturnType<typeof parseLedgerTemplate> = [];
      let failure: unknown;
      try {
        rows = parseLedgerTemplate(text);
      } catch (e) {
        failure = e;
      }
      if (failure !== undefined) {
        expect((failure as Error).constructor, `case ${i}`).toBe(Error); // not a TypeError or RangeError
        expect((failure as Error).message.length).toBeGreaterThan(0);
      }
      for (const row of rows) {
        if (row.error) rowErrors++;
        else {
          expect(row.date, `case ${i}`).not.toBeNull();
          expect(row.amount, `case ${i}`).toMatch(/^-?[1-9]\d*$/);
        }
      }
    }
    expect(rowErrors).toBeGreaterThan(0); // the mutations do produce row-level errors
    // 300 mutated files take ~12s under coverage on a CI runner, so the default 5s is too short.
  }, 60_000);

  it('is deterministic for a seed', () => {
    const a = mutate(rng(5), SEEDS[1]!);
    const b = mutate(rng(5), SEEDS[1]!);
    expect(a).toBe(b);
  });
});
