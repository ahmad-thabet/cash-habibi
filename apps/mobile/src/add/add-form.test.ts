import { describe, expect, it, vi } from 'vitest';

import { guardSubmit, validateAddForm, type AddFormState, type FormAccount } from './add-form';
import { keypadAppend } from './keypad';

const accounts: FormAccount[] = [
  { accountId: 'a-jod', currency: 'JOD' },
  { accountId: 'a-usd', currency: 'USD' },
];

function form(over: Partial<AddFormState>): AddFormState {
  return {
    kind: 'expense',
    amountText: '12.345',
    toAmountText: '',
    accountId: 'a-jod',
    date: '2026-12-04',
    note: '',
    ...over,
  };
}

describe('keypadAppend', () => {
  it('builds an amount digit by digit with one decimal point', () => {
    let s = '';
    s = keypadAppend(s, '1', 3);
    s = keypadAppend(s, '2', 3);
    s = keypadAppend(s, 'decimal', 3);
    s = keypadAppend(s, 'decimal', 3); // second dot ignored
    s = keypadAppend(s, '3', 3);
    expect(s).toBe('12.3');
  });

  it('caps the fraction at the currency digits and collapses leading zeros', () => {
    let s = keypadAppend('', '0', 2);
    s = keypadAppend(s, '5', 2);
    expect(s).toBe('5');
    s = keypadAppend(s, 'decimal', 2);
    s = keypadAppend(s, '9', 2);
    s = keypadAppend(s, '9', 2);
    expect(keypadAppend(s, '9', 2)).toBe('5.99');
    expect(keypadAppend('5', 'decimal', 0)).toBe('5'); // zero-decimal currency
  });

  it('backspaces and starts decimals with 0.', () => {
    expect(keypadAppend('', 'decimal', 2)).toBe('0.');
    expect(keypadAppend('12.', 'backspace', 2)).toBe('12');
  });
});

describe('validateAddForm', () => {
  it('expense stores a negative amount in integer minor units', () => {
    const v = validateAddForm(form({}), accounts);
    expect(v).toEqual({
      ok: true,
      value: {
        type: 'transaction',
        body: { accountId: 'a-jod', amount: '-12345', postedDate: '2026-12-04' },
      },
    });
  });

  it('income stores a positive amount; note and category ride along when set', () => {
    const v = validateAddForm(form({ kind: 'income', note: '  salary ', categoryId: 'c1' }), accounts);
    expect(v.ok && v.value.type === 'transaction' && v.value.body).toEqual({
      accountId: 'a-jod',
      amount: '12345',
      postedDate: '2026-12-04',
      categoryId: 'c1',
      notes: 'salary',
    });
  });

  it('parses Arabic-Indic digits through the core parser', () => {
    const v = validateAddForm(form({ amountText: '١٢٫٣٤٥' }), accounts);
    expect(v.ok).toBe(true);
  });

  it('blocks invalid amounts: empty, zero, too many decimals, garbage', () => {
    for (const amountText of ['', '0', '0.00', '1.2345', 'abc']) {
      const v = validateAddForm(form({ amountText }), accounts);
      expect(v.ok).toBe(false);
      if (!v.ok) expect(v.errors.some((e) => e.field === 'amount')).toBe(true);
    }
  });

  it('requires account and a valid date', () => {
    const v = validateAddForm(form({ accountId: undefined, date: '4/12/2026' }), accounts);
    expect(v.ok).toBe(false);
    if (!v.ok) {
      expect(v.errors).toContainEqual({ field: 'account', reason: 'required' });
      expect(v.errors).toContainEqual({ field: 'date', reason: 'invalid' });
    }
  });

  it('same-currency transfer mirrors the amount; cross-currency needs the in amount', () => {
    const same = validateAddForm(
      form({ kind: 'transfer', toAccountId: 'a-jod' === 'a-jod' ? undefined : undefined }),
      accounts,
    );
    expect(same.ok).toBe(false); // no destination yet

    const sameOk = validateAddForm(
      { ...form({ kind: 'transfer' }), accountId: 'a-jod', toAccountId: 'a-jod2' },
      [...accounts, { accountId: 'a-jod2', currency: 'JOD' }],
    );
    expect(sameOk).toEqual({
      ok: true,
      value: {
        type: 'transfer',
        body: {
          fromAccountId: 'a-jod',
          toAccountId: 'a-jod2',
          postedDate: '2026-12-04',
          outAmount: '12345',
          inAmount: '12345',
        },
      },
    });

    const cross = validateAddForm(
      { ...form({ kind: 'transfer' }), toAccountId: 'a-usd', toAmountText: '17.42' },
      accounts,
    );
    expect(cross.ok && cross.value.type === 'transfer' && cross.value.body.inAmount).toBe('1742');

    const missingIn = validateAddForm(form({ kind: 'transfer', toAccountId: 'a-usd' }), accounts);
    expect(missingIn.ok).toBe(false);
    if (!missingIn.ok) expect(missingIn.errors).toContainEqual({ field: 'toAmount', reason: 'required' });
  });

  it('rejects a transfer to the same account', () => {
    const v = validateAddForm(form({ kind: 'transfer', toAccountId: 'a-jod' }), accounts);
    expect(v.ok).toBe(false);
    if (!v.ok) expect(v.errors).toContainEqual({ field: 'toAccount', reason: 'same-account' });
  });
});

describe('guardSubmit', () => {
  it('ignores calls while a submit is in flight', async () => {
    let calls = 0;
    let resolveFirst: () => void = () => {};
    const fn = vi.fn(() => {
      calls += 1;
      return calls === 1 ? new Promise<void>((r) => (resolveFirst = r)) : Promise.resolve();
    });
    const submit = guardSubmit(fn);
    const first = submit();
    const second = submit();
    resolveFirst();
    await Promise.all([first, second]);
    expect(fn).toHaveBeenCalledTimes(1);
    await submit(); // free again after the first settled
    expect(fn).toHaveBeenCalledTimes(2);
  });
});
