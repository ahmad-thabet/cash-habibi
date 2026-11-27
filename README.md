# ledger (personal finance tracker)

Self-hosted, multi-currency personal finance tracker. The implementation plan is in [docs/plan.md](docs/plan.md).

## Status

- `packages/core`: Money (bigint minor units), currency table, FX (USD pivot, exact rational conversion), recurrence, auto-match scoring, balances and net worth, investment positions. 54 unit tests.
- Not started: `apps/api`, `apps/web`, `packages/shared`, Docker (waiting on the milestone order, plan section 13).

## Develop

```
pnpm install
pnpm test
pnpm typecheck
```
