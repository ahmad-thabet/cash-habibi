// Industrial Dark palette ported from the web app (apps/web/src/index.css). Dark only in v1.
export const colors = {
  ink: '#09090b',
  panel: '#18181b',
  edge: '#3f3f46',
  brand: '#22d3ee',
  brandDeep: '#06b6d4',
  ok: '#10b981',
  warn: '#f97316',
  crit: '#ef4444',
  fg: '#f4f4f5',
  sub: '#d4d4d8',
  dim: '#a1a1aa',
  faint: '#8a8a94',
  onBrand: '#09090b',
} as const;

export const spacing = (n: number): number => n * 4;

export const radii = {
  card: 16,
  panel: 24,
  input: 10,
  pill: 999,
} as const;

export const fontSizes = {
  title: 28,
  heading: 20,
  body: 16,
  small: 15,
  caption: 13,
} as const;

/** Minimum touch target (WCAG 2.5.5 / Apple HIG 44pt). */
export const TOUCH_TARGET = 44;
