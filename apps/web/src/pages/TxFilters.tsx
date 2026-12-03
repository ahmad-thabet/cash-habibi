import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, apiErrorMessage } from '../api';
import { parseMajor } from '../money';
import { inputClass, panelClass } from './Field';
import { useAccounts, useCategories, useTags } from './data';

/** Every transaction filter the list understands (#387). Empty string means unset. */
export interface TxFilterState {
  accountId: string;
  q: string;
  from: string;
  to: string;
  categoryId: string;
  tagId: string;
  /** Major units as typed; converted to minor with the selected account's digits. */
  minAmount: string;
  maxAmount: string;
}
export const emptyTxFilters: TxFilterState = {
  accountId: '',
  q: '',
  from: '',
  to: '',
  categoryId: '',
  tagId: '',
  minAmount: '',
  maxAmount: '',
};

export const activeFilterCount = (f: TxFilterState) =>
  [f.accountId, f.q, f.from, f.to, f.categoryId, f.tagId, f.minAmount, f.maxAmount].filter(Boolean)
    .length;

/** Reads the filter state out of the page URL (#387: filters round-trip through the URL). */
export function txFiltersFromSearch(s: Record<string, unknown>): TxFilterState {
  const str = (k: string) => (typeof s[k] === 'string' ? (s[k] as string) : '');
  return {
    accountId: str('accountId'),
    q: str('q'),
    from: str('from'),
    to: str('to'),
    categoryId: str('categoryId'),
    tagId: str('tagId'),
    minAmount: str('min'),
    maxAmount: str('max'),
  };
}

/** The query string for the current filters; empty filters leave the URL clean. */
export function txFiltersToSearch(f: TxFilterState): string {
  const p = new URLSearchParams();
  if (f.accountId) p.set('accountId', f.accountId);
  if (f.q) p.set('q', f.q);
  if (f.from) p.set('from', f.from);
  if (f.to) p.set('to', f.to);
  if (f.categoryId) p.set('categoryId', f.categoryId);
  if (f.tagId) p.set('tagId', f.tagId);
  if (f.minAmount) p.set('min', f.minAmount);
  if (f.maxAmount) p.set('max', f.maxAmount);
  const s = p.toString();
  return s ? `?${s}` : '';
}

/** Adds the filters to a transactions list request. Amounts need the digits of the filtered account. */
export function applyTxFilterParams(p: URLSearchParams, f: TxFilterState, amountDigits: number) {
  if (f.accountId) p.set('accountId', f.accountId);
  if (f.q) p.set('q', f.q);
  if (f.from) p.set('from', f.from);
  if (f.to) p.set('to', f.to);
  if (f.categoryId) p.set('categoryId', f.categoryId);
  if (f.tagId) p.set('tagId', f.tagId);
  // An unparseable amount bound is ignored, never guessed.
  const min = f.minAmount.trim() ? parseMajor(f.minAmount.trim(), amountDigits) : null;
  const max = f.maxAmount.trim() ? parseMajor(f.maxAmount.trim(), amountDigits) : null;
  if (min !== null) p.set('amountMin', min);
  if (max !== null) p.set('amountMax', max);
}

interface SavedFilter {
  id: string;
  name: string;
  filters: Record<string, string>;
  createdAt: string;
}

