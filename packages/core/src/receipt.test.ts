import { describe, expect, it } from 'vitest';
import { parseReceiptAmount, parseReceiptText } from './receipt.js';

describe('receipt amounts', () => {
  it('handles separators and Arabic-Indic digits', () => {
    expect(parseReceiptAmount('1,234.56')?.minor).toBe(123456n);
    expect(parseReceiptAmount('1.234,56')?.minor).toBe(123456n);
    expect(parseReceiptAmount('١٢٫٥٠')?.minor).toBe(1250n);
    expect(parseReceiptAmount('12.5')?.minor).toBe(1250n);
    expect(parseReceiptAmount('1,234,567')?.minor).toBe(123456700n);
    expect(parseReceiptAmount('abc')).toBeNull();
    expect(parseReceiptAmount('1.2.3')).toBeNull();
  });
  it('flags a lone separator before three digits instead of guessing', () => {
    expect(parseReceiptAmount('1.234')).toMatchObject({ minor: 123400n, ambiguous: true });
  });
});

describe('receipt text', () => {
  it('reads a fake receipt', () => {
    const d = parseReceiptText(
      'FAKE MARKET\n2026-03-04\nSubtotal 10.00\nTax 0.80\nTOTAL USD 10.80\n',
    );
    expect(d.merchant?.value).toBe('FAKE MARKET');
    expect(d.date).toEqual({ value: '2026-03-04', confidence: 'high' });
    expect(d.total).toEqual({ value: 1080n, confidence: 'high' });
    expect(d.currency?.value).toBe('USD');
  });
  it('flags an ambiguous date, an unlabelled total, and reads Arabic', () => {
    const d = parseReceiptText('سوبرماركت وهمي\n٠٣/٠٤/٢٠٢٦\nالإجمالي ٢٥٫٥٠');
    expect(d.date).toMatchObject({ value: '2026-04-03', note: 'ambiguous_date' });
    expect(d.total?.value).toBe(2550n);
    expect(parseReceiptText('Shop\n3.00\n9.50').total).toMatchObject({
      value: 950n,
      note: 'no_total_label',
    });
    expect(parseReceiptText('nothing here').total).toBeNull();
  });
});
