import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, apiErrorMessage } from '../api';
import { buttonClass, inputClass, panelClass } from './Field';
import { useCategories } from './data';

interface Named {
  id: string;
  name: string;
}
interface Skipped {
  id: string;
  reason: string;
}
interface Result {
  batchId: string;
  updated: number;
  skipped: Skipped[];
}
interface Batch {
  id: string;
  createdAt: string;
  status: 'applied' | 'undone';
  updated: number;
  skipped: number;
}
const KEEP = '__keep__';
const CLEAR = '__clear__';

const refreshAll = async (qc: ReturnType<typeof useQueryClient>) => {
  for (const k of ['transactions', 'bulk-edits', 'dashboard', 'budgets', 'reports'])
    await qc.invalidateQueries({ queryKey: [k] });
};

/** Skip reasons grouped as "reason: count" text. */
function SkipSummary({ skipped, prefix }: { skipped: Skipped[]; prefix: string }) {
  const { t } = useTranslation();
  if (skipped.length === 0) return null;
  const counts = new Map<string, number>();
  for (const s of skipped) counts.set(s.reason, (counts.get(s.reason) ?? 0) + 1);
  return (
    <ul className="list-disc ps-5 text-sm text-faint">
      {[...counts].map(([reason, n]) => (
        <li key={reason}>{t(`${prefix}${reason}`, { count: n })}</li>
      ))}
    </ul>
  );
}

/** Toolbar shown while rows are selected: choose changes, confirm, apply, undo. */
export function BulkEditBar({
  ids,
  total,
  onSelectMatching,
  onClear,
}: {
  ids: string[];
  total: number;
  onSelectMatching: () => Promise<void>;
  onClear: () => void;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const categories = useCategories();
  const payees = useQuery({ queryKey: ['payees'], queryFn: () => api<Named[]>('GET', '/payees') });
  const tagList = useQuery({ queryKey: ['tags'], queryFn: () => api<Named[]>('GET', '/tags') });
  const [category, setCategory] = useState(KEEP);
  const [payee, setPayee] = useState(KEEP);
  const [addTag, setAddTag] = useState('');
  const [removeTag, setRemoveTag] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [undoMsg, setUndoMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const changes = {
    ...(category !== KEEP ? { categoryId: category === CLEAR ? null : category } : {}),
    ...(payee !== KEEP ? { payeeId: payee === CLEAR ? null : payee } : {}),
    ...(addTag ? { addTagIds: [addTag] } : {}),
    ...(removeTag ? { removeTagIds: [removeTag] } : {}),
  };
  const nothing = Object.keys(changes).length === 0;
  const label = (list: Named[] | undefined, id: string) =>
    list?.find((x) => x.id === id)?.name ?? '';
  const summary = [
    category !== KEEP &&
      t('bulkSetCategory', {
        name: category === CLEAR ? t('uncategorised') : label(categories.data, category),
      }),
    payee !== KEEP &&
      t('bulkSetPayee', { name: payee === CLEAR ? t('none') : label(payees.data, payee) }),
    addTag && t('bulkAddTag', { name: label(tagList.data, addTag) }),
    removeTag && t('bulkRemoveTag', { name: label(tagList.data, removeTag) }),
  ].filter(Boolean) as string[];

  const apply = useMutation({
    mutationFn: () =>
      api<Result>('POST', '/transactions/bulk-edit', confirmingDelete ? { ids, delete: true } : { ids, ...changes }),
    onSuccess: async (r) => {
      setError(null);
      setConfirming(false);
      setUndoMsg(null);
      setResult(r);
      await refreshAll(qc);
    },
    onError: (e) => setError(apiErrorMessage(e, t('failed'))),
  });
  const undo = useMutation({
    mutationFn: (id: string) =>
      api<{ restored: number; skipped: Skipped[] }>('POST', `/transactions/bulk-edit/${id}/undo`),
    onSuccess: async (r) => {
      setResult(null);
      setUndoMsg(
        t('bulkUndone', { count: r.restored }) +
          (r.skipped.length ? ` ${t('bulkUndoSkipped', { count: r.skipped.length })}` : ''),
      );
      await refreshAll(qc);
    },
    onError: (e) => setError(apiErrorMessage(e, t('failed'))),
  });

  return (
    <div className={`${panelClass} space-y-3`}>
      <div className="flex flex-wrap items-center gap-3">
        <p role="status" aria-live="polite" className="text-sm font-medium text-fg">
          {t('bulkSelected', { count: ids.length })}
        </p>
        {ids.length < total && (
          <button
            type="button"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              await onSelectMatching();
              setBusy(false);
            }}
            className="text-sm text-brand underline underline-offset-2"
          >
            {t('bulkSelectMatching')}
          </button>
        )}
        <button
          type="button"
          onClick={onClear}
          className="text-sm text-faint underline underline-offset-2"
        >
          {t('bulkClear')}
        </button>
      </div>
      {ids.length > 0 && (
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block text-sm font-medium text-sub">
            {t('category')}
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className={inputClass}
            >
              <option value={KEEP}>{t('bulkNoChange')}</option>
              <option value={CLEAR}>{t('uncategorised')}</option>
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
            {t('bulkPayee')}
            <select value={payee} onChange={(e) => setPayee(e.target.value)} className={inputClass}>
              <option value={KEEP}>{t('bulkNoChange')}</option>
              <option value={CLEAR}>{t('none')}</option>
              {(payees.data ?? []).map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-sm font-medium text-sub">
            {t('bulkAddTagLabel')}
            <select
              value={addTag}
              onChange={(e) => setAddTag(e.target.value)}
              className={inputClass}
            >
              <option value="">{t('bulkNoChange')}</option>
              {(tagList.data ?? [])
                .filter((x) => x.id !== removeTag)
                .map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name}
                  </option>
                ))}
            </select>
          </label>
          <label className="block text-sm font-medium text-sub">
            {t('bulkRemoveTagLabel')}
            <select
              value={removeTag}
              onChange={(e) => setRemoveTag(e.target.value)}
              className={inputClass}
            >
              <option value="">{t('bulkNoChange')}</option>
              {(tagList.data ?? [])
                .filter((x) => x.id !== addTag)
                .map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name}
                  </option>
                ))}
            </select>
          </label>
        </div>
      )}
      {ids.length > 0 && !confirming && (
        <div className="flex flex-wrap gap-3">
          <button
            type="button"
            className={buttonClass}
            disabled={nothing}
            onClick={() => {
              setConfirmingDelete(false);
              setConfirming(true);
            }}
          >
            {t('bulkReview')}
          </button>
          <button
            type="button"
            className="rounded-lg border border-danger/60 px-3 py-1.5 text-sm text-danger transition hover:bg-danger/10"
            onClick={() => {
              setConfirmingDelete(true);
              setConfirming(true);
            }}
          >
            {t('bulkDelete', { count: ids.length })}
          </button>
        </div>
      )}
      {confirming && (
        <div
          role="alertdialog"
          aria-labelledby="bulk-confirm-title"
          className="space-y-2 rounded-xl border border-edge/60 p-3"
        >
          <h2 id="bulk-confirm-title" className="font-semibold text-fg">
            {confirmingDelete
              ? t('bulkDeleteConfirmTitle', { count: ids.length })
              : t('bulkConfirmTitle', { count: ids.length })}
          </h2>
          {confirmingDelete ? (
            <p className="text-sm text-sub">{t('bulkDeleteConfirmNote')}</p>
          ) : (
            <ul className="list-disc ps-5 text-sm text-sub">
              {summary.map((s) => (
                <li key={s}>{s}</li>
              ))}
            </ul>
          )}
          <p className="text-xs text-faint">{t('bulkConfirmNote')}</p>
          <div className="flex gap-3">
            <button
              type="button"
              className={buttonClass}
              disabled={apply.isPending}
              onClick={() => apply.mutate()}
            >
              {confirmingDelete ? t('bulkDelete', { count: ids.length }) : t('bulkApply', { count: ids.length })}
            </button>
            <button
              type="button"
              className="text-sm text-faint underline underline-offset-2"
              onClick={() => setConfirming(false)}
            >
              {t('cancel')}
            </button>
          </div>
        </div>
      )}
      {error && (
        <p role="alert" className="text-sm text-crit">
          {error}
        </p>
      )}
      {result && (
        <div role="status" className="space-y-1">
          <p className="text-sm text-fg">
            {t('bulkResult', { updated: result.updated, skipped: result.skipped.length })}
          </p>
          <SkipSummary skipped={result.skipped} prefix="bulkSkip_" />
          {result.updated > 0 && (
            <button
              type="button"
              className="text-sm text-brand underline underline-offset-2"
              disabled={undo.isPending}
              onClick={() => undo.mutate(result.batchId)}
            >
              {t('undo')}
            </button>
          )}
        </div>
      )}
      {undoMsg && (
        <p role="status" className="text-sm text-fg">
          {undoMsg}
        </p>
      )}
    </div>
  );
}

