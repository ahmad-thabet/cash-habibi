import { describe, expect, it } from 'vitest';
import type { Category } from '../db/schema.js';
import type { ImportRule } from './importRules.js';
import { applyRuleToDraft, splitByPercent } from './importRules.js';

const cat = (id: string, kind = 'expense') =>
  ({ id, kind, isArchived: false }) as unknown as Category;

const rule = (over: Partial<ImportRule>): ImportRule =>
  ({
    id: 'r1',
    userId: 'u1',
    name: 'Rule',
    enabled: true,
    priority: 10,
    matchField: 'description',
    matchType: 'contains',
    pattern: 'market',
    action: 'category',
    categoryId: 'c1',
    tagId: null,
    payeeId: null,
    splitSpec: null,
    ...over,
  }) as ImportRule;

const cats = new Map([
  ['c1', cat('c1')],
  ['c2', cat('c2')],
  ['inc', cat('inc', 'income')],
]);

describe('splitByPercent (#388)', () => {
  it('splits by whole percents and gives the first entry the rounding remainder', () => {
    expect(splitByPercent(10001n, [{ categoryId: 'a', percent: 33 }, { categoryId: 'b', percent: 67 }])).toEqual([
      { categoryId: 'a', amount: 3301n }, // first entry takes the rounding remainder
      { categoryId: 'b', amount: 6700n },
    ]);
  });
  it('keeps the sign on negative amounts', () => {
    const parts = splitByPercent(-1000n, [{ categoryId: 'a', percent: 50 }, { categoryId: 'b', percent: 50 }]);
    expect(parts.reduce((n, p) => n + p.amount, 0n)).toBe(-1000n);
    expect(parts[1]!.amount).toBe(-500n);
  });
});

describe('applyRuleToDraft (#388)', () => {
  const draft = { description: 'Corner market run', payeeName: undefined, amount: -5000n };

  it('applies a category rule when the draft has no category or splits', () => {
    expect(applyRuleToDraft({ ...draft, categoryId: null }, [rule({})], cats)).toEqual({
      ruleId: 'r1',
      ruleName: 'Rule',
      categoryId: 'c1',
    });
  });

  it('never overwrites a category or splits the user set', () => {
    expect(applyRuleToDraft({ ...draft, categoryId: 'c2' }, [rule({})], cats)).toBeNull();
    expect(
      applyRuleToDraft({ ...draft, categoryId: null, splits: [{ categoryId: 'c2', amount: -5000n }] }, [rule({})], cats),
    ).toBeNull();
  });

  it('refuses a category whose kind does not match the amount sign', () => {
    expect(applyRuleToDraft({ ...draft, categoryId: null }, [rule({ categoryId: 'inc' })], cats)).toBeNull();
  });

  it('adds a tag without dropping existing tags, and no-ops when already present', () => {
    expect(applyRuleToDraft({ ...draft, tagIds: ['t0'] }, [rule({ action: 'tag', tagId: 't9' })], cats)).toEqual({
      ruleId: 'r1',
      ruleName: 'Rule',
      tagIds: ['t0', 't9'],
    });
    expect(applyRuleToDraft({ ...draft, tagIds: ['t9'] }, [rule({ action: 'tag', tagId: 't9' })], cats)).toBeNull();
  });

  it('sets a payee only when the draft has none', () => {
    expect(applyRuleToDraft({ ...draft }, [rule({ action: 'payee', payeeId: 'p1' })], cats)).toEqual({
      ruleId: 'r1',
      ruleName: 'Rule',
      payeeId: 'p1',
    });
    expect(applyRuleToDraft({ ...draft, payeeId: 'p0' }, [rule({ action: 'payee', payeeId: 'p1' })], cats)).toBeNull();
  });

  it('splits by percent and rejects archived categories in the spec', () => {
    const splitRule = rule({
      action: 'split',
      splitSpec: [{ categoryId: 'c1', percent: 60 }, { categoryId: 'c2', percent: 40 }],
    });
    expect(applyRuleToDraft({ ...draft, categoryId: null }, [splitRule], cats)).toEqual({
      ruleId: 'r1',
      ruleName: 'Rule',
      splits: [
        { categoryId: 'c1', amount: -3000n },
        { categoryId: 'c2', amount: -2000n },
      ],
    });
    const archived = new Map([...cats, ['c2', { ...cat('c2'), isArchived: true } as Category]]);
    expect(applyRuleToDraft({ ...draft, categoryId: null }, [splitRule], archived)).toBeNull();
  });

  it('only the first matching rule applies', () => {
    const first = rule({ id: 'r1', name: 'First' });
    const second = rule({ id: 'r2', name: 'Second', categoryId: 'c2' });
    expect(applyRuleToDraft({ ...draft, categoryId: null }, [first, second], cats)?.ruleId).toBe('r1');
  });
});
