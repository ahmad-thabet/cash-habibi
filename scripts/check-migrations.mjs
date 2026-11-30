// Migration safety check. A migration numbered BASELINE or higher that drops a table or column, narrows a column
// type or adds NOT NULL must carry a marker comment: "-- destructive-ok: <reason, incl. the backup note>".
// Older migrations are already applied everywhere and are never edited, so they are grandfathered.
// Every migration after the baseline also needs a .down.sql unless it carries "-- no-down: <reason>".
import console from 'node:console';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const BASELINE = 26;
const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../apps/api/drizzle');
const RISKY =
  /\b(drop\s+(table|column)|alter\s+column\s+\S+\s+(set\s+data\s+)?type|set\s+not\s+null|truncate)\b/i;
const bad = [];

for (const f of readdirSync(dir).sort()) {
  const m = /^(\d{4})_.+\.sql$/.exec(f);
  if (!m || f.endsWith('.down.sql') || Number(m[1]) < BASELINE) continue;
  const sql = readFileSync(path.join(dir, f), 'utf8');
  if (RISKY.test(sql) && !/--\s*destructive-ok:\s*\S+/.test(sql))
    bad.push(
      `${f}: destructive or narrowing change without a "-- destructive-ok: <reason>" marker`,
    );
  if (
    !existsSync(path.join(dir, f.replace(/\.sql$/, '.down.sql'))) &&
    !/--\s*no-down:\s*\S+/.test(sql)
  )
    bad.push(`${f}: no .down.sql and no "-- no-down: <reason>" marker`);
}
if (bad.length) {
  console.error(bad.join('\n'));
  process.exit(1);
}
console.log('migration safety check passed');
