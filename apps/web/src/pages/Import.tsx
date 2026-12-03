import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { api, apiErrorMessage, upload } from '../api';
import { formatMinor } from '../money';
import { buttonClass, Field, inputClass } from './Field';
import { useAccounts, useCategories, useDigits, useImportRules, type Category } from './data';
import { useToast } from '../toast';

interface Profile {
  id: string;
  name: string;
  format: string;
}
interface RuleResult {
  ruleStatus: 'matched' | 'unmatched' | 'skipped';
  categoryId: string | null;
  ruleId: string | null;
  ruleSkipReason?: string;
  otherMatches?: { ruleId: string; categoryId: string }[];
}
interface Row {
  line: number;
  postedDate: string | null;
  amount: string | null;
  description: string | null;
  status: string;
  reason?: string;
  rawDate?: string | null;
  rawAmount?: string | null;
  rule?: RuleResult;
  accountName?: string | null;
  currency?: string | null;
  category?: string | null;
  payee?: string | null;
}
interface Creates {
  categories: { name: string; kind: string }[];
  payees: string[];
  tags: string[];
}
interface Preview {
  batch: { id: string; accountId: string | null };
  summary: {
    rowsTotal: number;
    willImport: number;
    duplicates: number;
    warnings?: number;
    errors: number;
    rules?: { matched: number; unmatched: number; skipped: number; conflicting?: number };
    creates?: Creates;
  };
  rows: Row[];
  statement?: { closingBalance: string; expectedBalance: string; matchesBalance: boolean } | null;
  encoding?: string;
}
interface Batch {
  id: string;
  filename: string;
  status: string;
  rowsImported: number;
  rowsDuplicate: number;
  createdAt: string;
}

const sel = inputClass;
const btn =
  'rounded-lg border border-edge/60 px-2.5 py-1 text-xs text-sub transition hover:border-edge hover:text-fg';

/** #77: the rule outcome for one preview row, with a per-row category override picker. */
function RuleCell({
  row,
  categories,
  ruleName,
  override,
  onOverride,
}: {
  row: Row;
  categories: Category[];
  ruleName: (id: string | null) => string;
  override: string | null | undefined;
  onOverride: (v: string | null | undefined) => void;
}) {
  const { t } = useTranslation();
  const rule = row.rule!;
  if (row.status !== 'ok') return <span className="text-xs text-faint">{t('ruleNotApplied')}</span>;
  const dir = BigInt(row.amount ?? '0') < 0n ? 'expense' : 'income';
  const options = categories.filter((c) => !c.isArchived && c.kind === dir);
  const current =
    override !== undefined ? override : rule.ruleStatus === 'matched' ? rule.categoryId : null;
  return (
    <span className="flex flex-col gap-1">
      <select
        className={sel}
        value={current ?? ''}
        onChange={(e) => {
          const v = e.target.value;
          if (v === '' && rule.categoryId) onOverride(null);
          else if (v === '') onOverride(undefined);
          else onOverride(v);
        }}
        aria-label={t('category')}
      >
        <option value="">{t('ruleNoCategory')}</option>
        {options.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}
          </option>
        ))}
      </select>
      {rule.ruleStatus === 'matched' && override === undefined ? (
        <span className="text-xs text-faint">
          {t('ruleMatchedBy', { name: ruleName(rule.ruleId) })}
        </span>
      ) : null}
      {rule.ruleStatus === 'skipped' ? (
        <span className="text-xs text-warn">{rule.ruleSkipReason ?? t('ruleSkipped')}</span>
      ) : null}
      {rule.otherMatches?.length ? (
        <span className="text-xs text-warn">
          {t('ruleConflict', {
            names: rule.otherMatches.map((o) => ruleName(o.ruleId)).join(', '),
          })}
        </span>
      ) : null}
      {rule.ruleStatus === 'unmatched' ? (
        <span className="text-xs text-faint">{t('ruleUnmatched')}</span>
      ) : null}
    </span>
  );
}

