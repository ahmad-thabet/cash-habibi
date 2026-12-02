# User guide

## First run

Create the owner account on the setup screen. Pick your base currency (reports are shown in it) and timezone (what "today" means for due dates and reminders). This works exactly once; after that the app asks you to sign in.

## Getting around

The left sidebar lists the main areas: Dashboard, Transactions, Scheduled, Investments, Reports, Import and Settings. On small screens it hides behind the menu button. The toolbar holds quick actions (new transaction, transfer, import), the language pill and your account menu. Press `Ctrl`/`Cmd` + `K` anywhere to search transactions, payees and pages. Pages that both list and add records (Transactions, Accounts, Scheduled) split into History (the list, with its filters) and Manage (the add forms) tabs, so adding never means scrolling past the whole list. Feedback (saved, failed, refreshed) appears as toasts in the corner.

## Dashboard

Home. KPI cards show net worth, this month's income and spending, and what is due soon. Below them: net-worth and cash-flow charts, a budgets strip, upcoming and overdue payments, recent activity, and any reconciliation items needing attention. The "Due today" panel lists today's occurrences with one-click Pay/Skip. Everything clicks through to the full page.

## Accounts

Add accounts in any currency. Checking, savings and cash accounts track transactions from an opening balance. Brokerage and crypto accounts hold positions. Manual-mode accounts (property, loans) take valuations instead of transactions. Untick "include in net worth" to keep an account out of reports.

Archiving hides an account from pickers and daily use without deleting its history. Archived accounts sit in their own section at the bottom of the Accounts page, where one click restores them.

## Transactions

Amounts are signed: negative is money out. A transaction can have a payee, category, tags and split lines. Attach receipts or invoices from the transaction's detail view (up to 10 MB per file by default). Transfers move money between your accounts, including across currencies; a fee is charged on top and does not reduce the amount received.

## Scheduled payments

Create a rule (once, weekly, monthly and so on). Each due date becomes an occurrence you mark paid, which can create the matching transaction in one step. Matching imported transactions to occurrences is suggested for you to confirm. Set "remind days before" to get a reminder. Editing a rule only changes future occurrences; history is never rewritten.

## Importing

The simplest way in is the ledger template: download it from the Import page (CSV or Excel), fill one row per transaction (date, positive amount, expense or income, account name, currency, and optional category, payee, notes and tags), and upload it. Rows can name different accounts; a row in a different currency than its account converts at that date's exchange rate (the original amount and currency stay on the transaction), and if no rate exists the row is flagged instead of rejected silently. The preview shows what will import, what is a duplicate, which rows have errors and why, and which categories, payees and tags will be created on confirm.

To try the flow without real data, the Import page also offers a generated sample file: about 400 fake rows with shuffled dates, twelve categories, one currency per sample account (JOD and USD), blank and Arabic/English notes, repeated same-day rows, and five deliberately bad rows (marked in their notes) so the validation errors are easy to see. It is generated on download and contains no real data.

For bank statement files, pick the account and a profile that describes the bank's columns (CSV or OFX). Preview shows every row as ok, duplicate or error and writes nothing. Commit writes all rows or none. A committed batch can be reverted. See the [import guides](import-guides/README.md).

## Investments

Record buys, sells, dividends, splits and fees. Prices come from Yahoo Finance or CoinGecko if enabled, or enter them by hand. Cost basis is weighted average.

## Reports and reconciliation

Net worth over time, cash flow, spending by category, month, tag or payee, budgets with optional rollover, and balance checks against your bank statement (assert what the bank says; ledger shows the variance). The spending-by-month grid pivots categories against months with totals, monthly averages and the change versus the previous month; click any cell to list its transactions, or download the grid as CSV. If an exchange rate is missing, the figure is marked incomplete and the missing currency is listed. Add the rate in Settings or run "Refresh exchange rates".

The Reports page is a set of tabs, each with its own link, and the date range and currency in the address bar carry between tabs. `/reports` opens Overview.

| Report | Tab |
| --- | --- |
| Summary of net worth, cash flow, top spending and budgets | Overview |
| Net worth, allocation, balances by currency | Net worth |
| Cash flow and Income & savings | Cash flow |
| Spending by category, tag or payee, and the monthly grid | Spending |
| Budget vs actual, budget list, yearly and forecast | Budgets |
| Report builder and saved reports | Custom |
| Balance checks against your bank statement | Reconciliation |

Net worth, Cash flow and Spending can compare with the previous period.

### Report builder

Build your own report on the Custom tab: pick a measure (spending, income or net), a grouping (category, month, payee, tag or account), a date range (presets like the last 6 months, or a custom from/to), and optional filters for specific accounts, categories, payees or tags. Run shows the result as a table or a bar chart, in your base currency, with the same missing-rate flagging as the built-in reports. "Export CSV" downloads the current result. Give the report a name and Save to keep it; saved reports can be reopened (which re-runs them with fresh data), updated, or deleted.

## People ledger

