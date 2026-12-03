import { and, asc, eq } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { categories, importRules } from '../db/schema.js';

export type ImportRule = typeof importRules.$inferSelect;
export type Category = typeof categories.$inferSelect;

/** Enabled rules in application order: lowest priority first, oldest first as the deterministic tiebreak. */
export async function loadEnabledRules(db: Db, userId: string): Promise<ImportRule[]> {
  return db
    .select()
    .from(importRules)
    .where(and(eq(importRules.userId, userId), eq(importRules.enabled, true)))
    .orderBy(asc(importRules.priority), asc(importRules.createdAt), asc(importRules.id));
}

interface MatchableRow {
  description: string | null;
  payee?: string | null;
}

/** Plain-text, case-insensitive matching. The pattern is never treated as a regular expression. */
export function ruleMatches(
  rule: Pick<ImportRule, 'matchField' | 'matchType' | 'pattern'>,
  row: MatchableRow,
): boolean {
  const raw = rule.matchField === 'payee' ? (row.payee ?? null) : row.description;
  if (!raw) return false;
  const value = raw.toLowerCase();
  const pattern = rule.pattern.toLowerCase();
  switch (rule.matchType) {
    case 'contains':
      return value.includes(pattern);
    case 'starts_with':
      return value.startsWith(pattern);
    case 'equals':
      return value === pattern;
    default:
      return false;
  }
}

export interface RuleApplication {
  ruleStatus: 'matched' | 'unmatched' | 'skipped';
  categoryId: string | null;
  ruleId: string | null;
  ruleSkipReason?: string;
  /** Lower-priority rules that also match this row but would have chosen a different category (#94). */
  otherMatches?: { ruleId: string; categoryId: string }[];
}

type Pattern = Pick<ImportRule, 'matchField' | 'matchType' | 'pattern'>;

/** True when every row `b` matches is also matched by `a` (plain-text, case-insensitive, same field only). */
export function covers(a: Pattern, b: Pattern): boolean {
  if (a.matchField !== b.matchField) return false;
  const pa = a.pattern.toLowerCase();
  const pb = b.pattern.toLowerCase();
  switch (a.matchType) {
    case 'equals':
      return b.matchType === 'equals' && pb === pa;
    case 'contains':
      return pb.includes(pa);
    case 'starts_with':
      return (b.matchType === 'starts_with' || b.matchType === 'equals') && pb.startsWith(pa);
    default:
      return false;
  }
}

/**
 * Shadowed rules: an enabled rule that an earlier enabled rule already covers can never win.
 * `rules` must be in application order. Returns shadowed rule id -> the earlier rule's id.
 */
export function findShadowed(rules: ImportRule[]): Map<string, string> {
  const out = new Map<string, string>();
  const enabled = rules.filter((r) => r.enabled);
  enabled.forEach((rule, i) => {
    const by = enabled.slice(0, i).find((earlier) => covers(earlier, rule));
    if (by) out.set(rule.id, by.id);
  });
  return out;
}

interface ApplicableRow extends MatchableRow {
  line: number;
  status: string;
  amount: string | null;
}

/**
 * Apply rules to preview rows. The first matching enabled rule by priority wins. A matched rule is skipped
 * (surfaced, never silently applied) when its category is archived or its kind does not fit the row's direction.
 */
export function applyRules<T extends ApplicableRow>(
  rows: T[],
  rules: ImportRule[],
  catById: Map<string, Category>,
): {
  rows: (T & { rule: RuleApplication })[];
  matched: number;
  unmatched: number;
  skipped: number;
  conflicting: number;
} {
  let matched = 0,
    unmatched = 0,
    skipped = 0,
    conflicting = 0;
  const out = rows.map((r) => {
    let rule: RuleApplication = { ruleStatus: 'unmatched', categoryId: null, ruleId: null };
    if (r.status === 'ok') {
      // #388: imports apply category rules only; tag, payee and split actions are for manual entry.
      const hit = rules.find((rule) => rule.action === 'category' && ruleMatches(rule, r));
      if (!hit) {
        unmatched++;
      } else {
        const cat = hit.categoryId ? catById.get(hit.categoryId) : undefined;
        const dir = BigInt(r.amount!) < 0n ? 'expense' : 'income';
        if (!cat || cat.isArchived) {
          rule = {
            ruleStatus: 'skipped',
            categoryId: null,
            ruleId: hit.id,
            ruleSkipReason: 'The matched rule points at an archived category',
          };
          skipped++;
        } else if (cat.kind !== dir) {
          rule = {
            ruleStatus: 'skipped',
            categoryId: null,
            ruleId: hit.id,
            ruleSkipReason: `Category "${cat.name}" is a ${cat.kind} category, but this row is ${dir}`,
          };
          skipped++;
        } else {
          rule = { ruleStatus: 'matched', categoryId: cat.id, ruleId: hit.id };
          matched++;
        }
      }
    }
    if (r.status === 'ok' && rule.ruleId) {
      const others = rules
        .filter((o) => o.action === 'category' && o.id !== rule.ruleId && ruleMatches(o, r))
        .filter(
          (o): o is ImportRule & { categoryId: string } =>
            o.categoryId !== null && o.categoryId !== rules.find((w) => w.id === rule.ruleId)!.categoryId,
        )
        .map((o) => ({ ruleId: o.id, categoryId: o.categoryId }));
      if (others.length > 0) {
        rule = { ...rule, otherMatches: others };
        conflicting++;
      }
    }
    return { ...r, rule };
  });
  return { rows: out, matched, unmatched, skipped, conflicting };
}

