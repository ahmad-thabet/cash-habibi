# ADR 0016: M5 investment rules

Status: accepted

Resolves the points the plan leaves open for investments. Builds on ADR-0008.

- **Cash legs.** Buy: `-(gross + fee)`. Sell: `gross - fee`. Dividend: `gross - fee`. Fee event: `-gross`. Split, opening position, transfer in and transfer out have no cash leg. Legs are `transactions.kind = 'investment'`, created, rewritten and hard-deleted only by the investment-events service. Editing or deleting a leg through `/transactions` returns 409.
- **Amounts.** `gross_amount` and `fee_amount` are in the account currency. If `gross_amount` is missing for a buy, sell, opening position or transfer in, it is derived from `quantity x unit_price`. When the instrument currency differs from the account currency this needs an explicit `fx_rate`; otherwise the request is rejected (no guessing).
- **History must replay.** After every create, edit or delete, the whole history of the account and instrument pair is replayed in order (trade date, then creation order). Anything that would oversell on any date is rejected with 409 and rolled back.
- **Cost basis.** Weighted average. Buy fees are capitalized into the basis. Sell fees reduce realized P/L. A sell or transfer out removes `basis x qty / held`, rounded half away from zero, and the full basis when everything is sold. Dividend fees reduce the dividend. Dividends and standalone fees are reported separately from price return.
- **Transfers between accounts.** `POST /investment-transfers` writes a `transfer_out` and a `transfer_in` event in one database transaction. The basis that leaves the source at its weighted-average cost is stored as the `gross_amount` of the `transfer_in`. Both accounts must share a currency, because the basis is stored in account currency. No cash moves.
- **Valuation.** Market value is `quantity x latest price on or before asOf`, in instrument minor units, rounded once, then converted to the account currency at the rate on the price date. A missing rate gives a null value and is listed in `missingRates`. A position with no price has a null value. It is never valued at cost or at 1.0.
- **Prices.** `PUT /prices` stores a manual close. `POST /prices/refresh` fetches Yahoo (last five daily closes) and CoinGecko (spot price for today, in the instrument currency), honours `PRICE_YAHOO_ENABLED` and `PRICE_COINGECKO_ENABLED`, and one failing instrument does not stop the rest. Manual instruments are skipped. There is no background price job yet; the Settings toggles arrive in M7.
- **Instruments.** User-owned instruments are created through the API. Shared catalog rows (`user_id` null) are readable but not editable. Currency cannot change once an instrument has events.
