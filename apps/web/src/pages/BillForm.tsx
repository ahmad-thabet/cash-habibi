import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { splitEqual, splitExact, splitPercent, PERCENT_TOTAL_BP } from '@cash-habibi/core';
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

type Mode = 'equal' | 'exact' | 'percent';
const MODES: Mode[] = ['equal', 'exact', 'percent'];

/** Starting values when a bill is launched from a transaction row (#336). */
export interface BillPrefill {
  title: string;
  currency: string;
  totalMinor: string;
  paidAt: string;
  transactionId: string;
}

export interface BillEdit {
  id: string;
  title: string;
  currency: string;
  totalMinor: string;
  splitMode: Mode;
  paidAt: string;
  payerCounterpartyId: string | null;
  transactionId?: string | null;
  shares: { counterpartyId: string | null; inputValue: string | null }[];
}

/** Minor units as plain decimal text (no grouping): "24000" with 2 digits -> "240.00". */
const minorToMajorText = (minor: string, digits: number): string => {
  const neg = minor.startsWith('-');
  const p = (neg ? minor.slice(1) : minor).padStart(digits + 1, '0');
  const int = digits ? p.slice(0, -digits) : p;
  const frac = digits ? p.slice(-digits) : '';
  return `${neg ? '-' : ''}${int}${frac ? '.' + frac : ''}`;
};

/** A percent like "33.33" as integer basis points ("3333"), or null when blank/invalid. */
const parsePercent = (text: string): bigint | null => {
  if (!text.trim()) return null;
  return parseMajor(text, 2) ? BigInt(parseMajor(text, 2)!) : null;
};

/**
 * Split-the-bill form (#332 equal, #333 exact/percent). The user always takes one share; each picked
 * person takes one. Shares are previewed with the same core functions the API uses, and exact/percent
 * modes block submit until the remainder is zero.
 */
