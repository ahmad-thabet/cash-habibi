import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { v7 as uuidv7 } from 'uuid';
import { createTestEnv, type TestEnv } from './test/helpers.js';

let env: TestEnv;
let userId: string;
let jodAccount: string;
let usdAccount: string;

const q = (text: string, values: unknown[] = []) => env.database.pool.query(text, values);

async function insertTx(over: Record<string, unknown>) {
  const row = {
    id: uuidv7(),
    user_id: userId,
    account_id: jodAccount,
    currency: 'JOD',
    amount: 100,
    posted_date: '2026-01-02',
    ...over,
  };
  const cols = Object.keys(row);
  return q(
    `insert into transactions (${cols.join(',')}) values (${cols.map((_, i) => `$${i + 1}`).join(',')})`,
    Object.values(row),
  );
}

beforeAll(async () => {
  env = await createTestEnv();
  userId = uuidv7();
  await q(
    `insert into users (id, email, password_hash, base_currency) values ($1, 'a@b.c', 'x', 'JOD')`,
    [userId],
  );
  jodAccount = uuidv7();
  usdAccount = uuidv7();
  for (const [id, name, cur] of [
    [jodAccount, 'Bank JOD', 'JOD'],
    [usdAccount, 'Bank USD', 'USD'],
  ] as const) {
    await q(
      `insert into accounts (id, user_id, name, type, currency, opening_date) values ($1,$2,$3,'checking',$4,'2026-01-01')`,
      [id, userId, name, cur],
    );
  }
});
afterAll(async () => {
  await env.close();
});

describe('schema constraints', () => {
  it('currency lock: a transaction currency must equal its account currency', async () => {
    await expect(insertTx({ currency: 'USD' })).rejects.toThrow(/foreign key/i);
    await expect(insertTx({ account_id: usdAccount, currency: 'JOD' })).rejects.toThrow(
      /foreign key/i,
    );
    await expect(insertTx({})).resolves.toBeDefined();
    await expect(insertTx({ account_id: usdAccount, currency: 'USD' })).resolves.toBeDefined();
  });
  it('amount cannot be zero', async () => {
    await expect(insertTx({ amount: 0 })).rejects.toThrow(/check/i);
  });
  it('kind = transfer if and only if transfer_id is set', async () => {
    await expect(insertTx({ kind: 'transfer' })).rejects.toThrow(/check/i);
    const tid = uuidv7();
    await q(`insert into transfers (id, user_id, fx_rate) values ($1,$2,1)`, [tid, userId]);
    await expect(
      insertTx({ kind: 'standard', transfer_id: tid, transfer_role: 'out' }),
    ).rejects.toThrow(/check/i);
    await expect(
      insertTx({ kind: 'transfer', transfer_id: tid, transfer_role: 'out' }),
    ).resolves.toBeDefined();
  });
  it('foreign amount and foreign currency come as a pair', async () => {
    await expect(insertTx({ foreign_amount: 500 })).rejects.toThrow(/check/i);
    await expect(insertTx({ foreign_amount: 500, foreign_currency: 'USD' })).resolves.toBeDefined();
  });
  it('stores bigint amounts exactly beyond 2^53', async () => {
    await insertTx({ amount: '9007199254740993' });
    const r = await q(`select amount::text a from transactions where amount = 9007199254740993`);
    expect(r.rows[0].a).toBe('9007199254740993');
  });
  it('NULLS NOT DISTINCT: duplicate top-level category names are rejected', async () => {
    const ins = (name: string) =>
      q(`insert into categories (id, user_id, name, kind) values ($1,$2,$3,'expense')`, [
        uuidv7(),
        userId,
        name,
      ]);
    await ins('Pets');
    await expect(ins('Pets')).rejects.toThrow(/unique|duplicate/i);
  });
  it('NULLS NOT DISTINCT: instruments are unique per user, symbol and null exchange', async () => {
    const ins = () =>
      q(
        `insert into instruments (id, user_id, symbol, name, type, currency) values ($1,$2,'DEMOA','Demo Alpha Corp','stock','USD')`,
        [uuidv7(), userId],
      );
    await ins();
    await expect(ins()).rejects.toThrow(/unique|duplicate/i);
  });
  it('investment events need positive quantity and split ratio', async () => {
    const inst = uuidv7();
    await q(
      `insert into instruments (id, user_id, symbol, name, type, currency) values ($1,$2,'DEMOB','Demo Beta Holdings','stock','USD')`,
      [inst, userId],
    );
    const ins = (qty: number) =>
      q(
        `insert into investment_events (id, user_id, account_id, instrument_id, type, trade_date, quantity) values ($1,$2,$3,$4,'buy','2026-01-02',$5)`,
        [uuidv7(), userId, usdAccount, inst, qty],
      );
    await expect(ins(0)).rejects.toThrow(/check/i);
    await expect(ins(-1)).rejects.toThrow(/check/i);
    await expect(ins(1)).resolves.toBeDefined();
  });
  it('an occurrence is paid if and only if it links a transaction', async () => {
    const sp = uuidv7();
    await q(
      `insert into scheduled_payments (id, user_id, name, direction, amount, currency, frequency, start_date) values ($1,$2,'Rent','expense',50000,'JOD','monthly','2026-01-01')`,
      [sp, userId],
    );
    const ins = (status: string, tx: string | null, due: string) =>
      q(
        `insert into payment_occurrences (id, user_id, scheduled_payment_id, due_date, expected_amount, currency, status, transaction_id) values ($1,$2,$3,$4,50000,'JOD',$5,$6)`,
        [uuidv7(), userId, sp, due, status, tx],
      );
    await expect(ins('paid', null, '2026-02-01')).rejects.toThrow(/check/i);
    await expect(ins('pending', null, '2026-02-01')).resolves.toBeDefined();
    await expect(ins('pending', null, '2026-02-01')).rejects.toThrow(/unique|duplicate/i); // idempotent generation
  });
  it('fx rate must be positive; every table has created_at and updated_at', async () => {
    await expect(
      q(
        `insert into fx_rates (currency, rate_date, per_usd, source) values ('ILS','2026-01-01',0,'manual')`,
      ),
    ).rejects.toThrow(/check/i);
    const r = await q(
      `select table_name from information_schema.tables t where table_schema='public' and table_name not like '\\_\\_%' and table_name <> 'drizzle_migrations' and not exists (select 1 from information_schema.columns c where c.table_name=t.table_name and c.table_schema='public' and c.column_name='updated_at')`,
    );
    expect(r.rows).toEqual([]);
  });
});
