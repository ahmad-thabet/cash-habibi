import { describe, expect, it } from 'vitest';
import { normalizeDescription, normalizeDigits, parseAmountMinor, parseCsv, parseDateWithFormat, parseOfx } from './importing.js';

const dot = { decimalSeparator: '.', thousandsSeparator: ',' } as const;
const comma = { decimalSeparator: ',', thousandsSeparator: '.' } as const;

describe('Arabic-Indic digits', () => {
  it('normalizes both digit sets and separators', () => {
    expect(normalizeDigits('١٢٣٫٤٥')).toBe('123.45');
    expect(normalizeDigits('۱۲۳')).toBe('123');
    expect(normalizeDigits('١٬٢٣٤٫٥٠٠')).toBe('1,234.500');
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
    expect(parseAmountMinor('$ 1 234.00', 2, { decimalSeparator: '.', thousandsSeparator: ' ' })).toBe(123400n);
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
    expect(rows).toEqual([['a', 'b', 'c'], ['x, y', 'say "hi"', 'l1\nl2'], ['1', '2', '3']]);
    expect(parseCsv('a;b\n1;2', ';')).toEqual([['a', 'b'], ['1', '2']]);
    expect(parseCsv('a,,c')).toEqual([['a', '', 'c']]);
  });
  it('reads OFX 1.x and XML STMTTRN blocks', () => {
    const sgml = 'CURDEF=JOD\n<CURDEF>JOD\n<BANKTRANLIST>\n<STMTTRN>\n<TRNTYPE>DEBIT\n<DTPOSTED>20261203120000\n<TRNAMT>-12.500\n<FITID>A1\n<NAME>Coffee\n</STMTTRN>\n<STMTTRN>\n<DTPOSTED>20261204\n<TRNAMT>100.000\n<FITID>A2\n<MEMO>Salary\n</STMTTRN>\n</BANKTRANLIST>';
    const r = parseOfx(sgml);
    expect(r.currency).toBe('JOD');
    expect(r.transactions).toEqual([
      { fitId: 'A1', date: '2026-12-03', amount: '-12.500', name: 'Coffee', memo: null },
      { fitId: 'A2', date: '2026-12-04', amount: '100.000', name: null, memo: 'Salary' },
    ]);
    expect(parseOfx('<STMTTRN><DTPOSTED>20261201</DTPOSTED><TRNAMT>-1.00</TRNAMT></STMTTRN>').transactions).toHaveLength(1);
  });
  it('normalizes descriptions for dedupe', () => {
    expect(normalizeDescription('  CAFÉ   ١٢٣ ')).toBe('café 123');
    expect(normalizeDescription(null)).toBe('');
  });
});
