import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError, upload } from '../api';
import { formatMinor } from '../money';
import { buttonClass, Field } from './Field';
import { useAccounts, useDigits } from './data';

interface Profile { id: string; name: string; format: string }
interface Row { line: number; postedDate: string | null; amount: string | null; description: string | null; status: string; reason?: string }
interface Preview { batch: { id: string; accountId: string }; summary: { rowsTotal: number; willImport: number; duplicates: number; errors: number }; rows: Row[] }
interface Batch { id: string; filename: string; status: string; rowsImported: number; rowsDuplicate: number; createdAt: string }

const sel = 'mt-1 block w-full rounded-md border border-slate-300 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-900';
const btn = 'rounded-md border border-slate-300 px-2 py-0.5 text-xs dark:border-slate-700';

export function ImportPage() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const accounts = useAccounts();
  const digits = useDigits();
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const profiles = useQuery({ queryKey: ['profiles'], queryFn: () => api<Profile[]>('GET', '/import-profiles') });
  const batches = useQuery({ queryKey: ['imports'], queryFn: () => api<Batch[]>('GET', '/imports') });
  const onError = (e: unknown) => setError(e instanceof ApiError ? e.message : t('failed'));
  const refresh = async () => { for (const k of ['imports', 'transactions', 'accounts', 'balance', 'dashboard', 'upcoming', 'overdue', 'needs-review']) await qc.invalidateQueries({ queryKey: [k] }); };

  const createProfile = useMutation({
    mutationFn: (b: unknown) => api('POST', '/import-profiles', b),
    onSuccess: async () => { setError(null); await qc.invalidateQueries({ queryKey: ['profiles'] }); },
    onError,
  });
  const doPreview = useMutation({ mutationFn: (f: FormData) => upload<Preview>('/imports/preview', f), onSuccess: (p) => { setError(null); setNote(null); setPreview(p); }, onError });
  const commit = useMutation({
    mutationFn: (id: string) => api<{ imported: number; autoMatched: number }>('POST', `/imports/${id}/commit`, {}),
    onSuccess: async (r) => { setError(null); setPreview(null); setNote(t('importedMsg', { imported: r.imported, matched: r.autoMatched })); await refresh(); },
    onError,
  });
  const revert = useMutation({ mutationFn: (id: string) => api('POST', `/imports/${id}/revert`, {}), onSuccess: async () => { setError(null); await refresh(); }, onError });

  const submitPreview = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    doPreview.mutate(new FormData(e.currentTarget));
  };
  const submitProfile = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const g = (k: string) => String(f.get(k) ?? '').trim();
    createProfile.mutate({
      name: g('name'), format: 'csv',
      mapping: {
        hasHeader: true, dateColumn: g('dateColumn'), dateFormat: g('dateFormat'), descriptionColumn: g('descriptionColumn') || undefined,
        ...(g('amountColumn') ? { amountColumn: g('amountColumn') } : { debitColumn: g('debitColumn') || undefined, creditColumn: g('creditColumn') || undefined }),
        signRule: g('signRule'), decimalSeparator: g('decimalSeparator'), thousandsSeparator: g('thousandsSeparator'),
      },
    });
  };
  const cur = (accId: string) => (accounts.data ?? []).find((a) => a.id === accId)?.currency ?? 'JOD';
  const badge = (s: string) => (s === 'ok' ? 'text-emerald-700' : s === 'duplicate' ? 'text-amber-700' : 'text-red-700');

  return (
    <div className="space-y-6">
      <h1 className="text-xl font-semibold">{t('importTitle')}</h1>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      {note && <p role="status" className="text-sm text-emerald-700">{note}</p>}

      {!preview && (
        <form onSubmit={submitPreview} className="space-y-3 rounded-md border border-slate-200 p-4 dark:border-slate-800">
          <h2 className="font-medium">{t('uploadStatement')}</h2>
          <label className="block text-sm font-medium">{t('account')}<select name="accountId" required className={sel}>{(accounts.data ?? []).filter((a) => a.valuationMode === 'transactions' && !a.isArchived).map((a) => <option key={a.id} value={a.id}>{a.name} ({a.currency})</option>)}</select></label>
          <label className="block text-sm font-medium">{t('profile')}<select name="profileId" required className={sel}>{(profiles.data ?? []).map((p) => <option key={p.id} value={p.id}>{p.name} ({p.format})</option>)}</select></label>
          <label className="block text-sm font-medium">{t('fileCsvOfx')}<input name="file" type="file" required accept=".csv,.ofx,.txt" className="mt-1 block w-full text-sm" /></label>
          <button className={buttonClass} disabled={doPreview.isPending || (profiles.data?.length ?? 0) === 0}>{t('preview')}</button>
          {profiles.data?.length === 0 && <p className="text-sm text-slate-500">{t('createProfileFirst')}</p>}
        </form>
      )}

      {preview && (
        <section className="space-y-3">
          <h2 className="font-medium">{t('review')}</h2>
          <p className="text-sm">{t('previewSummary', { ok: preview.summary.willImport, dup: preview.summary.duplicates, err: preview.summary.errors })}</p>
          <div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr className="text-start text-xs text-slate-500"><th>{t('line')}</th><th>{t('date')}</th><th>{t('description')}</th><th className="text-end">{t('amount')}</th><th>{t('status')}</th></tr></thead>
            <tbody>{preview.rows.map((r) => (
              <tr key={r.line} className="border-t border-slate-200 dark:border-slate-800">
                <td>{r.line}</td><td>{r.postedDate ?? ''}</td><td>{r.description}</td>
                <td className="text-end tabular-nums">{r.amount === null ? '' : formatMinor(r.amount, digits(cur(preview.batch.accountId)))}</td>
                <td className={badge(r.status)}>{t(`st_${r.status}`)}{r.reason ? `: ${r.reason}` : ''}</td>
              </tr>))}</tbody></table></div>
          <div className="flex gap-2">
            <button className={buttonClass + ' max-w-xs'} disabled={commit.isPending || preview.summary.willImport === 0} onClick={() => commit.mutate(preview.batch.id)}>{t('importN', { count: preview.summary.willImport })}</button>
            <button className="rounded-md border border-slate-300 px-4 py-2 dark:border-slate-700" onClick={() => setPreview(null)}>{t('cancel')}</button>
          </div>
        </section>
      )}

      <section>
        <h2 className="mb-1 font-medium">{t('history')}</h2>
        <ul className="divide-y divide-slate-200 dark:divide-slate-800">
          {(batches.data ?? []).map((b) => (
            <li key={b.id} className="flex items-center justify-between py-2 text-sm">
              <span>{b.filename} <span className="text-xs text-slate-500">{t('batchLine', { status: b.status, imported: b.rowsImported, dups: b.rowsDuplicate })}</span></span>
              {b.status === 'committed' && <button className={btn} onClick={() => { if (window.confirm(t('revertConfirm'))) revert.mutate(b.id); }}>{t('revert')}</button>}
            </li>))}
          {batches.data?.length === 0 && <li className="py-2 text-slate-500">{t('noImports')}</li>}
        </ul>
        <p className="mt-2 text-sm"><a className="underline" href="/api/v1/export/json">{t('downloadJson')}</a> · <a className="underline" href="/api/v1/export/csv?resource=transactions">{t('transactionsCsv')}</a></p>
      </section>

      <form onSubmit={submitProfile} className="space-y-3 rounded-md border border-slate-200 p-4 dark:border-slate-800">
        <h2 className="font-medium">{t('newCsvProfile')}</h2>
        <Field label={t('profileName')} name="name" required placeholder="Arab Bank CSV" />
        <Field label={t('dateColumn')} name="dateColumn" required />
        <label className="block text-sm font-medium">{t('dateFormat')}<select name="dateFormat" className={sel}>{['YYYY-MM-DD', 'DD/MM/YYYY', 'MM/DD/YYYY', 'DD-MM-YYYY', 'DD.MM.YYYY', 'YYYY/MM/DD', 'DD/MM/YY', 'YYYYMMDD'].map((x) => <option key={x}>{x}</option>)}</select></label>
        <Field label={t('descColumn')} name="descriptionColumn" />
        <Field label={t('amountColumn')} name="amountColumn" />
        <p className="text-xs text-slate-500">{t('orSeparate')}</p>
        <Field label={t('debitColumn')} name="debitColumn" />
        <Field label={t('creditColumn')} name="creditColumn" />
        <label className="block text-sm font-medium">{t('positiveMeans')}<select name="signRule" className={sel}><option value="signed">{t('moneyIn')}</option><option value="inverted">{t('moneyOut')}</option></select></label>
        <label className="block text-sm font-medium">{t('decimalSep')}<select name="decimalSeparator" className={sel}><option value=".">. (1,234.50)</option><option value=",">, (1.234,50)</option></select></label>
        <label className="block text-sm font-medium">{t('thousandsSep')}<select name="thousandsSeparator" className={sel}><option value=",">,</option><option value=".">.</option><option value=" ">{t('space')}</option><option value="">{t('none')}</option></select></label>
        <button className={buttonClass}>{t('saveProfile')}</button>
      </form>
    </div>
  );
}