/** The extra filter controls beyond account and search, with chips for everything active. */
export function TxFiltersPanel({
  value,
  onChange,
}: {
  value: TxFilterState;
  onChange: (f: TxFilterState) => void;
}) {
  const { t } = useTranslation();
  const accounts = useAccounts();
  const categories = useCategories();
  const tags = useTags();
  const [open, setOpen] = useState(false);
  const set = (patch: Partial<TxFilterState>) => onChange({ ...value, ...patch });
  const accName = new Map((accounts.data ?? []).map((a) => [a.id, a.name]));
  const catName = new Map((categories.data ?? []).map((c) => [c.id, c.name]));
  const tagName = new Map((tags.data ?? []).map((x) => [x.id, x.name]));
  const count = activeFilterCount(value);
  const chips: { label: string; clear: () => void }[] = [];
  if (value.accountId)
    chips.push({
      label: accName.get(value.accountId) ?? t('account'),
      clear: () => set({ accountId: '' }),
    });
  if (value.q) chips.push({ label: `“${value.q}”`, clear: () => set({ q: '' }) });
  if (value.from) chips.push({ label: `${t('fromDate')} ${value.from}`, clear: () => set({ from: '' }) });
  if (value.to) chips.push({ label: `${t('toDate')} ${value.to}`, clear: () => set({ to: '' }) });
  if (value.categoryId)
    chips.push({
      label: catName.get(value.categoryId) ?? t('category'),
      clear: () => set({ categoryId: '' }),
    });
  if (value.tagId)
    chips.push({ label: tagName.get(value.tagId) ?? t('tags'), clear: () => set({ tagId: '' }) });
  if (value.minAmount)
    chips.push({ label: `≥ ${value.minAmount}`, clear: () => set({ minAmount: '' }) });
  if (value.maxAmount)
    chips.push({ label: `≤ ${value.maxAmount}`, clear: () => set({ maxAmount: '' }) });

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        className="rounded-lg border border-edge/60 px-3 py-1.5 text-sm text-sub transition hover:border-edge hover:text-fg aria-expanded:border-brand/60 aria-expanded:text-fg"
      >
        {t('filters')}
      </button>
      {open && (
        <div className={`${panelClass} grid w-full gap-3 sm:grid-cols-2 lg:grid-cols-3`}>
          <label className="block text-sm font-medium text-sub">
            {t('fromDate')}
            <input
              type="date"
              value={value.from}
              onChange={(e) => set({ from: e.target.value })}
              className={inputClass}
            />
          </label>
          <label className="block text-sm font-medium text-sub">
            {t('toDate')}
            <input
              type="date"
              value={value.to}
              onChange={(e) => set({ to: e.target.value })}
              className={inputClass}
            />
          </label>
          <label className="block text-sm font-medium text-sub">
            {t('category')}
            <select
              value={value.categoryId}
              onChange={(e) => set({ categoryId: e.target.value })}
              className={inputClass}
            >
              <option value="">{t('allCategories')}</option>
              {(categories.data ?? [])
                .filter((c) => !c.isArchived)
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
            </select>
          </label>
          <label className="block text-sm font-medium text-sub">
            {t('tags')}
            <select
              value={value.tagId}
              onChange={(e) => set({ tagId: e.target.value })}
              className={inputClass}
            >
              <option value="">{t('allTags')}</option>
              {(tags.data ?? []).map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-sm font-medium text-sub">
            {t('minAmount')}
            <input
              type="text"
              inputMode="decimal"
              value={value.minAmount}
              onChange={(e) => set({ minAmount: e.target.value })}
              className={inputClass}
            />
          </label>
          <label className="block text-sm font-medium text-sub">
            {t('maxAmount')}
            <input
              type="text"
              inputMode="decimal"
              value={value.maxAmount}
              onChange={(e) => set({ maxAmount: e.target.value })}
              className={inputClass}
            />
          </label>
        </div>
      )}
      {count > 0 && (
        <div
          className="flex flex-wrap items-center gap-2"
          role="group"
          aria-label={t('activeFilters', { count })}
        >
          <span className="text-xs text-faint">{t('activeFilters', { count })}</span>
          {chips.map((c, i) => (
            <button
              key={i}
              type="button"
              onClick={c.clear}
              className="rounded-full border border-edge/60 px-3 py-1 text-xs text-sub transition hover:border-edge hover:text-fg"
            >
              {c.label} <span aria-hidden="true">×</span>
              <span className="sr-only">{t('removeFilter')}</span>
            </button>
          ))}
          <button
            type="button"
            onClick={() => onChange({ ...emptyTxFilters })}
            className="text-xs text-faint underline underline-offset-2 hover:text-fg"
          >
            {t('clearAllFilters')}
          </button>
        </div>
      )}
    </>
  );
}

/** Saved filters (#387): apply one, save the current set under a name, delete one. */
export function SavedFiltersRow({
  current,
  onApply,
}: {
  current: TxFilterState;
  onApply: (f: TxFilterState) => void;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const list = useQuery({
    queryKey: ['saved-filters'],
    queryFn: () => api<SavedFilter[]>('GET', '/saved-filters'),
  });
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: ['saved-filters'] });
  const save = useMutation({
    mutationFn: () =>
      api<SavedFilter>('POST', '/saved-filters', {
        name: name.trim(),
        filters: Object.fromEntries(
          Object.entries({
            q: current.q,
            accountId: current.accountId,
            categoryId: current.categoryId,
            tagId: current.tagId,
            from: current.from,
            to: current.to,
            amountMin: current.minAmount,
            amountMax: current.maxAmount,
          }).filter(([, v]) => v),
        ),
      }),
    onSuccess: async () => {
      setNaming(false);
      setName('');
      setError(null);
      await refresh();
    },
    onError: (e) => setError(apiErrorMessage(e, t('failed'))),
  });
  const del = useMutation({
    mutationFn: (id: string) => api('DELETE', `/saved-filters/${id}`),
    onSuccess: refresh,
  });
  if (!list.data?.length && activeFilterCount(current) === 0 && !naming) return null;
  return (
    <div className="flex flex-wrap items-center gap-2">
      {(list.data ?? []).map((f) => (
        <span
          key={f.id}
          className="inline-flex items-center gap-1 rounded-full border border-edge/60 text-xs"
        >
          <button
            type="button"
            onClick={() =>
              onApply({
                ...emptyTxFilters,
                q: f.filters.q ?? '',
                accountId: f.filters.accountId ?? '',
                categoryId: f.filters.categoryId ?? '',
                tagId: f.filters.tagId ?? '',
                from: f.filters.from ?? '',
                to: f.filters.to ?? '',
                minAmount: f.filters.amountMin ?? '',
                maxAmount: f.filters.amountMax ?? '',
              })
            }
            className="px-3 py-1 text-sub transition hover:text-fg"
          >
            {f.name}
          </button>
          <button
            type="button"
            onClick={() => del.mutate(f.id)}
            aria-label={t('deleteSavedFilter', { name: f.name })}
            className="pe-2 text-faint transition hover:text-fg"
          >
            <span aria-hidden="true">×</span>
          </button>
        </span>
      ))}
      {activeFilterCount(current) > 0 &&
        (naming ? (
          <form
            className="flex items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (name.trim()) save.mutate();
            }}
          >
            <input
              aria-label={t('savedFilterName')}
              placeholder={t('savedFilterName')}
              value={name}
              onChange={(e) => setName(e.target.value)}
              className={inputClass + ' !mt-0 w-40'}
            />
            <button
              type="submit"
              disabled={save.isPending || !name.trim()}
              className="text-xs text-brand underline underline-offset-2"
            >
              {t('saveFilter')}
            </button>
          </form>
        ) : (
          <button
            type="button"
            onClick={() => setNaming(true)}
            className="text-xs text-faint underline underline-offset-2 hover:text-fg"
          >
            {t('saveFilter')}
          </button>
        ))}
      {error && (
        <p role="alert" className="text-xs text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
