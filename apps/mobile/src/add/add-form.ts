import { defaultCurrencies, parseAmountInput } from '@cash-habibi/core';

/**
 * #440: RN-free quick-add form. Expense/income POST /transactions, transfers POST
 * /transfers with explicit out/in amounts (the API's existing cross-currency rule).
 * Signs come from the kind, never from the keypad: expense is stored negative.
 */

export type AddKind = 'expense' | 'income' | 'transfer';

export interface AddFormState {
  kind: AddKind;
  /** Keypad text for the amount (transfer: the source/out amount). */
  amountText: string;
  /** Transfer destination amount; only required when the currencies differ. */
  toAmountText: string;
  /** Expense/income account, or transfer source account. */
  accountId?: string;
  /** Transfer destination account. */
  toAccountId?: string;
  categoryId?: string;
  /** YYYY-MM-DD. */
  date: string;
  note: string;
}

export type AddField = 'amount' | 'account' | 'toAccount' | 'toAmount' | 'date';
export type AddError = { field: AddField; reason: 'required' | 'invalid' | 'same-account' };

export interface FormAccount {
  accountId: string;
  currency: string;
}

export type AddRequest =
  | {
      type: 'transaction';
      body: {
        accountId: string;
        amount: string;
        postedDate: string;
        categoryId?: string;
        notes?: string;
      };
    }
  | {
      type: 'transfer';
      body: {
        fromAccountId: string;
        toAccountId: string;
        postedDate: string;
        outAmount: string;
        inAmount: string;
        notes?: string;
      };
    };

export type AddValidation = { ok: true; value: AddRequest } | { ok: false; errors: AddError[] };

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function parseAmount(text: string, currency: string): string | null {
  const parsed = parseAmountInput(text, defaultCurrencies.digits(currency));
  if (!parsed.ok) return null;
  if (BigInt(parsed.minor) === 0n) return null;
  return parsed.minor;
}

export function validateAddForm(f: AddFormState, accounts: readonly FormAccount[]): AddValidation {
  const errors: AddError[] = [];
  const account = accounts.find((a) => a.accountId === f.accountId);
  if (!f.accountId) errors.push({ field: 'account', reason: 'required' });
  else if (!account) errors.push({ field: 'account', reason: 'invalid' });

  const amount = account ? parseAmount(f.amountText, account.currency) : null;
  if (f.amountText.trim() === '') errors.push({ field: 'amount', reason: 'required' });
  else if (account && amount === null) errors.push({ field: 'amount', reason: 'invalid' });

  if (!DATE_RE.test(f.date)) errors.push({ field: 'date', reason: 'invalid' });

  let transfer: { toAccount: FormAccount; inAmount: string } | undefined;
  if (f.kind === 'transfer') {
    const toAccount = accounts.find((a) => a.accountId === f.toAccountId);
    if (!f.toAccountId) errors.push({ field: 'toAccount', reason: 'required' });
    else if (!toAccount) errors.push({ field: 'toAccount', reason: 'invalid' });
    else if (f.toAccountId === f.accountId) errors.push({ field: 'toAccount', reason: 'same-account' });
    else if (account) {
      if (toAccount.currency === account.currency) {
        if (amount !== null) transfer = { toAccount, inAmount: amount };
      } else {
        const inAmount = parseAmount(f.toAmountText, toAccount.currency);
        if (f.toAmountText.trim() === '') errors.push({ field: 'toAmount', reason: 'required' });
        else if (inAmount === null) errors.push({ field: 'toAmount', reason: 'invalid' });
        else transfer = { toAccount, inAmount };
      }
    }
  }

  if (errors.length > 0 || amount === null || !account) return { ok: false, errors };
  const note = f.note.trim();

  if (f.kind === 'transfer') {
    if (!transfer) return { ok: false, errors: [...errors, { field: 'toAmount', reason: 'invalid' }] };
    return {
      ok: true,
      value: {
        type: 'transfer',
        body: {
          fromAccountId: account.accountId,
          toAccountId: transfer.toAccount.accountId,
          postedDate: f.date,
          outAmount: amount,
          inAmount: transfer.inAmount,
          ...(note ? { notes: note } : {}),
        },
      },
    };
  }

  const signed = f.kind === 'expense' ? (-BigInt(amount)).toString() : amount;
  return {
    ok: true,
    value: {
      type: 'transaction',
      body: {
        accountId: account.accountId,
        amount: signed,
        postedDate: f.date,
        ...(f.categoryId ? { categoryId: f.categoryId } : {}),
        ...(note ? { notes: note } : {}),
      },
    },
  };
}

/**
 * Double-tap protection: the returned function ignores calls while one submit is in
 * flight, so a slow network can never create the transaction twice.
 */
export function guardSubmit(fn: () => Promise<void>): () => Promise<void> {
  let inFlight = false;
  return async () => {
    if (inFlight) return;
    inFlight = true;
    try {
      await fn();
    } finally {
      inFlight = false;
    }
  };
}
