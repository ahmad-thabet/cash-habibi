import { formatMinor } from '../money';

/** A money amount that never relies on colour alone: an explicit sign and a small arrow as well. Expenses are negative. */
export function AmountCell({
  minor,
  digits,
  currency,
}: {
  minor: string;
  digits: number;
  currency: string;
}) {
  const neg = minor.startsWith('-');
  const zero = /^-?0+$/.test(minor);
  const text = formatMinor(minor, digits);
  return (
    <span
      className={`inline-flex items-center gap-1 font-mono tabular-nums ${neg ? 'text-fg' : 'text-ok'}`}
    >
      {!zero && (
        <svg
          width="10"
          height="10"
          viewBox="0 0 10 10"
          aria-hidden="true"
          className={neg ? '' : 'rotate-180'}
        >
          <path d="M5 8 1 3h8z" fill="currentColor" />
        </svg>
      )}
      <span dir="ltr">
        {!neg && !zero ? '+' : ''}
        {text} {currency}
      </span>
    </span>
  );
}
