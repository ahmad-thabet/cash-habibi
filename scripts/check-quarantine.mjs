// Quarantine policy check. A flaky test may be tagged in its title: "@quarantine owner=<name> expires=YYYY-MM-DD".
// Quarantined tests run in a non-blocking job. This check fails when a tag has no owner or no valid expiry, or
// the expiry date has passed, so a quarantine can never become permanent by neglect.
import console from 'node:console';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const today = new Date().toISOString().slice(0, 10);
const bad = [];

function walk(d) {
  for (const n of readdirSync(d)) {
    if (['node_modules', 'dist', '.git', 'test-results', 'ci-results'].includes(n)) continue;
    const p = path.join(d, n);
    if (statSync(p).isDirectory()) walk(p);
    else if (/\.(test|spec)\.tsx?$/.test(n)) scan(p);
  }
}
function scan(file) {
  readFileSync(file, 'utf8')
    .split('\n')
    .forEach((line, i) => {
      if (!/['"`][^'"`]*@quarantine/.test(line)) return;
      const owner = /owner=(\S+)/.exec(line)?.[1];
      const exp = /expires=(\d{4}-\d{2}-\d{2})/.exec(line)?.[1];
      const where = `${path.relative(root, file)}:${i + 1}`;
      if (!owner) bad.push(`${where}: quarantine needs owner=<name>`);
      if (!exp) bad.push(`${where}: quarantine needs expires=YYYY-MM-DD`);
      else if (exp < today)
        bad.push(`${where}: quarantine expired on ${exp}; fix the test or renew with a reason`);
    });
}
walk(root);
if (bad.length) {
  console.error(bad.join('\n'));
  process.exit(1);
}
console.log('quarantine ok');
