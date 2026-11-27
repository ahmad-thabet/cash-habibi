# ADR-0015: M4 import pipeline rules

Status: accepted. Fills gaps in final-plan sections 5 and 10.

- Preview is stored on the batch row in a new nullable `import_batches.preview jsonb` column (migration 0001) so commit does not need the file again. It is cleared on commit. This is the only schema change beyond section 5.
- Formats: CSV and a baseline OFX reader (SGML and XML STMTTRN). XLSX is accepted as a profile format but preview returns 422 asking for CSV export; XLSX parsing is not in M4's deliver list.
- Dates use an explicit profile format and are never guessed. Amounts are parsed exactly into minor units; more decimals than the currency allows is a row error unless the extra digits are zeros. Arabic-Indic and Persian digits and Arabic separators are normalized first.
- Row errors (bad date or amount, zero amount, before the account opening date) are reported in the preview and skipped on commit. Everything else commits atomically in one database transaction.
- Dedupe: external id first (exact, per account, deleted rows included because the unique index covers them), then dedupe_hash against existing non-deleted rows without an external id. With k existing and m identical rows in the file, the first k are duplicates and the surplus imports. Manual transactions now also store `dedupe_hash`, so imports see them; rows created before M4 have none.
- Re-uploading a committed file is 409. After a revert the same file can be previewed and imported again (the unique `(account_id, file_sha256)` row is reused).
- Commit re-checks duplicates, then runs auto-match (ADR-0014) for each inserted row. Imported rows get status `cleared`, no payee (the payee column is folded into the description, so revert never leaves payees behind).
- Revert deletes the batch's transactions outright (not soft delete), returns any occurrence linked to them to pending, and marks the batch reverted. That restores the pre-import state exactly, which a soft delete would not (balances aside, rows and unique external ids would remain).
- JSON export is schema-versioned (`version: 1`): settings plus every user-owned table, ids preserved, owner ids and password hashes omitted, only manual FX rates. Restore is a service function used by tests and tooling, not an HTTP endpoint (plan section 8: restore is pg_restore in v1). It is destructive for the target user.
- CSV export neutralizes spreadsheet formula injection by prefixing risky text cells with an apostrophe.
- Uploads are capped at 10 MB.