export function ImportPage() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const accounts = useAccounts();
  const digits = useDigits();
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  // #77: per-line category overrides (line -> categoryId, or null to clear the rule result).
  const [overrides, setOverrides] = useState<Record<number, string | null>>({});
  // #400: opt the possible-duplicate warning rows into the import.
  const [includeWarnings, setIncludeWarnings] = useState(false);
  const rules = useImportRules();
  const categories = useCategories();
  const ruleName = (id: string | null) =>
    id ? ((rules.data ?? []).find((x) => x.id === id)?.name ?? '') : '';
  const [source, setSource] = useState('template');
  const toast = useToast();
  const profiles = useQuery({
    queryKey: ['profiles'],
    queryFn: () => api<Profile[]>('GET', '/import-profiles'),
  });
  const batches = useQuery({
    queryKey: ['imports'],
    queryFn: () => api<Batch[]>('GET', '/imports'),
  });
  const onError = (e: unknown) => setError(apiErrorMessage(e, t('failed')));
  const refresh = async () => {
    for (const k of [
      'imports',
      'transactions',
      'accounts',
      'balance',
      'dashboard',
      'upcoming',
      'overdue',
      'needs-review',
    ])
      await qc.invalidateQueries({ queryKey: [k] });
  };

  const createProfile = useMutation({
    mutationFn: (b: unknown) => api('POST', '/import-profiles', b),
    onSuccess: async () => {
      setError(null);
      await qc.invalidateQueries({ queryKey: ['profiles'] });
    },
    onError,
  });
  const doPreview = useMutation({
    mutationFn: (f: FormData) => upload<Preview>('/imports/preview', f),
    onSuccess: (p) => {
      setError(null);
      setPreview(p);
      setOverrides({});
      setIncludeWarnings(false);
    },
    onError,
  });
  const commit = useMutation({
    mutationFn: (id: string) =>
      api<{ imported: number; autoMatched: number }>('POST', `/imports/${id}/commit`, {
        overrides: Object.fromEntries(Object.entries(overrides).map(([k, v]) => [k, v])),
        includeWarnings,
      }),
    onSuccess: async (r) => {
      setError(null);
      setPreview(null);
      toast('success', t('importedMsg', { imported: r.imported, matched: r.autoMatched }));
      await refresh();
    },
    onError,
  });
  const revert = useMutation({
    mutationFn: (id: string) => api('POST', `/imports/${id}/revert`, {}),
    onSuccess: async () => {
      setError(null);
      await refresh();
    },
    onError,
  });

  const submitPreview = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    if (source === 'template') {
      f.delete('profileId');
      f.delete('accountId');
      f.set('format', 'ledger-template');
    } else if (source === 'stmt-qif' || source === 'stmt-camt') {
      f.delete('profileId');
      f.set('format', source === 'stmt-qif' ? 'qif' : 'camt');
    }
    doPreview.mutate(f);
  };
  const submitProfile = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const g = (k: string) => String(f.get(k) ?? '').trim();
    createProfile.mutate({
      name: g('name'),
      format: 'csv',
      mapping: {
        hasHeader: true,
        dateColumn: g('dateColumn'),
        dateFormat: g('dateFormat'),
        descriptionColumn: g('descriptionColumn') || undefined,
        ...(g('amountColumn')
          ? { amountColumn: g('amountColumn') }
          : {
              debitColumn: g('debitColumn') || undefined,
              creditColumn: g('creditColumn') || undefined,
            }),
        signRule: g('signRule'),
        decimalSeparator: g('decimalSeparator'),
        thousandsSeparator: g('thousandsSeparator'),
      },
    });
  };
  const cur = (accId: string | null) =>
    (accounts.data ?? []).find((a) => a.id === accId)?.currency ?? 'JOD';
  const badge = (s: string) =>
    s === 'ok' ? 'text-ok' : s === 'duplicate' || s === 'warning' ? 'text-warn' : 'text-crit';
  const isTemplate = preview !== null && preview.batch.accountId === null;
  const hasRules =
    preview !== null && !isTemplate && preview.rows.some((r) => r.rule !== undefined);
  const createsNames = preview?.summary.creates
    ? [
        ...preview.summary.creates.categories.map((cat) => cat.name),
        ...preview.summary.creates.payees,
        ...preview.summary.creates.tags,
      ]
    : [];

  return (
    <div className="space-y-6">
      <h1 className="text-xl font-bold text-fg">{t('importTitle')}</h1>
      {error && (
        <p role="alert" className="text-sm text-crit">
          {error}
        </p>
      )}

      {!preview && (
        <form onSubmit={submitPreview} className="space-y-3 glass-panel rounded-2xl p-4 sm:p-5">
          <h2 className="font-semibold text-fg">{t('uploadStatement')}</h2>
          <p className="text-sm text-dim">
            {t('downloadTemplate')}{' '}
            <a className="underline" href="/api/v1/import-template.csv">
              {t('templateCsvLink')}
            </a>{' '}
            &middot;{' '}
            <a className="underline" href="/templates/ledger-import-template.xlsx">
              {t('templateXlsxLink')}
            </a>{' '}
            &middot;{' '}
            <a className="underline" href="/api/v1/import-sample.csv">
              {t('sampleCsvLink')}
            </a>
          </p>
          <label className="block text-sm font-medium">
            {t('source')}
            <select
              name="profileId"
              required
              className={sel}
              value={source}
              onChange={(e) => setSource(e.target.value)}
            >
              <option value="template">{t('sourceTemplate')}</option>
              <option value="stmt-qif">{t('sourceQif')}</option>
              <option value="stmt-camt">{t('sourceCamt')}</option>
              {(profiles.data ?? []).map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.format})
                </option>
              ))}
            </select>
          </label>
          {source !== 'template' && (
            <label className="block text-sm font-medium">
              {t('account')}
              <select name="accountId" required className={sel}>
                {(accounts.data ?? [])
                  .filter((a) => a.valuationMode === 'transactions' && !a.isArchived)
                  .map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name} ({a.currency})
                    </option>
                  ))}
              </select>
            </label>
          )}
          {source === 'stmt-qif' && (
            <label className="block text-sm font-medium">
              {t('qifDateOrder')}
              <select name="dateOrder" required defaultValue="" className={sel}>
                <option value="" disabled>
                  {t('qifChooseOrder')}
                </option>
                <option value="dmy">{t('qifDmy')}</option>
                <option value="mdy">{t('qifMdy')}</option>
                <option value="ymd">{t('qifYmd')}</option>
              </select>
              <span className="mt-1 block text-xs text-faint">{t('qifOrderHint')}</span>
            </label>
          )}
          {source !== 'template' && (
            <label className="block text-sm font-medium">
              {t('encodingLabel')}
              <select name="encoding" defaultValue="" className={sel}>
                <option value="">{t('encodingAuto')}</option>
                <option value="utf-8">UTF-8</option>
                <option value="utf-16le">UTF-16 LE</option>
                <option value="utf-16be">UTF-16 BE</option>
                <option value="windows-1252">Windows-1252 (Latin)</option>
                <option value="windows-1256">Windows-1256 (Arabic)</option>
              </select>
            </label>
          )}
          <label className="block text-sm font-medium">
            {t('fileCsvOfx')}
            <input
              name="file"
              type="file"
              required
              accept=".csv,.ofx,.qif,.xml,.txt"
              className="mt-1 block w-full text-sm"
            />
          </label>
          <button className={buttonClass} disabled={doPreview.isPending}>
            {t('preview')}
          </button>
          {source !== 'template' && profiles.data?.length === 0 && (
            <p className="text-sm text-faint">{t('createProfileFirst')}</p>
          )}
        </form>
      )}

      {preview && (
        <section className="space-y-3">
          <h2 className="font-semibold text-fg">{t('review')}</h2>
          <dl className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-5">
            {[
              [
                t('importStatRows'),
                preview.summary.willImport + preview.summary.duplicates + preview.summary.errors,
                '',
              ],
              [t('importStatNew'), preview.summary.willImport, ''],
              [t('importStatDup'), preview.summary.duplicates, ''],
              [
                t('importStatWarn'),
                preview.summary.warnings ?? 0,
                preview.summary.warnings ? 'text-warn' : '',
              ],
              [
                t('importStatErr'),
                preview.summary.errors,
                preview.summary.errors ? 'text-crit' : '',
              ],
              [t('importStatRules'), preview.summary.rules?.matched ?? 0, ''],
            ].map(([label, value, tone]) => (
              <div key={String(label)} className="rounded-xl border border-edge/40 p-3">
                <dt className="text-xs text-faint">{label}</dt>
                <dd className={`font-mono text-lg tabular-nums ${tone}`}>{value}</dd>
              </div>
            ))}
          </dl>
          <p className="sr-only">
            {preview.encoding ? (
              <span className="block pb-1 text-xs text-faint">
                {t('encodingDetected', { enc: preview.encoding })}
              </span>
            ) : null}
            {t('previewSummary', {
              ok: preview.summary.willImport,
              dup: preview.summary.duplicates,
              err: preview.summary.errors,
            })}
          </p>
          {createsNames.length > 0 && (
            <p className="text-sm text-warn">
              {t('createsLine', { names: createsNames.join(', ') })}
            </p>
          )}
          {preview.summary.rules ? (
            <p className="text-sm text-sub">
              {t('rulesSummary', {
                matched: preview.summary.rules.matched,
                unmatched: preview.summary.rules.unmatched,
                skipped: preview.summary.rules.skipped,
              })}
            </p>
          ) : null}
          {preview.summary.rules?.conflicting ? (
            <p role="status" className="text-sm text-warn">
              {t('rulesConflicting', { count: preview.summary.rules.conflicting })}
            </p>
          ) : null}
          {preview.statement ? (
            <p
              role="status"
              className={`text-sm ${preview.statement.matchesBalance ? 'text-sub' : 'text-warn'}`}
            >
              {preview.statement.matchesBalance
                ? t('stmtClosingMatch', {
                    amount: `${formatMinor(preview.statement.closingBalance, digits(cur(preview.batch.accountId ?? '')))} ${cur(preview.batch.accountId ?? '')}`,
                  })
                : t('stmtClosingMismatch', {
                    amount: `${formatMinor(preview.statement.closingBalance, digits(cur(preview.batch.accountId ?? '')))} ${cur(preview.batch.accountId ?? '')}`,
                    expected: `${formatMinor(preview.statement.expectedBalance, digits(cur(preview.batch.accountId ?? '')))} ${cur(preview.batch.accountId ?? '')}`,
                  })}
            </p>
          ) : null}
          <div className="table-wrap">
            <table className="stack-sm w-full text-sm">
              <caption className="sr-only">{t('importPreviewCaption')}</caption>
              <thead>
                <tr className="text-start text-xs text-faint">
                  <th scope="col">{t('line')}</th>
                  <th scope="col">{t('date')}</th>
                  {isTemplate && <th scope="col">{t('account')}</th>}
                  <th scope="col">{t('description')}</th>
                  {isTemplate && <th scope="col">{t('category')}</th>}
                  {hasRules && <th scope="col">{t('category')}</th>}
                  <th scope="col" className="text-end">{t('amount')}</th>
                  <th scope="col">{t('status')}</th>
                </tr>
              </thead>
              <tbody>
                {preview.rows.map((r) => (
                  <tr key={r.line} className="border-t border-edge/30">
                    <td>{r.line}</td>
                    <td>
                      {r.postedDate ?? ''}
                      {r.rawDate && r.rawDate !== r.postedDate ? (
                        <span className="block text-xs text-faint">{r.rawDate}</span>
                      ) : null}
                    </td>
                    {isTemplate && <td>{r.accountName}</td>}
                    <td>{r.description}</td>
                    {isTemplate && <td>{r.category}</td>}
                    {hasRules && (
                      <td>
                        {r.rule ? (
                          <RuleCell
                            row={r}
                            categories={categories.data ?? []}
                            ruleName={ruleName}
                            override={overrides[r.line]}
                            onOverride={(v) =>
                              setOverrides((o) => {
                                const next = { ...o };
                                if (v === undefined) delete next[r.line];
                                else next[r.line] = v;
                                return next;
                              })
                            }
                          />
                        ) : null}
                      </td>
                    )}
                    <td className="text-end font-mono tabular-nums">
                      {r.amount === null
                        ? ''
                        : formatMinor(r.amount, digits(r.currency ?? cur(preview.batch.accountId)))}
                      {r.rawAmount ? (
                        <span className="block text-xs font-normal text-faint">{r.rawAmount}</span>
                      ) : null}
                    </td>
                    <td className={badge(r.status)}>
                      {t(`st_${r.status}`)}
                      {r.reason ? `: ${r.reason}` : ''}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {(preview.summary.warnings ?? 0) > 0 ? (
            <label className="flex items-center gap-2 text-sm text-sub">
              <input
                type="checkbox"
                checked={includeWarnings}
                onChange={(e) => setIncludeWarnings(e.target.checked)}
              />
              {t('includeWarnings', { count: preview.summary.warnings ?? 0 })}
            </label>
          ) : null}
          <div className="flex gap-2">
            <button
              className={buttonClass + ' max-w-xs'}
              disabled={
                commit.isPending ||
                preview.summary.willImport + (includeWarnings ? (preview.summary.warnings ?? 0) : 0) ===
                  0
              }
              onClick={() => commit.mutate(preview.batch.id)}
            >
              {t('importN', {
                count:
                  preview.summary.willImport +
                  (includeWarnings ? (preview.summary.warnings ?? 0) : 0),
              })}
            </button>
            <button
              className="rounded-lg border border-edge/60 px-4 py-2 text-sub transition hover:border-edge hover:text-fg"
              onClick={() => setPreview(null)}
            >
              {t('cancel')}
            </button>
          </div>
        </section>
      )}

      <section>
        <h2 className="mb-1 font-medium">{t('history')}</h2>
        <ul className="divide-y divide-edge/30">
          {(batches.data ?? []).map((b) => (
            <li key={b.id} className="flex items-center justify-between py-2 text-sm">
              <span>
                {b.filename}{' '}
                <span className="text-xs text-faint">
                  {t('batchLine', {
                    status: b.status,
                    imported: b.rowsImported,
                    dups: b.rowsDuplicate,
                  })}
                </span>
              </span>
              {b.status === 'committed' && (
                <button
                  className={btn}
                  onClick={() => {
                    if (window.confirm(t('revertConfirm'))) revert.mutate(b.id);
                  }}
                >
                  {t('revert')}
                </button>
              )}
            </li>
          ))}
          {batches.data?.length === 0 && <li className="py-2 text-faint">{t('noImports')}</li>}
        </ul>
        <p className="mt-2 text-sm">
          <a className="underline" href="/api/v1/export/json">
            {t('downloadJson')}
          </a>{' '}
          ·{' '}
          <a className="underline" href="/api/v1/export/csv?resource=transactions">
            {t('transactionsCsv')}
          </a>
        </p>
      </section>

      <form onSubmit={submitProfile} className="space-y-3 glass-panel rounded-2xl p-4 sm:p-5">
        <h2 className="font-semibold text-fg">{t('newCsvProfile')}</h2>
        <Field label={t('profileName')} name="name" required placeholder="Arab Bank CSV" />
        <Field label={t('dateColumn')} name="dateColumn" required />
        <label className="block text-sm font-medium">
          {t('dateFormat')}
          <select name="dateFormat" className={sel}>
            {[
              'YYYY-MM-DD',
              'DD/MM/YYYY',
              'MM/DD/YYYY',
              'DD-MM-YYYY',
              'DD.MM.YYYY',
              'YYYY/MM/DD',
              'DD/MM/YY',
              'YYYYMMDD',
            ].map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
        </label>
        <Field label={t('descColumn')} name="descriptionColumn" />
        <Field label={t('amountColumn')} name="amountColumn" />
        <p className="text-xs text-faint">{t('orSeparate')}</p>
        <Field label={t('debitColumn')} name="debitColumn" />
        <Field label={t('creditColumn')} name="creditColumn" />
        <label className="block text-sm font-medium">
          {t('positiveMeans')}
          <select name="signRule" className={sel}>
            <option value="signed">{t('moneyIn')}</option>
            <option value="inverted">{t('moneyOut')}</option>
          </select>
        </label>
        <label className="block text-sm font-medium">
          {t('decimalSep')}
          <select name="decimalSeparator" className={sel}>
            <option value=".">. (1,234.50)</option>
            <option value=",">, (1.234,50)</option>
          </select>
        </label>
        <label className="block text-sm font-medium">
          {t('thousandsSep')}
          <select name="thousandsSeparator" className={sel}>
            <option value=",">,</option>
            <option value=".">.</option>
            <option value=" ">{t('space')}</option>
            <option value="">{t('none')}</option>
          </select>
        </label>
        <button className={buttonClass}>{t('saveProfile')}</button>
      </form>
    </div>
  );
}
