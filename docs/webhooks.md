# Outgoing webhooks

Cash-habibi can tell your other tools when something happens. Nothing is sent until you add a webhook under **Settings > Webhooks**.

## Events

`transaction.created`, `import.committed`, `scheduled.due`, `budget.alert`.

Each delivery is JSON: `{ "id", "version": 1, "type", "createdAt", "data" }`. Amounts are integer minor units as strings, with a currency. No secrets and no attachments are sent. A webhook only receives events about its owner's data.

## Verifying a delivery

Headers: `x-ledger-event`, `x-ledger-delivery`, `x-ledger-timestamp` (unix seconds) and `x-ledger-signature`. The signature is `sha256=` plus the hex HMAC-SHA256 of `<timestamp>.<raw body>` using the secret shown once when you create the webhook. Reject timestamps older than a few minutes to stop replays.

## Delivery, retries and switching off

A failed delivery is retried twice (after 1 and 5 seconds). The last 50 deliveries per webhook are kept with status, response code, time and tries. After 5 failed deliveries in a row a webhook switches itself off and shows why. Turning it back on resets the count. **Send test** delivers one test event without retries.

## Safety

The address is checked when you save it and again before each delivery. Link-local addresses (including the cloud metadata address) and metadata host names are always refused. Redirects are not followed. Private network addresses are allowed by default so self-hosted receivers work; set `WEBHOOK_BLOCK_PRIVATE=true` to refuse them too.

The existing "webhook" notification channel (reminders and alerts) is unchanged and keeps working.
