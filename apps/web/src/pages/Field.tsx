import type { InputHTMLAttributes } from 'react';

/** Shared Industrial Dark form primitives. */
export const inputClass =
  'mt-1 block w-full rounded-lg border border-edge/40 bg-panel px-3 py-2 text-base text-fg placeholder:text-faint outline-none transition focus:border-brand/60 focus:ring-2 focus:ring-brand/20';

export const buttonClass =
  'w-full rounded-xl bg-brand-deep px-4 py-2 font-semibold text-white transition hover:bg-brand disabled:opacity-50';

export const ghostButtonClass =
  'rounded-lg border border-edge/60 px-3 py-1.5 text-sm text-sub transition hover:border-edge hover:text-fg';

/** Denser input used by table-style pages (Reports, Settings, Investments, ReportBuilder). */
export const denseInputClass =
  'mt-1 block w-full rounded-lg border border-edge/60 bg-panel px-2 py-1.5 text-fg outline-none transition focus:border-brand/60 focus:ring-2 focus:ring-brand/20';

/** Smaller primary button used next to dense inputs. */
export const smallButtonClass =
  'rounded-lg bg-brand-deep px-3 py-1.5 text-sm font-semibold text-white transition hover:bg-brand disabled:opacity-50';

export const panelClass = 'glass-panel rounded-2xl p-4 sm:p-5';

export function Field({
  label,
  hint,
  ...props
}: { label: string; hint?: string } & InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className="block text-sm font-medium text-sub">
      {label}
      <input {...props} className={inputClass} />
      {hint ? <span className="mt-1 block text-xs font-normal text-faint">{hint}</span> : null}
    </label>
  );
}
