# Single sign-on (OpenID Connect)

Off by default. Set `SSO_ENABLED=true`, restart, then sign in as an admin and open Settings > Single sign-on.

## Set up

1. In your provider (Authelia, Authentik, Keycloak, Google, Entra and so on), create a confidential client using the authorization code flow.
2. Register the callback URL shown in Settings. It is `APP_ORIGIN` plus `/api/v1/auth/sso/callback`. Set `APP_ORIGIN` to the public https address.
3. In Settings, enter the issuer URL (the address that serves `/.well-known/openid-configuration`), client ID and client secret. Use **Test the provider** to check discovery.
4. Optional: change the button label, limit sign-ups to one email domain, or turn off first-sign-in account creation.

The issuer must use https. A loopback address (`localhost`, `127.0.0.1`) is allowed for local testing.

## Reverse proxy

Forward `Host` and `X-Forwarded-Proto` so the callback address matches `APP_ORIGIN`. Keep `SESSION_COOKIE_SECURE=true` behind https.

## Who can sign in

- A person already linked (issuer plus subject) signs in to that account, even if the provider's email changed.
- Otherwise the provider must report a verified email. If a user with that email exists, the identity is linked to it. If not, and account creation is on, a new member is created. The first user created this way has no local password.
- Deactivated users cannot sign in.
- Link or unlink your own identity in Settings. Unlinking is blocked for accounts without a local password and while local login is disabled.

## Disable local login, and getting back in

The **Disable local login** switch only saves after an admin has linked an identity and signed in with it. To get back in without database access, set `LOCAL_LOGIN_FORCE=true` and restart. Removing the provider in Settings also turns local login back on.

## Two-factor

SSO sign-ins rely on the provider's own MFA. Local sign-ins still ask for the TOTP code if it is enabled.
