# Changelog

One section per release, newest first. The release workflow publishes the
section matching the new tag into the GitHub release notes.

## v1.23.0

- Spending reports explain when they use an earlier exchange rate, with its date and whether it was entered manually (#513).
- Added regression checks for synthetic statement imports, including repeated OFX IDs and reverting one exact batch (#510).
- Verified a synthetic backup restores into a separate disposable database, preserves balances and reports, supports both users signing in, and allows writes and import reversal after restore (#511).
- Expanded normal session-expiry and member-access checks (#512).
- No database migration. To roll back, redeploy the previous v1.22.5 build.

## v1.22.5

- Reports date ranges now count calendar days, even across daylight-saving changes (#507).
- Long amounts fit chart axes on small screens; all seven Reports tabs are checked at 360px in Arabic RTL with synthetic data (#509).
- Added exact minor-unit money fixtures and cross-currency transfer balance checks (#505, #506).
- Concurrent local browser test runs use separate ports and clean up their disposable database and files after normal or failed runs (#508).
- No database migration. To roll back, redeploy the previous v1.22.4 build.

## v1.22.4

- Local test runs now default to disposable local Postgres, and using the hosted dev database for them requires an explicit opt-in (`E2E_HOSTED_DB=1` plus an exact host scope check) - after leaked throwaway databases filled the dev project's storage allowance (#499).

## v1.22.3

- README shows the CI badge again now that the repo is public, and the add-form Advanced-tab e2e check is back in the blocking suite: its midnight date-boundary flake was fixed in #405 and #406, and the quarantine is retired (#403, #416).

## v1.22.2

- Security: pin minimatch to the patched release, clearing the production dependency advisories (#494).

## v1.22.1

- Security: notification channel URLs (webhook and ntfy) are now validated like outgoing webhooks - no credentials in the URL, link-local and cloud-metadata addresses blocked, private ranges blocked when enabled - and delivery no longer follows redirects (#493).

## v1.22.0

- Reports on a phone: the range, date and currency controls now wrap two per row on small screens instead of squeezing into one truncated line, and every reports tab is covered by a mobile fit check (#487).
- Transactions can be recorded in a different currency than the account: the add form takes a foreign amount, prefills the exchange rate for the transaction day from the rate table, and lets you edit it in place; the converted account amount posts with the original foreign amount and currency stored (#488, #489).

## v1.21.1

- Fixed release automation so mobile-milestone merges no longer tag a web release (#478).

## v1.21.0

- Native token auth for mobile clients: login, two-factor challenge, rotating refresh tokens with family revocation on reuse, session list/revoke, plus GET /api/v1/meta for version negotiation (#434). The mobile app itself ships separately as mobile-v0.1.0.

## v1.20.0
- Recurring payment detection now flags a recent price rise ("went up from X to Y") when the latest charge is at least 5% above the usual amount, so a subscription quietly getting more expensive is visible before you schedule it (#396).
- Loan terms now make the interest convention an explicit setting: monthly (rate / 12, the default, matching most bank quotes) or daily (simple interest on the actual calendar days between payments). Schedules, what-ifs, rate-change plans and the debt payoff planner all follow the setting (#397).
- Cash flow outlook adds a forward-looking band to the forecast: scheduled payments plus typical unscheduled spending from the trailing 90 days, with a likely range that widens the further you look, a per-account low-balance warning and a base-currency total (#394).
- FX exposure report on the net worth tab: balances grouped by currency at today's rate with each currency's share of the total, plus a what-if rate-change revaluation; currencies without a rate are listed instead of guessed (#398).

## v1.19.0
- Transactions: filter by date range, category, tag and amount range; search also matches payee and tag names; save the current filters under a name and reapply them in one tap; the address bar always shows the active filters so a filtered view can be shared or bookmarked; bulk delete with undo joins bulk edit (#387).
- Privacy mode hides every amount in the app behind a mask from one tap in the profile menu, and an optional screen lock asks for a PIN after 15 minutes without input; both are per device. Reminder text can keep amounts out while webhooks keep the structured fields (#390).

- Rules engine v2: rules can now set a payee, add a tag, or split a transaction by percent (not just set a category), rules apply to manual entry too, and a dry-run previews saved rules against recent transactions (#388)

- First-run guide for new users: language, base currency, currencies and a first account in one dialog, with optional clearly labelled demo data that is removable in one action (#391)
- Arabic and right-to-left polish: plural families for count strings (Arabic uses all six CLDR forms, so "3 معاملات" vs "11 معاملة" are both correct), a date format option (year-first, day-first or month-first) saved to your profile and applied in the transaction lists, and a full native-reader pass over the Arabic strings including a swapped owes-you / you-owe pair (#392).
- Quick-add: type a line like "coffee 12 ils" anywhere (q key, Ctrl/Cmd+K, or the mobile floating button), see exactly how it was understood, then save (#389)
- Screen reader pass: every data table's column headers are announced when moving through cells, the import preview table has a spoken caption, and the chart kit's "view as table" alternative marks its column headers; a manual VoiceOver and TalkBack test script now lives in docs/a11y.md (#393).

## v1.18.0
- App updates no longer take over mid-session: when a new version is deployed a prompt offers to reload, and the offline experience is explicit - a banner while you are offline, and a write attempted offline is refused with a message instead of failing silently later (#402).
- Settings now shows the background jobs (exchange-rate refresh, price refresh, payment reminders) with their last successful run and last failure, and how much space attachments use; a job failure also sends a notification through your configured channels. The /healthz probe answers with the app version (#401).
- Statement imports handle real-world files: UTF-8/UTF-16 and Arabic (Windows-1256) encodings are detected with a manual override, dates and amounts pasted from Arabic bank sites parse even with invisible direction marks and Arabic-Indic digits, and the preview shows the raw file value next to the parsed one. Same-day same-amount rows are now shown as possible duplicates you can choose to import instead of being silently skipped; only bank-reference matches are always skipped (#400).
- The web app's "today" (new transaction date, report presets) follows your time zone setting instead of UTC, so late-night entries are not dated the day before (#385).
- The net worth report runs its per-account and per-date queries a few at a time instead of one by one, so long ranges load faster with identical numbers (#380).

## v1.17.1
- Fix the Reports charts' value axis showing amounts 100x too big (the axis used raw minor units while tooltips and tables showed the converted amount), widen the axis gutter so tick labels are not clipped, space category labels so dates no longer overlap, and keep percent changes in the right place in Arabic sentences (#409).

## v1.17.0
- Reports cleanup: Reconciliation stays in Reports with a short purpose note, unused strings are removed, and the user guide has a map from each report to its tab (#350).
- Net worth, Cash flow and Spending can compare against the previous period with one toggle in the Reports header: the previous window has the same length (whole months map to the same number of whole months before), deltas are per currency, and the toggle lives in the URL (#348).
- Reports opens on a new Overview tab with four summary cards (net worth change, cash flow, top spending category, budget status) that link to their tabs with the range kept; the dashboard widgets link into Reports too (#349).
- Custom reports get stable per-report URLs under the Custom tab, and the builder's chart view uses the shared chart kit; the table or chart choice is preserved per saved report (#347).
- Budgets merges Budget vs actual: per-line progress bars with an accessible text and icon over-budget state, and yearly and forecast as sub-views of the same tab (#346).
- Spending is one report with a category/tag/payee switcher and top-N bars with an Other bucket; the monthly matrix stays with drill-down and becomes cards on phones (#345).
- Cash flow merges Income & savings into one report: grouped income/expense bars, net and savings rate per month and for the range, with quarterly and yearly views (#344).
- Net worth shows the change over the period (absolute and percent), and Allocation moved into the Net worth tab as horizontal bars with a table view (#343).
- New accessible chart kit for reports: line, bar, grouped-bar and horizontal-bar charts with a generated text summary, a "view as table" toggle, keyboard-reachable data points, phone-friendly layouts and right-to-left mirroring (#342).
- Reports header gains one range picker (this month, last 3/6/12 months, year to date, custom) and one currency control shared by every tab, plus a single warning banner for missing rates and unpriced positions; the last-used window is remembered on the device (#341).
- Reports is now route-based tabs (Net worth, Cash flow, Spending, Budgets, Custom, Reconciliation) with a shared header: the date range and currency live in the URL, so the back button, reload and deep links work, and the tab bar scrolls on phones and works by keyboard in both directions (#340).

## v1.16.0
- Shared bills: split a bill with your people into equal shares, exact amounts or percentages, and track each bill in the new Bills tab with a detail view, edit and delete (#332, #333, #334).
- Choose who paid a shared bill: when a person paid instead of you, your share becomes a debt to them (#335).
- Split a bill straight from a transaction: a "Split this" action on an expense row prefills the amount, date and currency and links the bill to that transaction (#336).
- The setup page now says setup is already complete and links to sign in once an owner account exists, instead of always asking for a setup token (#351).

## v1.15.0
- First-run setup now asks for a setup token, so an empty install cannot be claimed by whoever reaches the URL first: set `SETUP_TOKEN`, or read the random token the server prints to its log while no user exists (#313).
- Fix: an empty `SETUP_TOKEN` (as docker compose passes when unset) is treated as unset instead of failing startup; compose now forwards `SETUP_TOKEN` (#313).
- Fix the offline cache keeping the old project name: the service worker cache is renamed and versioned, and the old one is deleted on update (#319).
- Fix the Settings page overflowing a phone screen: the tab row now scrolls sideways inside its own box instead of widening the page (#317).
- Reports page on phones: the title and date range no longer wrap awkwardly, decorative bars and headless tables in the stacked card layout no longer show empty labels or spill out of their card (#320).
- Settings now shows the app version in About (en and ar). It comes from the newest CHANGELOG heading at build time, so every build, including the Docker image, reports its release (#318).

## v1.14.0
- README screenshots regenerated from demo data: dashboard, reports and Settings in English and Arabic, with a checked-in capture script (#147).
- Test and e2e databases moved to a dedicated Neon project so test runs can never share storage with the production database (#202).
- Add Basic and Advanced tabs to the add-transaction form; the Advanced tab holds optional tags and notes (#280).
- Import preview of a CAMT.053 statement now shows whether the statement's closing balance matches the account balance after the import (#120).

## v1.13.0
- Fix a race where concurrent commits of one import batch could all succeed and duplicate rows; commits are now serialized per batch (#294).
- Fix a race where concurrent identical account creations could answer 500 instead of 409 for the losers (#297).
- Renamed the project to Cash-habibi: UI brand strings in English and Arabic, page title, PWA manifest, landing page, Settings About, API docs title, export filename, default mail sender, docs and ADRs, package scope and Docker image tags (#177).
- Kept for data compatibility: the key-derivation label, backup format id and file pattern, database and volume names, cookie names, and `ledger.*` browser storage keys (#177).

## v1.12.0
- Release verification on the built image: smoke and backup journeys, upgrade from the previous release (#140).
- Supply-chain checks: dependency audit gate with expiring exceptions, licence allow-list, secret scan on PRs and weekly, image checks and scan, SBOM on releases (#140).
- Release checks: conventional commit lint, CHANGELOG section for the computed version, OpenAPI breaking-change diff against the previous release (#140).
- Accessibility scan of the main pages with data, English and Arabic (#139).
- Backup and restore e2e journey (#139); skips when pg_dump is older than the database server.
- CI: sharded journey smoke on every PR; nightly journeys on Firefox, WebKit and two mobile emulations (#139).
- Journeys: signed-out landing, language switch and RTL, phone bottom navigation (#139).
- Journey: two-factor enrolment, sign-in with a code, replay refused, single-use recovery codes (#139).
- Journey: user isolation, read-only share, revoke, deactivation and reactivation (#139).
- Journey: net worth, custom and saved reports, CSV downloads checked (#139).
- Journey: budget rollover, validation and exact carry-in (#139).
- Journey: investments buy, sell, dividend, split and cost-basis method switch (#139).
- Journey: scheduled payment occurrence, auto-match, manual pay, refused double pay (#139).
- Journey: CSV import preview, commit, re-upload refused, revert (#139).
- Journey: split transaction with a tag, category merge, attachment round trip (#139).
- Journey: accounts in three currencies, transfer with fee, missing-rate warning and override (#139).
- E2E journey harness: one server and database per worker, one user per test, API seeding helpers (#139).
- Reminder test runs on the injectable clock (#136).
- Concurrent commits or reverts of one import batch answer 409 instead of 500; concurrency tests (#248, #136).
- Listing attachments of an unknown or deleted transaction now answers 404 instead of an empty list (#136).
- Per-route matrix tests: token scopes, session-only areas, admin-only routes, unknown ids (#136).
- CI runs the upgrade test on PRs that change migrations (#138).
- Upgrade test from a source-built previous tag, run nightly (#138).
- Down-migration round trip for every down file and a migration safety check script (#138).
- Migration tests: schema snapshot from an empty database, concurrent start applies each migration once, duration printed (#138).
- Known-answer tests with hand-derived numbers (loan, cost-basis methods) and a budget identity property (part of #137)
- Nightly mutation testing for core (Stryker, report only) and larger nightly property runs (completes #137)
- Property tests (money round trips, loan payoff to zero, cost-basis methods agree, splits keep cost) with a fixed seed and `PROPERTY_RUNS`, plus a no-floats lint guard for core money paths (part of #137)
- Parser robustness tests: seeded mutations of CSV and OFX files never crash the readers (part of #136)
- Encryption-at-rest test: raw stored bytes hold no plaintext, and each user has their own key (part of #136)
- API contract sweep from the OpenAPI document (never 5xx on bad input, one problem-details error shape) and a fix for a 500 on an impossible month in the spending drilldown (#136, #235)
- CI tiers (fast checks, API integration, build + e2e smoke, full e2e), nightly run, JUnit job summaries with failed and flaky tests first, coverage report, quarantine policy, no fixed sleeps in tests (#133)
- Readiness probe now checks that every migration is applied and answers with a status only; probes are documented in OpenAPI; compose healthcheck for the app (#134)
- Egress guard for the e2e server, synthetic sample statements (CSV, OFX, QIF, CAMT) with `pnpm samples:gen`, and testing docs (`docs/testing.md`) (completes #135)
- Local service doubles for tests: FX and price provider, notification sink, webhook receiver, canned OCR, mock OpenID provider with negative modes (part of #135)
- API tests refuse any non-loopback outbound connection (egress guard; the test database host is allowed) (part of #135)
- Seeded test kit (`@cash-habibi/core/testkit`): deterministic fake factories and an edge-case catalog (part of #135)
- Injectable clock for date-dependent API logic (default unchanged) and a test-only clock control route enabled only by TEST_CLOCK_CONTROL=true (part of #135)

## v1.11.0
- Dashboard (attention feed, inspector), Scheduled (upcoming, rules), Accounts (archived) and Loans (payoff) sections are collapsible (part of #142)
- Import review shows Rows, New, Duplicates, Errors and Rules applied as a summary grid (part of #130)
- Investments sections (performance, positions, events) are collapsible, remembered per browser (part of #142)
- JS size budgets (`pnpm --filter @cash-habibi/web budgets`) set from a measured baseline, an off-by-default visual snapshot spec and a doc section (part of #125)
- Scheduled payment form splits into Basic and Advanced tabs (weekend shifting, repayment person, estimate); tab buttons no longer submit forms (part of #130)
- More space above sidebar group headings (part of #127)
- Sidebar items grouped by task (Overview, Money, Plan, Share, Manage) and the desktop sidebar can collapse to the icon rail, remembered in this browser (part of #127)
- Profile menu (language, theme, security and settings, sign out) replaces the stray sign-out button (part of #127)
- Base Dialog (native modal) and Tooltip components, plus a dev-only /styleguide route not present in production builds (part of #126)
- Forecast, yearly budget and import preview tables become labelled cards on phones (part of #131)
- Offline page is now bilingual (English and Arabic) (part of #127)
- Dashboard widget cards get a header divider and in-card move and remove controls while customizing (part of #132)
- Static offline page shown when the app shell is not cached; service worker cache bumped to v2 (part of #127)
- Accent colour is now cyan with a 2px cyan focus ring; text on brand fills uses an on-brand token (part of #126)
- Design tokens for radius, blur and motion, view transitions off under reduced motion, a reduced-motion e2e gate and a UI contributor guide (part of #125, #126)
- Dashboard stat cards: two columns beside the attention rail, 36px values that wrap instead of overflowing, deeper brand badge text in the light theme (part of #132)
- Add scheduled payment: summary beside the form with the amount and the next five due dates after the weekend rule (part of #130)
- Report tables (cash flow, budget vs actual, income and savings, cost basis, report builder) turn into labelled cards on phones (part of #131)
- Fix: pages no longer render before currency decimals are known, which could parse an amount with the wrong decimal places (fixes the flaky happy-path e2e). The e2e server now drops its throwaway database on exit.
- Settings (Security, Users) and Allocation use the shared loading, empty and error states (part of #131)
- Breadcrumb above each page and a settings link in the sidebar profile (part of #127)
- Investments positions turn into stacked cards on phones (part of #131)
- Data tables scroll in their own box with a sticky header row (part of #131)
- Net worth chart line uses the theme colour token instead of a fixed hex (part of #132)
- Loans and Investments use the shared loading, empty and error states (part of #131)
- Add transaction: live summary beside the form with converted value, rate and a missing-rate warning (part of #130)

- Contrast gate: a unit test checks every text colour token against the page and panel colours in both themes for WCAG AA; dark-theme muted text was lightened to pass (#125)
- App shell: a clear offline banner says the data may be out of date and nothing can be saved until you reconnect (part of #127)
- Transactions: active filters show as removable chips with a count and Clear all (part of #131)
- Reports: net worth, cash flow, budgets and reconciliation sections can be folded, with the choice remembered in this browser (part of #142)
- Accessibility gate: an end-to-end axe scan of key pages in English and Arabic fails on serious or critical issues; fixed light-theme text contrast (faint, accent colours) and the unnamed spending-by select on Reports (#125)
- App shell: between 768 and 1279px the sidebar becomes an icon rail with tooltips and 44px targets (part of #127)
- Transactions: a Compact rows switch (remembered in this browser) for denser lists (part of #131)
- Loading placeholders and retryable error states now also on Dashboard, Activity, Goals, Shared and People (part of #131)
- App shell: on phones a bottom tab bar (Dashboard, Accounts, Transactions, Scheduled, More) respects the safe area and opens the full menu from More (part of #127)
- Transaction amounts show an explicit + or - sign and a small arrow, so colour is never the only cue (part of #131)
- Loading, empty and error states: grey placeholder rows while loading, an empty state with an icon and one sentence, and an error state with Try again and expandable detail; applied to Accounts and Transactions (part of #131)
- Test gate: a unit test fails when a component uses a physical left/right style utility instead of the logical one, so layouts keep mirroring in Arabic (#125)
- Test gate: an end-to-end check fails if any page, signed in or out, in English or Arabic, requests a non-same-origin resource (#125)
- App shell: skip-to-content link, focus moves to the page heading on navigation, and the document title follows the page (#127)
- Fonts are now bundled with the app (Plus Jakarta Sans, JetBrains Mono, IBM Plex Sans Arabic, all OFL) instead of loaded from Google Fonts, so the app makes no third-party requests and Arabic text gets a matching font (#126)
- Tabs: the History/Manage switch is now a standard accessible tabs component with arrow keys (mirrored in Arabic), Home/End, and a labelled panel (#126)
- Settings: split into tabs (General, Categories and rules, Notifications, Security, Data, Advanced) that can be linked to directly and are remembered in this browser; nothing about the settings themselves changed (#143)
- Collapsible sections: a shared component (accessible heading button, state remembered per browser, expand/collapse all, alert marker while folded) ready for pages with long stacked sections (#142)
- Landing page: signed-out visitors at / see a plain front page (tagline, feature list, privacy and open-source notes, sign-in link, English and Arabic) that loads nothing from other sites; deep links still go to sign-in (#128)
- Amount fields: typed or pasted amounts accept Arabic-Indic digits and common separators, parse as exact integer minor units for every currency, and unclear input such as "1,5" is refused instead of silently read as 15; the parser now lives in the shared core package with tests (#129)

## v1.10.0

- Receipts: optional local OCR (compose profile "ocr", RECEIPT_OCR_ENABLED, off by default) reads a receipt photo or PDF on your server and prefills the add-transaction form for review, flagging unsure fields; the original is attached when you save (#119)
- Sharing: share an account read-only with another user by email, with an optional expiry; notes are hidden unless you switch them on, attachments are never shared, revoking takes effect at once, and a new "Shared with me" page lists what others shared (#116)
- Activity: a per-user log of changes to transactions, accounts, categories, budgets, scheduled payments and investment events, written in the same database transaction as each change, with before and after values and 12 months of retention (#117)
- Security: Settings now lists your signed-in sessions, lets you sign out one or all others, and shows 90 days of sign-in and security events; changing two-factor settings signs out other sessions, and admins can force a sign-out (#118)
- Loans: variable-rate loans with dated rate changes, a choice to keep the payment or keep the term, a "what if the rate rises" view, and a flag in the payoff planner for loans whose rate changes later (#122)
- Investments: adding a stock split now shows the units before and after and asks you to confirm, notes saved prices that may already be split-adjusted, and keeps lots and total cost correct under every cost basis method (#121)
- Imports: QIF and CAMT.053 statement files go through the same preview, duplicate check, rules and revert as CSV and OFX; QIF asks you to choose the date order and never guesses (#120)

## v1.9.0

- Fix: pages no longer render before currency decimals are known, which could parse an amount with the wrong decimal places on a first, very fast submit (affects every earlier release).

- Webhooks: signed outgoing webhooks for new transactions, committed imports, scheduled payments due and budget alerts, with a delivery log, retries, automatic switch-off after repeated failures and a test button. Opt-in, off until you add one (#112)

- Security: two-factor secrets, notification settings and import mappings are now encrypted with a per-user key derived from ENCRYPTION_KEY. Existing values keep working and are upgraded when next saved (ADR 0023)

- Investments: choose how cost basis is calculated (weighted average, FIFO or specific lot) per user, with per-account overrides. Positions and realized gains are recomputed at read time and events are never edited; changing the method shows a before and after comparison. Sells can pick lots, and sells without a pick use FIFO and are flagged (#115)

- Dashboard: optional extra widgets below the usual dashboard (goals, recent transactions, upcoming scheduled payments, income and savings rate, portfolio allocation). Add, remove and reorder with buttons, saved per user, reset to default with a confirmation. The default dashboard is unchanged. Each widget has its own loading, empty and error state (#114)

- Loans: optional terms on loan, mortgage, credit card and other liability accounts (principal, rate, term or payment, start, payment day). Amortization schedule computed at read time in integer minor units (final payment absorbs the remainder), ahead or behind against actual payments, extra monthly and one-time what-if (months and interest saved), a "never pays off" warning, and a snowball, avalanche or custom payoff planner per currency (#113)

- API: personal access tokens (prefix `ldg_pat_`, read or read-write, optional expiry, shown once, stored hashed, last-used time, revoke any time). Bearer auth on `/api/v1` sees only the owner's data, cannot manage users, tokens, SSO, backups or shared FX, stops at once for a deactivated user, and is rate limited per token (`TOKEN_RATE_LIMIT_MAX`). OpenAPI documents bearer auth (#111)

- SSO: sign in with any OpenID Connect provider (authorization code with PKCE, state and nonce; ID token signature, issuer, audience, expiry and nonce checked). Off unless SSO_ENABLED=true. Accounts link by issuer plus subject, never by email alone; first sign-in matches a verified email or auto-provisions a member (admin can turn that off, or limit by email domain). Admin settings with an encrypted client secret, "Disable local login" with lockout protection and a LOCAL_LOGIN_FORCE break-glass variable (#110)

- Users: multi-user accounts with admin and member roles. Admins invite people with single-use, expiring links (stored hashed), deactivate and reactivate users (sessions revoked, data kept), and see an action list. The last active admin cannot be removed. Each user's ledger is separate; backups, restore and manual FX rates are admin only (#109)

- Security: cross-user isolation audit and automated test suite. Two fake users, every route probed with the other user's ids (404, no change, no leak), anonymous access checked, and CI fails when a new route is not covered. Inventory and findings in docs/isolation-audit.md (#108)

## v1.8.0

- Goals: savings goals linked to one or more accounts, with a progress bar and text, projected finish from the trailing 3-month trend (or "No progress trend yet"), the monthly amount needed for a target date, converted at read time with missing rates flagged, archive instead of delete (#105)
- Transactions: bulk edit. Select rows (shift-click ranges, or all matching up to 500), then set category or payee and add or remove a tag after a confirm step. Transfers and splits are skipped and reported; every batch can be undone, and rows edited since are left alone (#101)
- Backups: scheduled in-app backups (daily or weekly) encrypted with a separate passphrase, retention, status and failure alerts in Settings. Restore from a backup file with a preview, typed confirmation and an automatic safety backup (#100)
- Investments: dividends and realized gains by year per position (weighted-average cost basis), with CSV export and event drilldown (#104)
- Reports: income and savings rate by month, quarter or year, with income by category and payee, dividends toggle (on by default) and CSV export (#103)
- Scheduled: detected recurring payments. Finds weekly, monthly and yearly expenses you pay but have not scheduled, with yearly cost per currency; review and add prefills the form, dismiss hides one (restorable); nothing is created silently (#102)
- Open-source readiness: `pnpm seed:demo` fills an empty instance with deterministic fake data; code of conduct, PR template and field-based issue forms (issue types, no type labels); reverse proxy and threat-model docs; third-party license listing; a pre-publication audit with a repeatable scan; a "Source code" link in Settings; tests and docs now use fictional tickers only (#106)

## v1.7.0

- Import rules: dry-run a rule against transaction history from the Settings editor before saving; shows match count and a sample of matches (#93)
- Import rules: reorder with move up/down or drag, shadowed rules flagged in Settings, and the import preview notes rows where lower-priority rules would pick a different category (#94)
- Budget alerts: opt-in notifications when a category reaches 80% and 100% (suggested, nothing sends until you turn it on) of its monthly budget, with a test button and an in-app indicator on Reports; kill-switch `BUDGET_ALERTS_ENABLED` (#96)
- Budgets: yearly view on Reports with budget, actual and variance by month, a year total, year selector, drill-down to transactions and CSV export; months with missing FX rates are marked (#97)
- Reports: scheduled cash flow forecast for 3, 6 or 12 months per account in its own currency, with the lowest point and a warning when a non-credit account is projected below zero; scheduled payments only (#98)
- Import rules are now on by default, including on existing instances; set `IMPORT_RULES_ENABLED=false` to turn the feature off. With no rules defined, import behaves exactly as before; an explicitly set value is kept (#95)

## v1.6.1

- Scheduled payments: unique conflicts (duplicate occurrence due date, transaction already linked) return 409 instead of 500 (#82)
- Investments: unrealized P/L percent on the positions list is a true percent again (was basis points, showing 2000.0% for +20%) (#83)

## v1.6.0

- Import: categorization rules table (schema only; API/UI follow behind IMPORT_RULES_ENABLED) (#75)
- Categories: unsafe casts in the taxonomy helpers replaced with a type guard; subcategory kind logic simplified, no behavior change (#78)
- Investments: portfolio allocation by instrument type and currency in the base currency, on the Investments and Reports pages (#73)
- Import: categorization rules applied in preview and commit, with rule CRUD; gated behind IMPORT_RULES_ENABLED (#76)
- Tests: test databases are dropped at teardown and by a stale-t_* janitor at suite start; Neon no longer fills up (#85)
- Import: manage categorization rules in Settings; preview shows matched rules and per-row category overrides (#77)
- Reports: monthly budget vs actual by category with variance and % used, in the base currency (#74)

## v1.5.0

- Accounts: archive and unarchive from the Accounts page; archived accounts list under an Archived section (#58)
- Settings: choose the currencies in use; pickers across the app show only those, and a currency in use cannot be removed (#62)
- Import: a row whose currency differs from the account converts at the row date's rate (no rate = a clear row error, never a guess); the sample file uses one currency per account (#63)
- Transactions, Accounts and Scheduled: History/Manage tabs split lists from add forms (#57)
- Budget suggestions: configurable 1-12 month window and conversion into the picked currency at posted-date rates (#49)
- Settings: restore archived categories from the UI (#48)
- Node 26 + vitest 5 migration (#31, #45)
- People: edit an entry's transaction link in the UI (#46)
- People: downloadable people-entries CSV import template (#47)

## Earlier history (before v1.5.0)

- v0.1 to v1.0 (milestones m1 to m10): the core product. Money, FX, recurrence and balance logic stored as integer minor units; accounts, transactions and transfers; scheduled payments with weekend shifting and auto-matching; CSV/OFX import with preview and revert; investments; reports; polish with English and Arabic right-to-left; end-to-end tests, background jobs and S3-compatible attachments; optional two-factor.
- v1.1 to v1.2: follow-up fixes and smaller features on top of v1.0.
- v1.3.0: people ledger (IOUs) and repayments tied to people with a payoff projection, custom report builder with CSV export, spending-by-month matrix, category rename and merge with budget suggestions, language and light/dark theme settings, import template and sample CSV.
- v1.4.0: internal clean-up of shared helpers (dates, API security, web styles), no behavior change.
