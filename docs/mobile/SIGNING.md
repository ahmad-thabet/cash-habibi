# Android signing

Release APKs are signed with a key the owner keeps. Until the four CI secrets below exist,
`mobile-release.yml` builds a **debug-signed** APK instead: it installs and works, but it is a
test build and its signature changes whenever the debug key changes, so upgrades over an
existing install fail. Treat the release key as permanent: if it is lost, every user must
uninstall and reinstall (their data lives on their own server, so nothing else is lost).

## One-time setup (owner, about 10 minutes)

Generate the key locally, never inside CI:

```sh
keytool -genkeypair -v -storetype PKCS12 -keystore cashhabibi-release.p12 \
  -alias cashhabibi -keyalg RSA -keysize 4096 -validity 10000
```

Add four repository secrets (Settings → Secrets and variables → Actions):

| Secret                      | Value                               |
| --------------------------- | ----------------------------------- |
| `ANDROID_KEYSTORE_B64`      | `base64 -w0 cashhabibi-release.p12` |
| `ANDROID_KEYSTORE_PASSWORD` | the keystore password               |
| `ANDROID_KEY_ALIAS`         | `cashhabibi`                        |
| `ANDROID_KEY_PASSWORD`      | the key password                    |

Then back the keystore and passwords up in two offline places (for example a password-manager
attachment plus an encrypted USB kept elsewhere). Never commit them; the vault and the CI
secrets above are the only online copies.

## Verifying a download

The certificate fingerprint is published here once the key exists; verify an APK with:

```sh
apksigner verify --print-certs cash-habibi-<version>.apk
```

SHA-256 certificate fingerprint: _(added when the release key is created)_

Every release also attaches `SHA256SUMS.txt` for the artifacts themselves.

## How CI uses the key

`mobile-release.yml` decodes `ANDROID_KEYSTORE_B64` to a temporary file, runs
`apps/mobile/scripts/apply-release-signing.mjs` to point Gradle's release build type at it,
builds, and the runner deletes everything when the job ends. Pull requests from forks never
see the secrets, so their builds are always debug-signed.
