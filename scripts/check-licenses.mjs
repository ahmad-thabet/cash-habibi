// Fails when an installed production dependency carries a license we cannot redistribute
// with the app. Run: pnpm licenses:check
import { execSync } from 'node:child_process';
import process from 'node:process';

const raw = execSync('pnpm licenses list --prod --json', {
  encoding: 'utf8',
  maxBuffer: 64 * 1024 * 1024,
});
const byLicense = JSON.parse(raw.slice(raw.indexOf('{')));

// Copyleft, non-commercial, and unclear terms are not redistributable inside the app bundle.
const DENIED = [
  /^(A?L?GPL|GPL)/i,
  /^SSPL/i,
  /^BUSL/i,
  /^CC-BY-(NC|SA)/i,
  /^(proprietary|unlicensed|unknown|see license)/i,
];

const failures = [];
for (const [license, pkgs] of Object.entries(byLicense)) {
  if (!DENIED.some((re) => re.test(license))) continue;
  for (const p of pkgs) for (const v of p.versions) failures.push(`${p.name}@${v} (${license})`);
}

if (failures.length > 0) {
  process.stderr.write(
    `Denied licenses in production dependencies:\n  ${failures.join('\n  ')}\n`,
  );
  process.exit(1);
}
const count = Object.values(byLicense).reduce(
  (n, pkgs) => n + pkgs.reduce((m, p) => m + p.versions.length, 0),
  0,
);
process.stdout.write(`licenses:check: ${count} production packages OK\n`);
