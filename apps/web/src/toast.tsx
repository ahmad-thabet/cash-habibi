import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

export type ToastKind = 'success' | 'error' | 'info';
interface Toast {
  id: number;
  kind: ToastKind;
  title: string;
  detail?: string;
}

const ToastCtx = createContext<(kind: ToastKind, title: string, detail?: string) => void>(
  () => undefined,
);

/** Show a toast in the fixed top-right stack. */
export const useToast = () => useContext(ToastCtx);

const BAR: Record<ToastKind, string> = {
  success: 'border-s-ok',
  error: 'border-s-crit',
  info: 'border-s-brand',
};
const DOT: Record<ToastKind, string> = {
  success: 'text-ok',
  error: 'text-crit',
  info: 'text-brand',
};

export function ToastProvider({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const [toasts, setToasts] = useState<Toast[]>([]);
  const dismiss = useCallback(
    (id: number) => setToasts((all) => all.filter((x) => x.id !== id)),
    [],
  );
  const push = useCallback(
    (kind: ToastKind, title: string, detail?: string) => {
      const id = Date.now() + Math.random();
      setToasts((all) => [...all.slice(-3), { id, kind, title, detail }]);
      setTimeout(() => dismiss(id), 6000);
    },
    [dismiss],
  );
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="pointer-events-none fixed end-6 top-6 z-50 flex w-80 max-w-[calc(100vw-3rem)] flex-col gap-2">
        {toasts.map((x) => (
          <div
            key={x.id}
            role={x.kind === 'error' ? 'alert' : 'status'}
            className={`toast-enter glass-panel pointer-events-auto rounded-2xl border-s-4 p-3 pe-2 shadow-xl shadow-black/40 ${BAR[x.kind]}`}
          >
            <div className="flex items-start gap-2">
              <span
                aria-hidden
                className={`mt-1.5 inline-block size-2 shrink-0 rounded-full bg-current ${DOT[x.kind]}`}
              />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-fg">{x.title}</p>
                {x.detail ? <p className="mt-0.5 text-[10px] text-faint">{x.detail}</p> : null}
              </div>
              <button
                onClick={() => dismiss(x.id)}
                aria-label={t('dismiss')}
                className="rounded p-1 text-faint transition hover:text-fg"
              >
                <svg
                  viewBox="0 0 16 16"
                  className="size-3.5"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                >
                  <path d="M4 4l8 8M12 4l-8 8" strokeLinecap="round" />
                </svg>
              </button>
            </div>
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}
