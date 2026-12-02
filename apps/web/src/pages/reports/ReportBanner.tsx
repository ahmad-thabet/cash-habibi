import { useTranslation } from 'react-i18next';

/**
 * The one reports warning banner (#341): missing exchange rates and unpriced positions, with the
 * same wording the per-section warnings had. Renders nothing when there is nothing to say.
 */
export function ReportBanner({
  missingRates = [],
  unpricedPositions = 0,
}: {
  missingRates?: string[];
  unpricedPositions?: number;
}) {
  const { t } = useTranslation();
  const rates = [...new Set(missingRates)];
  if (rates.length === 0 && unpricedPositions <= 0) return null;
  return (
    <div role="status" className="mb-1 space-y-1 text-sm text-warn">
      {rates.length > 0 && <p>{t('missingRatesWarn', { list: rates.join(', ') })}</p>}
      {unpricedPositions > 0 && <p>{t('allocUnpriced', { count: unpricedPositions })}</p>}
    </div>
  );
}
