// Turns JUnit XML and coverage summaries from ci-results/ into a readable markdown summary (failed tests first).
//   node scripts/ci-summary.mjs [dir]   prints markdown; CI appends it to $GITHUB_STEP_SUMMARY.
// A test that failed and then passed on retry shows as flaky (JUnit lists both attempts under one name).
import console from 'node:console';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const dir = path.resolve(process.argv[2] ?? 'ci-results');
if (!existsSync(dir)) {
  console.log('No results found.');
  process.exit(0);
}
const decode = (s) =>
  s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
const attr = (tag, name) => {
  const m = new RegExp(`\\b${name}="([^"]*)"`).exec(tag);
  return m ? decode(m[1]) : '';
};

export function parseJunit(xml) {
  const cases = [];
  for (const m of xml.matchAll(/<testcase\b([^>]*?)(\/>|>([\s\S]*?)<\/testcase>)/g)) {
    const body = m[3] ?? '';
    const failed = /<(failure|error)\b/.test(body);
    const skipped = /<skipped\b/.test(body);
    const msg = /<(?:failure|error)\b([^>]*)>/.exec(body);
    cases.push({
      name: `${attr(m[1], 'classname')} ${attr(m[1], 'name')}`.trim(),
      time: Number(attr(m[1], 'time')) || 0,
      status: failed ? 'failed' : skipped ? 'skipped' : 'passed',
      message: msg ? attr(msg[1], 'message') : '',
    });
  }
  // The same test name seen both failed and passed is flaky (it passed on retry).
  const by = new Map();
  for (const c of cases) by.set(c.name, [...(by.get(c.name) ?? []), c]);
  const out = [];
  for (const [, list] of by) {
    const failedOnce = list.some((c) => c.status === 'failed');
    const passedOnce = list.some((c) => c.status === 'passed');
    const last = list[list.length - 1];
    out.push(failedOnce && passedOnce ? { ...last, status: 'flaky' } : last);
  }
  return out;
}

const lines = ['## Test results', ''];
const files = readdirSync(dir).filter((f) => f.startsWith('junit-') && f.endsWith('.xml'));
for (const f of files) {
  const tests = parseJunit(readFileSync(path.join(dir, f), 'utf8'));
  const n = (s) => tests.filter((t) => t.status === s).length;
  const secs = tests.reduce((a, t) => a + t.time, 0).toFixed(0);
  lines.push(
    `### ${f.replace(/^junit-|\.xml$/g, '')}: ${n('passed')} passed, ${n('failed')} failed, ${n('flaky')} flaky, ${n('skipped')} skipped (${secs}s)`,
    '',
  );
  for (const t of tests.filter((x) => x.status === 'failed'))
    lines.push(`- FAILED ${t.name}${t.message ? `: ${t.message.slice(0, 200)}` : ''}`);
  for (const t of tests.filter((x) => x.status === 'flaky')) lines.push(`- FLAKY ${t.name}`);
  const slow = [...tests].sort((a, b) => b.time - a.time).slice(0, 3);
  lines.push(
    '',
    `Slowest: ${slow.map((t) => `${t.name} (${t.time.toFixed(1)}s)`).join('; ') || 'none'}`,
    '',
  );
}
for (const d of readdirSync(dir).filter((x) => x.startsWith('coverage-'))) {
  const p = path.join(dir, d, 'coverage-summary.json');
  if (!existsSync(p)) continue;
  const t = JSON.parse(readFileSync(p, 'utf8')).total;
  lines.push(
    `Coverage ${d.replace('coverage-', '')}: lines ${t.lines.pct}%, branches ${t.branches.pct}%, functions ${t.functions.pct}% (report only)`,
  );
}
const mut = path.join(dir, 'mutation-core.json');
if (existsSync(mut)) {
  const counts = {};
  for (const f of Object.values(JSON.parse(readFileSync(mut, 'utf8')).files ?? {}))
    for (const m of f.mutants ?? []) counts[m.status] = (counts[m.status] ?? 0) + 1;
  const killed = (counts.Killed ?? 0) + (counts.Timeout ?? 0);
  const total = killed + (counts.Survived ?? 0) + (counts.NoCoverage ?? 0);
  lines.push(
    '',
    `Mutation score (core, nightly, non-blocking): ${total ? ((killed / total) * 100).toFixed(1) : 'n/a'}% (${killed} of ${total} mutants killed)`,
  );
}
console.log(lines.join('\n'));
