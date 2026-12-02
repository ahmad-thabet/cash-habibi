import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError, apiErrorMessage } from '../api';
import { daysAgo, today } from '../dates';
import { denseInputClass, smallButtonClass } from './Field';
import { formatMinor } from '../money';
import { useAccounts, useCategories, useDigits } from './data';
import { HorizontalBarChart } from '../charts/HorizontalBarChart';

type Measure = 'spending' | 'income' | 'net';
type Grouping = 'category' | 'month' | 'payee' | 'tag' | 'account';
type Preset =
  'last_3_months' | 'last_6_months' | 'last_12_months' | 'year_to_date' | 'all_time' | 'custom';

interface ReportDef {
  measure: Measure;
  groupBy: Grouping;
  preset: Preset;
  from?: string;
  to?: string;
  filters?: {
    accountIds?: string[];
    categoryIds?: string[];
    payeeIds?: string[];
    tagIds?: string[];
  };
  view: 'table' | 'bar';
}
interface RunResult {
  currency: string;
  from: string;
  to: string;
  total: string;
  incomplete: boolean;
  missingRates: string[];
  items: { key: string | null; name: string; parentId?: string | null; amount: string }[];
}
interface Saved {
  id: string;
  name: string;
  definition: ReportDef;
}
interface Named {
  id: string;
  name: string;
}

