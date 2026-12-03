#!/usr/bin/env bash
# Builds an unsigned Release IPA for sideloading (#432). Runs on a Mac, locally or in CI
# (mobile-release.yml). No Apple credential is needed: code signing is disabled, and the user
# signs with their own free Apple ID through SideStore, AltStore or Sideloadly (see
# docs/mobile/INSTALL.md). Output: dist-release/cash-habibi-<version>-unsigned.ipa
set -euo pipefail

cd "$(dirname "$0")/.."
version=$(node -p "require('./package.json').version")

# --no-install skips the workspace install AND pod install; pods must exist for the
# .xcworkspace, so install them explicitly (CocoaPods is preinstalled on the runner images).
pnpm exec expo prebuild --platform ios --no-install
pod install --project-directory=ios

workspace=$(find ios -maxdepth 1 -name '*.xcworkspace' | head -1)
if [ -z "$workspace" ]; then
  echo "No .xcworkspace under ios/ after prebuild" >&2
  exit 1
fi
scheme=$(basename "$workspace" .xcworkspace)

xcodebuild \
  -workspace "$workspace" \
  -scheme "$scheme" \
  -configuration Release \
  -sdk iphoneos \
  -derivedDataPath build \
  CODE_SIGNING_ALLOWED=NO \
  CODE_SIGNING_REQUIRED=NO \
  CODE_SIGN_IDENTITY="" \
  -quiet \
  build

app=$(find build/Build/Products/Release-iphoneos -maxdepth 1 -name '*.app' | head -1)
if [ -z "$app" ]; then
  echo "No .app under build/Build/Products/Release-iphoneos" >&2
  exit 1
fi

# The packaged version must be the package.json version (app.config.ts derives both).
plist_version=$(/usr/libexec/PlistBuddy -c 'Print CFBundleShortVersionString' "$app/Info.plist")
if [ "$plist_version" != "$version" ]; then
  echo "Info.plist version $plist_version != package.json version $version" >&2
  exit 1
fi

rm -rf Payload dist-release
mkdir Payload
cp -R "$app" Payload/
mkdir -p dist-release
ipa="dist-release/cash-habibi-${version}-unsigned.ipa"
ditto -c -k --sequesterRsrc --keepParent Payload "$ipa"
rm -rf Payload

# Smoke check: the IPA holds Payload/<name>.app/Info.plist.
if ! unzip -l "$ipa" | grep -qE 'Payload/[^/]+\.app/Info\.plist'; then
  echo "IPA smoke check failed: no Payload/<name>.app/Info.plist in $ipa" >&2
  exit 1
fi
echo "Built $ipa"
