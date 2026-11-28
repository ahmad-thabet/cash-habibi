# Threat model

What ledger protects, from whom, and where the limits are. ledger is built for one household on a server they control.

## What is protected

- **Passwords**: Argon2id hashes. Sessions are random 256-bit tokens, stored only as SHA-256 hashes. Cookies are HttpOnly and SameSite=Lax (and Secure behind HTTPS). Writes need a CSRF token. Optional TOTP two-factor.
- **No third parties by design**: no telemetry, no analytics, no third-party scripts. The server only contacts exchange-rate and price providers you leave switched on (each can be turned off with an environment variable).
- **Encrypted fields at rest**: import mappings and notification settings (webhook URLs, SMTP and similar secrets) are encrypted with AES-256-GCM using `ENCRYPTION_KEY`.

## What encryption at rest does and does not do

It protects the encrypted fields if someone gets a copy of the database or a database backup but not the key. It does not hide your transactions, balances, accounts or notes: those are stored as normal database values so the app can search and sum them. Anyone who can read the live database, or a backup, can read your financial data. The key does not fix that. Protect the database volume, the backups and the server itself.

Anyone who has both the database and `ENCRYPTION_KEY` can read the encrypted fields too. Keep the key outside the server and outside backups.

## What you should assume

| Threat                                            | Covered?                                                                                             |
| ------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Someone guessing your login from the internet     | Rate-limited sign-in, strong hashing, optional TOTP. Use a long password and turn on two-factor.     |
| Someone sniffing traffic                          | Only with HTTPS. See [reverse proxy](reverse-proxy.md).                                              |
| Stolen backup file                                | Encrypted fields stay private without the key. Everything else is readable. Store backups like cash. |
| Someone with shell or volume access on the server | Not covered. They can read the data and the key.                                                     |
| A malicious or compromised price/FX provider      | Limited to bad numbers in rates and prices. Turn providers off if you do not trust them.             |
| Malware on your own device or a shared browser    | Not covered. Sign out on shared devices.                                                             |
| Losing `ENCRYPTION_KEY`                           | The encrypted fields cannot be read again. Keep a copy somewhere safe, away from the server.         |

## Reporting

See [SECURITY.md](../../SECURITY.md).
