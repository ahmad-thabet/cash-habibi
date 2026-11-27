# User guide

## First run

Create the owner account on the setup screen. Pick your base currency (reports are shown in it) and timezone (what "today" means for due dates and reminders).

## Accounts

Add accounts in any currency. Checking, savings and cash accounts track transactions from an opening balance. Brokerage and crypto accounts hold positions. Manual-mode accounts (property, loans) take valuations instead of transactions. Untick "include in net worth" to keep an account out of reports.

## Transactions

Amounts are signed: negative is money out. A transaction can have a payee, category, tags and split lines. Transfers move money between your accounts, including across currencies; a fee is charged on top and does not reduce the amount received.

## Scheduled payments

Create a rule (once, weekly, monthly and so on). Each due date becomes an occurrence you mark paid. Matching imported transactions to occurrences is suggested for you to confirm. Set "remind days before" to get a reminder.

## Importing a statement

Import, choose the account, upload a CSV, XLSX or OFX file, and pick or build a profile. Preview shows every row as ok, duplicate or error and writes nothing. Commit writes all rows or none. A committed batch can be reverted. See the [import guides](import-guides/README.md).

## Investments

Record buys, sells, dividends, splits and fees. Prices come from Yahoo Finance or CoinGecko if enabled, or enter them by hand. Cost basis is weighted average.

## Reports and reconciliation

Net worth over time, cash flow, spending by category, month, tag or payee, budgets with optional rollover, and balance checks against your bank statement. If an exchange rate is missing, the figure is marked incomplete and the missing currency is listed. Add the rate in Settings or run "Refresh exchange rates".

## Settings

- Language: English or Arabic. Arabic switches the layout to right-to-left.
- Two-factor sign-in: scan the key in an authenticator app and save the recovery codes. Each works once.
- Reminders: ntfy, webhook or email channels. Use "Send test" to check one.
- Data providers: turn off any outside service.

## Install as an app

In a supported browser use "Install" or "Add to Home Screen". The app shell opens offline; your data needs a connection to the server.
