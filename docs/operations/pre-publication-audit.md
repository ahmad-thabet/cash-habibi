# Pre-publication audit

Run this before the repository is made public or pushed anywhere new. The scan is `scripts/audit-scan.sh` (`bash scripts/audit-scan.sh`). It exits non-zero when it finds anything.

## Decision: publish a squashed history

The owner decided to publish a single fresh initial commit (a squashed tree) and keep the original history private (decision recorded 2026-11-28). So the history scan is a gate on the squashed tree and on anything carried into it, not a rewrite of every old commit. Publishing is a separate, deliberate step by the owner. This audit does not do it.

## Checklist

- [x] Working tree scanned for private keys, access tokens, database URLs with passwords, and hosting hostnames.
- [x] Full git history (all branches) scanned for the same patterns in added lines.
- [x] Email addresses in the tree and history are example domains only.
- [x] No `.env`, key or credential files tracked now or ever.
- [x] No real tickers in tracked files. Tests and the demo seed use fictional symbols (`DEMOA`, `DEMOB`).
- [x] Third-party licenses listed in `THIRD_PARTY_LICENSES.md` and all permissive (MIT, Apache-2.0, ISC, BSD, BlueOak, 0BSD, Unlicense). Compatible with AGPL-3.0.
- [x] Default local credentials (`ledger:ledger@db|localhost|127.0.0.1`) are development defaults in `.env.example`, CI and docs. They are not secrets. The docs tell operators to change `POSTGRES_PASSWORD`.
- [ ] Before publishing: rotate anything the owner uses outside this repo that was ever pasted into a chat, issue or CI log. Nothing was found in the repository, so nothing needed rotating from it.
- [ ] Before publishing: build the squashed tree in a fresh directory (`git checkout --orphan`, add files, one commit), run `scripts/audit-scan.sh` there, and check the new commit's author name and email are the ones you want public.
- [ ] Before publishing: confirm repository settings (private vulnerability reporting on, issues on, branch protection) and that no secrets are in repository variables you intend to share.

## Run record

Run on 2026-11-29 against the v1.8.0 working branch, 145 commits at the time.

| Check                                 | Result                                                                                              |
| ------------------------------------- | --------------------------------------------------------------------------------------------------- |
| Working tree secret and host patterns | none                                                                                                |
| History, added lines                  | none                                                                                                |
| Emails outside example domains        | none                                                                                                |
| Tracked key or env files, ever        | none                                                                                                |
| Real tickers in tracked files         | found in two test files (`AAPL`, `MSFT`); replaced with `DEMOA` and `DEMOB`. Re-run: none           |
| Commit authors (informational)        | GitHub no-reply addresses, a bot, and two automation identities. A squashed publish replaces these. |

The old history still contains the real tickers in earlier versions of those test files. That is one more reason the published history is the squashed tree.
