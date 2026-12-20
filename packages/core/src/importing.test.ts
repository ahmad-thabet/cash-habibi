import { describe, expect, it } from 'vitest';
import {
  ledgerTemplateCsv,
  normalizeDescription,
  normalizeDigits,
  parseAmountMinor,
  parseCsv,
  parseDateWithFormat,
  parseLedgerTemplate,
  parseOfx,
} from './importing.js';

const dot = { decimalSeparator: '.', thousandsSeparator: ',' } as const;
const comma = { decimalSeparator: ',', thousandsSeparator: '.' } as const;

describe('Arabic-Indic digits', () => {
  it('normalizes both digit sets and separators', () => {
    expect(normalizeDigits('١٢٣٫٤٥')).toBe('123.45');
    expect(normalizeDigits('۱۲۳')).toBe('123');
    expect(normalizeDigits('١٬٢٣٤٫٥٠٠')).toBe('1,234.500');
  });

  it('strips bidi controls around pasted Arabic dates and amounts', () => {
    // RLM (U+200F) between tokens, as copied from RTL bank sites
    expect(normalizeDigits('٣١‏/١٢‏/٢٠٢٥')).toBe('31/12/2025');
    expect(parseDateWithFormat('٣١‏/١٢‏/٢٠٢٥', 'DD/MM/YYYY')).toBe('2025-12-31');
    expect(normalizeDigits('⁦١٬٢٣٤٫٥٠⁩')).toBe('1,234.50');
    expect(
      parseAmountMinor('⁦١٬٢٣٤٫٥٠⁩', 2, { decimalSeparator: '.', thousandsSeparator: ',' }),
    ).toBe(123450n);
  });
});

describe('parseAmountMinor', () => {
  it('parses exactly with the per-currency digits', () => {
    expect(parseAmountMinor('1,234.567', 3, dot)).toBe(1234567n);
    expect(parseAmountMinor('1.234,56', 2, comma)).toBe(123456n);
    expect(parseAmountMinor('١٬٢٣٤٫٥٠', 2, dot)).toBe(123450n);
    expect(parseAmountMinor('12', 0, dot)).toBe(12n);
    expect(parseAmountMinor('0.05', 2, dot)).toBe(5n);
  });
  it('handles signs, parentheses and currency marks', () => {
    expect(parseAmountMinor('-12.50', 2, dot)).toBe(-1250n);
    expect(parseAmountMinor('(12.50)', 2, dot)).toBe(-1250n);
    expect(parseAmountMinor('12.50-', 2, dot)).toBe(-1250n);
    expect(parseAmountMinor('JOD 12.500', 3, dot)).toBe(12500n);
    expect(
      parseAmountMinor('$ 1 234.00', 2, { decimalSeparator: '.', thousandsSeparator: ' ' }),
    ).toBe(123400n);
    expect(parseAmountMinor('-0.00', 2, dot)).toBe(0n);
  });
  it('rejects garbage, wrong separators and lost precision', () => {
    expect(parseAmountMinor('abc', 2, dot)).toBeNull();
    expect(parseAmountMinor('', 2, dot)).toBeNull();
    expect(parseAmountMinor('1.234', 2, dot)).toBeNull();
    expect(parseAmountMinor('1,5', 2, dot)).toBe(1500n); // a comma is a thousands mark in this format
    expect(parseAmountMinor('1.2.3', 2, dot)).toBeNull();
    expect(parseAmountMinor('1.230', 2, dot)).toBe(123n);
  });
});

describe('dates', () => {
  it('parses explicit formats and rejects impossible dates', () => {
    expect(parseDateWithFormat('03/04/2027', 'DD/MM/YYYY')).toBe('2027-04-03');
    expect(parseDateWithFormat('03/04/2027', 'MM/DD/YYYY')).toBe('2027-03-04');
    expect(parseDateWithFormat('25/12/2026', 'DD/MM/YYYY')).toBe('2026-12-25');
    expect(parseDateWithFormat('12/25/2026', 'MM/DD/YYYY')).toBe('2026-12-25');
    expect(parseDateWithFormat('٢٥/١٢/٢٠٢٦', 'DD/MM/YYYY')).toBe('2026-12-25');
    expect(parseDateWithFormat('2026-12-25 10:30:00', 'YYYY-MM-DD')).toBe('2026-12-25');
    expect(parseDateWithFormat('20261225', 'YYYYMMDD')).toBe('2026-12-25');
    expect(parseDateWithFormat('29/02/2027', 'DD/MM/YYYY')).toBeNull();
    expect(parseDateWithFormat('29/02/2028', 'DD/MM/YYYY')).toBe('2028-02-29');
    expect(parseDateWithFormat('25/12/2026', 'MM/DD/YYYY')).toBeNull();
  });
});

