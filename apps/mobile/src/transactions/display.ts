import type { TransactionItem } from './grouping';

/** #439: RN-free display logic for transaction rows and the detail screen. */

export interface Lookups {
  payees: Readonly<Record<string, string>>;
  categories: Readonly<Record<string, string>>;
}

export type Direction = 'income' | 'expense' | 'transfer';

// Literal key maps: the i18n unused-key check only counts t('literal') references.
export const DIRECTION_KEYS: Record<Direction, string> = {
  income: 'transactions.direction.income',
  expense: 'transactions.direction.expense',
  transfer: 'transactions.direction.transfer',
};

export const STATUS_KEYS: Record<string, string> = {
  pending: 'transactions.status.pending',
  cleared: 'transactions.status.cleared',
  reconciled: 'transactions.status.reconciled',
};

export function direction(tx: TransactionItem): Direction {
  if (tx.transferId) return 'transfer';
  return BigInt(tx.amount) >= 0n ? 'income' : 'expense';
}

/** Payee name, else category name, else the description; null when nothing describes it. */
export function transactionTitle(tx: TransactionItem, lookups: Lookups): string | null {
  if (tx.payeeId && lookups.payees[tx.payeeId]) return lookups.payees[tx.payeeId];
  if (tx.categoryId && lookups.categories[tx.categoryId]) return lookups.categories[tx.categoryId];
  if (tx.description && tx.description.trim()) return tx.description.trim();
  return null;
}

/** Category name for a split row, or null for the UI's uncategorized fallback. */
export function splitTitle(categoryId: string, lookups: Lookups): string | null {
  return lookups.categories[categoryId] ?? null;
}

/** Human-readable byte size for attachment rows. BigInt math only (repo rule). */
export function formatBytes(sizeBytes: number): string {
  if (sizeBytes < 1024) return `${sizeBytes} B`;
  const size = BigInt(sizeBytes);
  const kbTenths = (size * 10n + 512n) / 1024n;
  if (kbTenths < 10240n) {
    const frac = kbTenths % 10n;
    return frac === 0n ? `${kbTenths / 10n} KB` : `${kbTenths / 10n}.${frac} KB`;
  }
  const mbTenths = (size * 10n + 524288n) / 1048576n;
  return `${mbTenths / 10n}.${mbTenths % 10n} MB`;
}
