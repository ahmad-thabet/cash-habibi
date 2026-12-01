# 0022: Multi-user instance and OpenID Connect sign-in

Status: accepted (owner decision, v1.9.0)

## Context

Cash-habibi was a single-owner app. v1.9.0 makes it owner-administered: the owner invites other people, and each user's ledger is separate (#108, #109). Sign-in through an identity provider the owner already runs (#110) removes a second password.

## Decision

- Product invariant #3 changes from "single owner" to "owner-administered, per-user isolation". The README and docs/plan.md say so.
- Generic OpenID Connect only: authorization code flow with PKCE, state and nonce. No provider is hardcoded. SAML, SCIM, several providers at once and social presets are out of scope.
- ID tokens are verified in-process with Node crypto (RS256 and ES256): signature against the provider's JWKS, issuer, audience, expiry and nonce.
- Accounts link by issuer plus subject, never by email alone. The first sign-in matches an existing user by a verified email, or creates a member (default on, switchable, optional email-domain limit).
- The client secret is stored with the existing AES-256-GCM service. It is never returned by the API.
- Local login can only be disabled after an admin has signed in through SSO. `LOCAL_LOGIN_FORCE=true` re-enables it without database access. The down migration drops the settings, which also re-enables it.
- SSO sessions rely on the provider for MFA. Local sign-ins still need TOTP if enabled.

## Consequences

- No new dependency. Only RS256 and ES256 signing algorithms are accepted; a provider that signs with another algorithm will fail with a clear error.
- A claim-to-admin role mapping and provider logout are not built yet.
