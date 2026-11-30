import { useId, useState, type ReactNode } from 'react';

/** Short hint for an icon or control. Shows on hover and keyboard focus, hides on Escape, and is linked with aria-describedby. */
export function Tooltip({ text, children }: { text: string; children: ReactNode }) {
  const id = useId();
  const [shown, setShown] = useState(false);
  return (
    <span
      className="relative inline-flex"
      onMouseEnter={() => setShown(true)}
      onMouseLeave={() => setShown(false)}
      onFocus={() => setShown(true)}
      onBlur={() => setShown(false)}
      onKeyDown={(e) => {
        if (e.key === 'Escape') setShown(false);
      }}
    >
      <span aria-describedby={id} className="inline-flex">
        {children}
      </span>
      <span
        role="tooltip"
        id={id}
        hidden={!shown}
        className="pointer-events-none absolute start-1/2 top-full z-20 mt-1 w-max max-w-56 -translate-x-1/2 rounded-lg bg-panel px-2 py-1 text-xs text-fg shadow-lg ring-1 ring-edge rtl:translate-x-1/2"
      >
        {text}
      </span>
    </span>
  );
}
