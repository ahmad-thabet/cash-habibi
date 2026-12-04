# Installing the mobile app

Every release ([Releases](https://github.com/ahmad-thabet/cash-habibi/releases), tags
`mobile-vX.Y.Z`) attaches an Android APK and an unsigned iOS IPA plus `SHA256SUMS.txt`.

![Release assets: APK, unsigned IPA and checksums](./screenshots/github-release-assets.png)

The images in this guide are illustrative mockups, not captures of a real device.

## Android

1. Download `cash-habibi-<version>.apk` onto the phone.
2. Open it; Android asks to allow "install unknown apps" for the browser or file manager.
   Play Protect may warn because the app is not from a store; that is expected for a
   sideloaded app.

   ![Android install-unknown-apps prompt](./screenshots/android-install-prompt.png)
3. Optional but recommended: verify the download first -
   `sha256sum cash-habibi-<version>.apk` against `SHA256SUMS.txt`, and
   `apksigner verify --print-certs` against the fingerprint in [SIGNING.md](./SIGNING.md).
4. Updates: download the new APK and install over the old one. Until release signing is set
   up, builds are debug-signed and an update over an existing install may be rejected;
   uninstall first (your data lives on your server, not in the app).

A store-free updater like Obtainium can follow the GitHub Releases feed and do step 1-2 for
you on each release.

## iPhone (iOS)

There is no App Store build yet. The IPA is unsigned: you sign it with your own **free**
Apple ID using one of the sideloaders below. This is a power-user path - know before you
start:

- A free Apple ID signature lasts **7 days**; the sideloader refreshes it (AltStore from a
  computer on the same Wi-Fi, SideStore on the phone itself, Sideloadly by cable).
- You can have at most **3 apps** signed this way at once, and the sideloader app itself
  uses one slot.

Pick one:

- **SideStore** (refreshes on the phone, longest one-time setup): follow
  <https://docs.sidestore.io/docs/intro>, then add the downloaded IPA in SideStore.
- **AltStore Classic** (refreshes from a Mac/PC on the same Wi-Fi): install AltServer from
  <https://altstore.io>, install AltStore to the phone, then add the IPA.
- **Sideloadly** (<https://sideloadly.io/>): simplest manual route - connect the phone,
  drag the IPA in, sign in with your Apple ID. Repeat every week.

All three are community tools, not affiliated with this project; sideloading rules can
change with any iOS release.

### If the weekly re-signing is not acceptable

The only way around the 7-day limit is the paid Apple Developer Program ($99/year), which
enables TestFlight (90-day builds, invite links) or ad-hoc installs (registered devices,
one year). That is a project-level spending decision and not currently taken; nothing in
the app requires it.

## First run

![First run: enter the server URL](./screenshots/first-run-server.png)

Enter the URL of your Cash-habibi server (for example `demo.example.com` or, on a home
network, `http://192.168.1.10:8080` with the local-network toggle) and tap **Check
server**. Plain `http://` is accepted only for local addresses; self-signed certificates
are not supported - use Let's Encrypt, Caddy, or Tailscale HTTPS for a server you reach
over the internet.
