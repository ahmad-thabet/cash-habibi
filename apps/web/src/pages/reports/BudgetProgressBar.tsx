import { useTranslation } from 'react-i18next';

/**
 * Accessible budget progress bar (#346). The over-budget state is carried by the
 * warning icon and text, never by color alone.
 */
export function BudgetProgressBar({
  percent,
  over,
  label,
}: {
  percent: number | null;
  over: boolean;
  label: string;
}) {
  const { t } = useTranslation();
  if (percent === null) return <span className="text-faint">—</span>;
  const width = Math.min(100, Math.max(0, percent));
  return (
    <span className="inline-flex items-center gap-2">
      <span
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={width}
        className="inline-block h-2 w-20 overflow-hidden rounded-full bg-white/10"
      >
        <span
          className={`block h-full ${over ? 'bg-crit' : 'bg-brand'}`}
          style={{ width: `${width}%` }}
        />
      </span>
      <span className={over ? 'font-medium text-crit' : undefined}>
        {percent}%
        {over ? (
          <>
            {' '}
            <span aria-hidden="true">⚠</span> {t('overBudget')}
          </>
        ) : null}
      </span>
    </span>
  );
}
