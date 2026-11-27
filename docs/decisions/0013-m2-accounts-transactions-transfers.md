# ADR-0013: M2 accounts, transactions, transfers and dashboard rules

Status: accepted. Where final-plan.md is silent, M2 follows these rules.

- Money crosses the API as strings of minor units, never JSON numbers.
- Generic transaction create/patch only produce `standard` or `adjustment`. Transfers exist only through the transfer service.
- Manual-valuation accounts reject transactions (409). Posted date before `opening_date` is rejected (422). Currency comes from the account.
- Income category needs a positive amount. An expense category on an inflow is allowed (refund).
- Splits: at least two, same sign as the parent, sum equals the parent, parent category null.
- Transfer legs: the fee leg sits on the from-account and is on top of the sent amount (ADR-0004). Accounts must differ. `fxRate` is to-units per 1 from-unit; received must equal sent x rate within 1 minor unit. Same currency means rate 1 and equal amounts.
- Editing a leg: date, notes, description apply to all legs. Amount changes go through `PATCH /transfers/:id` (422 on a leg). Deleting a leg soft-deletes the whole transfer.
- Atomicity is proven with a test seam (`hooks.afterFirstLeg`) that throws after the first leg insert.
- Currency and valuation mode are locked once an account has transactions. An account with transactions cannot be deleted (archive instead).
- Dashboard: if a needed FX rate is missing, `netWorth` (or month income/expense) is `null` and `missingRates` lists the currencies. It never falls back to 1.0. Month flows are converted per transaction date over `standard` transactions, split by sign.
- `needsReviewCount` in M2 means uncategorised standard transactions without splits. M3 rewires it to occurrences. `upcomingCount` and `overdueCount` are 0 until M3.
- Cursor pagination orders by `posted_date desc, id desc` with an opaque keyset cursor.
- Not in M2: `POST /fx/refresh` (M7 provider toggles) and balance assertions (M6).
