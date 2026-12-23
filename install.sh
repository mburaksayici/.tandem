#!/usr/bin/env bash
# Installs the latest tandem desktop release on macOS or Linux.
#   curl -fsSL https://raw.githubusercontent.com/mburaksayici/.tandem/main/install.sh | bash
# macOS: copies tandem.app into /Applications (~/Applications if that is not writable).
# Linux: the .deb with apt, the .rpm with dnf/zypper, else the AppImage as ~/.local/bin/tandem.
set -euo pipefail

REPO="mburaksayici/.tandem"
say() { printf '\033[1m%s\033[0m\n' "$*"; }
die() { printf 'tandem install: %s\n' "$*" >&2; exit 1; }

OS=$(uname -s)
ARCH=$(uname -m)
case "$ARCH" in
  arm64|aarch64) ARCH=arm64 ;;
  x86_64|amd64) ARCH=x64 ;;
  *) die "unsupported CPU: $ARCH" ;;
esac

JSON=$(curl -fsSL "https://api.github.com/repos/$REPO/releases/latest") || die "could not reach GitHub releases"
URLS=$(grep -o '"browser_download_url": *"[^"]*"' <<<"$JSON" | cut -d'"' -f4) || die "the latest release has no installers"
asset() { grep -E "$1" <<<"$URLS" | head -1 || true; }

TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
fetch() { say "Downloading $(basename "$1")" >&2; curl -fL --progress-bar "$1" -o "$TMP/$(basename "$1")"; echo "$TMP/$(basename "$1")"; }

if [ "$OS" = Darwin ]; then
  URL=$(asset "_$([ "$ARCH" = arm64 ] && echo aarch64 || echo x64)\.dmg$")
  [ -n "$URL" ] || die "no macOS $ARCH build in the latest release"
  DMG=$(fetch "$URL")
  MNT="$TMP/mnt"
  hdiutil attach -nobrowse -quiet -mountpoint "$MNT" "$DMG"
  DEST=/Applications
  [ -w "$DEST" ] || DEST="$HOME/Applications"
  mkdir -p "$DEST"
  pgrep -x tandem >/dev/null && osascript -e 'quit app "tandem"' && sleep 2 || true
  rm -rf "$DEST/tandem.app"
  ditto "$MNT/tandem.app" "$DEST/tandem.app"
  hdiutil detach -quiet "$MNT"
  say "Installed $DEST/tandem.app"
  open "$DEST/tandem.app" || true
elif [ "$OS" = Linux ]; then
  DEB=$([ "$ARCH" = arm64 ] && echo arm64 || echo amd64)
  RPM=$([ "$ARCH" = arm64 ] && echo aarch64 || echo x86_64)
  APPIMAGE=$([ "$ARCH" = arm64 ] && echo aarch64 || echo amd64)
  if command -v apt-get >/dev/null && URL=$(asset "_${DEB}\.deb$") && [ -n "$URL" ]; then
    FILE=$(fetch "$URL"); sudo apt-get install -y "$FILE"
  elif command -v dnf >/dev/null && URL=$(asset "\.${RPM}\.rpm$") && [ -n "$URL" ]; then
    FILE=$(fetch "$URL"); sudo dnf install -y "$FILE"
  elif command -v zypper >/dev/null && URL=$(asset "\.${RPM}\.rpm$") && [ -n "$URL" ]; then
    FILE=$(fetch "$URL"); sudo zypper --non-interactive install --allow-unsigned-rpm "$FILE"
  else
    URL=$(asset "_${APPIMAGE}\.AppImage$")
    [ -n "$URL" ] || die "no Linux $ARCH build in the latest release"
    FILE=$(fetch "$URL")
    mkdir -p "$HOME/.local/bin"
    install -m 755 "$FILE" "$HOME/.local/bin/tandem"
    say "Installed ~/.local/bin/tandem (needs libfuse2 on some distros)"
  fi
  say "Done. Start tandem from your app menu or run: tandem"
else
  die "unsupported system: $OS (on Windows use install.ps1)"
fi
