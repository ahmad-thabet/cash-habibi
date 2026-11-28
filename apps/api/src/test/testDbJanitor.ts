import pg from 'pg';

/**
 * Test-database janitor (#85). Test databases are named `t_<base36 millis>_<6 random base36 chars>` by
 * createTestEnv. A name is only eligible when it matches that exact shape AND its embedded timestamp is older
 * than the minimum age. The production `ledger` database - and every other name - can never match by
 * construction: there is no code path that drops a name not produced by the strict pattern below.
 */
const TEST_DB_NAME = /^t_([a-z0-9]+)_([a-z0-9]{6})$/;

export function staleTestDbNames(names: string[], now: number, minAgeMs: number): string[] {
  return names.filter((n) => {
    const m = TEST_DB_NAME.exec(n);
    if (!m) return false;
    const created = parseInt(m[1]!, 36);
    // Must be a plausible epoch-ms timestamp (2020-01-01 or later, not in the future):
    // random strings like 'xyz' also parse as base36, and must not qualify.
    if (!Number.isFinite(created) || created < 1577836800000 || created > now) return false;
    return now - created >= minAgeMs;
  });
}

export const DEFAULT_MIN_AGE_MS = 6 * 60 * 60 * 1000; // 6h

/** Drops every stale test database reachable at adminUrl. Never touches anything not matching the pattern. */
export async function dropStaleTestDatabases(
  adminUrl: string,
  minAgeMs: number = DEFAULT_MIN_AGE_MS,
): Promise<string[]> {
  const c = new pg.Client({ connectionString: adminUrl });
  await c.connect();
  try {
    const { rows } = await c.query<{ datname: string }>(
      "SELECT datname FROM pg_database WHERE datname LIKE 't!_%' ESCAPE '!'",
    );
    const stale = staleTestDbNames(
      rows.map((r) => r.datname),
      Date.now(),
      minAgeMs,
    );
    for (const name of stale) await c.query(`DROP DATABASE ${name} WITH (FORCE)`);
    return stale;
  } finally {
    await c.end();
  }
}
