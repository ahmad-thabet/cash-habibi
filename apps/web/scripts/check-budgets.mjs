/* global console, process */
// Per-route JavaScript budgets: fails when a gzip size in dist/ goes over scripts/budgets.json.
// Run after `pnpm build`: `pnpm --filter @cash-habibi/web budgets`. Prints the current sizes so the baseline is easy to refresh.
import { readFileSync, readdirSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const assets = join(here, '..', 'dist', 'assets');
const budgets = JSON.parse(readFileSync(join(here, 'budgets.json'), 'utf8'));
const files = readdirSync(assets);
const gz = (name) => gzipSync(readFileSync(join(assets, name)), { level: 9 }).length;
const find = (re) => {
  const hit = files.find((f) => re.test(f));
  if (!hit) throw new Error(`no built file matches ${re}; run the build first`);
  return hit;
};

const checks = [
  ['shellJs', find(/^index-.*\.js$/)],
  ['landingChunk', find(/^Landing-.*\.js$/)],
  ['css', find(/^index-.*\.css$/)],
];
let failed = false;
for (const [key, file] of checks) {
  const size = gz(file);
  const limit = budgets[key];
  const ok = size <= limit;
  if (!ok) failed = true;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${key}: ${size} gzip bytes (budget ${limit}) ${file}`);
}
process.exit(failed ? 1 : 0);
