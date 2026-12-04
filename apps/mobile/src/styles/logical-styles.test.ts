import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

// #433: RTL needs logical layout. Physical left/right properties and values are banned in
// mobile styles; use start/end (marginStart, paddingEnd, borderStartWidth, textAlign: 'auto',
// writingDirection, flex-start/end alignment).
const BANNED = [
  /\bmarginLeft\s*:/,
  /\bmarginRight\s*:/,
  /\bpaddingLeft\s*:/,
  /\bpaddingRight\s*:/,
  /\bborderLeft\w*\s*:/,
  /\bborderRight\w*\s*:/,
  /\bborderTopLeftRadius\s*:/,
  /\bborderTopRightRadius\s*:/,
  /\bborderBottomLeftRadius\s*:/,
  /\bborderBottomRightRadius\s*:/,
  /\bleft\s*:/,
  /\bright\s*:/,
  /textAlign:\s*['"](?:left|right)['"]/,
];

const root = join(__dirname, '..', '..');
const collect = (dir: string, out: string[] = []): string[] => {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name.startsWith('.')) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) collect(p, out);
    else if (/\.(ts|tsx)$/.test(name) && !name.endsWith('.test.ts') && !name.endsWith('.test.tsx'))
      out.push(p);
  }
  return out;
};

describe('logical styles', () => {
  it('no physical left/right layout properties in mobile sources', () => {
    const violations: string[] = [];
    for (const dir of ['app', 'src']) {
      for (const file of collect(join(root, dir))) {
        const lines = readFileSync(file, 'utf8').split('\n');
        lines.forEach((line, i) => {
          if (line.trimStart().startsWith('//')) return;
          for (const re of BANNED)
            if (re.test(line)) violations.push(`${file}:${i + 1}: ${line.trim()}`);
        });
      }
    }
    expect(violations).toEqual([]);
  });
});
