#!/bin/bash
# Rebuild tandem and swap it into /Applications: build while the old app runs, then quit -> install -> reopen.
# The swap runs detached (own session) because the agent calling this usually lives inside tandem and dies on quit.
# Usage: redeploy.sh [--skip-checks]     Log: /tmp/tandem-redeploy.log     Rollback copy: /tmp/tandem.app.prev
set -euo pipefail

APP=/Applications/tandem.app
BUILT=src-tauri/target/release/bundle/macos/tandem.app
LOG=/tmp/tandem-redeploy.log
PREV=/tmp/tandem.app.prev
ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
cd "$ROOT"

if [ "${1:-}" = "--swap" ]; then
  exec >>"$LOG" 2>&1
  echo "[swap $(date +%T)] quitting tandem"
  osascript -e 'quit app "tandem"' || true
  for _ in $(seq 30); do pgrep -f "$APP/Contents/MacOS/" >/dev/null || break; sleep 0.5; done
  pkill -TERM -f "$APP/Contents/MacOS/" 2>/dev/null && sleep 2 || true
  pkill -KILL -f "$APP/Contents/MacOS/" 2>/dev/null || true
  LEGACY=/Applications/AIDE.app   # pre-rename install: quit and retire it once, then delete this block
  if [ -d "$LEGACY" ]; then
    osascript -e 'quit app "AIDE"' || true
    for _ in $(seq 30); do pgrep -f "$LEGACY/Contents/MacOS/" >/dev/null || break; sleep 0.5; done
    pkill -KILL -f "$LEGACY/Contents/MacOS/" 2>/dev/null || true
    rm -rf /tmp/AIDE.app.legacy; mv "$LEGACY" /tmp/AIDE.app.legacy
  fi
  rm -rf "$PREV"
  [ -d "$APP" ] && mv "$APP" "$PREV"
  if ! ditto "$BUILT" "$APP"; then
    echo "[swap] install failed, restoring the previous app"
    rm -rf "$APP"; [ -d "$PREV" ] && mv "$PREV" "$APP"
  fi
  open "$APP"
  for _ in $(seq 40); do pgrep -f "$APP/Contents/MacOS/tandem-server" >/dev/null && { echo "[swap $(date +%T)] tandem is up"; exit 0; }; sleep 0.5; done
  echo "[swap $(date +%T)] tandem did not start: its server never appeared"; exit 1
fi

: >"$LOG"
echo "[build $(date +%T)] checks" | tee -a "$LOG"
if [ "${1:-}" != "--skip-checks" ]; then
  bun test 2>&1 | tail -3 | tee -a "$LOG"
  bunx tsc --noEmit 2>&1 | tee -a "$LOG"
fi
# rustup's toolchain first: Homebrew's older rustc in /usr/local/bin is too old for Tauri
export PATH="$HOME/.cargo/bin:$PATH"
echo "[build $(date +%T)] tauri build" | tee -a "$LOG"
bun run tauri build --config src-tauri/tauri.release.conf.json >>"$LOG" 2>&1 || { echo "build failed, the running app is untouched; see $LOG" | tee -a "$LOG"; tail -30 "$LOG"; exit 1; }
[ -d "$BUILT" ] || { echo "no bundle at $BUILT" | tee -a "$LOG"; exit 1; }

echo "[build $(date +%T)] built; handing off the swap (this shell may die if it runs inside tandem)" | tee -a "$LOG"
# setsid via python: macOS has no setsid(1); a new session survives tandem killing its children. Fork first: setsid fails (EPERM) in a group leader
nohup python3 -c 'import os, sys; os.fork() and os._exit(0); os.setsid(); os.execv("/bin/bash", ["bash", sys.argv[1], "--swap"])' "$ROOT/.claude/skills/redeploy/redeploy.sh" >/dev/null 2>&1 &
disown
