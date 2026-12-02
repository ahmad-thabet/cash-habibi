import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { splitEqual } from '@cash-habibi/core';
import { api, apiErrorMessage } from '../api';
import { today } from '../dates';
import { formatMinor, parseMajor } from '../money';
import { buttonClass, Field, ghostButtonClass, inputClass } from './Field';
import { useDigits, usePickerCurrencies } from './data';
import { Dialog } from './Dialog';

interface Person {
  id: string;
  name: string;
}

/**
 * Split-the-bill form (#332), equal mode. The user always takes one share; each picked person takes
 * one. Shares are previewed with the same core function the API uses.
 */
export function BillForm({
  people,
  open,
  onClose,
}: {
  people: Person[];
  open: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const currencies = usePickerCurrencies();
  const digits = useDigits();
  const [error, setError] = useState<string | null>(null);
  const [total, setTotal] = useState('');
  const [currency, setCurrency] = useState('');
  const [picked, setPicked] = useState<string[]>([]);

  const cur = currency || currencies.data?.[0]?.code || '';
  const totalMinor = total ? parseMajor(total, digits(cur)) : null;
  const participants: { id: string | null; name: string }[] = [
    { id: null, name: t('billYou') },
    ...people.filter((p) => picked.includes(p.id)).map((p) => ({ id: p.id, name: p.name })),
  ];
  let shares: bigint[] | null = null;
  if (totalMinor && participants.length > 1) {
    try {
      shares = splitEqual(BigInt(totalMinor), participants.length);
    } catch {
      shares = null;
    }
  }

  const mut = useMutation({
    mutationFn: (b: unknown) => api('POST', '/bills', b),
    onSuccess: async () => {
      setError(null);
      setTotal('');
      setPicked([]);
      await qc.invalidateQueries({ queryKey: ['people'] });
      await qc.invalidateQueries({ queryKey: ['people-balances'] });
      await qc.invalidateQueries({ queryKey: ['bills'] });
      onClose();
    },
    onError: (e) => setError(apiErrorMessage(e, t('failed'))),
  });

  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    if (picked.length === 0) {
      setError(t('billNeedsPeople'));
      return;
    }
    if (!totalMinor) {
      setError(t('invalidAmount'));
      return;
    }
    mut.mutate({
      title: f.get('title'),
      currency: cur,
      totalMinor,
      splitMode: 'equal',
      paidAt: f.get('date'),
      shares: [{ counterpartyId: null }, ...picked.map((id) => ({ counterpartyId: id }))],
    });
  };

  const toggle = (id: string) =>
    setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));

  return (
    <Dialog open={open} onClose={onClose} title={t('splitBill')}>
      <form onSubmit={submit} className="grid gap-3">
        {error ? (
          <p
            role="alert"
            className="rounded-xl border border-red-500/40 bg-red-500/10 px-3 py-2 text-sm text-red-300"
          >
            {error}
          </p>
        ) : null}
        <Field label={t('billTitle')} name="title" required maxLength={200} />
        <div className="grid grid-cols-2 gap-2">
          <label className="block text-sm font-medium text-sub">
            {t('total')}
            <input
              name="total"
              className={inputClass}
              inputMode="decimal"
              required
              value={total}
              onChange={(e) => setTotal(e.target.value)}
            />
          </label>
          <label className="block text-sm font-medium text-sub">
            {t('currency')}
            <select
              name="currency"
              className={inputClass}
              value={cur}
              onChange={(e) => setCurrency(e.target.value)}
            >
              {(currencies.data ?? []).map((c) => (
                <option key={c.code} value={c.code}>
                  {c.code}
                </option>
              ))}
            </select>
          </label>
        </div>
        <Field label={t('date')} name="date" type="date" required defaultValue={today()} />
        <fieldset className="grid gap-1">
          <legend className="text-sm font-medium text-sub">{t('billParticipants')}</legend>
          {people.map((p) => (
            <label key={p.id} className="flex min-h-8 items-center gap-2 text-sm text-fg">
              <input
                type="checkbox"
                checked={picked.includes(p.id)}
                onChange={() => toggle(p.id)}
              />
              {p.name}
            </label>
          ))}
        </fieldset>
        {shares ? (
          <ul className="grid gap-0.5 text-sm text-sub" aria-label={t('billEachPays')}>
            {participants.map((p, i) => (
              <li key={p.id ?? 'self'} className="flex justify-between gap-2">
                <span>{p.name}</span>
                <span className="font-mono tabular-nums">
                  {formatMinor(shares[i]!.toString(), digits(cur))} {cur}
                </span>
              </li>
            ))}
          </ul>
        ) : null}
        <div className="flex justify-end gap-2">
          <button type="button" className={ghostButtonClass} onClick={onClose}>
            {t('cancel')}
          </button>
          <button className={buttonClass} disabled={mut.isPending}>
            {t('splitBillCreate')}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
