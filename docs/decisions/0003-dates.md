# ADR 0003: Dates

Status: accepted

Money dates (`posted_date`, `due_date`) are plain calendar dates. `packages/core` models them with `@js-temporal/polyfill` `Temporal.PlainDate` and exposes them as `YYYY-MM-DD` strings, which sort in date order and map to Postgres `date`. No timezone or DST arithmetic is possible on them. "Today" and "overdue" are computed in the user's IANA timezone with `todayIn(timeZone)` (default Asia/Amman). Weekend days are a user setting (default Friday and Saturday).
