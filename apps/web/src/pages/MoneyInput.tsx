import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { parseAmount } from '../money';
import { inputClass } from './Field';

/**
 * Amount field: monospace, left-to-right text even in right-to-left pages, currency code at the logical end,
 * checked on blur with a message tied to the field. The value is still read by the form on submit
 * (parseMajor), so nothing here rounds or changes what the user typed.
 */
export function MoneyInput({
  label,
  name,
  currency,
  digits,
  required,
}: {
  label: string;
  name: string;
  currency: string | undefined;
  digits: number;
  required?: boolean;
}) {
  const { t } = useTranslation();
  const id = useId();
  const [error, setError] = useState<string | null>(null);
  const check = (v: string) => {
    if (v.trim() === '') return setError(null);
    const r = parseAmount(v, digits);
    setError(r.ok || r.reason === 'empty' ? null : t(`amountErr_${r.reason}`, { digits }));
  };
  return (
    <div className="text-sm font-medium text-sub">
      <label htmlFor={id}>{label}</label>
      <div className="relative">
        <input
          id={id}
          name={name}
          inputMode="decimal"
          autoComplete="off"
          dir="ltr"
          required={required}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-err` : undefined}
          onBlur={(e) => check(e.currentTarget.value)}
          onChange={() => error && setError(null)}
          className={`${inputClass} pe-14 font-mono tabular-nums`}
        />
        {currency ? (
          <span
            aria-hidden
            className="pointer-events-none absolute inset-y-0 end-3 flex items-center pt-1 font-mono text-xs text-faint"
          >
            {currency}
          </span>
        ) : null}
      </div>
      {error ? (
        <p id={`${id}-err`} role="alert" className="mt-1 text-xs font-normal text-crit">
          {error}
        </p>
      ) : null}
    </div>
  );
}
