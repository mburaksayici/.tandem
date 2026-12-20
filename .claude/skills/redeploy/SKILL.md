---
name: redeploy
description: Rebuild AIDE and reinstall it in /Applications so the user runs the new features - quit the app, rebuild, reopen. Use when the user says redeploy, rebuild the app, ship it, install the new version, let me use the new version, or after finishing features they want to try.
---
# Redeploy AIDE

One command does it all; run it yourself, don't ask the user to:

```bash
.claude/skills/redeploy/redeploy.sh            # tests + typecheck, build, then quit -> install -> reopen
.claude/skills/redeploy/redeploy.sh --skip-checks   # only when checks just passed in this session
```

Run it with a long timeout (the Rust release build takes minutes; up to 10 min cold).

## What it does, in order
1. `bun test`, `bunx tsc --noEmit`.
2. `bun run tauri build --config src-tauri/tauri.release.conf.json` (UI + compiled server sidecar + `.app`). **The old app keeps running during the build**; a failed build leaves it untouched.
3. Detached (own session), it quits AIDE, moves the old bundle to `/tmp/AIDE.app.prev`, copies the new one into `/Applications/AIDE.app`, opens it, and waits for `aide-server`.

## Things that bite
- **You probably run inside AIDE.** Your shell is a child of `/Applications/AIDE.app/.../aide-server` (check with `ps -o ppid=`). Step 3 kills your session. That is expected: say "built, AIDE is restarting" **before** the script reaches step 3, and finish your report from the build output. The swap result lands in `/tmp/aide-redeploy.log`; the next session can read it.
- **Quitting interrupts running agent turns** in every open conversation. If the user has work running in other cards, warn them first.
- **Rust:** Homebrew's `rustc` in `/usr/local/bin` (1.90) shadows rustup's (`~/.cargo/bin`); Tauri needs 1.92+. The script puts `~/.cargo/bin` first. If the build says "rustc X is not supported", run `rustup update stable`.
- **Disk:** the release build needs about 2 GB free.
- **Rollback:** `osascript -e 'quit app "AIDE"'; rm -rf /Applications/AIDE.app; mv /tmp/AIDE.app.prev /Applications/AIDE.app; open /Applications/AIDE.app`.
- Dev loop without installing: `bun run tauri dev` (hot reload) instead.
