import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError, api, resetCsrf, type User } from '../api';
import { Field, buttonClass, inputClass } from './Field';

const CURRENCIES = ['JOD', 'USD', 'ILS'];

export function SetupPage() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [setupToken, setSetupToken] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [baseCurrency, setBaseCurrency] = useState('JOD');
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Amman';
  // #351: once a user exists, setup is closed; the page says so instead of asking for a token.
  const status = useQuery({
    queryKey: ['setup-status'],
    queryFn: () => api<{ complete: boolean }>('GET', '/auth/setup-status'),
  });
  const setup = useMutation({
    mutationFn: () =>
      api<User>('POST', '/auth/setup', {
        email,
        password,
        baseCurrency,
        timezone,
        setupToken,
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
    setup.mutate();
  };
  return (
    <main className="grid min-h-screen place-items-center bg-ink p-6">
      <div className="w-full max-w-sm">
        <div className="mb-6 flex flex-col items-center gap-3">
          <span className="grid size-12 place-items-center rounded-2xl bg-gradient-to-br from-brand to-brand-deep shadow-lg shadow-brand/30">
            <svg
              viewBox="0 0 24 24"
              className="size-6 text-fg"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              aria-hidden
            >
              <path d="M5 19V9M10 19V5M15 19v-7M20 19H4" />
            </svg>
          </span>
          <h1 className="text-2xl font-bold tracking-tight text-fg">{t('setupTitle')}</h1>
          <p className="text-center text-sm text-dim">
            {status.data?.complete ? t('setupDoneIntro') : t('setupIntro')}
          </p>
        </div>
        {status.data?.complete ? (
          <div className="glass-panel space-y-4 rounded-3xl p-6">
            <p className="text-sm text-sub">{t('setupDoneBody')}</p>
            <Link to="/login" className={`${buttonClass} block text-center`}>
              {t('haveAccount')}
            </Link>
          </div>
        ) : (
        <>
        <form onSubmit={submit} className="glass-panel space-y-4 rounded-3xl p-6">
          <Field
            label={t('displayName')}
            autoComplete="name"
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
          />
          <Field
            label={t('email')}
            type="email"
            autoComplete="username"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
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
          <Field
            label={t('setupToken')}
            type="password"
            autoComplete="off"
            required
            hint={t('setupTokenHint')}
            value={setupToken}
            onChange={(e) => setSetupToken(e.target.value)}
          />
          <label className="block text-sm font-medium text-sub">
            {t('baseCurrency')}
            <select
              value={baseCurrency}
              onChange={(e) => setBaseCurrency(e.target.value)}
              className={inputClass}
            >
              {CURRENCIES.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </label>
          <p className="font-mono text-xs text-faint">
            {t('timezone')}: {timezone}
          </p>
          {setup.error ? (
            <p role="alert" className="text-sm text-crit">
              {setup.error instanceof ApiError && setup.error.status === 409
                ? t('errorSetupDone')
                : setup.error instanceof ApiError && setup.error.status === 403
                  ? t('errorSetupToken')
                  : t('errorGeneric')}
            </p>
          ) : null}
          <button className={buttonClass} disabled={setup.isPending}>
            {t('createAccount')}
          </button>
        </form>
        <p className="mt-4 text-center text-sm">
          <Link
            to="/login"
            className="text-brand underline decoration-brand/40 underline-offset-4 transition hover:text-fg"
          >
            {t('haveAccount')}
          </Link>
        </p>
        </>
        )}
      </div>
    </main>
  );
}
