import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';
import { inject, describe, expect, it } from 'vitest';
import { createDatabase } from './db/client.js';
import { migrationsFolder, runMigrations } from './db/migrate.js';

/**
 * #138: migrations from an empty database. The schema they produce must match the checked-in snapshot
 * (`src/test/schema.snapshot.json`); an intentional schema change updates the snapshot in the same PR
 * (`UPDATE_SCHEMA_SNAPSHOT=1 pnpm --filter @cash-habibi/api test migrations`). Two instances starting together apply
 * each migration once. The duration of a full migration is printed as a trend value.
 */
const SNAPSHOT = join(import.meta.dirname, 'test', 'schema.snapshot.json');

async function emptyDb(): Promise<{ url: string; name: string; drop: () => Promise<void> }> {
  const admin = new pg.Client({ connectionString: inject('adminDatabaseUrl') });
  await admin.connect();
  const name = `t_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  await admin.query(`CREATE DATABASE ${name}`);
  await admin.end();
  const u = new URL(inject('adminDatabaseUrl'));
  u.pathname = `/${name}`;
  // Session advisory locks need a real connection: a transaction pooler (Neon `-pooler` host) would defeat them.
  u.hostname = u.hostname.replace('-pooler', '');
  return {
    url: u.toString(),
    name,
    drop: async () => {
      const a = new pg.Client({ connectionString: inject('adminDatabaseUrl') });
      await a.connect();
      try {
        await a.query(`DROP DATABASE ${name} WITH (FORCE)`);
      } finally {
        await a.end();
      }
    },
  };
}

async function describeSchema(pool: pg.Pool) {
  const cols = await pool.query(
    `SELECT table_name, column_name, data_type, is_nullable, column_default
       FROM information_schema.columns WHERE table_schema = 'public'
      ORDER BY table_name, column_name`,
  );
  const idx = await pool.query(
    `SELECT tablename, indexname, indexdef FROM pg_indexes WHERE schemaname = 'public' ORDER BY tablename, indexname`,
  );
  const cons = await pool.query(
    `SELECT conrelid::regclass::text AS tbl, conname, pg_get_constraintdef(oid) AS def
       FROM pg_constraint WHERE connamespace = 'public'::regnamespace ORDER BY 1, 2`,
  );
  return {
    columns: cols.rows.map((r) =>
      `${r.table_name}.${r.column_name} ${r.data_type} ${r.is_nullable === 'YES' ? 'null' : 'not null'} ${r.column_default ?? ''}`.trim(),
    ),
    indexes: idx.rows.map((r) => `${r.tablename} ${r.indexname}: ${r.indexdef}`),
    // PG18 also reports NOT NULL as pg_constraint rows; PG16 does not. Drop them so the
    // snapshot means the same thing on both (CI runs postgres:16).
    constraints: cons.rows
      .filter((r) => !r.conname.endsWith('_not_null'))
      .map((r) => `${r.tbl} ${r.conname}: ${r.def}`),
  };
}

const journalCount = () =>
  (
    JSON.parse(readFileSync(join(migrationsFolder, 'meta', '_journal.json'), 'utf8')) as {
      entries: unknown[];
    }
  ).entries.length;

describe('migrations from an empty database', () => {
  it('apply cleanly and produce the checked-in schema', async () => {
    const db = await emptyDb();
    const database = createDatabase(db.url);
    try {
      const t0 = Date.now();
      await runMigrations(database.pool);
      console.log(
        `migration duration (empty db, ${journalCount()} migrations): ${Date.now() - t0} ms`,
      );
      const schema = await describeSchema(database.pool);
      if (process.env.UPDATE_SCHEMA_SNAPSHOT) {
        writeFileSync(SNAPSHOT, JSON.stringify(schema, null, 2) + '\n');
      }
      const want = JSON.parse(readFileSync(SNAPSHOT, 'utf8')) as typeof schema;
      expect(schema.columns).toEqual(want.columns);
      expect(schema.indexes).toEqual(want.indexes);
      expect(schema.constraints).toEqual(want.constraints);
    } finally {
      await database.close();
      await db.drop();
    }
  }, 120_000);

  it('two instances starting at once apply each migration exactly once', async () => {
    const db = await emptyDb();
    const a = createDatabase(db.url);
    const b = createDatabase(db.url);
    try {
      await Promise.all([runMigrations(a.pool), runMigrations(b.pool)]);
      const n = await a.pool.query('SELECT count(*)::int AS n FROM drizzle.__drizzle_migrations');
      expect(n.rows[0].n).toBe(journalCount());
      await runMigrations(a.pool); // a third run is a no-op
      const again = await a.pool.query(
        'SELECT count(*)::int AS n FROM drizzle.__drizzle_migrations',
      );
      expect(again.rows[0].n).toBe(journalCount());
    } finally {
      await a.close();
      await b.close();
      await db.drop();
    }
  }, 120_000);
});

describe('down migrations', () => {
  it('every down file reverses cleanly and re-applying the up files restores the same schema', async () => {
    const tags = (
      JSON.parse(readFileSync(join(migrationsFolder, 'meta', '_journal.json'), 'utf8')) as {
        entries: { tag: string }[];
      }
    ).entries.map((e) => e.tag);
    const withDown = tags.filter((t) => existsSync(join(migrationsFolder, `${t}.down.sql`)));
    expect(withDown.length).toBeGreaterThan(0);
    // Down files must form one contiguous tail of the journal, otherwise the round trip below is not valid.
    expect(withDown).toEqual(tags.slice(tags.length - withDown.length));

    const db = await emptyDb();
    const database = createDatabase(db.url);
    try {
      await runMigrations(database.pool);
      const before = await describeSchema(database.pool);
      for (const tag of [...withDown].reverse()) {
        await database.pool.query(readFileSync(join(migrationsFolder, `${tag}.down.sql`), 'utf8'));
      }
      const down = await describeSchema(database.pool);
      expect(down.columns.length).toBeLessThan(before.columns.length);
      for (const tag of withDown) {
        await database.pool.query(readFileSync(join(migrationsFolder, `${tag}.sql`), 'utf8'));
      }
      const after = await describeSchema(database.pool);
      expect(after.columns).toEqual(before.columns);
      expect(after.indexes).toEqual(before.indexes);
      expect(after.constraints).toEqual(before.constraints);
    } finally {
      await database.close();
      await db.drop();
    }
  }, 180_000);
});
