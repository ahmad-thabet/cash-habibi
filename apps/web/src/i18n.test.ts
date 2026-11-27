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
