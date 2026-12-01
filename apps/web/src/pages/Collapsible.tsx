import { createContext, useContext, useId, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

const KEY = 'ledger.collapsed';

function readAll(): Record<string, boolean> {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    return v && typeof v === 'object' ? (v as Record<string, boolean>) : {};
  } catch {
    return {};
  }
}
function writeAll(m: Record<string, boolean>) {
  try {
    localStorage.setItem(KEY, JSON.stringify(m));
  } catch {
    /* storage blocked: collapsing still works for this visit */
  }
}

/** Collapsed state per section id, kept in this browser only. Sections the user never touched keep their default. */
export function useCollapsed(id: string, defaultOpen = true): [boolean, (open: boolean) => void] {
  const [open, setOpen] = useState(() => {
    const saved = readAll()[id];
    return typeof saved === 'boolean' ? !saved : defaultOpen;
  });
  const set = (next: boolean) => {
    setOpen(next);
    const all = readAll();
    all[id] = !next;
    writeAll(all);
  };
  return [open, set];
}

/**
 * A section whose body can be folded away. The heading is a button (Enter and Space work natively) with
 * aria-expanded and aria-controls. Folding only hides: the body stays mounted, so unsaved input and loaded
 * data are kept, and hidden content cannot be tabbed into. `alert` shows a marker while folded.
 */
export function Collapsible({
  id,
  title,
  children,
  defaultOpen = true,
  alert = false,
  forceOpen,
}: {
  id: string;
  title: ReactNode;
  children: ReactNode;
  defaultOpen?: boolean;
  alert?: boolean;
  /** Bumps when the page-level expand/collapse all control is used. */
  forceOpen?: { open: boolean; n: number };
}) {
  const { t } = useTranslation();
  const body = useId();
  const [open, set] = useCollapsed(id, defaultOpen);
  const [seen, setSeen] = useState(forceOpen?.n ?? 0);
  if (forceOpen && forceOpen.n !== seen) {
    setSeen(forceOpen.n);
    if (forceOpen.open !== open) set(forceOpen.open);
  }
  return (
    <section className="glass-panel rounded-2xl p-5">
      <h2 className="text-lg font-semibold">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={body}
          onClick={() => set(!open)}
          className="flex w-full items-center justify-between gap-3 text-start focus-visible:outline-2 focus-visible:outline-brand"
        >
          <span>{title}</span>
          <span className="flex items-center gap-2 text-sm text-faint">
            {!open && alert ? (
              <span role="img" aria-label={t('collapsedAlert')} className="text-crit">
                !
              </span>
            ) : null}
            <span
              aria-hidden
              className={`inline-block transition-transform ${open ? 'rotate-90' : 'rtl:rotate-180'}`}
            >
              ›
            </span>
          </span>
        </button>
      </h2>
      <div id={body} hidden={!open} className="mt-3 space-y-3">
        {children}
      </div>
    </section>
  );
}

const Ctx = createContext<{ open: boolean; n: number } | undefined>(undefined);
export const useForceOpen = () => useContext(Ctx);

/** Expand all / collapse all for a page with several Collapsible sections (use `useForceOpen` inside them). */
export function ExpandAll({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const [cmd, setCmd] = useState({ open: true, n: 0 });
  return (
    <Ctx.Provider value={cmd}>
      <div className="flex gap-3 text-sm">
        <button
          type="button"
          className="underline"
          onClick={() => setCmd({ open: true, n: cmd.n + 1 })}
        >
          {t('expandAll')}
        </button>
        <button
          type="button"
          className="underline"
          onClick={() => setCmd({ open: false, n: cmd.n + 1 })}
        >
          {t('collapseAll')}
        </button>
      </div>
      {children}
    </Ctx.Provider>
  );
}
