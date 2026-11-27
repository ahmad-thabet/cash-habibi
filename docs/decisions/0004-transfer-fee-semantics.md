# ADR 0004: Cross-currency transfer fee semantics

Status: accepted

The fee is charged on top of the principal and does not reduce the received amount. A transfer has an out leg, an in leg and an optional fee leg. `transfers.fx_rate` is the effective rate (in-currency units per 1 out-currency unit) entered by the user, not the market rate. Same-currency transfers use rate 1 and |in| = |out|. Cross-currency: | |in| - round(|out| x rate x 10^(toDigits - fromDigits)) | <= 1.