describe('csv and ofx', () => {
  it('handles quotes, embedded delimiters, newlines, CRLF and BOM', () => {
    const rows = parseCsv('\ufeffa,b,c\r\n"x, y","say ""hi""","l1\nl2"\r\n\r\n1,2,3');
    expect(rows).toEqual([
      ['a', 'b', 'c'],
      ['x, y', 'say "hi"', 'l1\nl2'],
      ['1', '2', '3'],
    ]);
    expect(parseCsv('a;b\n1;2', ';')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
    expect(parseCsv('a,,c')).toEqual([['a', '', 'c']]);
  });
  it('reads OFX 1.x and XML STMTTRN blocks', () => {
    const sgml =
      'CURDEF=JOD\n<CURDEF>JOD\n<BANKTRANLIST>\n<STMTTRN>\n<TRNTYPE>DEBIT\n<DTPOSTED>20261203120000\n<TRNAMT>-12.500\n<FITID>A1\n<NAME>Coffee\n</STMTTRN>\n<STMTTRN>\n<DTPOSTED>20261204\n<TRNAMT>100.000\n<FITID>A2\n<MEMO>Salary\n</STMTTRN>\n</BANKTRANLIST>';
    const r = parseOfx(sgml);
    expect(r.currency).toBe('JOD');
    expect(r.transactions).toEqual([
      { fitId: 'A1', date: '2026-12-03', amount: '-12.500', name: 'Coffee', memo: null },
      { fitId: 'A2', date: '2026-12-04', amount: '100.000', name: null, memo: 'Salary' },
    ]);
    expect(
      parseOfx('<STMTTRN><DTPOSTED>20261201</DTPOSTED><TRNAMT>-1.00</TRNAMT></STMTTRN>')
        .transactions,
    ).toHaveLength(1);
  });
  it('normalizes descriptions for dedupe', () => {
    expect(normalizeDescription('  CAFÉ   ١٢٣ ')).toBe('café 123');
    expect(normalizeDescription(null)).toBe('');
  });
});

describe('parseLedgerTemplate', () => {
  const header = 'date,amount,direction,account,currency,category,payee,notes,tags';

  it('parses a full row set with direction deciding the sign', () => {
    const rows = parseLedgerTemplate(
      [
        header,
        '2026-01-05,12.500,expense,Everyday Bank,JOD,Food,Corner Bakery,Lunch,food;work',
        '2026-01-31,"1,000.00",income,Everyday Bank,JOD,Salary,Acme Corp,,',
      ].join('\n'),
    );
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      line: 2,
      date: '2026-01-05',
      amount: '-12500',
      direction: 'expense',
      account: 'Everyday Bank',
      currency: 'JOD',
      category: 'Food',
      payee: 'Corner Bakery',
      notes: 'Lunch',
      tags: ['food', 'work'],
      error: null,
    });
    expect(rows[1]).toMatchObject({
      line: 3,
      amount: '1000000',
      direction: 'income',
      notes: null,
      tags: [],
      error: null,
    });
  });

  it('matches header columns case-insensitively and in any order, ignoring extras', () => {
    const rows = parseLedgerTemplate(
      [
        'Account,CURRENCY,Amount,Direction,Date,Ignore me',
        'Bank,USD,5.00,Expense,2026-02-01,x',
      ].join('\n'),
    );
    expect(rows[0]).toMatchObject({
      date: '2026-02-01',
      amount: '-500',
      account: 'Bank',
      currency: 'USD',
      error: null,
    });
  });

  it('throws naming the missing required column', () => {
    expect(() =>
      parseLedgerTemplate('date,amount,direction,account\n2026-01-01,1,expense,B'),
    ).toThrow(/missing required column "currency"/);
    expect(() => parseLedgerTemplate('')).toThrow(/empty/);
  });

  it('flags bad rows with reasons and keeps going', () => {
    const rows = parseLedgerTemplate(
      [
        header,
        '31/01/2026,5,expense,Bank,JOD,,,,', // wrong date format
        '2026-02-30,5,expense,Bank,JOD,,,,', // impossible date
        '2026-01-05,abc,expense,Bank,JOD,,,,',
        '2026-01-05,-5,expense,Bank,JOD,,,,', // negative not allowed
        '2026-01-05,5,sideways,Bank,JOD,,,,',
        '2026-01-05,5,expense,Bank,XX,,,,,', // bad code shape
        '2026-01-05,5,expense,Bank,XXX,,,,,', // unknown code
      ].join('\n'),
    );
    expect(rows.map((r) => r.error)).toEqual([
      expect.stringContaining('Invalid date "31/01/2026"'),
      expect.stringContaining('Invalid date "2026-02-30"'),
      expect.stringContaining('Invalid amount "abc"'),
      expect.stringContaining('must be positive'),
      expect.stringContaining('Invalid direction "sideways"'),
      expect.stringContaining('Invalid currency "XX"'),
      expect.stringContaining('Unknown currency "XXX"'),
    ]);
  });

  it('respects each currency’s precision', () => {
    const rows = parseLedgerTemplate([header, '2026-01-05,1.5,expense,Bank,JPY,,,,'].join('\n'));
    expect(rows[0]!.error).toContain('Invalid amount');
  });

  it('accepts Arabic-Indic digits', () => {
    const rows = parseLedgerTemplate([header, '٢٠٢٦-٠١-٠٥,١٢٫٥,expense,Bank,JOD,,,,'].join('\n'));
    expect(rows[0]).toMatchObject({ date: '2026-01-05', amount: '-12500', error: null });
  });

  it('the downloadable template parses back with no errors', () => {
    const rows = parseLedgerTemplate(ledgerTemplateCsv());
    expect(rows).toHaveLength(2);
    expect(rows.every((r) => r.error === null)).toBe(true);
  });
});

