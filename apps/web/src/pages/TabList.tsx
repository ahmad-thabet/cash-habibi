import { useId, useRef, type KeyboardEvent, type ReactNode } from 'react';

export interface TabItem {
  id: string;
  label: ReactNode;
}

/**
 * Accessible tabs (ARIA tabs pattern): one tab stop, arrow keys move between tabs (mirrored in right-to-left
 * pages), Home and End jump to the ends, and the active tab owns a labelled panel. Controlled by the caller.
 */
export function TabList({
  tabs,
  active,
  onChange,
  label,
  children,
}: {
  tabs: TabItem[];
  active: string;
  onChange: (id: string) => void;
  label: string;
  children: ReactNode;
}) {
  const base = useId();
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});
  const idx = Math.max(
    0,
    tabs.findIndex((x) => x.id === active),
  );
  const go = (i: number) => {
    const next = tabs[(i + tabs.length) % tabs.length]!;
    onChange(next.id);
    refs.current[next.id]?.focus();
  };
  const onKey = (e: KeyboardEvent) => {
    const rtl = getComputedStyle(e.currentTarget).direction === 'rtl';
    const fwd = rtl ? 'ArrowLeft' : 'ArrowRight';
    const back = rtl ? 'ArrowRight' : 'ArrowLeft';
    if (e.key === fwd) go(idx + 1);
    else if (e.key === back) go(idx - 1);
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(tabs.length - 1);
    else return;
    e.preventDefault();
  };
  return (
    <>
      <div role="tablist" aria-label={label} className="flex max-w-full gap-1 overflow-x-auto" onKeyDown={onKey}>
        {tabs.map((x) => (
          <button
            key={x.id}
            ref={(el) => {
              refs.current[x.id] = el;
            }}
            type="button"
            role="tab"
            id={`${base}-tab-${x.id}`}
            aria-selected={active === x.id}
            aria-controls={`${base}-panel`}
            tabIndex={active === x.id ? 0 : -1}
            onClick={() => onChange(x.id)}
            className={`shrink-0 whitespace-nowrap rounded-lg px-3 py-1.5 text-sm transition focus-visible:outline-2 focus-visible:outline-brand ${
              active === x.id ? 'bg-white/10 font-medium text-fg' : 'text-faint hover:text-fg'
            }`}
          >
            {x.label}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`${base}-panel`} aria-labelledby={`${base}-tab-${active}`}>
        {children}
      </div>
    </>
  );
}
