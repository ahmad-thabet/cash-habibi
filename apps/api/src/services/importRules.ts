import { and, asc, eq } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { categories, importRules } from '../db/schema.js';

export type ImportRule = typeof importRules.$inferSelect;
type Category = typeof categories.$inferSelect;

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
): { rows: (T & { rule: RuleApplication })[]; matched: number; unmatched: number; skipped: number } {
  let matched = 0,
    unmatched = 0,
    skipped = 0;
  const out = rows.map((r) => {
    let rule: RuleApplication = { ruleStatus: 'unmatched', categoryId: null, ruleId: null };
    if (r.status === 'ok') {
      const hit = rules.find((rule) => ruleMatches(rule, r));
      if (!hit) {
        unmatched++;
      } else {
        const cat = catById.get(hit.categoryId);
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
    return { ...r, rule };
  });
  return { rows: out, matched, unmatched, skipped };
}

export async function loadCategoryMap(db: Db, userId: string): Promise<Map<string, Category>> {
  const rows = await db.select().from(categories).where(eq(categories.userId, userId));
  return new Map(rows.map((c) => [c.id, c]));
}
