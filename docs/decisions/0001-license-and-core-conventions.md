# ADR 0001: License default and core conventions

Status: accepted

- License: AGPL-3.0 (plan default, section 2). Switch to MIT only if the owner asks.
- Dates in `packages/core` are plain `YYYY-MM-DD` strings with UTC-based calendar math, so there is no timezone or DST drift.
- FX rates are stored in core as bigint scaled by 10^10 (matches numeric(20,10)), so conversion is exact integer math with a single rounding step (half away from zero).
- Rates are parsed from decimal strings; more than 10 decimals is an error, not a silent round.
- Runtime dependencies in core: none. Dev: vitest, fast-check.
