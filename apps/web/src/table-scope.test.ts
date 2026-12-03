import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Accessibility guard (#393): every <th> inside a <thead> must declare scope="col" so screen
 * readers announce column headers correctly. Row headers live in <tbody> with scope="row".
 * Source-level check, in the spirit of scripts/no-float-money.mjs.
 */
function tsxFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...tsxFiles(p));
    else if (p.endsWith('.tsx') && !p.endsWith('.test.tsx')) out.push(p);
  }
  return out;
}

const roots = [join(__dirname, 'pages'), join(__dirname, 'charts')];

describe('table header scope (#393)', () => {
  it('every <th> in a <thead> has scope="col"', () => {
    const offenders: string[] = [];
    for (const root of roots) {
      for (const file of tsxFiles(root)) {
        const src = readFileSync(file, 'utf8');
        for (const thead of src.match(/<thead>[\s\S]*?<\/thead>/g) ?? []) {
          for (const th of thead.match(/<th(?=[ >])[^>]*?>/g) ?? []) {
            if (!th.includes('scope=')) offenders.push(`${file}: ${th.slice(0, 60)}`);
          }
        }
      }
    }
    expect(offenders).toEqual([]);
  });
});
