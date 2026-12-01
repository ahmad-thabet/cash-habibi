import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { api, apiErrorMessage } from '../api';
import { buttonClass, inputClass } from './Field';

interface Share {
  id: string;
  grantee: { email: string; displayName: string | null };
  expiresOn: string | null;
  includeNotes: boolean;
}

/** Owner side of read-only sharing for one account: grant by email, optional expiry, revoke at once. */
export function AccountShares({ accountId }: { accountId: string }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const key = ['shares', accountId];
  const list = useQuery({
    queryKey: key,
    queryFn: () => api<Share[]>('GET', `/accounts/${accountId}/shares`),
  });
  const done = async () => {
    setError(null);
    await qc.invalidateQueries({ queryKey: key });
  };
  const onError = (e: unknown) => setError(apiErrorMessage(e, t('failed')));
  const grant = useMutation({
    mutationFn: (b: unknown) => api('POST', `/accounts/${accountId}/shares`, b),
    onSuccess: done,
    onError,
  });
  const revoke = useMutation({
    mutationFn: (id: string) => api('DELETE', `/accounts/${accountId}/shares/${id}`),
    onSuccess: done,
    onError,
  });
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const expiresOn = String(f.get('expiresOn') || '');
    grant.mutate({
      email: String(f.get('email')),
      includeNotes: f.get('includeNotes') === 'on',
      ...(expiresOn ? { expiresOn } : {}),
    });
    e.currentTarget.reset();
  };
  return (
    <div className="space-y-2 p-4 pt-0 text-sm">
      <p className="text-faint">{t('shareNote')}</p>
      <ul className="space-y-1">
        {(list.data ?? []).map((s) => (
          <li key={s.id} className="flex items-center justify-between gap-3">
            <span className="text-sub">
              {s.grantee.email}
              {s.expiresOn ? ` · ${t('sharedUntil', { date: s.expiresOn })}` : ''}
              {s.includeNotes ? ` · ${t('shareNotesOn')}` : ''}
            </span>
            <button className={buttonClass} onClick={() => revoke.mutate(s.id)}>
              {t('shareRevoke')}
            </button>
          </li>
        ))}
      </ul>
      <form onSubmit={submit} className="grid gap-2 sm:grid-cols-4">
        <label className="font-medium">
          {t('shareEmail')}
          <input name="email" type="email" required className={inputClass} />
        </label>
        <label className="font-medium">
          {t('shareExpires')}
          <input name="expiresOn" type="date" className={inputClass} />
        </label>
        <label className="flex items-center gap-2 font-medium">
          <input name="includeNotes" type="checkbox" />
          {t('shareIncludeNotes')}
        </label>
        <button className={buttonClass} disabled={grant.isPending}>
          {t('shareGrant')}
        </button>
      </form>
      {error && (
        <p role="alert" className="text-crit">
          {error}
        </p>
      )}
    </div>
  );
}
