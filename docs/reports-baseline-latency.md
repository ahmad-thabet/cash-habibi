# Reports latency baseline (#339)

Measured 2026-12-02 on `pnpm seed:demo` data (6-month demo seed, ~500 transactions, 5 accounts
in USD/JOD/EUR, budgets, scheduled payments, people ledger, DEMO-ticker investments), API running
locally against the Neon dev database (remote, so each query includes ~150-300 ms network RTT;
absolute numbers on a localhost or same-region database will be lower). Median of runs, seconds.

| Endpoint | Median (s) |
| --- | --- |
| GET /reports/net-worth (6-month range) | 0.72 |
| GET /reports/cashflow | 0.30 |
| GET /reports/income-savings | 0.48 |
| GET /reports/spending | 0.36 |
| GET /reports/spending-matrix | 0.36 |
| GET /reports/budgets | 0.37 |
| GET /reports/budgets/yearly | 0.36 |
| GET /reports/budget-vs-actual | 0.42 |
| GET /reports/balances-by-currency | 0.30 |

Budget proposed in the v1.17.0 plan: 500 ms p95 on demo data, 1.5 s on the enlarged seed.
Net worth exceeds the 500 ms mark here, but the measurement includes the remote-database RTT on
every query; re-measure in CI-like conditions (localhost Postgres) before filing a precomputation
follow-up. All other endpoints are within budget even with the RTT included.
