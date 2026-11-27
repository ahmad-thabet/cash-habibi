# ADR 0001: Money representation

Status: accepted

Amounts are `{ amount: bigint minor units, currency }`. Minor-unit digits come from the currencies table (ISO 4217 seed in `packages/core/src/iso4217.ts`; JOD, KWD, BHD, OMR, TND = 3, JPY, KRW = 0, default 2). Never floating point. JSON transport is a string of minor units. Rounding is one function, half away from zero, applied only at conversion time. Source: plan sections 4.1, 4.2, 4.5.
