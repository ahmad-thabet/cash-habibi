# ADR 0008: Investment events and cash legs

Status: accepted

Investment events are allowed only on accounts of type `brokerage` or `crypto`. Brokerage cash legs (`transactions.kind = 'investment'`) are created and removed only by the investment-events service.