export async function loadCategoryMap(db: Db, userId: string): Promise<Map<string, Category>> {
  const rows = await db.select().from(categories).where(eq(categories.userId, userId));
  return new Map(rows.map((c) => [c.id, c]));
}

/** A transaction as the manual-entry form sends it (#388). */
export interface ManualDraft {
  description: string | null;
  /** Resolved payee name for payee-field matching; undefined when the draft has no payee. */
  payeeName?: string | undefined;
  /** Signed minor units. */
  amount: bigint;
  categoryId?: string | null | undefined;
  payeeId?: string | null | undefined;
  tagIds?: string[] | undefined;
  splits?: { categoryId: string; amount: bigint }[] | undefined;
}

export interface RulePatch {
  ruleId: string;
  ruleName: string;
  categoryId?: string;
  payeeId?: string;
  tagIds?: string[];
  splits?: { categoryId: string; amount: bigint }[];
}

/** Splits a signed total by whole percents; the first entry takes the rounding remainder. */
export function splitByPercent(
  total: bigint,
  spec: { categoryId: string; percent: number }[],
): { categoryId: string; amount: bigint }[] {
  let used = 0n;
  const out = spec.map((s, i) => {
    const part = i === 0 ? 0n : (total * BigInt(s.percent)) / 100n;
    used += part;
    return { categoryId: s.categoryId, amount: part };
  });
  out[0]!.amount = total - used;
  return out;
}

/**
 * Applies the first matching enabled rule to a manual-entry draft (#388). Returns null when no rule
 * matches or the rule would touch a field the user set explicitly: a set category or splits block
 * category and split actions, a set payee blocks a payee rename, and an already-present tag is a no-op.
 */
export function applyRuleToDraft(
  draft: ManualDraft,
  rules: ImportRule[],
  catById: Map<string, Category>,
): RulePatch | null {
  const hit = rules.find((r) =>
    ruleMatches(r, { description: draft.description, payee: draft.payeeName ?? null }),
  );
  if (!hit) return null;
  const dir = draft.amount < 0n ? 'expense' : 'income';
  const catOk = (id: string) => {
    const c = catById.get(id);
    return c && !c.isArchived && c.kind === dir;
  };
  switch (hit.action) {
    case 'category': {
      if (draft.categoryId || (draft.splits && draft.splits.length > 0)) return null;
      if (!hit.categoryId || !catOk(hit.categoryId)) return null;
      return { ruleId: hit.id, ruleName: hit.name, categoryId: hit.categoryId };
    }
    case 'tag': {
      if (!hit.tagId) return null;
      if ((draft.tagIds ?? []).includes(hit.tagId)) return null;
      return { ruleId: hit.id, ruleName: hit.name, tagIds: [...(draft.tagIds ?? []), hit.tagId] };
    }
    case 'payee': {
      if (draft.payeeId) return null;
      if (!hit.payeeId) return null;
      return { ruleId: hit.id, ruleName: hit.name, payeeId: hit.payeeId };
    }
    case 'split': {
      if (draft.categoryId || (draft.splits && draft.splits.length > 0)) return null;
      const spec = (hit.splitSpec ?? []) as { categoryId: string; percent: number }[];
      if (spec.length < 2 || spec.some((s) => !catOk(s.categoryId))) return null;
      return {
        ruleId: hit.id,
        ruleName: hit.name,
        splits: splitByPercent(draft.amount, spec),
      };
    }
    default:
      return null;
  }
}