The People page tracks money between you and the people in your life, separate from your accounts. Add a person, then record entries: "You lent" and "You borrowed" open a debt, "You repaid" and "They repaid" settle one, and gifts are kept for the record without moving any balance. Each person shows a running balance per currency: green means they owe you, red means you owe them. Rename a person in place from the People page. The add-entry form's optional "Link transaction" picker ties an entry to one of your recent transactions, and linked entries are marked as linked. Each entry row has its own link picker, so you can change or clear the link after the fact. A people import template (CSV: person, kind, amount, currency, date, notes) is linked from the People page for filling in entries in a spreadsheet. Deleting a person removes their history.

Repayment schedules: when you add or edit a scheduled payment you can tie it to a person. Every time one of its occurrences is settled (marked paid or matched to a transaction), a repayment entry is posted to that person's ledger automatically - "You repaid" for expenses, "They repaid" for income. Unlinking the occurrence removes the entry again. Open a person to see the payoff projection: given what is still owed and the active schedule, the estimated date the balance reaches zero and how many payments that takes. The projection looks up to 10 years ahead; a balance settling beyond that is marked as more than 10 years out rather than given a date.

## Settings

- Currencies: choose the currencies you actually use. Once any are selected, currency pickers across the app show only those. A currency still referenced by accounts, transactions, scheduled payments, budgets, investments, people entries, or your base currency cannot be removed; historical exchange rates and snapshots stay untouched.
- Language: English or Arabic, saved to your profile and applied on every sign-in. Arabic switches the whole layout to right-to-left; numbers always keep their correct sign and direction.
- Theme: the toolbar toggle switches between dark and light; the default follows your device's setting. Settings > Page themes can pin any page to light or dark regardless of the global choice (per browser).
- Two-factor sign-in: scan the key in an authenticator app and save the recovery codes. Each works once.
- Reminders: ntfy, webhook or email channels. Use "Send test" to check one.
- Data providers: turn off any outside service. Server-side env flags can disable one for everyone.

## Install as an app

In a supported browser use "Install" or "Add to Home Screen". The app shell opens offline; your data needs a connection to the server. Your data is never cached on the device.

## Category tools

Settings has a Categories section. Rename any category in place, or merge one category into a sibling of the same kind and level: every transaction, split, scheduled payment, payee default and budget moves to the target and the source is archived. A category with subcategories must merge or archive them first. Archived categories appear at the bottom of the section with a Restore button.

On the Reports Budgets tab, the budget form's Suggest button fills the amount with the category's average monthly spend in the chosen currency, rounded up to whole units; spending in other currencies is converted at each transaction date's exchange rate, and the Window field sets how many complete months (1-12, default 3) the average covers. Categories that already have a budget in that currency are not suggested.

## Loans and debt payoff

Open **Loans** in the menu. Every loan, mortgage, credit card and other liability account is listed. Enter its terms (original amount, yearly rate, a term or a monthly payment, start date and payment day) to see the payment schedule, the total interest, and whether you are ahead of or behind the schedule based on the payments you recorded.

Amounts are whole minor units (cents). Interest is the balance times the yearly rate divided by 12, rounded half up, and the last payment absorbs any remainder so the balance ends at exactly zero. A payment that does not cover the monthly interest shows a "never pays off" warning.

Type an extra monthly amount or a one-time payment to see the months and interest it saves. The **Debt payoff planner** compares avalanche (highest rate first), snowball (smallest balance first) and a custom order. It works in one currency at a time and never mixes currencies. Creating the scheduled payment is still done by you on the Scheduled page, using the amount and day shown.

## Dashboard widgets

The dashboard looks the same as before until you add widgets. Choose **Customize** under "Your widgets" to add goals, recent transactions, upcoming scheduled payments, income and savings rate, or portfolio allocation, and to move or remove them with the Up, Down and Remove buttons. Your choice is saved to your account. **Reset to default** removes all extra widgets after you confirm. If one widget cannot load, the others keep working.

## Cost basis method

Investments uses weighted average cost by default. Under **Cost basis method** you can switch to FIFO (oldest units sold first) or Specific lot. Choose a method, press **Compare realized gains** to see the effect on realized gains per currency, then confirm. Nothing you entered changes; only how gains are calculated. With Specific lot, a sell can pick its lots through the API (`PUT /investments/lot-allocations`, lots listed at `GET /investments/lots`); sells without a pick use FIFO and are flagged. Per-account overrides are set through the API (`PUT /investments/cost-basis`). Transfers between accounts still move weighted-average cost.

## Stock splits

Record a split as an investment event with its ratio (2 for a 2 for 1 split, 0.1 for a 1 for 10 reverse split). Before it is saved, Cash-habibi shows the units before and after and asks you to confirm. Units are adjusted when positions are calculated, under every cost basis method; each lot splits in proportion and total cost does not change. Your earlier buys and sells are never edited. A reverse split can leave a fraction of a unit (units keep ten decimal places); record any cash paid in lieu as a normal sell. Some price providers already adjust old prices for splits: if saved prices exist from before the split date, Cash-habibi shows a notice so you can check them and avoid adjusting twice.
