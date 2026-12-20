#!/bin/bash
# Rebuild AIDE and swap it into /Applications: build while the old app runs, then quit -> install -> reopen.
# The swap runs detached (own session) because the agent calling this usually lives inside AIDE and dies on quit.
# Usage: redeploy.sh [--skip-checks]     Log: /tmp/aide-redeploy.log     Rollback copy: /tmp/AIDE.app.prev
set -euo pipefail

APP=/Applications/AIDE.app
BUILT=src-tauri/target/release/bundle/macos/AIDE.app
LOG=/tmp/aide-redeploy.log
PREV=/tmp/AIDE.app.prev
ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
cd "$ROOT"

if [ "${1:-}" = "--swap" ]; then
  exec >>"$LOG" 2>&1
  echo "[swap $(date +%T)] quitting AIDE"
  osascript -e 'quit app "AIDE"' || true
  for _ in $(seq 30); do pgrep -f "$APP/Contents/MacOS/" >/dev/null || break; sleep 0.5; done
  pkill -TERM -f "$APP/Contents/MacOS/" 2>/dev/null && sleep 2 || true
  pkill -KILL -f "$APP/Contents/MacOS/" 2>/dev/null || true
  rm -rf "$PREV"
  [ -d "$APP" ] && mv "$APP" "$PREV"
  if ! ditto "$BUILT" "$APP"; then
    echo "[swap] install failed, restoring the previous app"
    rm -rf "$APP"; [ -d "$PREV" ] && mv "$PREV" "$APP"
  fi
  open "$APP"
  for _ in $(seq 40); do pgrep -f "$APP/Contents/MacOS/aide-server" >/dev/null && { echo "[swap $(date +%T)] AIDE is up"; exit 0; }; sleep 0.5; done
  echo "[swap $(date +%T)] AIDE did not start: its server never appeared"; exit 1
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

echo "[build $(date +%T)] built; handing off the swap (this shell may die if it runs inside AIDE)" | tee -a "$LOG"
# setsid via python: macOS has no setsid(1); a new session survives AIDE killing its children
nohup python3 -c 'import os, sys; os.setsid(); os.execv("/bin/bash", ["bash", sys.argv[1], "--swap"])' "$ROOT/.claude/skills/redeploy/redeploy.sh" >/dev/null 2>&1 &
disown
