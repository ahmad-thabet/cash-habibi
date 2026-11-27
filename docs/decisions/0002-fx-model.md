# ADR 0002: FX model

Status: accepted

Rates are stored as units of currency per 1 USD per day (`numeric(20,10)`, bigint scaled by 10^10 in core). Cross rate A to B is rate(B) / rate(A). Lookup uses the latest rate on or before the date and throws `FxRateNotFoundError` when none exists; it never returns 1.0. Conversion is one exact rational computation with a single rounding step. Provider chain: Frankfurter, then open.er-api.com, then the peg table; manual entries always allowed.

JOD peg: seeded at 0.709 JOD per 1 USD. Checked 2026-11-27 on the Central Bank of Jordan exchange-rate page (https://www.cbj.gov.jo/En/Pages/foreignexchangerates): USD buy 0.708, sell 0.710, so 0.709 is the midpoint. The peg stays in a seed table so it can be changed without a code change.

Seeding: on boot the app writes one `fx_rates` row per peg (JOD and USD, `rate_date` 1995-10-23, `source = 'peg'`), inserted with ON CONFLICT DO NOTHING. Because lookup takes the latest rate on or before the requested date, that single row covers every date, so JOD never depends on a third-party API. A manual rate on a later date overrides it from that date on.
