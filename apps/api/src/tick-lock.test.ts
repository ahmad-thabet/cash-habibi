import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { tryHourlyTickLock } from './services/jobs.js';
import { createTestEnv, type TestEnv } from './test/helpers.js';

// #386 (A9): the hourly tick's advisory lock - with two API processes on one database,
// only one runs the tick; after release the other can take it. 20 parallel attempts, one winner.

let env: TestEnv;

beforeAll(async () => {
  env = await createTestEnv();
}, 120_000);
afterAll(() => env.close());

describe('hourly tick advisory lock', () => {
  it('lets exactly one of 20 parallel contenders hold the lock', async () => {
    const results = await Promise.all(
      Array.from({ length: 20 }, () => tryHourlyTickLock(env.database.pool)),
    );
    const held = results.filter((r) => r !== null);
    expect(held).toHaveLength(1);
    await held[0]!.release();
  });

  it('is free again after release, and refused while held', async () => {
    const first = await tryHourlyTickLock(env.database.pool);
    expect(first).not.toBeNull();
    expect(await tryHourlyTickLock(env.database.pool)).toBeNull();
    await first!.release();
    const third = await tryHourlyTickLock(env.database.pool);
    expect(third).not.toBeNull();
    await third!.release();
  });
});
