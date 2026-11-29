import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// UI gate (#125): use logical utilities (ms-/me-/ps-/pe-/start-/end-/text-start/text-end) so the
// layout mirrors in Arabic. Physical ones are flagged. Add `// physical-ok` on a line to allow it.
const PHYSICAL = /(^|[\s"'`:])-?(ml|mr|pl|pr|left|right|rounded-l|rounded-r|border-l|border-r|text-left|text-right)-[0-9a-z[]/;

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) return files(p);
    return p.endsWith('.tsx') ? [p] : [];
  });
}

describe('logical CSS', () => {
  it('has no physical left/right utilities in components', () => {
    const bad: string[] = [];
    for (const f of files(join(__dirname))) {
      readFileSync(f, 'utf8')
        .split('\n')
        .forEach((line, i) => {
          const t = line.trim();
          if (t.startsWith('*') || t.startsWith('//') || t.startsWith('/*')) return;
          if (line.includes('physical-ok')) return;
          if (PHYSICAL.test(line)) bad.push(`${f}:${i + 1}`);
        });
    }
    expect(bad).toEqual([]);
  });
});
