import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { api, apiErrorMessage } from '../api';
import { Field, buttonClass, denseInputClass } from './Field';

interface Run {
  id: string;
  kind: string;
  status: 'ok' | 'failed';
  fileName: string | null;
  sizeBytes: number | null;
  encrypted: boolean;
  error: string | null;
  startedAt: string;
}
interface Status {
  settings: {
    enabled: boolean;
    frequency: 'daily' | 'weekly';
    retention: number;
    directory: string;
    encrypt: boolean;
    hasPassphrase: boolean;
  };
  lastSuccess: Run | null;
  lastFailure: Run | null;
  runs: Run[];
}

const size = (n: number | null) =>
  n === null
    ? ''
    : n > 1048576
      ? `${(n / 1048576).toFixed(1)} MB`
      : `${Math.max(1, Math.round(n / 1024))} KB`;

/** Settings, Backups (#100): schedule, passphrase, status. The file holds the database only. */
export function BackupsSettings() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [encrypt, setEncrypt] = useState<boolean | null>(null);
  const q = useQuery({ queryKey: ['backups'], queryFn: () => api<Status>('GET', '/backups') });
  const refresh = () => qc.invalidateQueries({ queryKey: ['backups'] });
  const save = useMutation({
    mutationFn: (body: Record<string, unknown>) => api('PUT', '/backups/settings', body),
    onSuccess: async () => {
      setError(null);
      setSaved(true);
      await refresh();
    },
    onError: (e) => {
      setSaved(false);
      setError(apiErrorMessage(e, t('failed')));
    },
  });
  const run = useMutation({
    mutationFn: () => api('POST', '/backups/run'),
    onSuccess: async () => {
      setError(null);
      await refresh();
    },
    onError: async (e) => {
      setError(apiErrorMessage(e, t('failed')));
      await refresh();
    },
  });
  const s = q.data?.settings;
  const enc = encrypt ?? s?.encrypt ?? true;
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const pass = String(f.get('passphrase') ?? '');
    save.mutate({
      enabled: f.get('enabled') === 'on',
      frequency: String(f.get('frequency')),
      retention: Number(f.get('retention')),
      directory: String(f.get('directory') ?? ''),
      encrypt: enc,
      acknowledgeUnencrypted: !enc && f.get('ack') === 'on',
      ...(pass ? { passphrase: pass } : {}),
    });
  };
  const line = (r: Run) =>
    `${new Date(r.startedAt).toLocaleString()}${r.sizeBytes ? ` · ${size(r.sizeBytes)}` : ''}${r.fileName ? ` · ${r.fileName}` : ''}`;
  return (
    <section className="space-y-3 glass-panel rounded-2xl p-5" aria-label={t('backupsTitle')}>
      <h2 className="text-lg font-semibold">{t('backupsTitle')}</h2>
      <p className="text-sm text-sub">{t('backupsScope')}</p>
      {error && (
        <p role="alert" className="text-sm text-crit">
          {error}
        </p>
      )}
      {q.isPending ? (
        <p className="text-faint">{t('loading')}</p>
      ) : q.isError ? (
        <p role="alert" className="text-crit">
          {apiErrorMessage(q.error, t('failed'))}
        </p>
      ) : (
        <>
          <div className="text-sm" role="status">
            <p>
              {t('backupLastSuccess')}:{' '}
              {q.data.lastSuccess ? line(q.data.lastSuccess) : t('backupNone')}
            </p>
            {q.data.lastFailure && (
              <p className="text-crit">
                {t('backupLastFailure')}: {new Date(q.data.lastFailure.startedAt).toLocaleString()}{' '}
                · {q.data.lastFailure.error}
              </p>
            )}
          </div>
          <form key={JSON.stringify(s)} onSubmit={submit} className="space-y-3">
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="enabled" defaultChecked={s!.enabled} />
              {t('backupEnable')}
            </label>
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="block text-sm font-medium text-sub">
                {t('backupFrequency')}
                <select name="frequency" defaultValue={s!.frequency} className={denseInputClass}>
                  <option value="daily">{t('backupDaily')}</option>
                  <option value="weekly">{t('backupWeekly')}</option>
                </select>
              </label>
              <Field
                label={t('backupRetention')}
                name="retention"
                type="number"
                min={1}
                max={365}
                required
                defaultValue={s!.retention}
              />
              <Field
                label={t('backupFolder')}
                name="directory"
                maxLength={64}
                pattern="[A-Za-z0-9][A-Za-z0-9._\-]*"
                defaultValue={s!.directory}
                hint={t('backupFolderHint')}
              />
            </div>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={enc} onChange={(e) => setEncrypt(e.target.checked)} />
              {t('backupEncrypt')}
            </label>
            {enc ? (
              <Field
                label={t('backupPassphrase')}
                name="passphrase"
                type="password"
                autoComplete="new-password"
                minLength={12}
                maxLength={256}
                hint={s!.hasPassphrase ? t('backupPassphraseSet') : t('backupPassphraseHint')}
              />
            ) : (
              <label className="flex items-start gap-2 text-sm text-warn">
                <input type="checkbox" name="ack" required />
                {t('backupUnencryptedWarn')}
              </label>
            )}
            <div className="flex flex-wrap items-center gap-2">
              <button className={buttonClass} disabled={save.isPending}>
                {t('backupSave')}
              </button>
              <button
                type="button"
                className={buttonClass}
                disabled={run.isPending}
                onClick={() => run.mutate()}
              >
                {run.isPending ? t('backupRunning') : t('backupNow')}
              </button>
              {saved && !error && (
                <span role="status" className="text-sm text-ok">
                  {t('saved')}
                </span>
              )}
            </div>
          </form>
          <p className="text-xs text-faint">{t('backupOffsite')}</p>
          {q.data.runs.length > 0 && (
            <ul className="divide-y divide-edge/30 text-xs">
              {q.data.runs.slice(0, 8).map((r) => (
                <li key={r.id} className="flex flex-wrap justify-between gap-2 py-1">
                  <span>
                    {new Date(r.startedAt).toLocaleString()} · {t(`backupKind_${r.kind}`)}
                  </span>
                  <span className={r.status === 'ok' ? 'text-ok' : 'text-crit'}>
                    {r.status === 'ok'
                      ? `${t('backupOk')} ${size(r.sizeBytes)}`
                      : t('backupFailed')}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
