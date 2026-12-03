import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api, apiErrorMessage } from '../api';
import { today } from '../dates';
import { formatMinor } from '../money';
import { parseQuickAdd } from '../quickadd';
import { useToast } from '../toast';
import { Dialog } from './Dialog';
import { denseInputClass, smallButtonClass } from './Field';
import { useAccounts, useCurrencies } from './data';

/**
 * Quick-add (#389): one line like "coffee 12 ils" becomes a transaction. The parsed preview is
 * always visible before Save is enabled, so a line can never be saved without the user seeing how
 * it was understood. Open with the mobile floating button, the q key, or Ctrl/Cmd+K.
 */
export function QuickAdd() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const toast = useToast();
  const accounts = useAccounts();
  const currencies = useCurrencies();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [accountId, setAccountId] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  // Global shortcut: q outside form fields, or Ctrl/Cmd+K anywhere.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      const inField =
        !!el &&
        (el.tagName === 'INPUT' ||
          el.tagName === 'TEXTAREA' ||
          el.tagName === 'SELECT' ||
          el.isContentEditable);
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen(true);
      } else if (!inField && !e.ctrlKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === 'q') {
        setOpen(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    if (open) setTimeout(() => inputRef.current?.focus(), 0);
  }, [open]);

  const defaultCurrency = currencies.data?.[0]?.code ?? 'ILS';
  const parse = useMemo(
    () =>
      text.trim() && currencies.data
        ? parseQuickAdd(text, currencies.data, defaultCurrency)
        : null,
    [text, currencies.data, defaultCurrency],
  );
  const digitsOf = (code: string) =>
    (currencies.data ?? []).find((c) => c.code === code)?.minorUnit ?? 2;

  // The API takes the account's currency, so only accounts in the parsed currency qualify.
  const txAccounts = (accounts.data ?? []).filter(
    (a) => a.valuationMode === 'transactions' && !a.isArchived && (!parse || a.currency === parse.currency),
  );
  const acc = txAccounts.find((a) => a.id === accountId) ?? txAccounts[0];

  const save = useMutation({
    mutationFn: (b: unknown) => api('POST', '/transactions', b),
    onSuccess: async () => {
      toast('success', t('qaSaved'));
      setText('');
      setAccountId('');
      setOpen(false);
      for (const k of ['transactions', 'accounts', 'balance', 'dashboard'])
        await qc.invalidateQueries({ queryKey: [k] });
    },
    onError: (e) => toast('error', apiErrorMessage(e, t('failed'))),
  });

  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!parse || !acc) return;
    save.mutate({
      accountId: acc.id,
      amount: parse.amountMinor,
      postedDate: today(),
      kind: 'standard',
      description: parse.description,
    });
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={t('qaOpen')}
        className="fixed bottom-[calc(4.5rem+env(safe-area-inset-bottom))] end-4 z-40 grid size-12 place-items-center rounded-full bg-brand text-on-brand shadow-lg shadow-brand/30 md:hidden"
      >
        <svg
          viewBox="0 0 24 24"
          className="size-6"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
          aria-hidden
        >
          <path d="M12 5v14M5 12h14" />
        </svg>
      </button>
      <Dialog open={open} onClose={() => setOpen(false)} title={t('qaTitle')}>
        <form onSubmit={submit} className="space-y-3">
          <input
            ref={inputRef}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={t('qaPlaceholder')}
            className={denseInputClass + ' w-full'}
            aria-label={t('qaInputLabel')}
            maxLength={200}
          />
          {text.trim() && parse ? (
            <div className="rounded-xl border border-edge/40 p-3 text-sm" data-testid="qa-preview">
              <p className="font-medium text-fg">{parse.description}</p>
              <p className="text-sub">
                {t(parse.amountMinor.startsWith('-') ? 'qaExpense' : 'qaIncome')} ·{' '}
                <bdi>
                  {formatMinor(parse.amountMinor.replace('-', ''), digitsOf(parse.currency))}{' '}
                  {parse.currency}
                </bdi>
              </p>
            </div>
          ) : text.trim() ? (
            <p role="status" className="text-sm text-warn">
              {t('qaNoParse')}
            </p>
          ) : null}
          {parse ? (
            txAccounts.length > 0 ? (
              <select
                value={acc?.id ?? ''}
                onChange={(e) => setAccountId(e.target.value)}
                className={denseInputClass + ' w-full'}
                aria-label={t('account')}
              >
                {txAccounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            ) : (
              <p role="alert" className="text-sm text-warn">
                {t('qaNoAccount', { currency: parse.currency })}
              </p>
            )
          ) : null}
          <div className="flex justify-end gap-2">
            <button type="button" className={smallButtonClass} onClick={() => setOpen(false)}>
              {t('cancel')}
            </button>
            <button className={smallButtonClass} disabled={!parse || !acc || save.isPending}>
              {t('save')}
            </button>
          </div>
        </form>
      </Dialog>
    </>
  );
}
