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
    mutationFn: () =>
      api<User>('POST', '/auth/login', { email, password, ...(totp ? { totpCode: totp } : {}) }),
    onError: (e) => {
      if (e instanceof ApiError && e.message === 'Two-factor code required') setNeedCode(true);
    },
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
    <main className="grid min-h-screen place-items-center bg-ink p-6">
      <div className="w-full max-w-sm">
        <div className="mb-6 flex flex-col items-center gap-3">
          <span className="grid size-12 place-items-center rounded-2xl bg-gradient-to-br from-brand to-brand-deep shadow-lg shadow-brand/30">
            <svg
              viewBox="0 0 24 24"
              className="size-6 text-white"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              aria-hidden
            >
              <path d="M5 19V9M10 19V5M15 19v-7M20 19H4" />
            </svg>
          </span>
          <h1 className="text-2xl font-bold tracking-tight text-fg">{t('loginTitle')}</h1>
        </div>
        <form onSubmit={submit} className="glass-panel space-y-4 rounded-3xl p-6">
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
            <Field
              label={t('twoFactorCode')}
              autoComplete="one-time-code"
              required
              value={totp}
              onChange={(e) => setTotp(e.target.value)}
            />
          ) : null}
          {login.error &&
          !(
            login.error instanceof ApiError && login.error.message === 'Two-factor code required'
          ) ? (
            <p role="alert" className="text-sm text-crit">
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
        <p className="mt-4 text-center text-sm">
          <Link
            to="/setup"
            className="text-brand underline decoration-brand/40 underline-offset-4 transition hover:text-fg"
          >
            {t('firstTime')}
          </Link>
        </p>
      </div>
    </main>
  );
}
