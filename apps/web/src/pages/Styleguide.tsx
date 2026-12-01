import { useState } from 'react';
import { setLanguage } from '../i18n';
import { setTheme } from '../theme';
import { Dialog } from './Dialog';
import { ListSkeleton } from './State';
import { TabList } from './TabList';
import { Tooltip } from './Tooltip';

// Dev-only page (the route is not registered in production builds): tokens and base components in one place.
const SWATCHES = [
  'ink',
  'panel',
  'edge',
  'brand',
  'brand-deep',
  'ok',
  'warn',
  'crit',
  'fg',
  'sub',
  'dim',
  'faint',
];

export default function Styleguide() {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState('a');
  const button = 'min-h-12 rounded-xl px-5 font-semibold';
  return (
    <main className="mx-auto max-w-3xl space-y-8 p-6">
      <h1 className="text-2xl font-bold text-fg">Styleguide</h1>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className="rounded-lg border border-edge px-3 py-1 text-sub"
          onClick={() => void setLanguage('en')}
        >
          English
        </button>
        <button
          type="button"
          className="rounded-lg border border-edge px-3 py-1 text-sub"
          onClick={() => void setLanguage('ar')}
        >
          العربية
        </button>
        <button
          type="button"
          className="rounded-lg border border-edge px-3 py-1 text-sub"
          onClick={() => setTheme('dark')}
        >
          Dark
        </button>
        <button
          type="button"
          className="rounded-lg border border-edge px-3 py-1 text-sub"
          onClick={() => setTheme('light')}
        >
          Light
        </button>
      </div>
      <section aria-label="Colour tokens" className="space-y-2">
        <h2 className="font-semibold text-fg">Colour tokens</h2>
        <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4">
          {SWATCHES.map((n) => (
            <li key={n} className="text-xs text-sub">
              <span
                className="block h-10 rounded-lg ring-1 ring-edge"
                style={{ background: `var(--color-${n})` }}
              />
              {n}
            </li>
          ))}
        </ul>
      </section>
      <section aria-label="Buttons" className="space-y-2">
        <h2 className="font-semibold text-fg">Buttons and badges</h2>
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" className={`${button} bg-brand-deep text-on-brand`}>
            Primary
          </button>
          <button type="button" className={`${button} border border-edge text-fg`}>
            Secondary
          </button>
          <button type="button" className={`${button} text-sub`}>
            Ghost
          </button>
          <button type="button" className={`${button} bg-crit text-on-brand`}>
            Destructive
          </button>
          <button
            type="button"
            disabled
            aria-busy="true"
            className={`${button} bg-brand-deep text-on-brand opacity-60`}
          >
            Loading
          </button>
          <span className="badge-brand rounded-full px-2 py-0.5 text-xs">Badge</span>
        </div>
      </section>
      <section aria-label="Overlays" className="space-y-2">
        <h2 className="font-semibold text-fg">Dialog and tooltip</h2>
        <div className="flex items-center gap-4">
          <button
            type="button"
            className={`${button} border border-edge text-fg`}
            onClick={() => setOpen(true)}
          >
            Open dialog
          </button>
          <Tooltip text="A short hint">
            <button type="button" className="rounded-lg border border-edge px-3 py-1 text-sub">
              Hover or focus me
            </button>
          </Tooltip>
        </div>
        <Dialog open={open} onClose={() => setOpen(false)} title="Example dialog">
          <p className="text-sub">Escape, the close button or a click outside closes it.</p>
        </Dialog>
      </section>
      <section aria-label="Tabs and skeleton" className="space-y-2">
        <h2 className="font-semibold text-fg">Tabs and skeleton</h2>
        <TabList
          label="Demo tabs"
          active={tab}
          onChange={setTab}
          tabs={[
            { id: 'a', label: 'First' },
            { id: 'b', label: 'Second' },
          ]}
        >
          <p className="py-2 text-sub">Panel {tab}</p>
        </TabList>
        <ListSkeleton rows={2} />
      </section>
    </main>
  );
}
