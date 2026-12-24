---
name: release
description: Publish a new tandem version to all users on macOS, Windows and Linux - bump, tag, push, then prove the update is live. Use when the user says release, publish, new version for users, cut a version, tag it, or asks why users don't see an update. For only this Mac use redeploy.
---
# Release tandem to users

Pushing a `v<version>` tag makes `.github/workflows/release.yml` build every installer into a **draft** release and publish it once all builds pass. Installed apps read `latest.json` from the latest published release at launch and offer the update. **A pushed tag is not a release: you are done when the check in step 5 passes.**

## Steps
1. On `main`, clean tree, up to date with origin. `bun test` and `bunx tsc --noEmit` pass. If `src/server/store/` changed since the last tag, check it against `db-change`.
2. Bump `version` in `package.json` only (Tauri reads it from there; `Cargo.toml` stays as is). Patch by default; ask before a minor or major. Commit `chore: v<version>`.
3. Push `main`, then the tag (it must equal the version and sit on `main`, or the workflow stops):
   ```bash
   V=$(jq -r .version package.json)
   git push origin main && git tag "v$V" && git push origin "v$V"
   ```
   Then follow `why-log`.
4. Watch the run in the background, it can wait a long time for macOS runners: `gh run list --workflow release.yml --limit 3`, then `gh run watch <id> --exit-status`.
5. Prove users can get it:
   ```bash
   V=$(jq -r .version package.json)
   gh release view "v$V" --json isDraft -q .isDraft   # false
   curl -fsSL https://github.com/mburaksayici/.tandem/releases/latest/download/latest.json | jq -r '.version, (.platforms | keys[])'
   ```
   The version must be the new one, with `darwin-aarch64`, `darwin-x86_64`, `linux-aarch64`, `linux-x86_64` and `windows-x86_64` all listed.

Report the version, whether it is live, and any platform missing. If builds are still queued, say "not live yet", never "released".

## Things that bite
- **Still a draft:** a build is queued, failed or was cancelled. Users stay on the old version. Read `gh run view <id> --log-failed`; for a runner hiccup, `gh run rerun <id> --failed`. Don't publish the draft by hand: a platform would be missing.
- **Code was at fault:** fix it and release the next patch version. Never move or reuse a pushed tag.
- **No `latest.json`:** the `TAURI_SIGNING_PRIVATE_KEY` secret is missing, so nobody is offered the update. Never replace that key: installed apps only trust updates signed with it.
- **Pre-release:** a suffix (`v1.2.0-rc.1`) publishes as a pre-release, which installed apps are not offered.
- **Rehearsal:** `gh workflow run release.yml` builds everything and publishes nothing.
- **Bad version is out:** release a higher patch with the fix. The updater never goes back to a lower version.
