// Guard for test-run database URLs (#499). Test runners create throwaway databases, so their admin URL must
// either be a disposable local Postgres (the default) or an explicitly opted-in hosted dev database with a
// host scope check. This exists because leaked e2e_* databases on the hosted dev project filled 96% of its
// free-tier storage allowance (Dec 8 incident); docs/testing.md has the full story.
import process from 'node:process';
import { URL } from 'node:url';

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

export function isLoopbackHost(hostname) {
  return LOOPBACK_HOSTS.has(hostname.toLowerCase());
}

/**
 * Throws unless adminUrl is safe for test runs:
 *  - loopback Postgres: always fine (default local path), or
 *  - hosted: only with E2E_HOSTED_DB=1 AND E2E_HOSTED_DB_HOST exactly equal to the URL host, so an exported
 *    TEST_DATABASE_URL can never silently aim a run at hosted storage, and a wrong host (e.g. the live
 *    project) fails the scope check. env defaults to process.env.
 */
export function assertTestDbUrlAllowed(adminUrl, env = process.env) {
  const url = new URL(adminUrl);
  if (isLoopbackHost(url.hostname)) return url;
  if (env.E2E_HOSTED_DB !== '1' || env.E2E_HOSTED_DB_HOST !== url.host) {
    throw new Error(
      `Refusing to run tests against hosted database host "${url.host}". ` +
        'Test runs create throwaway databases; use a disposable local Postgres instead ' +
        '(unset TEST_DATABASE_URL/E2E_DATABASE_URL). To use the hosted DEV project deliberately, set ' +
        'E2E_HOSTED_DB=1 and E2E_HOSTED_DB_HOST to the exact host. Never opt in the live project.',
    );
  }
  return url;
}
