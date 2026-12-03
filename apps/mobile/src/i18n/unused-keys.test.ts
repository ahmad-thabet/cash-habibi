import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { resources } from './resources';

// #433: every catalog key must be used somewhere in app/ or src/ as t('key') / i18n.t('key').
const flatten = (o: object, prefix = ''): string[] =>
  Object.entries(o).flatMap(([k, v]) =>
    typeof v === 'object' && v !== null ? flatten(v, `${prefix}${k}.`) : [`${prefix}${k}`],
  );

const root = join(__dirname, '..', '..');
const collect = (dir: string, out: string[] = []): string[] => {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name.startsWith('.')) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) collect(p, out);
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(p);
  }
  return out;
};

describe('unused translation keys', () => {
  it('every key is referenced', () => {
    const sources = [...collect(join(root, 'app')), ...collect(join(root, 'src'))].map((f) =>
      readFileSync(f, 'utf8'),
    );
    // Plural-family members resolve through the base key at runtime.
    const base = (k: string) => k.replace(/_(zero|one|two|few|many|other)$/, '');
    const unused = flatten(resources.en.translation).filter(
      (key) =>
        !sources.some(
          (src) => src.includes(`'${key}'`) || src.includes(`"${key}"`) || src.includes(`'${base(key)}'`),
        ),
    );
    expect(unused).toEqual([]);
  });
});
