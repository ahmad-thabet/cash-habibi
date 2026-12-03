#!/usr/bin/env node
/**
 * A5/#384: money is integer minor units end to end. Guard the money paths against float
 * constructors (`Number(`, `parseFloat(`, `.toFixed(`), which silently round or lose precision
 * past 2^53. A use is allowed only when the token line (or the line above it) carries a
 * `float-ok: <reason>` marker explaining why the value is not money (a percent, score, date
 * part, or month count). Ratios are computed with integer BigInt division first.
 */
import console from 'node:console';
import { readFileSync } from 'node:fs';
import process from 'node:process';

const FILES = [
  'packages/core/src/money.ts',
  'packages/core/src/bills.ts',
  'packages/core/src/balances.ts',
  'packages/core/src/fx.ts',
  'packages/core/src/compare.ts',
  'packages/core/src/iso4217.ts',
  'packages/core/src/importing.ts',
  'packages/core/src/receipt.ts',
  'packages/core/src/loans.ts',
  'packages/core/src/goals.ts',
  'packages/core/src/matching.ts',
  'packages/core/src/outlook.ts',
  'apps/api/src/services/transfers.ts',
  'apps/api/src/services/transactions.ts',
  'apps/api/src/services/reports.ts',
  'apps/api/src/services/reportBuilder.ts',
  'apps/api/src/services/accounts.ts',
  'apps/api/src/services/investments.ts',
  'apps/api/src/services/forecast.ts',
  'apps/api/src/services/outlook.ts',
  'apps/api/src/services/fxExposure.ts',
  'apps/api/src/services/bills.ts',
  'apps/api/src/services/imports.ts',
  'apps/api/src/services/export.ts',
  'apps/api/src/services/goals.ts',
  'apps/web/src/money.ts',
  'apps/web/src/pages/reports/budgetProgress.ts',
];

const TOKEN = /\bNumber\(|parseFloat\(|\.toFixed\(/;
const COMMENT = /^\s*(\/\/|\/\*|\*)/;

let bad = 0;
for (const file of FILES) {
  const lines = readFileSync(file, 'utf8').split('\n');
  lines.forEach((line, i) => {
    if (!TOKEN.test(line) || COMMENT.test(line)) return;
    if (line.includes('float-ok') || (lines[i - 1] ?? '').includes('float-ok')) return;
    bad += 1;
    console.error(`${file}:${i + 1}: float on a money path: ${line.trim()}`);
  });
}
if (bad) {
  console.error(
    `\n${bad} unmarked float use(s) on money paths. Convert to BigInt, or mark a non-money use with a float-ok: <reason> comment.`,
  );
  process.exit(1);
}
console.log(`no-float-money: ${FILES.length} money-path files clean`);
