# Import guides

Profiles tell ledger how to read a bank's file. This folder holds one guide per bank as profiles are built. This is a stub: add a file per bank, named `bank-name.md`.

## What a profile holds

| Setting | Meaning |
| --- | --- |
| `delimiter` | `,` `;` tab or `|` |
| `skipRows` / `hasHeader` | Preamble lines to drop, then whether the next row is a header |
| `dateColumn`, `dateFormat` | Column (header name or 0-based index) and an explicit format such as `DD/MM/YYYY`. Dates are never guessed. |
| `descriptionColumn`, `payeeColumn`, `externalIdColumn` | Text columns. A bank reference column as `externalIdColumn` gives the strongest duplicate detection. |
| `amountColumn` or `debitColumn` + `creditColumn` | One signed column, or separate money-out and money-in columns |
| `signRule` | `signed`, or `inverted` when a positive number means money out (card statements) |
| `decimalSeparator`, `thousandsSeparator` | `.` and `,` or the European reverse. Arabic-Indic digits and separators are converted automatically. |

OFX files (baseline reader) need no mapping: dates, amounts, FITID (used as the external id), name and memo are read directly.

## How duplicates are found

1. By external id (bank reference) within the same account.
2. Otherwise by a hash of account, date, amount and the normalized description. Two identical real transactions on one day are kept; only rows already in the database are skipped.

Import is two steps: preview (nothing is written), then commit (all rows or none). A committed import can be reverted as a batch, which removes its transactions and unlinks any scheduled payments they matched.

## Template

```
Bank:
File type / how to export:
Delimiter, header rows to skip:
Date column and format:
Amount columns and sign rule:
Separators:
Reference column (external id):
Quirks:
```

## Worked example

A bank exports semicolon-separated files with two preamble lines, `Booking date` as `DD/MM/YYYY`, a `Details` column, separate `Debit` and `Credit` columns, and European decimals (`1.234,56`):

```
{
  "delimiter": ";", "skipRows": 2, "hasHeader": true,
  "dateColumn": "Booking date", "dateFormat": "DD/MM/YYYY",
  "descriptionColumn": "Details",
  "debitColumn": "Debit", "creditColumn": "Credit",
  "decimalSeparator": ",", "thousandsSeparator": "."
}
```

Use Preview first. If rows show as errors, the reason column says which field failed to parse.
