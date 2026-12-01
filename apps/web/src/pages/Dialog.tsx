import { useEffect, useRef, useId, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

/**
 * Modal dialog on the native <dialog> element: the browser traps focus, makes the page behind inert and
 * returns focus to the opener. Escape and a click on the backdrop both call onClose.
 */
export function Dialog({
  open,
  onClose,
  title,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (open && !el.open) {
      if (typeof el.showModal === 'function') el.showModal();
      else el.setAttribute('open', '');
    }
    if (!open && el.open) {
      if (typeof el.close === 'function') el.close();
      else el.removeAttribute('open');
    }
  }, [open]);
  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      className="glass-panel m-auto w-[min(92vw,28rem)] rounded-3xl p-6 text-fg backdrop:bg-black/60"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === ref.current) onClose();
      }}
    >
      {open && (
        <div className="space-y-4">
          <div className="flex items-start justify-between gap-3">
            <h2 id={titleId} className="font-semibold text-fg">
              {title}
            </h2>
            <button
              type="button"
              onClick={onClose}
              aria-label={t('close')}
              className="min-h-8 min-w-8 rounded-lg text-sub hover:text-fg"
            >
              ×
            </button>
          </div>
          {children}
        </div>
      )}
    </dialog>
  );
}
