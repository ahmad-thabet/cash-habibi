import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSearch } from '@tanstack/react-router';
import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { api, apiErrorMessage, upload } from '../api';
import { today } from '../dates';
import { convertWithRate, formatMinor, parseMajor, effectiveRate } from '../money';
import { BulkEditBar, BulkEditHistory } from './BulkEdit';
import {
  applyTxFilterParams,
  emptyTxFilters,
  SavedFiltersRow,
  TxFiltersPanel,
  txFiltersFromSearch,
  txFiltersToSearch,
  type TxFilterState,
} from './TxFilters';
import { buttonClass, Field, inputClass, panelClass } from './Field';
import { MoneyInput } from './MoneyInput';
import { ReceiptScan } from './ReceiptScan';
import { HistoryManageTabs } from './Tabs';
import { AmountCell } from './AmountCell';
import { TxSummary } from './TxSummary';
import { EmptyState, ErrorState, ListSkeleton } from './State';
import {
  useAccounts,
  useCategories,
  useDigits,
  useDateFmt,
  usePickerCurrencies,
  useTags,
  type Tx,
} from './data';
import { TabList } from './TabList';
import { BillForm, type BillPrefill } from './BillForm';

interface Page {
  items: Tx[];
  nextCursor: string | null;
}
interface Att {
  id: string;
  filename: string;
  mime: string;
  sizeBytes: number;
}

/** Attachment list, upload and delete for one transaction row. */
function Attachments({ txId }: { txId: string }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const list = useQuery({
    queryKey: ['attachments', txId],
    queryFn: () => api<Att[]>('GET', `/transactions/${txId}/attachments`),
  });
  const done = async () => {
    setError(null);
    await qc.invalidateQueries({ queryKey: ['attachments', txId] });
  };
  const onError = (e: unknown) => setError(apiErrorMessage(e, t('failed')));
  const up = useMutation({
    mutationFn: (file: File) => {
      const f = new FormData();
      f.set('file', file);
      return upload(`/transactions/${txId}/attachments`, f);
    },
    onSuccess: done,
    onError,
  });
  const del = useMutation({
    mutationFn: (id: string) => api('DELETE', `/attachments/${id}`),
    onSuccess: done,
    onError,
  });
  return (
    <div className="mt-2 space-y-2 rounded-xl border border-edge/40 bg-panel/60 p-3 text-sm">
      {error && (
        <p role="alert" className="text-sm text-crit">
          {error}
        </p>
      )}
      <ul className="space-y-1">
        {(list.data ?? []).map((a) => (
          <li key={a.id} className="flex items-center justify-between gap-2">
            <a
              className="text-brand underline decoration-brand/40 underline-offset-2"
              href={`/api/v1/attachments/${a.id}`}
            >
              {a.filename}
            </a>
            <button
              className="text-xs text-faint underline decoration-faint underline-offset-2 hover:text-fg"
              aria-label={t('deleteItem', { name: a.filename })}
              onClick={() => del.mutate(a.id)}
            >
              {t('delete')}
            </button>
          </li>
        ))}
        {list.data?.length === 0 && <li className="text-faint">{t('noAttachments')}</li>}
      </ul>
      <label className="block text-sm font-medium text-sub">
        {t('attachFile')}
        <input
          type="file"
          accept=".pdf,.png,.jpg,.jpeg,.webp"
          className="mt-1 block w-full text-sm text-dim file:me-3 file:rounded-lg file:border-0 file:bg-brand-deep file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-on-brand"
          disabled={up.isPending}
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) up.mutate(f);
            e.target.value = '';
          }}
        />
      </label>
    </div>
  );
}

