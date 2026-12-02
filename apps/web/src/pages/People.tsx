import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError, apiErrorMessage } from '../api';
import { today } from '../dates';
import { formatMinor, parseMajor } from '../money';
import {
  buttonClass,
  denseInputClass,
  Field,
  ghostButtonClass,
  inputClass,
  panelClass,
} from './Field';
import { usePickerCurrencies, useDigits } from './data';
import { ErrorState, ListSkeleton } from './State';
import { BillForm } from './BillForm';
import { BillsTab } from './BillsTab';
import { TabList } from './TabList';

interface Person {
  id: string;
  name: string;
  notes: string | null;
}
interface Entry {
  id: string;
  counterpartyId: string;
  kind: string;
  amount: string;
  currency: string;
  date: string;
  notes: string | null;
  transactionId: string | null;
  billId: string | null;
  billTitle: string | null;
}
interface Balance {
  counterpartyId: string;
  currency: string;
  balance: string;
}
interface Payoff {
  currency: string;
  balance: string;
  ruleCount: number;
  payoffDate: string | null;
  occurrencesNeeded: number | null;
  capped: boolean;
}
interface TxItem {
  id: string;
  postedDate: string;
  description: string | null;
  amount: string;
  currency: string;
}

/** Transaction-link picker shared by the add-entry form and the per-entry edit. */
function TxLinkSelect(props: {
  txns: TxItem[] | undefined;
  value?: string;
  name?: string;
  ariaLabel?: string;
  className: string;
  onChange?: (value: string) => void;
}) {
  const { t } = useTranslation();
  const digits = useDigits();
  return (
    <select
      name={props.name}
      className={props.className}
      defaultValue={props.value ?? ''}
      aria-label={props.ariaLabel}
      onChange={props.onChange ? (e) => props.onChange?.(e.target.value) : undefined}
    >
      <option value="">{t('noLink')}</option>
      {(props.txns ?? []).map((x) => (
        <option key={x.id} value={x.id}>
          {x.postedDate} · {x.description ?? t('transaction')} ·{' '}
          {formatMinor(x.amount, digits(x.currency))} {x.currency}
        </option>
      ))}
    </select>
  );
}

const KINDS = [
  'lend',
  'borrow',
  'repay_sent',
  'repay_received',
  'gift_sent',
  'gift_received',
] as const;

