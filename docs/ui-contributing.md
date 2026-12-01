# UI contributor guide

Rules for any change under `apps/web`. Tokens live in `apps/web/src/index.css` (`@theme`, plus the light theme block). Tailwind v4 reads them, so use the utility names (`bg-panel`, `text-dim`, `border-edge`) and the CSS variables, never raw hex or zinc shades.

## Tokens

- Colours: `ink`, `panel`, `edge`, `brand`, `brand-deep`, `ok`, `warn`, `crit`, and the text levels `fg`, `sub`, `dim`, `faint`. Light theme overrides the same names on `:root[data-theme='light']`.
- Shape and depth: `--radius-card`, `--radius-panel`, `--radius-pill`, `--blur-glass`. Glass (`glass-panel`) goes on top-level panels only, never nested.
- Motion: `--duration-fast|base|slow`, `--ease-standard`. Every animation must be switched off under `prefers-reduced-motion` (see the block at the end of the motion rules).
- Text: 12px minimum for labels, 14px for body. Uppercase and wide tracking are for Latin section labels only.

## Checklist for a UI pull request

1. Use logical CSS (`ms-`, `me-`, `ps-`, `pe-`, `text-start`, `text-end`), never `left`/`right`/`ml-`/`mr-`. A unit test enforces it.
2. Check the page in English and Arabic (RTL), in dark and light. Money digits stay Western; amounts keep `dir="ltr"` and `tabular-nums`.
3. Keyboard pass: tab through the page, every control reachable, visible focus, no trap. Icon-only buttons need an `aria-label`.
4. Loading, empty and error states use `ListSkeleton`, `EmptyState`, `ErrorState` from `pages/State.tsx`.
5. Phones: tables either scroll inside `table-wrap` (sticky header) or use `stack-sm` (labels come from the header row). Primary buttons are 48 to 56px high.
6. No third-party requests: fonts, icons and scripts are bundled (e2e 68 fails on any other origin).
7. Run the gates: `70-axe` (serious and critical violations fail), `68-same-origin`, `76-reduced-motion`, the token contrast unit test.
8. Use fake demo data only in tests, screenshots and docs.

## Performance budgets and visual snapshots

- **JS budgets.** `pnpm --filter @cash-habibi/web budgets` (after a build) checks the gzip size of the app shell, the landing chunk and the CSS against `apps/web/scripts/budgets.json`. The numbers come from a measured baseline plus about 10 percent. Raise one only with a reason in the pull request. This is not run in CI yet (Actions minutes); run it locally before a UI release.
- **Lighthouse.** Run `npx lighthouse http://localhost:3000/ --only-categories=performance,accessibility` against a local build for the landing page and the dashboard, and record the scores in the release notes. Not automated in CI yet.
- **Visual snapshots.** `tests/80-visual.spec.ts` exists but is off unless `VISUAL=1`, and no baselines are stored yet: the fonts and anti-aliasing differ between machines, so a snapshot made on one machine fails on another. Take English and Arabic screenshots of the changed pages by hand with fake data and attach them to the pull request (checklist item 2). When snapshot tests are added they must run in the CI container only, with animations disabled and a small pixel tolerance, and be updated with `playwright test --update-snapshots` there.
