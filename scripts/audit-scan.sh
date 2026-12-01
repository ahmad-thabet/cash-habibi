#!/usr/bin/env bash
# Pre-publication scan (docs/operations/pre-publication-audit.md). Prints findings; exit 1 if any.
# Usage: scripts/audit-scan.sh [--diff BASE_REF]  (--diff limits the history check to BASE_REF..HEAD, for PRs).
# Default local development credentials (ledger:ledger@db|localhost|127.0.0.1:5432) are allowed.
set -uo pipefail
cd "$(dirname "$0")/.."
PAT='-----BEGIN [A-Z ]*PRIVATE KEY|AKIA[0-9A-Z]{16}|ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|xox[baprs]-[A-Za-z0-9-]{10,}|sk-[A-Za-z0-9]{20,}|postgres(ql)?://[^ "$<{]+:[^ "$<{@]+@|neon\.tech|northflank'
EX=(':!pnpm-lock.yaml' ':!THIRD_PARTY_LICENSES.md' ':!scripts/audit-scan.sh' ':!docs/operations/pre-publication-audit.md')
total=0
section() { # title, then findings on stdin
  echo "== $1"
  local out
  out=$(cat)
  if [ -n "$out" ]; then echo "$out" | cut -c1-160; total=$((total + $(echo "$out" | wc -l))); else echo "none"; fi
}
LOCAL='@(db|localhost|127\.0\.0\.1):5432'
section "working tree: secret and host patterns" < <(git grep -nIE -e "$PAT" -- . "${EX[@]}" | grep -vE "$LOCAL")
RANGE=(--all); [ "${1:-}" = "--diff" ] && RANGE=("${2:?base ref}..HEAD")
section "history: added lines matching the same patterns" < <(git log "${RANGE[@]}" -p --no-color -G"$PAT" --pretty=format: -- . "${EX[@]}" | grep -E -e '^\+' | grep -E -e "$PAT" | grep -vE "$LOCAL")
EMAIL='[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[a-z]{2,}'
OKMAIL='@([a-z0-9-]+\.)*example\.(com|org|net|test)$|@users\.noreply\.github\.com$'
section "email addresses in history outside example domains" < <(git log "${RANGE[@]}" -p --no-color --pretty=format: -- . "${EX[@]}" | grep -E -e "^\+" | grep -oE -e "$EMAIL" | grep -viE -e "$OKMAIL" | sort -u)
section "files that should never be tracked (now or in history)" < <(git log "${RANGE[@]}" --name-only --pretty=format: | grep -iE '(^|/)\.env$|\.pem$|\.key$|id_rsa|credentials' | sort -u)
section "real tickers and brand names in tracked files" < <(git grep -nIwE 'AAPL|MSFT|TSLA|GOOGL?|AMZN|NVDA|VOO|VTI|SPY' -- . "${EX[@]}")
echo "== info: distinct commit authors (a squashed publish replaces these)"
git log --all --pretty=format:'%an <%ae>' | sort | uniq -c
echo "findings: $total"
[ "$total" = 0 ]
