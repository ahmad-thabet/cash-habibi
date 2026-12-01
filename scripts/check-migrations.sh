#!/usr/bin/env bash
# Fails when the Drizzle schema has changes that are not in a committed migration.
set -euo pipefail
cd "$(dirname "$0")/../apps/api"
before=$(find drizzle -type f | sort | xargs cat | sha256sum)
pnpm exec drizzle-kit generate --name ci_check >/dev/null
after=$(find drizzle -type f | sort | xargs cat | sha256sum)
if [ "$before" != "$after" ]; then
  echo "Schema is not in sync with migrations. Run: pnpm --filter @cash-habibi/api db:generate" >&2
  git status --short drizzle >&2 || true
  exit 1
fi
echo "Migrations are in sync with the schema."
