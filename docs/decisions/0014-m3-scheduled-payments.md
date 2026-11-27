# ADR-0014: M3 scheduled payments engine rules

Status: accepted. Fills gaps in final-plan section 7.

- Generation runs at app boot and then hourly (idempotent via UNIQUE(scheduled_payment_id, due_date)), not once a day, because "today" is per-user-timezone.
- Creating a rule backfills at most 31 days before today, so a rule with an old start date shows recent overdue items without flooding. A `once` rule always keeps its own due date.
- Regeneration deletes or updates only occurrences that are future, pending and not overridden. Paid, skipped, overridden and past rows are never changed.
- `pay` creates the transaction from the rule (account, payee, category, name as description; amount and date overridable) and links it in one database transaction, `matched_by='created'`. Posted date defaults to today in the user's timezone.
- Linking requires the same currency, the rule's account when set, a non-transfer transaction, and a direction match (expense needs an outflow). One transaction satisfies one occurrence (409 otherwise).
- Auto-match runs after a manual transaction create (and is exported for the M4 import commit). It links the best candidate scoring >= 0.85 on rules with `auto_match`, sets `matched_by='auto'`, `needs_review=true`. Scores 0.5 to 0.85 appear only in `GET /occurrences/:id/suggestions`. The date score uses ADR-0005.
- Undo of an auto-match is `unlink`: the occurrence returns to pending and the transaction is left alone. `confirm` clears `needs_review`.
- Editing one occurrence (due date or amount) sets `is_overridden`.
- A rule with paid occurrences cannot be deleted (409); deactivate it instead.
- Dashboard: `upcomingCount` is pending occurrences due in the next 30 days, `overdueCount` is pending and past due, `needsReviewCount` is occurrences with `needs_review` (supersedes the M2 interim meaning in ADR-0013).
- Upcoming view groups by week using the user's `week_starts_on`; totals are per currency plus a converted total (null with `missingRates` when a rate is missing).
- Reminders are M7. Only the in-app badge exists now.
