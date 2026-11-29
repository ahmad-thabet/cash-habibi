import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from '@tanstack/react-router';
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { api, apiErrorMessage, resetCsrf, type User } from '../api';
import { buttonClass, Field } from './Field';

/** Public page behind an invite link: set a password, then land in a new, empty ledger. */
export function AcceptInvitePage() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { token } = useParams({ strict: false }) as { token: string };
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  const info = useQuery({
    queryKey: ['invite', token],
    queryFn: () => api<{ email: string }>('GET', `/auth/invite/${token}`),
    retry: false,
  });
  const accept = useMutation({
    mutationFn: () =>
      api<User>('POST', '/auth/invite/accept', {
        token,
        password,
        timezone,
        ...(displayName ? { displayName } : {}),
      }),
    onSuccess: async (user) => {
      resetCsrf();
      qc.setQueryData(['me'], user);
      await navigate({ to: '/' });
    },
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    accept.mutate();
  };
  return (
    <main className="grid min-h-screen place-items-center bg-ink p-6">
      <div className="w-full max-w-sm space-y-4">
        <h1 className="text-2xl font-bold tracking-tight text-fg">{t('inviteTitle')}</h1>
        {info.isPending && <p className="text-sm text-faint">{t('loadingEllipsis')}</p>}
        {info.isError && (
          <div className="space-y-2">
            <p role="alert" className="text-sm text-crit">
              {t('inviteInvalid')}
            </p>
            <Link to="/login" className="text-sm text-brand underline underline-offset-2">
              {t('inviteToLogin')}
            </Link>
          </div>
        )}
        {info.data && (
          <form onSubmit={submit} className="glass-panel space-y-4 rounded-3xl p-6">
            <p className="text-sm text-dim">{t('inviteFor', { email: info.data.email })}</p>
            <Field
              label={t('displayName')}
              autoComplete="name"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
            />
            <Field
              label={t('password')}
              type="password"
              autoComplete="new-password"
              minLength={12}
              required
              hint={t('passwordHint')}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            {accept.isError && (
              <p role="alert" className="text-sm text-crit">
                {apiErrorMessage(accept.error, t('failed'))}
              </p>
            )}
            <button className={buttonClass} disabled={accept.isPending}>
              {t('inviteAccept')}
            </button>
            <p className="text-xs text-faint">{t('inviteTotpHint')}</p>
          </form>
        )}
      </div>
    </main>
  );
}
