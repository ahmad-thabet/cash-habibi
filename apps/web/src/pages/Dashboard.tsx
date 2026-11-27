import { useQuery } from '@tanstack/react-query';
import { api, type User } from '../api';
import { formatMinor } from '../money';
import { useDigits, type Dashboard } from './data';

export function DashboardPage({ user }: { user: User }) {
  const d = useQuery({ queryKey: ['dashboard'], queryFn: () => api<Dashboard>('GET', '/dashboard') });
  const digits = useDigits();
  if (d.isPending) return <p>Loading…</p>;
  if (d.isError) return <p role="alert">Could not load the dashboard.</p>;
  const x = d.data;
  const fmt = (v: string | null, cur: string) => (v === null ? 'n/a' : `${formatMinor(v, digits(cur))} ${cur}`);
  return (
    <div className="space-y-6">
      <section>
        <h1 className="text-sm text-slate-500">Net worth ({user.baseCurrency}) as of {x.asOf}</h1>
        <p className="text-3xl font-semibold" data-testid="net-worth">{fmt(x.netWorth, x.baseCurrency)}</p>
        {x.missingRates.length > 0 && (
          <p role="alert" className="mt-1 text-sm text-amber-700">
            Missing exchange rate for {x.missingRates.join(', ')}. Add one with PUT /fx/rates to see the total.
          </p>
        )}
      </section>
      <section className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Income this month" value={fmt(x.month.income, x.baseCurrency)} />
        <Stat label="Spending this month" value={fmt(x.month.expense, x.baseCurrency)} />
        <Stat label="Upcoming / overdue" value={`${x.upcomingCount} / ${x.overdueCount}`} />
        <Stat label="Needs review" value={String(x.needsReviewCount)} badge={x.needsReviewCount > 0} />
      </section>
      <section>
        <h2 className="mb-2 font-medium">Balances by currency</h2>
        <ul className="divide-y divide-slate-200 dark:divide-slate-800">
          {x.balancesByCurrency.map((b) => (
            <li key={b.currency} className="flex justify-between py-2"><span>{b.currency}</span><span className="tabular-nums">{formatMinor(b.balance, digits(b.currency))}</span></li>
          ))}
        </ul>
      </section>
    </div>
  );
}

function Stat({ label, value, badge }: { label: string; value: string; badge?: boolean }) {
  return (
    <div className="rounded-md border border-slate-200 p-3 dark:border-slate-800">
      <div className="text-xs text-slate-500">{label}</div>
      <div className={`text-lg font-medium tabular-nums ${badge ? 'text-amber-700' : ''}`}>{value}</div>
    </div>
  );
}
