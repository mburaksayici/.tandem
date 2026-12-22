---
name: redeploy
description: Rebuild tandem and reinstall it in /Applications so the user runs the new features - quit the app, rebuild, reopen. Use when the user says redeploy, rebuild the app, ship it, install the new version, let me use the new version, or after finishing features they want to try.
---
# Redeploy tandem

One command does it all; run it yourself, don't ask the user to:

```bash
.claude/skills/redeploy/redeploy.sh            # tests + typecheck, build, then quit -> install -> reopen
.claude/skills/redeploy/redeploy.sh --skip-checks   # only when checks just passed in this session
```

Run it with a long timeout (the Rust release build takes minutes; up to 10 min cold).

## What it does, in order
1. `bun test`, `bunx tsc --noEmit`.
2. `bun run tauri build --config src-tauri/tauri.release.conf.json` (UI + compiled server sidecar + `.app`). **The old app keeps running during the build**; a failed build leaves it untouched.
3. Detached (own session), it quits tandem, moves the old bundle to `/tmp/tandem.app.prev`, copies the new one into `/Applications/tandem.app`, opens it, and waits for `tandem-server`.

## Things that bite
- **You probably run inside tandem.** Your shell is a child of `/Applications/tandem.app/.../tandem-server` (check with `ps -o ppid=`). Step 3 kills your session. That is expected: say "built, tandem is restarting" **before** the script reaches step 3, and finish your report from the build output. The swap result lands in `/tmp/tandem-redeploy.log`; the next session can read it.
- **Quitting interrupts running agent turns** in every open conversation. If the user has work running in other cards, warn them first.
- **Rust:** Homebrew's `rustc` in `/usr/local/bin` (1.90) shadows rustup's (`~/.cargo/bin`); Tauri needs 1.92+. The script puts `~/.cargo/bin` first. If the build says "rustc X is not supported", run `rustup update stable`.
- **Disk:** the release build needs about 2 GB free.
- **Rollback:** `osascript -e 'quit app "tandem"'; rm -rf /Applications/tandem.app; mv /tmp/tandem.app.prev /Applications/tandem.app; open /Applications/tandem.app`.
- Dev loop without installing: `bun run tauri dev` (hot reload) instead.
