// Supply-chain gates (#140). Usage: node scripts/supply-chain.mjs audit | licenses
//  audit:    `pnpm audit --prod`; fails on a high or critical advisory that has a fix. An exception lives in
//            .github/audit-exceptions.json as {"id": "<advisory id or GHSA>", "reason": "...", "expires": "YYYY-MM-DD"};
//            a missing reason or an expired date fails the check.
//  licenses: every production dependency licence must be on the AGPL-3.0 compatible allow-list below.
import console from 'node:console';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import process from 'node:process';

export const ALLOWED_LICENSES = new Set([
  'MIT',
  'MIT-0',
  'ISC',
  'BSD-2-Clause',
  'BSD-3-Clause',
  '0BSD',
  'Apache-2.0',
  'BlueOak-1.0.0',
  'Unlicense',
  'CC0-1.0',
  'Zlib',
  'Python-2.0',
  'MPL-2.0',
  'OFL-1.1',
  'CC-BY-4.0',
  'LGPL-3.0-or-later',
  'GPL-3.0-or-later',
  'AGPL-3.0-or-later',
  'AGPL-3.0-only',
]);

/** A licence expression such as "(MIT OR Apache-2.0)" passes when one OR branch is allowed; AND needs every part. */
export function licenseOk(expr, allowed = ALLOWED_LICENSES) {
  const clean = expr.replace(/[()]/g, ' ');
  return clean
    .split(/\s+OR\s+/)
    .some((alt) => alt.split(/\s+AND\s+/).every((l) => allowed.has(l.trim())));
}

export function evaluateAudit(advisories, exceptions, today) {
  const failures = [];
  const byId = new Map(exceptions.map((e) => [String(e.id), e]));
  for (const e of exceptions) {
    if (!e.reason) failures.push(`exception ${e.id} has no reason`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(e.expires ?? ''))
      failures.push(`exception ${e.id} has no expiry date`);
    else if (e.expires < today) failures.push(`exception ${e.id} expired on ${e.expires}`);
  }
  for (const a of Object.values(advisories)) {
    if (a.severity !== 'high' && a.severity !== 'critical') continue;
    if (!a.patched_versions || a.patched_versions === '<0.0.0') continue; // no fix available yet
    const ex = byId.get(String(a.id)) ?? byId.get(String(a.github_advisory_id));
    if (ex && ex.reason && ex.expires >= today) continue;
    failures.push(
      `${a.severity}: ${a.module_name} ${a.vulnerable_versions} (fixed in ${a.patched_versions}) ${a.github_advisory_id ?? a.id}`,
    );
  }
  return failures;
}

if (process.argv[1]?.endsWith('supply-chain.mjs')) {
  const mode = process.argv[2];
  const json = (cmd, args) => {
    let out;
    try {
      out = execFileSync(cmd, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    } catch (e) {
      out = e.stdout ?? ''; // pnpm audit exits non-zero when it finds something
    }
    return JSON.parse(out.slice(out.indexOf('{')));
  };
  let failures = [];
  if (mode === 'audit') {
    const file = '.github/audit-exceptions.json';
    const exceptions = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : [];
    const report = json('pnpm', ['audit', '--prod', '--json']);
    failures = evaluateAudit(
      report.advisories ?? {},
      exceptions,
      new Date().toISOString().slice(0, 10),
    );
    console.log(
      `Dependency audit: ${Object.keys(report.advisories ?? {}).length} advisories, ${failures.length} blocking.`,
    );
  } else if (mode === 'licenses') {
    const byLicense = json('pnpm', ['licenses', 'list', '--prod', '--json']);
    for (const [lic, pkgs] of Object.entries(byLicense))
      if (!licenseOk(lic)) failures.push(`${lic}: ${pkgs.map((p) => p.name).join(', ')}`);
    console.log(`Licence check: ${Object.keys(byLicense).join(', ')}`);
  } else throw new Error('usage: supply-chain.mjs audit | licenses');
  for (const f of failures) console.log(`- ${f}`);
  if (failures.length) process.exit(1);
}
