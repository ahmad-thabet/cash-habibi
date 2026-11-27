# ADR 0012: Default income category "Other income"

Status: accepted

Section 5 seeds both an expense and an income category named "Other", but it also requires `UNIQUE NULLS NOT DISTINCT (user_id, parent_id, name)` on categories. Two top-level categories called "Other" violate that constraint. The simplest fix that keeps the constraint is to name the income one "Other income". The constraint stays as written.
