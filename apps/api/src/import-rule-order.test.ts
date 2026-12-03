import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { applyRules, covers, findShadowed, type ImportRule } from './services/importRules.js';
import { client, createTestEnv, type TestEnv } from './test/helpers.js';

// #94: shadow detection, preview conflicts and reorder. Fake data only.

const rule = (id: string, o: Partial<ImportRule>): ImportRule =>
  ({
    id,
    userId: 'u',
    name: id,
    enabled: true,
    priority: 100,
    matchField: 'description',
    matchType: 'contains',
    pattern: 'x',
    action: 'category',
    categoryId: 'cat-a',
    createdAt: new Date(0),
    updatedAt: new Date(0),
    ...o,
  }) as ImportRule;

describe('covers and findShadowed', () => {
  it('knows which pattern pairs are supersets', () => {
    const contains = (pattern: string) => ({
      matchField: 'description',
      matchType: 'contains',
      pattern,
    });
    const starts = (pattern: string) => ({
      matchField: 'description',
      matchType: 'starts_with',
      pattern,
    });
    const equals = (pattern: string) => ({
      matchField: 'description',
      matchType: 'equals',
      pattern,
    });
    expect(covers(contains('fake'), contains('FAKEMART'))).toBe(true);
    expect(covers(contains('fakemart'), contains('fake'))).toBe(false);
    expect(covers(contains('mart'), starts('fakemart'))).toBe(true);
    expect(covers(contains('mart'), equals('fakemart'))).toBe(true);
    expect(covers(starts('fake'), equals('fakemart'))).toBe(true);
    expect(covers(starts('fake'), contains('fakemart'))).toBe(false);
    expect(covers(equals('fakemart'), equals('FakeMart'))).toBe(true);
    expect(covers(equals('fakemart'), starts('fakemart'))).toBe(false);
    expect(covers({ ...contains('fake'), matchField: 'payee' }, contains('fakemart'))).toBe(false);
  });

  it('only flags enabled rules shadowed by an earlier enabled rule', () => {
    const rules = [
      rule('broad', { pattern: 'fake' }),
      rule('narrow', { pattern: 'fakemart' }),
      rule('off', { pattern: 'fakemart2', enabled: false }),
      rule('other', { pattern: 'zzz' }),
    ];
    expect([...findShadowed(rules)]).toEqual([['narrow', 'broad']]);
    // Order matters: the narrow rule first does not shadow the broad one.
    expect(findShadowed([rules[1]!, rules[0]!]).size).toBe(0);
  });
});

describe('applyRules conflicts', () => {
  it('notes lower-priority matches with a different category and counts the rows', () => {
    const cats = new Map([
      ['cat-a', { id: 'cat-a', name: 'A', kind: 'expense', isArchived: false }],
      ['cat-b', { id: 'cat-b', name: 'B', kind: 'expense', isArchived: false }],
    ]) as never;
    const rules = [
      rule('first', { pattern: 'fakemart', categoryId: 'cat-a' }),
      rule('same-cat', { pattern: 'fake', categoryId: 'cat-a' }),
      rule('diff-cat', { pattern: 'mart', categoryId: 'cat-b' }),
    ];
    const row = (line: number, description: string) => ({
      line,
      status: 'ok',
      amount: '-100',
      description,
    });
    const out = applyRules(
      [row(1, 'FAKEMART shop'), row(2, 'fake thing'), row(3, 'nothing')],
      rules,
      cats,
    );
    expect(out.rows[0]!.rule.ruleId).toBe('first');
    expect(out.rows[0]!.rule.otherMatches).toEqual([{ ruleId: 'diff-cat', categoryId: 'cat-b' }]);
    expect(out.rows[1]!.rule.otherMatches).toBeUndefined();
    expect(out.rows[2]!.rule.ruleStatus).toBe('unmatched');
    expect(out.conflicting).toBe(1);
  });
});

describe('reorder route', () => {
  let env: TestEnv;
  let c: ReturnType<typeof client>;
  const API = '/api/v1';
  const send = async (method: string, url: string, body?: unknown, status = 201) => {
    const r = await c.req(method, url, body);
    expect(r.statusCode, r.body).toBe(status);
    return r.json();
  };
  beforeAll(async () => {
    env = await createTestEnv({ IMPORT_RULES_ENABLED: 'true' });
    c = client(env.app);
    await send('POST', `${API}/auth/setup`, {
      email: 'ruleorder@example.com',
      password: 'correct horse battery',
      displayName: 'R',
      baseCurrency: 'USD',
      timezone: 'Asia/Jerusalem',
    });
  });
  afterAll(async () => env.close());

  it('lists shadowed rules and reorders atomically, rejecting incomplete orders', async () => {
    const cat = await send('POST', `${API}/categories`, {
      name: 'Fake Groceries',
      kind: 'expense',
    });
    const mk = (name: string, pattern: string, priority: number) =>
      send('POST', `${API}/import-rules`, {
        name,
        priority,
        matchField: 'description',
        matchType: 'contains',
        pattern,
        categoryId: cat.id,
      });
    const broad = await mk('Broad', 'fake', 10);
    const narrow = await mk('Narrow', 'fakemart', 20);

    let list = await send('GET', `${API}/import-rules`, undefined, 200);
    expect(list.map((r: { name: string }) => r.name)).toEqual(['Broad', 'Narrow']);
    expect(list[0].shadowedBy).toBeNull();
    expect(list[1].shadowedBy).toBe(broad.id);

    list = await send('POST', `${API}/import-rules/reorder`, { ids: [narrow.id, broad.id] }, 200);
    expect(list.map((r: { name: string }) => r.name)).toEqual(['Narrow', 'Broad']);
    expect(list.map((r: { priority: number }) => r.priority)).toEqual([10, 20]);
    // Now the narrow rule is first, so nothing is shadowed.
    expect(list.every((r: { shadowedBy: unknown }) => r.shadowedBy === null)).toBe(true);

    await send('POST', `${API}/import-rules/reorder`, { ids: [narrow.id] }, 422);
    await send('POST', `${API}/import-rules/reorder`, { ids: [narrow.id, narrow.id] }, 422);
    const after = await send('GET', `${API}/import-rules`, undefined, 200);
    expect(after.map((r: { name: string }) => r.name)).toEqual(['Narrow', 'Broad']);
  });
});
