import { Link, useNavigate } from '@tanstack/react-router';
import { useId, useRef, type KeyboardEvent, type ReactNode } from 'react';

export interface RouteTabItem {
  id: string;
  to: string;
  label: ReactNode;
}

/**
 * Route-based tabs (#340): the ARIA tabs pattern over real links, so the back button, reload and
 * deep links work. One tab stop, arrow keys move between tabs (mirrored in right-to-left pages),
 * Home and End jump to the ends. The bar scrolls sideways on narrow screens instead of wrapping.
 * Mirrors the keyboard behaviour of TabList, which is state-based and used elsewhere.
 */
export function RouteTabs({
  tabs,
  activeTo,
  label,
  children,
}: {
  tabs: RouteTabItem[];
  activeTo: string;
  label: string;
  children: ReactNode;
}) {
  const base = useId();
  const navigate = useNavigate();
  const refs = useRef<Record<string, HTMLAnchorElement | null>>({});
  const active = tabs.find((x) => x.to === activeTo) ?? tabs[0]!;
  const go = (i: number) => {
    const next = tabs[(i + tabs.length) % tabs.length]!;
    void navigate({ to: next.to, search: (prev: Record<string, unknown>) => prev });
    refs.current[next.id]?.focus();
  };
  const onKey = (e: KeyboardEvent) => {
    const idx = tabs.findIndex((x) => x.id === active.id);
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
      <div
        role="tablist"
        aria-label={label}
        className="flex max-w-full gap-1 overflow-x-auto"
        onKeyDown={onKey}
      >
        {tabs.map((x) => (
          <Link
            key={x.id}
            ref={(el) => {
              refs.current[x.id] = el;
            }}
            to={x.to}
            search={(prev: Record<string, unknown>) => prev}
            role="tab"
            id={`${base}-tab-${x.id}`}
            aria-selected={active.id === x.id}
            aria-controls={`${base}-panel`}
            tabIndex={active.id === x.id ? 0 : -1}
            className={`shrink-0 whitespace-nowrap rounded-lg px-3 py-1.5 text-sm transition focus-visible:outline-2 focus-visible:outline-brand ${
              active.id === x.id ? 'bg-white/10 font-medium text-fg' : 'text-faint hover:text-fg'
            }`}
          >
            {x.label}
          </Link>
        ))}
      </div>
      <div role="tabpanel" id={`${base}-panel`} aria-labelledby={`${base}-tab-${active.id}`}>
        {children}
      </div>
    </>
  );
}
