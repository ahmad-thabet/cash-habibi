# 0024. Foreign cash cost basis: moving average

Status: accepted (recorded with the FX exposure report, #398). Realized FX gain/loss itself is a deferred item; this ADR fixes the method it will use so the report and the future implementation cannot drift apart.

## Decision

Foreign cash (balances in a currency other than the user's base) tracks its cost basis with the **moving average** method: every acquisition of foreign currency (income, transfer in, conversion in) adds its base-currency value to the basis pool and its amount to the quantity pool; every disposal (spending, transfer out, conversion out) removes basis at the current average. A realized FX gain or loss on a conversion is the disposal proceeds minus the basis removed. This matches the investments default (weighted average) already in the product.

## Why this and not FIFO

- Cash is fungible. Unlike investment lots, one unit of a currency in an account is indistinguishable from another, and users think of a foreign balance as one pool, not a queue of dated lots.
- Moving average needs only two running totals per (account, currency), so it survives imports, back-dated edits and deleted transactions with a simple recompute; FIFO needs a durable lot ledger and lot matching on every edit.
- The average rate of the pool is also the natural rate for the "what changed since I got this money" question the exposure report answers.

## Limits

- Average cost smooths gains across the whole pool, so a realized gain can differ from a tax-lot method. Jurisdictions that mandate specific identification or FIFO for cash would need a lot ledger later; none is targeted now.
- The method applies to cash accounts only. Investments keep their own per-account cost-basis setting (weighted average or FIFO lots), which is untouched.
