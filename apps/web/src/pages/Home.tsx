import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { api, resetCsrf, type User } from '../api';

export function HomePage({ user }: { user: User }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const logout = useMutation({
    mutationFn: () => api<void>('POST', '/auth/logout'),
    onSuccess: async () => {
      resetCsrf();
      qc.setQueryData(['me'], null);
      await navigate({ to: '/login' });
    },
  });
  return (
    <main className="mx-auto max-w-2xl p-6">
      <header className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">{t('appName')}</h1>
        <button
          onClick={() => logout.mutate()}
          className="rounded-md border border-slate-300 px-3 py-1 text-sm dark:border-slate-700"
        >
          {t('signOut')}
        </button>
      </header>
      <p className="mt-6">{t('welcome', { email: user.email })}</p>
      <p className="mt-2 text-sm text-slate-500">
        {user.baseCurrency} · {user.timezone}
      </p>
    </main>
  );
}
