import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, apiErrorMessage } from '../api';
import { Field, buttonClass, denseInputClass } from './Field';

interface FileRow {
  fileName: string;
  sizeBytes: number;
  header: { createdAt: string; appVersion: string };
}
interface Preview {
  fileName: string;
  header: {
    createdAt: string;
    appVersion: string;
    schemaVersion: number;
    counts: Record<string, number>;
    encrypted: boolean;
  };
  newerThanApp: boolean;
  needsPassphrase: boolean;
  passphraseOk: boolean | null;
  canRestore: boolean;
  warnings: string[];
}

/** Restore from a backup file in the backup folder (#100): preview, typed confirmation, automatic safety backup. */
export function RestoreSettings() {
  const { t } = useTranslation();
  const [file, setFile] = useState('');
  const [pass, setPass] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const files = useQuery({
    queryKey: ['backup-files'],
    queryFn: () => api<FileRow[]>('GET', '/backups/files'),
  });
  const body = { fileName: file, passphrase: pass || null };
  const preview = useMutation({
    mutationFn: () => api<Preview>('POST', '/backups/restore/preview', body),
    onSuccess: () => setError(null),
    onError: (e) => setError(apiErrorMessage(e, t('failed'))),
  });
  const restore = useMutation({
    mutationFn: () => api<{ safetyFile: string }>('POST', '/backups/restore', { ...body, confirm }),
    onSuccess: (r) => {
      setError(null);
      setDone(r.safetyFile);
    },
    onError: (e) => setError(apiErrorMessage(e, t('failed'))),
  });
  const p = preview.data;
  if (done)
    return (
      <section className="space-y-3 glass-panel rounded-2xl p-5" aria-label={t('restoreTitle')}>
        <h2 className="text-lg font-semibold">{t('restoreTitle')}</h2>
        <p role="status" className="text-sm text-ok">
          {t('restoreDone', { file: done })}
        </p>
        <button className={buttonClass} onClick={() => window.location.reload()}>
          {t('restoreReload')}
        </button>
      </section>
    );
  return (
    <section className="space-y-3 glass-panel rounded-2xl p-5" aria-label={t('restoreTitle')}>
      <h2 className="text-lg font-semibold">{t('restoreTitle')}</h2>
      <p className="text-sm text-sub">{t('restoreIntro')}</p>
      {error && (
        <p role="alert" className="text-sm text-crit">
          {error}
        </p>
      )}
      {files.isPending ? (
        <p className="text-faint">{t('loading')}</p>
      ) : files.isError ? (
        <p role="alert" className="text-crit">
          {apiErrorMessage(files.error, t('failed'))}
        </p>
      ) : files.data.length === 0 ? (
        <p className="text-faint">{t('restoreNoFiles')}</p>
      ) : (
        <div className="space-y-3">
          <label className="block text-sm font-medium text-sub">
            {t('restoreFile')}
            <select
              className={denseInputClass}
              value={file}
              onChange={(e) => {
                setFile(e.target.value);
                preview.reset();
                setConfirm('');
              }}
            >
              <option value="">{t('restoreChoose')}</option>
              {files.data.map((f) => (
                <option key={f.fileName} value={f.fileName}>
                  {f.fileName}
                </option>
              ))}
            </select>
          </label>
          <Field
            label={t('backupPassphrase')}
            type="password"
            autoComplete="off"
            value={pass}
            onChange={(e) => setPass(e.target.value)}
          />
          <button
            className={buttonClass}
            disabled={!file || preview.isPending}
            onClick={() => preview.mutate()}
          >
            {preview.isPending ? t('loading') : t('restorePreview')}
          </button>
        </div>
      )}
      {p && (
        <div className="space-y-2 text-sm" role="region" aria-label={t('restorePreview')}>
          <p>
            {t('restoreMade', {
              date: new Date(p.header.createdAt).toLocaleString(),
              version: p.header.appVersion,
            })}
          </p>
          <ul className="text-xs text-faint">
            {Object.entries(p.header.counts).map(([k, n]) => (
              <li key={k}>
                {k}: {n}
              </li>
            ))}
          </ul>
          {p.warnings.map((w) => (
            <p
              key={w}
              className={w === 'newerSchema' || w === 'encryptionKeyMismatch' ? 'text-crit' : 'text-warn'}
            >
              {t(`restoreWarn_${w}`)}
            </p>
          ))}
          {p.needsPassphrase && p.passphraseOk === false && (
            <p role="alert" className="text-crit">
              {t('restoreWrongPass')}
            </p>
          )}
          {p.canRestore && (
            <div className="space-y-2">
              <Field
                label={t('restoreTypeConfirm')}
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                autoComplete="off"
              />
              <button
                className={buttonClass}
                disabled={confirm !== 'RESTORE' || restore.isPending}
                onClick={() => restore.mutate()}
              >
                {restore.isPending ? t('restoreRunning') : t('restoreNow')}
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
