import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError, api, resetCsrf, type User } from '../api';
import { Field, buttonClass } from './Field';

const CURRENCIES = ['JOD', 'USD', 'ILS'];

export function SetupPage() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [baseCurrency, setBaseCurrency] = useState('JOD');
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Amman';
  const setup = useMutation({
    mutationFn: () =>
      api<User>('POST', '/auth/setup', {
        email,
        password,
        baseCurrency,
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
    setup.mutate();
  };
  return (
    <main className="mx-auto max-w-sm p-6">
      <h1 className="mb-2 text-2xl font-semibold">{t('setupTitle')}</h1>
      <p className="mb-4 text-sm text-slate-600 dark:text-slate-400">{t('setupIntro')}</p>
      <form onSubmit={submit} className="space-y-4">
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
        <label className="block text-sm font-medium">
          {t('baseCurrency')}
          <select
            value={baseCurrency}
            onChange={(e) => setBaseCurrency(e.target.value)}
            className="mt-1 block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-base dark:border-slate-700 dark:bg-slate-900"
          >
            {CURRENCIES.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </label>
        <p className="text-xs text-slate-500">
          {t('timezone')}: {timezone}
        </p>
        {setup.error ? (
          <p role="alert" className="text-sm text-red-600">
            {setup.error instanceof ApiError && setup.error.status === 409
              ? t('errorSetupDone')
              : t('errorGeneric')}
          </p>
        ) : null}
        <button className={buttonClass} disabled={setup.isPending}>
          {t('createAccount')}
        </button>
      </form>
      <p className="mt-4 text-sm">
        <Link to="/login" className="text-emerald-700 underline dark:text-emerald-400">
          {t('haveAccount')}
        </Link>
      </p>
    </main>
  );
}
