import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link, Outlet, useNavigate } from '@tanstack/react-router';
import { api, resetCsrf } from '../api';

export function Shell({ email }: { email: string }) {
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
  const link = 'rounded-md px-3 py-1 text-sm hover:bg-slate-100 dark:hover:bg-slate-800';
  return (
    <div className="mx-auto max-w-4xl p-4">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3 dark:border-slate-800">
        <nav className="flex gap-1">
          <Link to="/" className={link} activeProps={{ className: 'font-semibold' }} activeOptions={{ exact: true }}>Dashboard</Link>
          <Link to="/accounts" className={link} activeProps={{ className: 'font-semibold' }}>Accounts</Link>
          <Link to="/transactions" className={link} activeProps={{ className: 'font-semibold' }}>Transactions</Link>
          <Link to="/scheduled" className={link} activeProps={{ className: 'font-semibold' }}>Scheduled</Link>
          <Link to="/investments" className={link} activeProps={{ className: 'font-semibold' }}>Investments</Link>
          <Link to="/reports" className={link} activeProps={{ className: 'font-semibold' }}>Reports</Link>
          <Link to="/settings" className={link} activeProps={{ className: 'font-semibold' }}>Settings</Link>
          <Link to="/import" className={link} activeProps={{ className: 'font-semibold' }}>Import</Link>
        </nav>
        <div className="flex items-center gap-3 text-sm text-slate-500">
          <span>{email}</span>
          <button onClick={() => logout.mutate()} className="rounded-md border border-slate-300 px-3 py-1 dark:border-slate-700">Sign out</button>
        </div>
      </header>
      <main className="py-4"><Outlet /></main>
    </div>
  );
}
