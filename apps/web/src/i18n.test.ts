import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { resources } from './i18n';

describe('translations', () => {
  it('Arabic has every English key', () => {
    const en = Object.keys(resources.en.translation).sort();
    const ar = Object.keys(resources.ar.translation).sort();
    expect(ar).toEqual(en);
  });
  it('placeholders match between languages', () => {
    for (const [k, v] of Object.entries(resources.en.translation)) {
      const ph = (s: string) => (s.match(/\{\{\w+\}\}/g) ?? []).sort().join();
      expect(ph((resources.ar.translation as Record<string, string>)[k]!), k).toBe(ph(v));
    }
  });
});

describe('screens use only known keys', () => {
  it('every literal t("key") in the pages exists in both languages', () => {
    const dir = join(__dirname, 'pages');
    const missing: string[] = [];
    for (const f of readdirSync(dir).filter((n) => n.endsWith('.tsx'))) {
      const src = readFileSync(join(dir, f), 'utf8');
      for (const m of src.matchAll(/\bt\('(\w+)'/g)) {
        const k = m[1]!;
        if (!(k in resources.en.translation) || !(k in resources.ar.translation))
          missing.push(`${f}: ${k}`);
      }
    }
    expect(missing).toEqual([]);
  });
});