/** Report builder: pick a measure, grouping, range and filters; run it, save it, export the result as CSV. */
export function ReportBuilderSection() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const navigate = useNavigate();
  // #347: /reports/custom/$reportId opens a saved report by its stable URL.
  const { reportId } = useParams({ strict: false }) as { reportId?: string };
  const digits = useDigits();
  const accounts = useAccounts();
  const categories = useCategories();
  const payees = useQuery({ queryKey: ['payees'], queryFn: () => api<Named[]>('GET', '/payees') });
  const tags = useQuery({ queryKey: ['tags'], queryFn: () => api<Named[]>('GET', '/tags') });
  const saved = useQuery({
    queryKey: ['saved-reports'],
    queryFn: () => api<Saved[]>('GET', '/saved-reports'),
  });

  const [def, setDef] = useState<ReportDef>({
    measure: 'spending',
    groupBy: 'category',
    preset: 'last_6_months',
    view: 'table',
  });
  const [customFrom, setCustomFrom] = useState(daysAgo(90));
  const [customTo, setCustomTo] = useState(today());
  const [name, setName] = useState('');
  const [loadedId, setLoadedId] = useState<string | null>(null);
  const [result, setResult] = useState<RunResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const onError = (e: unknown) => setError(apiErrorMessage(e, t('failed')));

  const effective = (): ReportDef => ({
    ...def,
    ...(def.preset === 'custom' ? { from: customFrom, to: customTo } : {}),
  });
  const run = useMutation({
    mutationFn: (d: ReportDef) => api<RunResult>('POST', '/reports/custom/run', { definition: d }),
    onSuccess: (r) => {
      setError(null);
      setResult(r);
    },
    onError,
  });
  const refreshSaved = () => qc.invalidateQueries({ queryKey: ['saved-reports'] });
  const save = useMutation({
    mutationFn: () =>
      loadedId
        ? api('PATCH', `/saved-reports/${loadedId}`, { name, definition: effective() })
        : api('POST', '/saved-reports', { name, definition: effective() }),
    onSuccess: () => {
      setError(null);
      refreshSaved();
    },
    onError,
  });
  const remove = useMutation({
    mutationFn: (id: string) => api('DELETE', `/saved-reports/${id}`),
    onSuccess: async (_d, id) => {
      setError(null);
      if (id === loadedId) {
        setLoadedId(null);
        setName('');
      }
      refreshSaved();
      if (id === reportId)
        await navigate({
          to: '/reports/custom',
          search: (prev: Record<string, unknown>) => prev,
        });
    },
    onError,
  });

  const loadSaved = (s: Saved) => {
    setLoadedId(s.id);
    setName(s.name);
    const d = s.definition;
    setDef({ ...d, view: d.view ?? 'table' });
    if (d.preset === 'custom') {
      setCustomFrom(d.from ?? daysAgo(90));
      setCustomTo(d.to ?? today());
    }
    run.mutate(d);
  };

  // Opening a saved report's URL loads and runs it once the list is in.
  useEffect(() => {
    if (!reportId) return;
    const s = (saved.data ?? []).find((x) => x.id === reportId);
    if (s && s.id !== loadedId) loadSaved(s);
  });

  const setFilter = (key: 'accountIds' | 'categoryIds' | 'payeeIds' | 'tagIds', values: string[]) =>
    setDef((d) => ({ ...d, filters: { ...d.filters, [key]: values.length ? values : undefined } }));
  const multi = (
    key: 'accountIds' | 'categoryIds' | 'payeeIds' | 'tagIds',
    label: string,
    opts: { id: string; name: string }[],
    testId: string,
  ) => (
    <label className="text-sm">
      {label}
      <select
        multiple
        data-testid={testId}
        size={Math.min(4, Math.max(2, opts.length))}
        className={denseInputClass}
        value={def.filters?.[key] ?? []}
        onChange={(e) =>
          setFilter(
            key,
            [...e.target.selectedOptions].map((o) => o.value),
          )
        }
      >
        {opts.map((o) => (
          <option key={o.id} value={o.id}>
            {o.name}
          </option>
        ))}
      </select>
    </label>
  );

  const cur = result?.currency ?? 'USD';
  const m = (v: string) => `${formatMinor(v, digits(cur))} ${cur}`;
  const exportCsv = async () => {
    try {
      const csrf = await api<{ csrfToken: string }>('GET', '/auth/csrf');
      const res = await fetch('/api/v1/reports/custom/run.csv', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json', 'x-csrf-token': csrf.csrfToken },
        body: JSON.stringify({ definition: effective() }),
      });
      if (!res.ok) throw new ApiError(res.status, res.statusText);
      const blob = await res.blob();
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'report.csv';
      a.click();
      URL.revokeObjectURL(a.href);
    } catch (e) {
      onError(e);
    }
  };

  return (
    <section>
      <h2 className="mb-2 font-semibold text-fg">{t('rbTitle')}</h2>
      {error && (
        <p role="alert" className="mb-2 text-sm text-crit">
          {error}
        </p>
      )}
      <div className="flex flex-wrap items-end gap-3 text-sm">
        <label>
          {t('rbMeasure')}
          <select
            value={def.measure}
            onChange={(e) => setDef({ ...def, measure: e.target.value as Measure })}
            className={denseInputClass}
          >
            {(['spending', 'income', 'net'] as const).map((x) => (
              <option key={x} value={x}>
                {t(`rb_${x}`)}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t('rbGroupBy')}
          <select
            value={def.groupBy}
            onChange={(e) => setDef({ ...def, groupBy: e.target.value as Grouping })}
            className={denseInputClass}
          >
            {(['category', 'month', 'payee', 'tag', 'account'] as const).map((g) => (
              <option key={g} value={g}>
                {t(`g_${g}`)}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t('rbRange')}
          <select
            value={def.preset}
            onChange={(e) => setDef({ ...def, preset: e.target.value as Preset })}
            className={denseInputClass}
          >
            {(
              [
                'last_3_months',
                'last_6_months',
                'last_12_months',
                'year_to_date',
                'all_time',
                'custom',
              ] as const
            ).map((p) => (
              <option key={p} value={p}>
                {t(`rb_${p}`)}
              </option>
            ))}
          </select>
        </label>
        {def.preset === 'custom' && (
          <>
            <label>
              {t('from')}
              <input
                type="date"
                value={customFrom}
                onChange={(e) => setCustomFrom(e.target.value)}
                className={denseInputClass}
              />
            </label>
            <label>
              {t('to')}
              <input
                type="date"
                value={customTo}
                onChange={(e) => setCustomTo(e.target.value)}
                className={denseInputClass}
              />
            </label>
          </>
        )}
        <label>
          {t('rbView')}
          <select
            value={def.view}
            onChange={(e) => setDef({ ...def, view: e.target.value as 'table' | 'bar' })}
            className={denseInputClass}
          >
            <option value="table">{t('rbTable')}</option>
            <option value="bar">{t('rbBar')}</option>
          </select>
        </label>
      </div>
      <details className="mt-2 text-sm">
        <summary className="cursor-pointer text-dim">{t('rbFilters')}</summary>
        <div className="mt-2 grid grid-cols-2 gap-3 md:grid-cols-4">
          {multi(
            'accountIds',
            t('rbAccounts'),
            (accounts.data ?? []).map((a) => ({ id: a.id, name: a.name })),
            'rb-f-accounts',
          )}
          {multi('categoryIds', t('rbCategories'), categories.data ?? [], 'rb-f-categories')}
          {multi('payeeIds', t('rbPayees'), payees.data ?? [], 'rb-f-payees')}
          {multi('tagIds', t('rbTags'), tags.data ?? [], 'rb-f-tags')}
        </div>
      </details>
      <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
        <button
          className={smallButtonClass}
          disabled={run.isPending}
          onClick={() => run.mutate(effective())}
        >
          {t('rbRun')}
        </button>
        <a
          className="underline"
          href="/api/v1/reports/custom/run.csv"
          onClick={(e) => {
            e.preventDefault();
            exportCsv();
          }}
        >
          {t('rbExportCsv')}
        </a>
        <span className="mx-2 border-s border-edge/60 ps-2" />
        <input
          aria-label={t('rbName')}
          placeholder={t('rbName')}
          value={name}
          onChange={(e) => setName(e.target.value)}
          className={`${denseInputClass} mt-0 w-44`}
        />
        <button
          className={smallButtonClass}
          disabled={!name.trim() || save.isPending}
          onClick={() => save.mutate()}
        >
          {loadedId ? t('rbUpdate') : t('rbSave')}
        </button>
        {loadedId && (
          <button
            className={smallButtonClass}
            onClick={() => {
              setLoadedId(null);
              setName('');
            }}
          >
            {t('rbNew')}
          </button>
        )}
      </div>

      {(saved.data?.length ?? 0) > 0 && (
        <div className="mt-3">
          <h3 className="mb-1 text-sm font-medium text-sub">{t('rbSaved')}</h3>
          <ul className="divide-y divide-edge/30 text-sm">
            {saved.data!.map((s) => (
              <li key={s.id} className="flex items-center gap-2 py-1.5">
                <Link
                  to="/reports/custom/$reportId"
                  params={{ reportId: s.id }}
                  search={(prev: Record<string, unknown>) => prev}
                  className="underline"
                  aria-current={s.id === loadedId ? 'page' : undefined}
                >
                  {s.name}
                </Link>
                <span className="text-xs text-faint">
                  {t(s.definition.view === 'bar' ? 'rbBar' : 'rbTable')}
                </span>
                <button
                  className="ms-auto text-xs underline"
                  onClick={() => {
                    if (window.confirm(t('rbDeleteConfirm'))) remove.mutate(s.id);
                  }}
                >
                  {t('delete')}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {result && (
        <div className="mt-4">
          <p className="mb-1 text-xs text-faint">
            {t('rbResultRange', { from: result.from, to: result.to })}
            {result.incomplete ? ` · ${t('incompleteFlag')}` : ''}
            {result.missingRates.length
              ? ` · ${t('missingRatesWarn', { list: result.missingRates.join(', ') })}`
              : ''}
          </p>
          {result.items.length === 0 ? (
            <p className="text-faint">{t('noSpending')}</p>
          ) : def.view === 'table' ? (
            <div className="table-wrap">
              <table className="stack-sm w-full text-sm font-mono tabular-nums">
                <tbody>
                  {result.items.map((i) => (
                    <tr key={i.key ?? i.name} className="border-t border-edge/30">
                      <td className={i.parentId ? 'ps-4 text-dim' : ''}>{i.name}</td>
                      <td className="text-end">{m(i.amount)}</td>
                    </tr>
                  ))}
                  <tr className="border-t border-edge/60 font-medium">
                    <td>{t('total')}</td>
                    <td className="text-end">{m(result.total)}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          ) : (
            <HorizontalBarChart
              title={name.trim() || t('rbTitle')}
              points={result.items
                .filter((i) => !i.parentId)
                .map((i) => ({ label: i.name, value: Number(BigInt(i.amount)) }))}
              formatValue={(v) => m(String(Math.round(v)))}
            />
          )}
        </div>
      )}
    </section>
  );
}
