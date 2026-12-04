# Accessibility baseline

The mobile app is built so the whole flow works with a screen reader and with the system
font size turned up to 200%. This page records what is guaranteed and how it is kept true.

## Screen readers (TalkBack, VoiceOver)

- Every interactive element goes through the shared components in `src/ui/`, which set the
  right traits for you: `Button` and tappable `ListRow` announce as buttons with their title
  as the label (or an explicit `accessibilityLabel`), and `TextField` announces its label.
- Transaction rows carry a full spoken label (payee, amount, account, date) instead of a
  stack of separate text fragments.
- Non-interactive status text (offline banner, last-updated time, list empty states) is
  ordinary text the screen reader reaches in reading order.

## Large text

- Text scales with the system font size everywhere; nothing sets `allowFontScaling={false}`.
- Layouts are flex-based with no fixed-height text containers, so screens stay usable at
  200% font scale: content scrolls instead of clipping.
- Amounts use tabular figures so columns stay aligned as digits grow.

## Keeping it true

- New screens must use the `src/ui/` components for anything interactive; add
  `accessibilityLabel` only when the visible title is not enough (icon-only controls).
- Do not set `allowFontScaling={false}` or fixed heights on text blocks. If a layout ever
  needs to cap the multiplier, that needs a comment explaining why.
- Before a release, smoke-test the core path (connect, sign in, accounts, add a
  transaction) once with the screen reader on and once at 200% font scale.
