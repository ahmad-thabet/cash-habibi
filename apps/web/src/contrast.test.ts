import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// UI gate (#125): every text token against the surface tokens, in both themes, meets WCAG AA (4.5:1).
const css = readFileSync(join(__dirname, 'index.css'), 'utf8');

function tokens(block: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of block.matchAll(/--color-([a-z-]+):\s*(#[0-9a-fA-F]{6})/g)) out[m[1]!] = m[2]!;
  return out;
}

const dark = tokens(css.slice(0, css.indexOf("\n:root[data-theme='light'] {")));
const lightBlock = css.slice(css.indexOf("\n:root[data-theme='light'] {"));
const light = { ...dark, ...tokens(lightBlock.slice(0, lightBlock.indexOf('}'))) };

function lum(hex: string): number {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const [r, g, b] = c.map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)) as [
    number,
    number,
    number,
  ];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function ratio(a: string, b: string): number {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

const TEXT = ['fg', 'sub', 'dim', 'faint', 'brand', 'ok', 'warn', 'crit'];
const SURFACE = ['ink', 'panel'];

describe('colour tokens meet WCAG AA', () => {
  for (const [name, theme] of [
    ['dark', dark],
    ['light', light],
  ] as const) {
    it(`${name} theme text on surfaces`, () => {
      const bad: string[] = [];
      for (const t of TEXT)
        for (const s of SURFACE) {
          const r = ratio(theme[t]!, theme[s]!);
          if (r < 4.5) bad.push(`${t} on ${s}: ${r.toFixed(2)}`);
        }
      expect(bad).toEqual([]);
    });
  }

  for (const [name, theme] of [
    ['dark', dark],
    ['light', light],
  ] as const) {
    it(`${name} theme text on brand fills`, () => {
      const bad: string[] = [];
      for (const fill of ['brand', 'brand-deep']) {
        const r = ratio(theme['on-brand']!, theme[fill]!);
        if (r < 4.5) bad.push(`on-brand on ${fill}: ${r.toFixed(2)}`);
      }
      expect(bad).toEqual([]);
    });
  }
});
