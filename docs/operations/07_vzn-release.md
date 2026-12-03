# Releasing VZN

Work goes `dev` → `main` → release. Both branches accept pull requests only.

| Pull request | Checks that run                                                     | Must pass to merge     |
| ------------ | ------------------------------------------------------------------- | ---------------------- |
| into `dev`   | Format/lint/knip/typecheck and Test packages (about 5 to 8 minutes) | the same two           |
| into `main`  | everything, with nothing skipped                                    | those two and Test web |

Test server runs on a pull request into `main` but GitHub does not block on it. **Look at Test server before you merge. Every check must be green.** The release script also refuses a commit if any job failed on `main`, Test server included.

## Daily work

1. Branch from `dev` and open the pull request into `dev`.
2. Get the current head commit reviewed (Thanos) before turning auto-merge on.
3. If you push again, turn auto-merge off until the new commit is reviewed.

If you move a pull request from `dev` to `main`, close and reopen it. GitHub does not start the full checks on its own.

## Release

1. **Open a small version pull request into `dev`.** Set the version in `apps/{desktop,server,web}/package.json` and add the What's New entry in `apps/web/src/components/vzn/whatsNew/releases.ts`. The entry becomes the release notes.
2. **Open the release pull request, `dev` into `main`.** It carries the version and What's New. Wait for every check, then get a review and the user's yes.
3. **Merge with a merge commit, never squash or rebase.** Squashing gives `main` new copies of the commits, so the branches drift apart and the next release conflicts. Keep `dev`; never delete it.
4. **Check out the merge commit on `main`.** Its CI takes a while, so do steps 5 to 7 while it runs. Uploading and publishing refuse any commit whose `main` push run is not green.
5. **Build the Mac app:** `pnpm run dist:vzn:mac`. It does not wait for CI.
6. **Launch-test it.** Do not open the real build: it has the same app ID as the installed VZN. Run `pnpm run dist:desktop:test-dmg` on the same commit and open VZN Test from `release-test/`. It uses its own ID and its own data.
7. **Build Windows:** `gh workflow run release-desktop.yml --repo YuvrajxGarg/harness --ref main -f version=<version> -f publish=false -f platforms=windows`. With `publish=false` it does not wait for CI. The default branch is `dev`, so `--ref main` is required; any other ref fails. Check that the run built the same commit as the Mac app (`gh run view <run id> --json headSha`), then put everything from its `vzn-win-x64` files in `release/`, including `build-record-win.json`. Release runs share one queue that keeps only one waiting run, so cancel an outdated run before you start a new one.
8. **Wait for CI on `main` to pass, then upload the draft.** If a check fails for a random reason, re-run that same run. If the code is wrong, throw both builds away and start again from the fixed commit on `main`. Uploading refuses files built from any other commit. Upload with `node scripts/vzn-release.ts <version> --upload`. Check that all 8 files are there, plus the two `build-record` files. Those show which commit the files came from; publishing checks them and then removes them.
9. **Ask the user.** After a yes: `node scripts/vzn-release.ts <version> --publish`, from the same checkout.

If the script says CI has not run for `main` on the merge commit, for example because its message had `[skip ci]`, no re-run can fix it and starting CI by hand does not count. Merge a new pull request into `main` and build from that commit.

## Hotfix

1. Branch from `main`, fix it, bump the version, add a What's New entry, and open a pull request into `main`. The full checks run.
2. Before merging, do the same as release step 2: every check green, a review, and the user's yes. Merge with a merge commit, then follow the release steps from 4.
3. Right away, open a pull request from `main` into `dev` and merge it with a merge commit, so `dev` keeps the fix. If it conflicts, branch from `dev`, merge `main` into that branch, fix the conflicts, and open that into `dev` instead, also with a merge commit.

To pull a bad release, see [Pulling a bad VZN release](./06_vzn-release-rollback.md).