export function BillForm({
  people,
  open,
  onClose,
  edit,
  prefill,
}: {
  people: Person[];
  open: boolean;
  onClose: () => void;
  edit?: BillEdit | null;
  prefill?: BillPrefill | null;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const currencies = usePickerCurrencies();
  const digits = useDigits();
  // Editing pre-fills via lazy initial state; BillsTab remounts the form with key={edit.id}.
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<Mode>(edit?.splitMode ?? 'equal');
  const [total, setTotal] = useState(() =>
    edit ? minorToMajorText(edit.totalMinor, 2) : prefill ? minorToMajorText(prefill.totalMinor, digits(prefill.currency)) : '',
  );
  const [currency, setCurrency] = useState(edit?.currency ?? prefill?.currency ?? '');
  const [picked, setPicked] = useState<string[]>(() =>
    edit ? edit.shares.filter((s) => s.counterpartyId).map((s) => s.counterpartyId!) : [],
  );
  const [payerKey, setPayerKey] = useState(edit?.payerCounterpartyId ?? 'self');
  const [inputs, setInputs] = useState<Record<string, string>>(() => {
    if (!edit) return {};
    const ins: Record<string, string> = {};
    for (const sh of edit.shares) {
      if (sh.inputValue !== null)
        ins[sh.counterpartyId ?? 'self'] = minorToMajorText(
          sh.inputValue,
          edit.splitMode === 'percent' ? 2 : digits(edit.currency),
        );
    }
    return ins;
  });

  const cur = currency || currencies.data?.[0]?.code || '';
  const totalMinor = parseMajor(total, digits(cur));
  const participants: { key: string; id: string | null; name: string }[] = [
    { key: 'self', id: null, name: t('billYou') },
    ...picked.map((id) => ({
      key: id,
      id,
      name: people.find((p) => p.id === id)?.name ?? id,
    })),
  ];

  let shares: bigint[] | null = null;
  let remainder: bigint | null = null;
  if (totalMinor && participants.length > 1) {
    const total = BigInt(totalMinor);
    try {
      if (mode === 'equal') {
        shares = splitEqual(total, participants.length);
      } else if (mode === 'exact') {
        const amounts = participants.map((p) => {
          const v = parseMajor(inputs[p.key] ?? '', digits(cur));
          return v === null ? 0n : BigInt(v);
        });
        remainder = total - amounts.reduce((a, b) => a + b, 0n);
        if (remainder === 0n) shares = splitExact(total, amounts);
      } else {
        const bps = participants.map((p) => parsePercent(inputs[p.key] ?? '') ?? 0n);
        remainder = BigInt(PERCENT_TOTAL_BP) - bps.reduce((a, b) => a + b, 0n);
        if (remainder === 0n) shares = splitPercent(total, bps.map(Number));
      }
    } catch {
      shares = null;
    }
  }

  const mut = useMutation({
    mutationFn: (b: unknown) => (edit ? api('PUT', `/bills/${edit.id}`, b) : api('POST', '/bills', b)),
    onSuccess: async () => {
      setError(null);
      setTotal('');
      setPicked([]);
      setInputs({});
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
    if (mode !== 'equal' && remainder !== 0n) {
      setError(t('billRemainderError'));
      return;
    }
    mut.mutate({
      title: f.get('title'),
      currency: cur,
      totalMinor,
      splitMode: mode,
      paidAt: f.get('date'),
      transactionId: edit ? (edit.transactionId ?? null) : (prefill?.transactionId ?? null),
      payerCounterpartyId: payerKey === 'self' ? null : payerKey,
      shares: participants.map((p) => {
        const raw = inputs[p.key] ?? '';
        const parsed =
          mode === 'exact' ? parseMajor(raw, digits(cur)) : mode === 'percent' ? parseMajor(raw, 2) : null;
        return {
          counterpartyId: p.id,
          ...(mode === 'equal' ? {} : { input: parsed ?? '0' }),
        };
      }),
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
        <Field label={t('billTitle')} name="title" required maxLength={200} defaultValue={edit?.title ?? prefill?.title} />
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
        <Field
          label={t('date')}
          name="date"
          type="date"
          required
          defaultValue={edit?.paidAt ?? prefill?.paidAt ?? today()}
        />
        <fieldset className="grid gap-1">
          <legend className="text-sm font-medium text-sub">{t('billSplitMode')}</legend>
          <div className="flex gap-3">
            {MODES.map((m) => (
              <label key={m} className="flex min-h-8 items-center gap-1.5 text-sm text-fg">
                <input
                  type="radio"
                  name="splitMode"
                  checked={mode === m}
                  onChange={() => setMode(m)}
                />
                {t(`billMode_${m}`)}
              </label>
            ))}
          </div>
        </fieldset>
        <label className="block text-sm font-medium text-sub">
          {t('billPaidBy')}
          <select
            className={inputClass}
            value={picked.includes(payerKey) || payerKey === 'self' ? payerKey : 'self'}
            onChange={(e) => setPayerKey(e.target.value)}
          >
            <option value="self">{t('billYou')}</option>
            {picked.map((id) => (
              <option key={id} value={id}>
                {people.find((p) => p.id === id)?.name ?? id}
              </option>
            ))}
          </select>
        </label>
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
        {mode !== 'equal' && picked.length > 0 ? (
          <div className="grid gap-1">
            {participants.map((p) => (
              <label key={p.key} className="flex items-center justify-between gap-2 text-sm">
                <span className="text-fg">{p.name}</span>
                <span className="flex items-center gap-1">
                  <input
                    className={`${inputClass} w-28 text-end`}
                    inputMode="decimal"
                    aria-label={
                      mode === 'exact'
                        ? t('billShareAmount', { name: p.name })
                        : t('billSharePercent', { name: p.name })
                    }
                    value={inputs[p.key] ?? ''}
                    onChange={(e) => setInputs((v) => ({ ...v, [p.key]: e.target.value }))}
                  />
                  <span className="text-faint">{mode === 'exact' ? cur : '%'}</span>
                </span>
              </label>
            ))}
            {remainder !== null && remainder !== 0n ? (
              <p role="status" className="text-sm text-amber-400">
                {mode === 'exact'
                  ? t('billRemainderExact', {
                      amount: formatMinor(remainder.toString(), digits(cur)),
                      currency: cur,
                    })
                  : t('billRemainderPercent', {
                      percent: formatMinor(remainder.toString(), 2),
                    })}
              </p>
            ) : null}
          </div>
        ) : null}
        {payerKey !== 'self' && picked.includes(payerKey) ? (
          <p className="text-sm text-faint">
            {t('billBorrowHint', { name: people.find((p) => p.id === payerKey)?.name ?? '' })}
          </p>
        ) : null}
        {shares ? (
          <ul className="grid gap-0.5 text-sm text-sub" aria-label={t('billEachPays')}>
            {participants.map((p, i) => (
              <li key={p.key} className="flex justify-between gap-2">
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
          <button className={buttonClass} disabled={mut.isPending || (mode !== 'equal' && remainder !== 0n)}>
            {t('splitBillCreate')}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
