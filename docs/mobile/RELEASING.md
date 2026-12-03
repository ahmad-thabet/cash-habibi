# Mobile releases

Tags and GitHub Releases are `mobile-vX.Y.Z`. Web releases stay `vX.Y.Z` and keep the repo's
"Latest release" slot: mobile releases are created with `--latest=false`, and `0.x` versions
are marked pre-release.

## How a release happens

1. The version lives in `apps/mobile/package.json`. Android `versionCode` and the iOS
   `CFBundleVersion` are derived from it in `app.config.ts`
   (`major * 1_000_000 + minor * 1_000 + patch`), so the version is bumped in exactly one place.
2. A milestone's last PR bumps that version and adds a `## mobile-vX.Y.Z` section to
   `apps/mobile/CHANGELOG.md` (one line per user-facing PR).
3. When the release PR merges to `main`, `mobile-release.yml` runs because
   `apps/mobile/package.json` changed:
   - **Guard job** fails the run if the changelog has no section for the version, and skips
     the release when the tag already exists.
   - **Android job** builds the APK on Ubuntu (release-signed when the signing secrets exist,
     debug-signed otherwise) and attaches it plus `SHA256SUMS.txt`.
   - The tag and GitHub Release are created in one step (`gh release create`), because tags
     pushed with the default `GITHUB_TOKEN` do not start other workflows.

## Dry run

Actions → Mobile Release → Run workflow builds the artifacts and uploads them as a workflow
artifact without tagging or releasing. Use it to validate pipeline changes.

## Adding or rotating signing

See [SIGNING.md](./SIGNING.md). Once the four secrets exist, every later release is signed
automatically; nothing in the workflow changes.

## Cost notes (free tier)

The repo is public, so GitHub-hosted runners (including macOS for the iOS job from #432) are
free. Standard runners only; larger runners are never free, even on public repos.
