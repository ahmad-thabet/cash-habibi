# ADR 0007: Manual-mode accounts reject transactions

Status: accepted

Accounts with `valuation_mode = 'manual'` accept no transactions (HTTP 409). Valuations are the only balance source for them.
