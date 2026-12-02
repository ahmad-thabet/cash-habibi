import { useTranslation } from 'react-i18next';
import { BarChart, GroupedBarChart, LineChart } from '../charts/VerticalChart';
import { HorizontalBarChart } from '../charts/HorizontalBarChart';

/**
 * Dev-only demo of the accessible SVG chart kit (#342), with generated fake data in both
 * currencies the docs mention. Never wired to real endpoints; the route is registered only in
 * dev builds (import.meta.env.DEV in main.tsx), like the styleguide.
 */

// Deterministic fake series so screenshots and tests are stable.
const weeks = Array.from({ length: 14 }, (_, i) => `W${i + 1}`);
const fakeLine = weeks.map((label, i) => ({
  label,
  value: i === 7 ? null : 4200 + Math.round(900 * Math.sin(i / 2)) + i * 120,
}));
const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun'];
const fakeIncome = [3100, 3200, 3150, 3300, 3250, 3400];
const fakeExpense = [2100, 2450, 1900, 2300, 2600, 2200];
const fakeSpending = months
  .slice(0, 6)
  .concat(['Jul', 'Aug'])
  .map((label, i) => ({ label, value: 1800 + ((i * 613) % 700) }));
const fakePayees = [
  { label: 'Corner Grocery Market', value: 640 },
  { label: 'City Power & Light', value: 210 },
  { label: 'Green Line Transit', value: 96 },
  { label: 'Book Nook', value: 74 },
  { label: 'Neighborhood Pharmacy', value: 58 },
  { label: 'Other', value: 132 },
];
const fakeUsd = [
  { label: 'Q1', value: 1250 },
  { label: 'Q2', value: 1430 },
  { label: 'Q3', value: 1310 },
  { label: 'Q4', value: 1590 },
];
const fakeJod = [
  { label: 'Q1', value: 886 },
  { label: 'Q2', value: 1014 },
  { label: 'Q3', value: 928 },
  { label: 'Q4', value: 1127 },
];

export default function DevCharts() {
  const { t, i18n } = useTranslation();
  const money = (cur: string) => (v: number) =>
    new Intl.NumberFormat(i18n.language, { style: 'currency', currency: cur }).format(v);
  const usd = money('USD');
  const jod = money('JOD');
  return (
    <main className="mx-auto max-w-3xl p-4">
      <h1 className="mb-1 text-lg font-bold text-fg">{t('chartDemoTitle')}</h1>
      <p className="mb-2 text-sm text-dim">{t('chartDemoIntro')}</p>
      <LineChart title={t('chartDemoLine')} points={fakeLine} formatValue={usd} />
      <GroupedBarChart
        title={t('chartDemoGrouped')}
        labels={months}
        series={[
          { name: t('income'), values: fakeIncome },
          { name: t('expense'), values: fakeExpense },
        ]}
        formatValue={usd}
      />
      <BarChart title={t('chartDemoBar')} points={fakeSpending} formatValue={usd} />
      <HorizontalBarChart title={t('chartDemoHBar')} points={fakePayees} formatValue={usd} />
      <h2 className="mt-6 mb-1 font-semibold text-fg">{t('chartDemoCurrency')}</h2>
      <BarChart title={t('chartDemoUsd')} points={fakeUsd} formatValue={usd} />
      <BarChart title={t('chartDemoJod')} points={fakeJod} formatValue={jod} />
    </main>
  );
}