/** One person's history plus the add-entry form. */
function PersonDetail({ person, onError }: { person: Person; onError: (e: unknown) => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const currencies = usePickerCurrencies();
  const digits = useDigits();
  const entries = useQuery({
    queryKey: ['people-entries', person.id],
    queryFn: () => api<Entry[]>('GET', `/people/${person.id}/entries`),
  });
  const payoff = useQuery({
    queryKey: ['people-payoff', person.id],
    queryFn: () => api<Payoff[]>('GET', `/people/${person.id}/payoff`),
  });
  const txns = useQuery({
    queryKey: ['transactions', 'recent'],
    queryFn: () => api<{ items: TxItem[] }>('GET', '/transactions?limit=50'),
  });
  const refresh = async () => {
    await qc.invalidateQueries({ queryKey: ['people-entries', person.id] });
    await qc.invalidateQueries({ queryKey: ['people-balances'] });
    await qc.invalidateQueries({ queryKey: ['people-payoff', person.id] });
  };
  const mut = useMutation({
    mutationFn: (v: { method: string; path: string; body?: unknown }) =>
      api(v.method, v.path, v.body),
    onSuccess: refresh,
    onError,
  });

  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const currency = String(f.get('currency'));
    const amount = parseMajor(String(f.get('amount')), digits(currency));
    if (!amount) {
      onError(new ApiError(422, t('invalidAmount')));
      return;
    }
    mut.mutate({
      method: 'POST',
      path: `/people/${person.id}/entries`,
      body: {
        kind: f.get('kind'),
        amount,
        currency,
        date: f.get('date'),
        notes: String(f.get('notes') ?? '') || null,
        transactionId: String(f.get('transactionId') ?? '') || null,
      },
    });
    e.currentTarget.reset();
  };

  return (
    <div className="mt-3 border-t border-edge/40 pt-3">
      <form onSubmit={submit} className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
        <label className="block text-sm font-medium text-sub">
          {t('kind')}
          <select name="kind" className={inputClass} defaultValue="lend">
            {KINDS.map((k) => (
              <option key={k} value={k}>
                {t(`peopleKind_${k}`)}
              </option>
            ))}
          </select>
        </label>
        <Field label={t('amount')} name="amount" inputMode="decimal" required />
        <label className="block text-sm font-medium text-sub">
          {t('currency')}
          <select name="currency" className={inputClass}>
            {(currencies.data ?? []).map((c) => (
              <option key={c.code} value={c.code}>
                {c.code}
              </option>
            ))}
          </select>
        </label>
        <Field label={t('date')} name="date" type="date" required defaultValue={today()} />
        <Field label={t('notes')} name="notes" />
        <label className="block text-sm font-medium text-sub sm:col-span-2">
          {t('linkTransaction')}
          <TxLinkSelect txns={txns.data?.items} name="transactionId" className={inputClass} />
        </label>
        <div className="sm:col-span-2 lg:col-span-5">
          <button className={buttonClass} disabled={mut.isPending}>
            {t('addEntry')}
          </button>
        </div>
      </form>
      {entries.isPending ? <ListSkeleton rows={3} /> : null}
      {entries.isError ? (
        <ErrorState error={entries.error} onRetry={() => entries.refetch()} />
      ) : null}
      {entries.data && entries.data.length === 0 ? (
        <p className="mt-2 text-sm text-faint">{t('noEntries')}</p>
      ) : null}
      {(payoff.data ?? []).length > 0 ? (
        <ul className="mt-2 space-y-0.5 text-xs text-faint">
          {(payoff.data ?? []).map((row) => (
            <li key={row.currency}>
              {row.payoffDate
                ? t('payoffBy', {
                    date: row.payoffDate,
                    count: row.occurrencesNeeded,
                    currency: row.currency,
                  })
                : row.capped
                  ? t('payoffBeyondHorizon', { currency: row.currency })
                  : t('payoffNoSchedule', { currency: row.currency })}
            </li>
          ))}
        </ul>
      ) : null}
      <ul className="mt-2 space-y-1">
        {(entries.data ?? []).map((e) => (
          <li
            key={e.id}
            className="flex items-center justify-between gap-2 rounded-xl border border-edge/40 bg-panel/60 px-3 py-2 text-sm"
          >
            <span className="min-w-0">
              <span className="font-medium text-fg">{t(`peopleKind_${e.kind}`)}</span>
              <span className="mx-2 font-mono tabular-nums text-sub">
                {formatMinor(e.amount, digits(e.currency))} {e.currency}
              </span>
              <span className="text-faint">
                {e.date}
                {e.notes ? ` · ${e.notes}` : ''}
                {e.transactionId ? ` · ${t('linkedTx')}` : ''}
              </span>
              {e.billId ? (
                <span className="ms-2 rounded-full bg-brand/15 px-2 py-0.5 text-xs text-brand">
                  {t('fromBill', { title: e.billTitle ?? '' })}
                </span>
              ) : null}
            </span>
            <span className="flex shrink-0 items-center gap-2">
              <TxLinkSelect
                txns={txns.data?.items}
                value={e.transactionId ?? ''}
                ariaLabel={t('editLinkedTx')}
                className={`${denseInputClass} max-w-44`}
                onChange={(v) =>
                  mut.mutate({
                    method: 'PATCH',
                    path: `/people/${person.id}/entries/${e.id}`,
                    body: { transactionId: v || null },
                  })
                }
              />
              <button
                className={ghostButtonClass}
                onClick={() =>
                  mut.mutate({ method: 'DELETE', path: `/people/${person.id}/entries/${e.id}` })
                }
              >
                {t('delete')}
              </button>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function PeoplePage() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const digits = useDigits();
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [billOpen, setBillOpen] = useState(false);
  const [tab, setTab] = useState('people');
  const people = useQuery({ queryKey: ['people'], queryFn: () => api<Person[]>('GET', '/people') });
  const balances = useQuery({
    queryKey: ['people-balances'],
    queryFn: () => api<Balance[]>('GET', '/people/balances'),
  });
  const onError = (e: unknown) => setError(apiErrorMessage(e, t('failed')));
  const refresh = async () => {
    await qc.invalidateQueries({ queryKey: ['people'] });
    await qc.invalidateQueries({ queryKey: ['people-balances'] });
  };
  const create = useMutation({
    mutationFn: (b: unknown) => api('POST', '/people', b),
    onSuccess: async () => {
      setError(null);
      await refresh();
    },
    onError,
  });
  const remove = useMutation({
    mutationFn: (id: string) => api('DELETE', `/people/${id}`),
    onSuccess: refresh,
    onError,
  });
  const rename = useMutation({
    mutationFn: (v: { id: string; name: string }) =>
      api('PATCH', `/people/${v.id}`, { name: v.name }),
    onSuccess: async () => {
      setRenaming(null);
      setError(null);
      await refresh();
    },
    onError,
  });

  const balancesOf = (id: string) => (balances.data ?? []).filter((b) => b.counterpartyId === id);

  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    create.mutate({ name: f.get('name'), notes: String(f.get('notes') ?? '') || null });
    e.currentTarget.reset();
  };

  return (
    <section className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <h1 className="text-xl font-semibold text-fg">{t('peopleTitle')}</h1>
        <button className={buttonClass} onClick={() => setBillOpen(true)}>
          {t('splitBill')}
        </button>
      </div>
      <p className="text-sm text-sub">
        {t('peopleHelp')}{' '}
        <a className="underline" href="/api/v1/people-import-template.csv">
          {t('peopleImportTemplate')}
        </a>
      </p>
      {error ? (
        <p
          role="alert"
          className="rounded-xl border border-red-500/40 bg-red-500/10 px-3 py-2 text-sm text-red-300"
        >
          {error}
        </p>
      ) : null}

      <form onSubmit={submit} className={`${panelClass} grid gap-2 sm:grid-cols-3`}>
        <Field label={t('name')} name="name" required />
        <Field label={t('notes')} name="notes" />
        <div className="flex items-end">
          <button className={buttonClass} disabled={create.isPending}>
            {t('addPerson')}
          </button>
        </div>
      </form>

      <TabList
        label={t('pageSections')}
        active={tab}
        onChange={setTab}
        tabs={[
          { id: 'people', label: t('peopleTitle') },
          { id: 'bills', label: t('billsTab') },
        ]}
      >
        {tab === 'people' ? (
          <>
            {people.data && people.data.length === 0 ? (
              <p className="text-sm text-faint">{t('noPeople')}</p>
            ) : null}
            <ul className="space-y-2">
            {(people.data ?? []).map((p) => (
          <li key={p.id} className={panelClass}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              {renaming === p.id ? (
                <form
                  className="flex items-center gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const name = String(new FormData(e.currentTarget).get('name') ?? '').trim();
                    if (name) rename.mutate({ id: p.id, name });
                  }}
                >
                  <input
                    name="name"
                    defaultValue={p.name}
                    required
                    maxLength={200}
                    className={inputClass}
                    aria-label={t('name')}
                  />
                  <button className={ghostButtonClass} disabled={rename.isPending}>
                    {t('save')}
                  </button>
                  <button
                    type="button"
                    className={ghostButtonClass}
                    onClick={() => setRenaming(null)}
                  >
                    {t('cancel')}
                  </button>
                </form>
              ) : (
                <button
                  className="text-start font-medium text-fg"
                  onClick={() => setOpen(open === p.id ? null : p.id)}
                >
                  {p.name}
                  {p.notes ? (
                    <span className="ms-2 text-sm font-normal text-faint">{p.notes}</span>
                  ) : null}
                </button>
              )}
              <span className="flex items-center gap-2">
                {balancesOf(p.id).length === 0 ? (
                  <span className="text-sm text-faint">{t('settledUp')}</span>
                ) : (
                  balancesOf(p.id).map((b) => {
                    const n = BigInt(b.balance);
                    if (n === 0n)
                      return (
                        <span key={b.currency} className="text-sm text-faint">
                          {t('settledUp')} {b.currency}
                        </span>
                      );
                    return (
                      <span
                        key={b.currency}
                        className={`rounded-full px-2 py-0.5 text-xs font-medium ${n > 0n ? 'bg-emerald-500/15 text-emerald-400' : 'bg-red-500/15 text-red-400'}`}
                      >
                        {n > 0n ? t('theyOweYou') : t('youOweThem')}{' '}
                        {formatMinor(n < 0n ? (-n).toString() : n.toString(), digits(b.currency))}{' '}
                        {b.currency}
                      </span>
                    );
                  })
                )}
                <button className={ghostButtonClass} onClick={() => setRenaming(p.id)}>
                  {t('rename')}
                </button>
                <button
                  className={ghostButtonClass}
                  onClick={() => {
                    if (window.confirm(t('deletePersonConfirm', { name: p.name })))
                      remove.mutate(p.id);
                  }}
                >
                  {t('delete')}
                </button>
              </span>
            </div>
              {open === p.id ? <PersonDetail person={p} onError={onError} /> : null}
            </li>
          ))}
            </ul>
          </>
        ) : (
          <BillsTab people={people.data ?? []} onError={onError} />
        )}
      </TabList>
      <BillForm people={people.data ?? []} open={billOpen} onClose={() => setBillOpen(false)} />
    </section>
  );
}
