// Release lint (#140). The release workflow computes the next version from commit subjects, so they must parse.
// Usage: node scripts/release-lint.mjs BASE_REF [PR_TITLE]
//  - every non-merge commit in BASE_REF..HEAD and the PR title are conventional commits
//  - prints the version release-on-main.yml will compute (same rules) and fails when CHANGELOG.md has no such section
// Env: SKIP_CHANGELOG=1 skips the CHANGELOG check (feature PRs). LINT_COMMITS=1 makes non-conventional commit subjects fail (otherwise they warn). BREAKING_FILE, when set, receives "1" if any commit is marked breaking (used to gate the OpenAPI diff).
import console from 'node:console';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import process from 'node:process';

const TYPES = 'feat|fix|docs|style|refactor|perf|test|build|ci|chore|revert|release|deps';
const CONVENTIONAL = new RegExp(`^(${TYPES})(\\([^)]*\\))?!?: \\S`);
// Mobile-scoped commits ship as mobile-vX.Y.Z via mobile-release.yml; they never raise a web bump.
export const MOBILE_SCOPED = /^[a-z]+\(mobile\)!?:/;
export const webVersionSubjects = (subjects) => subjects.filter((s) => !MOBILE_SCOPED.test(s));
const git = (...a) => execFileSync('git', a, { encoding: 'utf8' }).trim();

export function nextVersion(last, subjects, bodies = '') {
  const [major, minor, patch] = last.replace(/^v/, '').split('.').map(Number);
  const breaking =
    subjects.some((s) => /^[a-z]+(\([^)]*\))?!:/.test(s)) || bodies.includes('BREAKING CHANGE');
  if (breaking) return { bump: 'major', version: `v${major + 1}.0.0`, breaking };
  if (subjects.some((s) => /^feat(\([^)]*\))?:/.test(s)))
    return { bump: 'minor', version: `v${major}.${minor + 1}.0`, breaking };
  return { bump: 'patch', version: `v${major}.${minor}.${patch + 1}`, breaking };
}

if (process.argv[1]?.endsWith('release-lint.mjs')) {
  const [base, title] = process.argv.slice(2);
  if (!base) throw new Error('usage: release-lint.mjs BASE_REF [PR_TITLE]');
  const problems = [];
  const subjects = git('log', `${base}..HEAD`, '--no-merges', '--pretty=%s')
    .split('\n')
    .filter(Boolean);
  const enforce = process.env.LINT_COMMITS === '1';
  const warnings = [];
  for (const s of subjects)
    if (!CONVENTIONAL.test(s))
      (enforce ? problems : warnings).push(`commit subject is not a conventional commit: "${s}"`);
  if (title && !CONVENTIONAL.test(title))
    problems.push(`PR title is not a conventional commit: "${title}"`);
  const last = git('tag', '-l', 'v*', '--sort=-v:refname').split('\n')[0] || 'v0.0.0';
  // The release workflow computes the next version from every commit since the last tag on the
  // merged result, not only this PR's delta: after a held release, main already carries the
  // feature commits and the re-release PR is fix-only, which would wrongly compute a patch bump.
  const versionSubjects = git('log', `${last}..HEAD`, '--no-merges', '--pretty=%s')
    .split('\n')
    .filter(Boolean);
  const versionBodies = git('log', `${last}..HEAD`, '--pretty=%b');
  const webSubjects = webVersionSubjects(versionSubjects);
  const next = nextVersion(last, webSubjects, versionBodies);
  console.log(
    `Last tag ${last}; the release workflow will compute ${next.version} (${next.bump} bump).`,
  );
  if (process.env.MOBILE_RELEASE === '1') {
    // A release/mobile-vX pull request ships the mobile app: its changelog and version live in
    // apps/mobile, and release-on-main.yml will skip the web tag for it.
    const pkgVersion = JSON.parse(readFileSync('apps/mobile/package.json', 'utf8')).version;
    const mobileChangelog = readFileSync('apps/mobile/CHANGELOG.md', 'utf8');
    if (
      process.env.SKIP_CHANGELOG !== '1' &&
      !new RegExp(`^## mobile-v${pkgVersion.replace(/\./g, '\\.')}( |$)`, 'm').test(mobileChangelog)
    )
      problems.push(`apps/mobile/CHANGELOG.md has no "## mobile-v${pkgVersion}" section`);
  } else {
    const changelog = readFileSync('CHANGELOG.md', 'utf8');
    if (
      process.env.SKIP_CHANGELOG !== '1' &&
      !new RegExp(`^## ${next.version.replace(/\./g, '\\.')}( |$)`, 'm').test(changelog)
    )
      problems.push(`CHANGELOG.md has no "## ${next.version}" section`);
  }
  if (process.env.BREAKING_FILE)
    writeFileSync(process.env.BREAKING_FILE, next.breaking ? '1' : '0');
  // Old release-branch commits predate the rule, so a release PR to main only warns; feature PRs enforce it.
  for (const w of warnings.slice(0, 10)) console.log(`warning: ${w}`);
  if (warnings.length > 10) console.log(`warning: ${warnings.length - 10} more`);
  if (problems.length) {
    for (const p of problems) console.log(`- ${p}`);
    process.exit(1);
  }
  console.log('Release lint passed.');
}