export function TransactionsPage() {
  const { t } = useTranslation();
  const accounts = useAccounts();
  const categories = useCategories();
  const tags = useTags();
  const [formTab, setFormTab] = useState('basic');
  const digits = useDigits();
  const fmtDate = useDateFmt();
  const qc = useQueryClient();
  const initialSearch = useSearch({ strict: false }) as Record<string, unknown>;
  const [compact, setCompact] = useState(
    () => localStorage.getItem('ledger.density') === 'compact',
  );
  const toggleDensity = () => {
    const next = !compact;
    setCompact(next);
    localStorage.setItem('ledger.density', next ? 'compact' : 'comfortable');
  };
  const [filters, setFilters] = useState<TxFilterState>(() => ({
    ...emptyTxFilters,
    ...txFiltersFromSearch(initialSearch),
  }));
  // Filters round-trip through the URL (#387): the address bar always shows the current set.
  useEffect(() => {
    const url = txFiltersToSearch(filters);
    window.history.replaceState(null, '', window.location.pathname + url);
  }, [filters]);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState({ amount: '', date: today(), dir: 'out' });
  const [addAccId, setAddAccId] = useState('');
  // #486: an add can be denominated in a foreign currency; the rate for the posted day converts it.
  const emptyForeign = { currency: '', amount: '', rate: '', rateTouched: false };
  const [foreign, setForeign] = useState(emptyForeign);
  const [addDate, setAddDate] = useState(today());
  const pickerCurrencies = usePickerCurrencies();
  const [receiptFile, setReceiptFile] = useState<File | null>(null);
  const [openAtt, setOpenAtt] = useState<string | null>(null);
  const [splitting, setSplitting] = useState<BillPrefill | null>(null);
  const peopleList = useQuery({
    queryKey: ['people'],
    queryFn: () => api<{ id: string; name: string }[]>('GET', '/people'),
  });
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [lastIdx, setLastIdx] = useState<number | null>(null);
  // The toolbar's global search lands here through the ?q= param.
  useEffect(() => {
    if (typeof initialSearch.q === 'string')
      setFilters((f) => ({ ...f, q: initialSearch.q as string }));
  }, [initialSearch.q]);
  // Amount bounds use the filtered account's currency digits, or two when all accounts are shown.
  const filterAcc = (accounts.data ?? []).find((a) => a.id === filters.accountId);
  const amountDigits = filterAcc ? digits(filterAcc.currency) : 2;
  const list = useInfiniteQuery({
    queryKey: ['transactions', filters],
    initialPageParam: '',
    queryFn: ({ pageParam }) => {
      const p = new URLSearchParams({ limit: '50' });
      applyTxFilterParams(p, filters, amountDigits);
      if (pageParam) p.set('cursor', pageParam);
      return api<Page>('GET', `/transactions?${p}`);
    },
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  const refresh = async () => {
    for (const k of ['transactions', 'accounts', 'balance', 'dashboard'])
      await qc.invalidateQueries({ queryKey: [k] });
  };
  const create = useMutation({
    mutationFn: (b: unknown) => api<{ id: string }>('POST', '/transactions', b),
    onSuccess: async (tx) => {
      setError(null);
      if (receiptFile) {
        // the transaction is saved; attach the untouched original, and say so if that part fails
        const f = new FormData();
        f.set('file', receiptFile);
        try {
          await upload(`/transactions/${tx.id}/attachments`, f);
          setReceiptFile(null);
        } catch (e) {
          setError(apiErrorMessage(e, t('failed')));
        }
      }
      await refresh();
    },
    onError: (e) => setError(apiErrorMessage(e, t('failed'))),
  });
  const del = useMutation({
    mutationFn: (id: string) => api('DELETE', `/transactions/${id}`),
    onSuccess: refresh,
  });
  const transfer = useMutation({
    mutationFn: (b: unknown) => api('POST', '/transfers', b),
    onSuccess: async () => {
      setError(null);
      await refresh();
    },
    onError: (e) => setError(apiErrorMessage(e, t('failed'))),
  });

  const accName = new Map((accounts.data ?? []).map((a) => [a.id, a.name]));
  const catName = new Map((categories.data ?? []).map((c) => [c.id, c.name]));
  const txAccounts = (accounts.data ?? []).filter(
    (a) => a.valuationMode === 'transactions' && !a.isArchived,
  );
  const addAcc = txAccounts.find((a) => a.id === addAccId) ?? txAccounts[0];
  const dayRate = useQuery({
    queryKey: ['fx-rate', foreign.currency, addAcc?.currency, addDate],
    enabled: !!foreign.currency && !!addAcc && foreign.currency !== addAcc.currency,
    retry: false,
    queryFn: () =>
      api<{ rate: string }>(
        'GET',
        `/fx/rate?from=${foreign.currency}&to=${addAcc!.currency}&date=${addDate}`,
      ),
  });
  // The fetched day rate shows until the user types their own; their edit always wins.
  const shownRate = foreign.rateTouched ? foreign.rate : (dayRate.data?.rate ?? '');
  const foreignDigits = foreign.currency ? digits(foreign.currency) : 2;
  const converted =
    foreign.currency && addAcc
      ? convertWithRate(
          parseMajor(foreign.amount, foreignDigits) ?? '',
          foreignDigits,
          digits(addAcc.currency),
          shownRate,
        )
      : null;

  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const acc = txAccounts.find((a) => a.id === f.get('accountId'));
    if (!acc) return setError(t('chooseAccount'));
    const kind = f.get('direction');
    const signed = (m: string) => (kind === 'in' ? m.replace('-', '') : '-' + m.replace('-', ''));
    let amount: string;
    let foreignAmount: string | undefined;
    if (foreign.currency) {
      const fa = parseMajor(foreign.amount, digits(foreign.currency));
      if (fa === null || fa === '0')
        return setError(t('amountInvalid', { digits: digits(foreign.currency) }));
      const conv = convertWithRate(
        fa,
        digits(foreign.currency),
        digits(acc.currency),
        String(f.get('fxRate') ?? ''),
      );
      if (conv === null || conv === '0') return setError(t('rateInvalid'));
      amount = signed(conv);
      foreignAmount = signed(fa);
    } else {
      const amt = parseMajor(String(f.get('amount')), digits(acc.currency));
      if (amt === null || amt === '0')
        return setError(t('amountInvalid', { digits: digits(acc.currency) }));
      amount = signed(amt);
    }
    const tagIds = f.getAll('tagIds').map(String).filter(Boolean);
    create.mutate({
      accountId: acc.id,
      amount,
      ...(foreignAmount ? { foreignAmount, foreignCurrency: foreign.currency } : {}),
      postedDate: f.get('postedDate'),
      description: f.get('description') || null,
      categoryId: f.get('categoryId') || null,
      notes: String(f.get('notes') ?? '').trim() || null,
      ...(tagIds.length > 0 ? { tagIds } : {}),
      },
      { onSuccess: () => setForeign(emptyForeign) },
    );
  };
  const items = list.data?.pages.flatMap((p) => p.items) ?? [];
  const toggle = (idx: number, on: boolean, range: boolean) => {
    const next = new Set(selected);
    const [from, to] =
      range && lastIdx !== null ? [Math.min(lastIdx, idx), Math.max(lastIdx, idx)] : [idx, idx];
    for (let i = from; i <= to; i++) {
      const row = items[i];
      if (row) {
        if (on) next.add(row.id);
        else next.delete(row.id);
      }
    }
    setSelected(next);
    setLastIdx(idx);
  };
  /** Fetches every row matching the filters, up to the 500 cap of one bulk edit. */
  const selectMatching = async () => {
    const ids: string[] = [];
    let cursor = '';
    while (ids.length < 500) {
      const p = new URLSearchParams({ limit: '200' });
      applyTxFilterParams(p, filters, amountDigits);
      if (cursor) p.set('cursor', cursor);
      const page = await api<Page>('GET', `/transactions?${p}`);
      ids.push(...page.items.map((i) => i.id));
      if (!page.nextCursor) break;
      cursor = page.nextCursor;
    }
    setSelected(new Set(ids.slice(0, 500)));
  };

  const submitTransfer = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    const from = txAccounts.find((a) => a.id === f.get('fromAccountId'));
    const to = txAccounts.find((a) => a.id === f.get('toAccountId'));
    if (!from || !to) return setError(t('chooseAccount'));
    if (from.id === to.id) return setError(t('sameAccount'));
    const out = parseMajor(String(f.get('outAmount')), digits(from.currency));
    if (out === null || out === '0' || out.startsWith('-'))
      return setError(t('amountPositive', { digits: digits(from.currency) }));
    const inAmt = parseMajor(String(f.get('inAmount')), digits(to.currency));
    if (inAmt === null || inAmt === '0' || inAmt.startsWith('-'))
      return setError(t('amountPositive', { digits: digits(to.currency) }));
    const feeRaw = String(f.get('feeAmount') ?? '').trim();
    let fee: string | undefined;
    if (feeRaw) {
      const p = parseMajor(feeRaw, digits(from.currency));
      if (p === null || p.startsWith('-'))
        return setError(t('amountPositive', { digits: digits(from.currency) }));
      fee = p;
    }
    transfer.mutate(
      {
        fromAccountId: from.id,
        toAccountId: to.id,
        postedDate: f.get('transferDate'),
        outAmount: out,
        inAmount: inAmt,
        ...(from.currency !== to.currency
          ? { fxRate: effectiveRate(out, digits(from.currency), inAmt, digits(to.currency)) }
          : {}),
        ...(fee && fee !== '0' ? { feeAmount: fee } : {}),
        description: String(f.get('transferDescription') ?? '') || null,
      },
      { onSuccess: () => form.reset() },
    );
  };

  return (
    <div className="space-y-6">
      <h1 className="text-xl font-bold text-fg">{t('transactionsTitle')}</h1>
      <HistoryManageTabs
        history={
          <>
            <div className="flex flex-wrap gap-3">
              <select
                aria-label={t('filterByAccount')}
                value={filters.accountId}
                onChange={(e) => setFilters({ ...filters, accountId: e.target.value })}
                className={inputClass + ' !mt-0 max-w-xs'}
              >
                <option value="">{t('allAccounts')}</option>
                {(accounts.data ?? []).map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={toggleDensity}
                aria-pressed={compact}
                className="rounded-lg border border-edge/60 px-3 py-1.5 text-sm text-sub transition hover:border-edge hover:text-fg aria-pressed:border-brand/60 aria-pressed:text-fg"
              >
                {t('compactRows')}
              </button>
              <input
                aria-label={t('search')}
                placeholder={t('search')}
                value={filters.q}
                onChange={(e) => setFilters({ ...filters, q: e.target.value })}
                className={inputClass + ' !mt-0 max-w-xs'}
              />
              <TxFiltersPanel value={filters} onChange={setFilters} />
            </div>
            <SavedFiltersRow current={filters} onApply={setFilters} />
            {items.length > 0 && (
              <label className="flex items-center gap-2 text-sm text-sub">
                <input
                  type="checkbox"
                  checked={selected.size > 0 && items.every((i) => selected.has(i.id))}
                  onChange={(e) =>
                    setSelected(e.target.checked ? new Set(items.map((i) => i.id)) : new Set())
                  }
                />
                {t('bulkSelectAllLoaded')}
              </label>
            )}
            {selected.size > 0 && (
              <BulkEditBar
                ids={[...selected]}
                total={Math.max(items.length, selected.size) + (list.hasNextPage ? 1 : 0)}
                onSelectMatching={selectMatching}
                onClear={() => setSelected(new Set())}
              />
            )}
            <BulkEditHistory />
            <ul className={`${panelClass} divide-y divide-edge/30 !p-0`}>
              {items.map((tx, idx) => (
                <li
                  key={tx.id}
                  className={`${compact ? 'px-4 py-1.5' : 'p-4'} transition hover:bg-white/[0.02]`}
                >
                  <div className="flex items-center justify-between gap-3">
                    <input
                      type="checkbox"
                      className="shrink-0"
                      aria-label={t('bulkSelectRow', { name: tx.description ?? t('transaction') })}
                      checked={selected.has(tx.id)}
                      onChange={() => undefined}
                      onClick={(e) => toggle(idx, e.currentTarget.checked, e.shiftKey)}
                    />
                    <div className="flex-1">
                      <div className="font-medium text-fg">
                        {tx.description ??
                          (tx.transferId
                            ? t('transferRole', { role: tx.transferRole })
                            : t('transaction'))}
                      </div>
                      <div className="text-xs text-faint">
                        {fmtDate(tx.postedDate)} · {accName.get(tx.accountId)} ·{' '}
                        {tx.categoryId
                          ? catName.get(tx.categoryId)
                          : tx.splits.length
                            ? t('split')
                            : tx.transferId
                              ? t('transfer')
                              : t('uncategorised')}
                      </div>
                    </div>
                    <div className="flex items-center gap-3">
                      <AmountCell
                        minor={tx.amount}
                        digits={digits(tx.currency)}
                        currency={tx.currency}
                      />
                      <button
                        onClick={() => setOpenAtt(openAtt === tx.id ? null : tx.id)}
                        className="text-xs text-faint underline decoration-faint underline-offset-2 hover:text-fg"
                        aria-expanded={openAtt === tx.id}
                        aria-label={t('attachmentsFor', {
                          name: tx.description ?? t('transaction'),
                        })}
                      >
                        {t('attachments')}
                      </button>
                      {tx.amount.startsWith('-') && !tx.transferId && (
                        <button
                          onClick={() =>
                            setSplitting({
                              title: tx.description ?? '',
                              currency: tx.currency,
                              totalMinor: tx.amount.slice(1),
                              paidAt: tx.postedDate,
                              transactionId: tx.id,
                            })
                          }
                          className="text-xs text-faint underline decoration-faint underline-offset-2 hover:text-fg"
                          aria-label={t('splitThisFor', { name: tx.description ?? t('transaction') })}
                        >
                          {t('splitThis')}
                        </button>
                      )}
                      <button
                        onClick={() => del.mutate(tx.id)}
                        className="text-xs text-faint underline decoration-faint underline-offset-2 hover:text-crit"
                        aria-label={t('deleteItem', { name: tx.description ?? t('transaction') })}
                      >
                        {t('delete')}
                      </button>
                    </div>
                  </div>
                  {openAtt === tx.id && <Attachments txId={tx.id} />}
                </li>
              ))}
              {list.isPending && (
                <li>
                  <ListSkeleton />
                </li>
              )}
              {list.isError && (
                <li className="p-4">
                  <ErrorState error={list.error} onRetry={() => list.refetch()} />
                </li>
              )}
              {!list.isPending && !list.isError && items.length === 0 && (
                <li>
                  <EmptyState message={t('noTransactions')} />
                </li>
              )}
            </ul>
            <BillForm
              key={splitting?.transactionId ?? 'none'}
              people={peopleList.data ?? []}
              open={splitting !== null}
              prefill={splitting}
              onClose={() => setSplitting(null)}
            />
            {list.hasNextPage && (
              <button
                onClick={() => list.fetchNextPage()}
                className="rounded-lg border border-edge/60 px-3 py-1.5 text-sm text-sub transition hover:border-edge hover:text-fg"
              >
                {t('loadMore')}
              </button>
            )}
          </>
        }
        manage={
          <>
            <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_384px]">
              <form
                id="add-tx-form"
                onSubmit={submit}
                onInput={(e) => {
                  const f = new FormData(e.currentTarget);
                  setDraft({
                    amount: String(f.get('amount') ?? ''),
                    date: String(f.get('postedDate') ?? ''),
                    dir: String(f.get('direction') ?? 'out'),
                  });
                }}
                className={`${panelClass} space-y-3`}
              >
                <h2 className="font-semibold text-fg">{t('addTransaction')}</h2>
                <ReceiptScan
                  formId="add-tx-form"
                  file={receiptFile}
                  onFile={setReceiptFile}
                  digitsFor={digits}
                />
                <TabList
                  label={t('formSections')}
                  active={formTab}
                  onChange={setFormTab}
                  tabs={[
                    { id: 'basic', label: t('formTabBasic') },
                    { id: 'advanced', label: t('formTabAdvanced') },
                  ]}
                >
                  {/* Both groups stay mounted so the form submits every field whichever tab is showing. */}
                  <div hidden={formTab !== 'basic'} className="space-y-3 pt-3">
                    <label className="block text-sm font-medium text-sub">
                      {t('account')}
                      <select
                        name="accountId"
                        required
                        className={inputClass}
                        onChange={(e) => setAddAccId(e.target.value)}
                      >
                        {txAccounts.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.name} ({a.currency})
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="block text-sm font-medium text-sub">
                      {t('type')}
                      <select name="direction" className={inputClass}>
                        <option value="out">{t('expense')}</option>
                        <option value="in">{t('income')}</option>
                      </select>
                    </label>
                    <label className="block text-sm font-medium text-sub">
                      {t('foreignCurrency')}
                      <select
                        name="foreignCurrency"
                        className={inputClass}
                        value={foreign.currency}
                        onChange={(e) => setForeign({ ...emptyForeign, currency: e.target.value })}
                      >
                        <option value="">{t('foreignCurrencyNone')}</option>
                        {(pickerCurrencies.data ?? [])
                          .filter((c) => c.code !== addAcc?.currency)
                          .map((c) => (
                            <option key={c.code} value={c.code}>
                              {c.code}
                            </option>
                          ))}
                      </select>
                    </label>
                    {foreign.currency ? (
                      <>
                        <label className="block text-sm font-medium text-sub">
                          {t('foreignAmount')}
                          <input
                            name="foreignAmount"
                            inputMode="decimal"
                            autoComplete="off"
                            dir="ltr"
                            required
                            value={foreign.amount}
                            onChange={(e) =>
                              setForeign((f) => ({ ...f, amount: e.target.value }))
                            }
                            className={`${inputClass} font-mono tabular-nums`}
                          />
                        </label>
                        <label className="block text-sm font-medium text-sub">
                          {t('fxRateForDay', {
                            from: foreign.currency,
                            to: addAcc?.currency,
                          })}
                          <input
                            key={`${foreign.currency}|${addDate}|${dayRate.data?.rate ?? ''}`}
                            name="fxRate"
                            inputMode="decimal"
                            autoComplete="off"
                            dir="ltr"
                            required
                            defaultValue={dayRate.data?.rate ?? ''}
                            onInput={(e) =>
                              setForeign((f) => ({
                                ...f,
                                rate: (e.target as HTMLInputElement).value,
                                rateTouched: true,
                              }))
                            }
                            className={`${inputClass} font-mono tabular-nums`}
                          />
                        </label>
                        {dayRate.isError ? (
                          <p className="text-xs text-dim">{t('fxRateMissingDay')}</p>
                        ) : null}
                        {converted && converted !== '0' && addAcc ? (
                          <p className="text-sm text-dim" data-testid="converted-preview">
                            {t('convertedPreview', {
                              amount: `${formatMinor(converted, digits(addAcc.currency))} ${addAcc.currency}`,
                            })}
                          </p>
                        ) : null}
                      </>
                    ) : (
                      <MoneyInput
                        label={t('amount')}
                        name="amount"
                        required
                        currency={addAcc?.currency}
                        digits={digits(addAcc?.currency ?? 'USD')}
                      />
                    )}
                    <Field
                      label={t('date')}
                      name="postedDate"
                      type="date"
                      required
                      defaultValue={today()}
                      onChange={(e: { target: { value: string } }) => {
                        setAddDate(e.target.value);
                        setForeign((f) => ({ ...f, rate: '', rateTouched: false }));
                      }}
                    />
                    <Field label={t('description')} name="description" maxLength={500} />
                    <label className="block text-sm font-medium text-sub">
                      {t('category')}
                      <select name="categoryId" className={inputClass}>
                        <option value="">{t('none')}</option>
                        {(categories.data ?? [])
                          .filter((c) => !c.parentId || true)
                          .map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.name} ({c.kind})
                            </option>
                          ))}
                      </select>
                    </label>
                  </div>
                  <div hidden={formTab !== 'advanced'} className="space-y-3 pt-3">
                    <label className="block text-sm font-medium text-sub">
                      {t('tagsLabel')}
                      <select name="tagIds" multiple className={inputClass}>
                        {(tags.data ?? []).map((x) => (
                          <option key={x.id} value={x.id}>
                            {x.name}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="block text-sm font-medium text-sub">
                      {t('notes')}
                      <textarea name="notes" maxLength={2000} rows={3} className={inputClass} />
                    </label>
                  </div>
                </TabList>
                {error && (
                  <p role="alert" className="text-sm text-crit">
                    {error}
                  </p>
                )}
                <button className={buttonClass} disabled={create.isPending}>
                  {t('addTransaction')}
                </button>
              </form>
              <TxSummary
                amountText={draft.amount}
                currency={(txAccounts.find((a) => a.id === addAccId) ?? txAccounts[0])?.currency}
                digits={digits(
                  (txAccounts.find((a) => a.id === addAccId) ?? txAccounts[0])?.currency ?? 'USD',
                )}
                date={draft.date}
                expense={draft.dir === 'out'}
                baseDigits={digits}
              />
            </div>
            <form onSubmit={submitTransfer} className={`${panelClass} space-y-3`}>
              <h2 className="font-semibold text-fg">{t('transferTitle')}</h2>
              <label className="block text-sm font-medium text-sub">
                {t('fromAccount')}
                <select name="fromAccountId" required className={inputClass}>
                  {txAccounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name} ({a.currency})
                    </option>
                  ))}
                </select>
              </label>
              <label className="block text-sm font-medium text-sub">
                {t('toAccount')}
                <select name="toAccountId" required className={inputClass}>
                  {txAccounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name} ({a.currency})
                    </option>
                  ))}
                </select>
              </label>
              <Field label={t('amountSent')} name="outAmount" inputMode="decimal" required />
              <Field label={t('amountReceived')} name="inAmount" inputMode="decimal" required />
              <Field
                label={t('feeOptional')}
                name="feeAmount"
                inputMode="decimal"
                hint={t('transferFeeNote')}
              />
              <Field
                label={t('date')}
                name="transferDate"
                type="date"
                required
                defaultValue={today()}
              />
              <Field label={t('description')} name="transferDescription" maxLength={500} />
              <button className={buttonClass} disabled={transfer.isPending}>
                {t('addTransfer')}
              </button>
            </form>
          </>
        }
      />
    </div>
  );
}