/** Recent bulk edits, each undoable while its rows are unchanged. */
export function BulkEditHistory() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const list = useQuery({
    queryKey: ['bulk-edits'],
    queryFn: () => api<Batch[]>('GET', '/transactions/bulk-edits'),
  });
  const undo = useMutation({
    mutationFn: (id: string) => api('POST', `/transactions/bulk-edit/${id}/undo`),
    onSuccess: async () => {
      setError(null);
      await refreshAll(qc);
    },
    onError: (e) => setError(apiErrorMessage(e, t('failed'))),
  });
  if (!list.data?.length) return null;
  return (
    <details className={panelClass}>
      <summary className="cursor-pointer font-semibold text-fg">{t('bulkHistory')}</summary>
      {error && (
        <p role="alert" className="mt-2 text-sm text-crit">
          {error}
        </p>
      )}
      <ul className="mt-2 divide-y divide-edge/30 text-sm">
        {list.data.map((b) => (
          <li key={b.id} className="flex items-center justify-between gap-3 py-2">
            <span className="text-sub">
              {b.createdAt.slice(0, 16).replace('T', ' ')} ·{' '}
              {t('bulkResult', { updated: b.updated, skipped: b.skipped })}
            </span>
            {b.status === 'undone' ? (
              <span className="text-faint">{t('bulkUndoneLabel')}</span>
            ) : (
              <button
                type="button"
                className="text-brand underline underline-offset-2"
                aria-label={t('bulkUndoAria', { date: b.createdAt.slice(0, 16).replace('T', ' ') })}
                onClick={() => undo.mutate(b.id)}
              >
                {t('undo')}
              </button>
            )}
          </li>
        ))}
      </ul>
    </details>
  );
}
