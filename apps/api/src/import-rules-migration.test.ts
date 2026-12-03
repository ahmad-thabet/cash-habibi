import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrationsFolder, runMigrations } from './db/migrate.js';
import { client, createTestEnv, type TestEnv } from './test/helpers.js';

let env: TestEnv;

beforeAll(async () => {
  env = await createTestEnv();
  const c = client(env.app);
  const s = await c.req('POST', '/api/v1/auth/setup', {
    email: 'mig@example.com',
    password: 'correct horse battery',
    displayName: 'Mig',
    baseCurrency: 'ILS',
    timezone: 'Asia/Jerusalem',
  });
  expect(s.statusCode).toBeLessThan(300);
  const cat = await c.req('POST', '/api/v1/categories', { name: 'Mig cat', kind: 'expense' });
  expect(cat.statusCode).toBe(201);
  categoryId = (cat.json() as { id: string }).id;
  userId = (
    (await env.database.pool.query('select id from users limit 1')).rows[0] as { id: string }
  ).id;
});
afterAll(async () => env.close());

let categoryId: string;
let userId: string;

const insertRule = (over: Record<string, string>) => {
  const vals = {
    id: crypto.randomUUID(),
    user_id: userId,
    name: 'Fake groceries rule',
    match_field: 'description',
    match_type: 'contains',
    pattern: 'fake-supermarket',
    category_id: categoryId,
    ...over,
  };
  return env.database.pool.query(
    `insert into import_rules (id, user_id, name, match_field, match_type, pattern, category_id)
     values ($1, $2, $3, $4, $5, $6, $7)`,
    [
      vals.id,
      vals.user_id,
      vals.name,
      vals.match_field,
      vals.match_type,
      vals.pattern,
      vals.category_id,
    ],
  );
};

describe('import_rules migration (0009)', () => {
  it('creates the table with the expected columns, checks and index', async () => {
    const { rows } = await env.database.pool.query(
      `select column_name from information_schema.columns
       where table_name = 'import_rules' order by ordinal_position`,
    );
    expect(rows.map((r: { column_name: string }) => r.column_name)).toEqual([
      'created_at',
      'updated_at',
      'id',
      'user_id',
      'name',
      'enabled',
      'priority',
      'match_field',
      'match_type',
      'pattern',
      'category_id',
      'action',
      'tag_id',
      'payee_id',
      'split_spec',
    ]);
    const idx = await env.database.pool.query(
      `select indexname from pg_indexes where tablename = 'import_rules'`,
    );
    expect(idx.rows.map((r: { indexname: string }) => r.indexname)).toContain(
      'import_rules_user_enabled_priority',
    );
  });

  it('accepts a fake rule and rejects invalid ones', async () => {
    await insertRule({ name: 'Fake rule one' });
    // unknown match type -> check violation
    await expect(insertRule({ match_type: 'regex' })).rejects.toMatchObject({ code: '23514' });
    // unknown match field -> check violation
    await expect(insertRule({ match_field: 'amount' })).rejects.toMatchObject({ code: '23514' });
    // blank pattern -> check violation
    await expect(insertRule({ pattern: '   ' })).rejects.toMatchObject({ code: '23514' });
    // bogus category -> FK violation, so invalid rules cannot exist
    await expect(insertRule({ category_id: crypto.randomUUID() })).rejects.toMatchObject({
      code: '23503',
    });
  });

  it('rolls back by dropping only the new table, and re-applies cleanly', async () => {
    // Newest migration first: 0035 down to 0010 sit on top of 0009, so their down files run first.
    for (const name of [
      '0035_native_sessions',
      '0034_loan_convention',
      '0033_saved_filters_updated_at',
      '0032_date_format',
      '0031_onboarding',
      '0030_rule_actions',
      '0029_notification_amounts',
      '0028_saved_filters',
      '0027_tired_katie_power',
      '0026_silent_black_cat',
      '0025_account_sharing',
      '0024_activity_log',
      '0023_session_management',
      '0022_variable_rate_loans',
      '0021_webhooks',
      '0020_cost_basis_methods',
      '0019_dashboard_layouts',
      '0018_loan_terms',
      '0017_access_tokens',
      '0016_sso_oidc',
      '0015_multi_user',
      '0014_savings_goals',
      '0013_bulk_edit',
      '0012_backup_runs',
      '0011_dismissed_recurring',
      '0010_budget_alerts',
      '0009_import_rules',
    ]) {
      const down = readFileSync(join(migrationsFolder, `${name}.down.sql`), 'utf8');
      // strip comments, keep statements
      const sql = down
        .split('\n')
        .filter((l) => !l.trimStart().startsWith('--'))
        .join('\n');
      await env.database.pool.query(sql);
    }
    const gone = await env.database.pool.query(
      `select count(*)::int as n from information_schema.tables where table_name = 'import_rules'`,
    );
    expect(gone.rows[0].n).toBe(0);
    // nothing else was touched: the fake category from setup is still there
    const cat = await env.database.pool.query('select name from categories where id = $1', [
      categoryId,
    ]);
    expect(cat.rows[0].name).toBe('Mig cat');

    // re-apply: forget the journal rows from 0009 on and migrate again
    await env.database.pool.query(
      `delete from "drizzle"."__drizzle_migrations" where "created_at" >= $1`,
      [await journalWhen('0009_import_rules')],
    );
    await runMigrations(env.database.pool);
    const back = await env.database.pool.query(
      `select count(*)::int as n from information_schema.tables where table_name = 'import_rules'`,
    );
    expect(back.rows[0].n).toBe(1);
  });
});

async function journalWhen(tag: string): Promise<number> {
  const j = JSON.parse(readFileSync(join(migrationsFolder, 'meta', '_journal.json'), 'utf8')) as {
    entries: { tag: string; when: number }[];
  };
  return j.entries.find((e) => e.tag === tag)!.when;
}