import { parseQif, parseCamt053 } from './importing.js';

describe('parseQif', () => {
  const qif =
    '!Type:Bank\nD03/04/2026\nT-12.50\nPDemo Shop\nMlunch\n^\nD15/04/2026\nT1,000.00\nPSalary\n^\nDbad\nT1\n^\nD01/02/2026\n^\n';
  it('uses the chosen date order and reports bad rows', () => {
    const dmy = parseQif(qif, 'dmy');
    expect(dmy.rows.map((r) => [r.date, r.amount])).toEqual([
      ['2026-04-03', '-12.50'],
      ['2026-04-15', '1000.00'],
    ]);
    expect(dmy.errors).toHaveLength(2);
    expect(parseQif(qif, 'mdy').rows[0]!.date).toBe('2026-03-04');
    expect(parseQif(qif, 'mdy').errors.length).toBe(3);
  });
  it('does not crash on junk', () => {
    expect(parseQif('garbage\n\u0000', 'dmy').rows).toEqual([]);
  });
});

describe('parseCamt053', () => {
  const xml = `<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.02"><BkToCstmrStmt><Stmt>
<Bal><Tp><CdOrPrtry><Cd>CLBD</Cd></CdOrPrtry></Tp><Amt Ccy="EUR">90.00</Amt><CdtDbtInd>CRDT</CdtDbtInd></Bal>
<Ntry><Amt Ccy="EUR">10.00</Amt><CdtDbtInd>DBIT</CdtDbtInd><BookgDt><Dt>2026-05-02</Dt></BookgDt><ValDt><Dt>2026-05-03</Dt></ValDt><NtryDtls><TxDtls><RltdPties><Cdtr><Nm>Demo &amp; Co</Nm></Cdtr></RltdPties><RmtInf><Ustrd>fake</Ustrd></RmtInf></TxDtls></NtryDtls></Ntry>
<Ntry><Amt Ccy="EUR">5.00</Amt><CdtDbtInd>CRDT</CdtDbtInd><BookgDt><Dt>2026-05-04</Dt></BookgDt></Ntry>
<Ntry><Amt Ccy="EUR">x</Amt><CdtDbtInd>CRDT</CdtDbtInd></Ntry>
</Stmt></BkToCstmrStmt></Document>`;
  it('maps indicators, booking date and balance', () => {
    const r = parseCamt053(xml);
    expect(r.rows.map((x) => [x.date, x.amount])).toEqual([
      ['2026-05-02', '-10.00'],
      ['2026-05-04', '5.00'],
    ]);
    expect(r.rows[0]!.name).toBe('Demo & Co');
    expect(r.errors).toHaveLength(1);
    expect(r.currency).toBe('EUR');
    expect(r.closingBalance).toBe('90.00');
  });
  it('rejects non-CAMT', () => {
    expect(parseCamt053('<x/>').errors).toHaveLength(1);
  });
});
