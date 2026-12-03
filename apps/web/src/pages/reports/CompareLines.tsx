import { valueDelta } from '@cash-habibi/core';
import { useTranslation } from 'react-i18next';
import { bidi } from '../../charts/summary';
import { formatMinor } from '../../money';
import { useDigits } from '../data';

export interface CompareItem {
  label: string;
  current: string;
  previous: string;
}

/**
 * Previous-period comparison (#348): one line per figure with the change as signed text, so the
 * direction never depends on color. One currency per call; callers pass nothing when the two
 * responses disagree on currency, so amounts are never combined across currencies.
 */
export function CompareLines({
  items,
  currency,
  prev,
}: {
  items: CompareItem[];
  currency: string;
  prev: { from: string; to: string };
}) {
  const { t } = useTranslation();
  const digits = useDigits();
  const amount = (v: string) => `${formatMinor(v, digits(currency))} ${currency}`;
  const f = (v: string) => bidi(amount(v));
  const signed = (v: string) => bidi(`${BigInt(v) > 0n ? '+' : ''}${amount(v)}`);
  return (
    <div className="mb-2 text-sm text-sub" aria-label={t('compareHeading', prev)}>
      <p className="text-xs text-faint">{t('compareHeading', prev)}</p>
      <ul>
        {items.map((i) => {
          const d = valueDelta(i.current, i.previous);
          const vars = {
            label: i.label,
            current: f(i.current),
            previous: f(i.previous),
            change: signed(d.change),
            pct: d.pct === null ? '' : bidi(`${BigInt(d.change) > 0n ? '+' : ''}${d.pct}%`),
          };
          return <li key={i.label}>{t(d.pct === null ? 'compareRowNoPct' : 'compareRow', vars)}</li>;
        })}
      </ul>
    </div>
  );
}
