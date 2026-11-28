# Security policy

Please report vulnerabilities privately through GitHub's "Report a vulnerability" (Security tab of this repository) instead of a public issue. Include steps to reproduce and the affected version. You will get a reply within a few days.

Supported: the latest release on `main`.

Design notes: passwords use Argon2id; sessions are 256-bit random tokens stored as SHA-256; cookies are HttpOnly, SameSite=Lax and Secure behind HTTPS; state-changing requests need a CSRF token; there is no telemetry and no third-party scripts.

See also the [threat model](docs/operations/threat-model.md) for what encryption at rest does and does not protect against.
