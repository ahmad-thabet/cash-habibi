import { readFileSync, writeFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestEnv, type TestEnv } from './test/helpers.js';

/**
 * #140: the OpenAPI document is checked in as `src/test/openapi.snapshot.json`. Release CI diffs it against the
 * snapshot of the previous release tag (scripts/openapi-diff.mjs), so an API change is always a visible diff.
 * Update with `UPDATE_OPENAPI_SNAPSHOT=1 pnpm --filter @cash-habibi/api test openapi`.
 */
const SNAPSHOT = new URL('./test/openapi.snapshot.json', import.meta.url);
let env: TestEnv;
beforeAll(async () => {
  env = await createTestEnv();
});
afterAll(() => env.close());

describe('OpenAPI snapshot', () => {
  it('matches the served document', async () => {
    const spec = (await env.app.inject('/api/docs/json')).json();
    if (process.env.UPDATE_OPENAPI_SNAPSHOT)
      writeFileSync(SNAPSHOT, JSON.stringify(spec, null, 2) + '\n');
    expect(spec).toEqual(JSON.parse(readFileSync(SNAPSHOT, 'utf8')));
  });
});
