import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError, api, resetCsrf, type User } from '../api';
import { Field, buttonClass } from './Field';

export function LoginPage() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [totp, setTotp] = useState('');
  const [needCode, setNeedCode] = useState(false);
  const login = useMutation({
    mutationFn: () => api<User>('POST', '/auth/login', { email, password, ...(totp ? { totpCode: totp } : {}) }),
    onError: (e) => { if (e instanceof ApiError && e.message === 'Two-factor code required') setNeedCode(true); },
    onSuccess: async (user) => {
      resetCsrf();
      qc.setQueryData(['me'], user);
      await navigate({ to: '/' });
    },
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    login.mutate();
  };
  return (
    <main className="mx-auto max-w-sm p-6">
      <h1 className="mb-4 text-2xl font-semibold">{t('loginTitle')}</h1>
      <form onSubmit={submit} className="space-y-4">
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
          autoComplete="current-password"
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        {needCode ? (
          <Field label={t('twoFactorCode')} autoComplete="one-time-code" required value={totp} onChange={(e) => setTotp(e.target.value)} />
        ) : null}
        {login.error && !(login.error instanceof ApiError && login.error.message === 'Two-factor code required') ? (
          <p role="alert" className="text-sm text-red-600">
            {login.error instanceof ApiError && login.error.message === 'Invalid two-factor code'
              ? t('errorTotp')
              : login.error instanceof ApiError && login.error.status === 401
              ? t('errorLogin')
              : t('errorGeneric')}
          </p>
        ) : null}
        <button className={buttonClass} disabled={login.isPending}>
          {t('signIn')}
        </button>
      </form>
      <p className="mt-4 text-sm">
        <Link to="/setup" className="text-emerald-700 underline dark:text-emerald-400">
          {t('firstTime')}
        </Link>
      </p>
    </main>
  );
}
