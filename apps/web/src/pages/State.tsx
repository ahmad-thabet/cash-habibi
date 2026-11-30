import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

/** Loading placeholder: a few grey rows, announced once as "Loading". Fixed row height, so nothing jumps when data arrives. */
export function ListSkeleton({ rows = 4 }: { rows?: number }) {
  const { t } = useTranslation();
  return (
    <div role="status" aria-busy="true" aria-label={t('loading')} className="space-y-2">
      {Array.from({ length: rows }, (_, i) => (
        <div
          key={i}
          className="h-14 animate-pulse rounded-xl bg-edge/20 motion-reduce:animate-none"
          aria-hidden="true"
        />
      ))}
    </div>
  );
}

/** Empty list: an icon, one sentence and, when there is something to do, one primary action. */
export function EmptyState({
  message,
  actionLabel,
  onAction,
}: {
  message: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  return (
    <div className="flex flex-col items-center gap-3 p-8 text-center text-faint">
      <svg
        width="32"
        height="32"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        aria-hidden="true"
      >
        <path d="M3 7h18M3 12h18M3 17h10" strokeLinecap="round" />
      </svg>
      <p>{message}</p>
      {actionLabel && onAction && (
        <button
          onClick={onAction}
          className="rounded-lg bg-brand px-3 py-2 text-sm font-medium text-ink transition hover:opacity-90"
        >
          {actionLabel}
        </button>
      )}
    </div>
  );
}

/** Load error: what failed, a retry button, and the technical detail behind a disclosure. */
export function ErrorState({
  error,
  onRetry,
}: {
  error: unknown;
  onRetry: () => void;
}): ReactNode {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const detail = error instanceof Error ? error.message : String(error ?? '');
  return (
    <div role="alert" className="space-y-2 rounded-xl border border-crit/40 bg-crit/5 p-4">
      <p className="font-medium text-fg">{t('loadFailed')}</p>
      <div className="flex flex-wrap items-center gap-3">
        <button
          onClick={onRetry}
          className="rounded-lg border border-edge/60 px-3 py-1.5 text-sm text-sub transition hover:border-edge hover:text-fg"
        >
          {t('retry')}
        </button>
        {detail && (
          <button
            onClick={() => setOpen(!open)}
            aria-expanded={open}
            className="text-xs text-faint underline underline-offset-2 hover:text-fg"
          >
            {open ? t('hideDetails') : t('showDetails')}
          </button>
        )}
      </div>
      {open && <p className="font-mono text-xs text-faint">{detail}</p>}
    </div>
  );
}
