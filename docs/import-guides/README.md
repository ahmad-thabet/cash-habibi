# Import guides

## The ledger template (start here)

The template is the built-in format that needs no profile or mapping. Download it from the Import page as CSV or Excel (.xlsx, with a "How to fill" sheet), fill one row per transaction, and upload the CSV.

| Column      | Rules                                                                                                                                                                                           |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `date`      | Strict ISO: `YYYY-MM-DD`.                                                                                                                                                                       |
| `amount`    | Always positive, dot decimals (`12.50`). Never signed: direction carries the sign.                                                                                                              |
| `direction` | `expense` (money out) or `income` (money in).                                                                                                                                                   |
| `account`   | The exact name of the ledger account. Rows in one file may name different accounts; an unknown name is an error row.                                                                            |
| `currency`  | The account's 3-letter code. Checked against the account.                                                                                                                                       |
| `category`  | Optional. Matched by name (case-insensitive); unknown ones are created after the preview confirms, with the kind the direction implies. An existing category of the other kind is an error row. |
| `payee`     | Optional. Matched or created like categories.                                                                                                                                                   |
| `notes`     | Optional free text.                                                                                                                                                                             |
| `tags`      | Optional, separated by semicolons (`food;work`). Matched or created like categories.                                                                                                            |

Header names are matched case-insensitively and in any order; extra columns are ignored. Dates before an account's opening date, zero or negative amounts, and unknown accounts are error rows with a reason each. Duplicates (same account, date, amount and payee) are skipped, exactly as with bank files.

## Bank profiles

Profiles tell Cash-habibi how to read a bank's file. This folder holds one guide per bank as profiles are built. This is a stub: add a file per bank, named `bank-name.md`.

## What a profile holds

| Setting                                                | Meaning                                                                                                     |
| ------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------- |
| `delimiter`                                            | `,` `;` tab or `                                                                                            | `   |
| `skipRows` / `hasHeader`                               | Preamble lines to drop, then whether the next row is a header                                               |
| `dateColumn`, `dateFormat`                             | Column (header name or 0-based index) and an explicit format such as `DD/MM/YYYY`. Dates are never guessed. |
| `descriptionColumn`, `payeeColumn`, `externalIdColumn` | Text columns. A bank reference column as `externalIdColumn` gives the strongest duplicate detection.        |
| `amountColumn` or `debitColumn` + `creditColumn`       | One signed column, or separate money-out and money-in columns                                               |
| `signRule`                                             | `signed`, or `inverted` when a positive number means money out (card statements)                            |
| `decimalSeparator`, `thousandsSeparator`               | `.` and `,` or the European reverse. Arabic-Indic digits and separators are converted automatically.        |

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
