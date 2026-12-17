#!/usr/bin/env bash
# OpenHome OS Short Terminal Installer — https://github.com/smazumdar261-IN/openhome-os
# Usage: curl -sL https://github.com/smazumdar261-IN/openhome-os/raw/main/go|bash
main() {
  set -euo pipefail
  for cmd in python3 curl tar; do
    command -v "$cmd" >/dev/null 2>&1 || { echo "Missing required tool: $cmd" >&2; return 1; }
  done
  STAGE="$(mktemp -d)"
  trap 'rm -rf "$STAGE"' EXIT
  echo ">> Downloading OpenHome OS installer from GitHub..."
  curl -4 -fsSL --connect-timeout 10 --progress-bar \
    "https://codeload.github.com/smazumdar261-IN/openhome-os/tar.gz/refs/heads/main" -o "$STAGE/a.tgz" || \
  curl -fsSL --connect-timeout 15 --progress-bar \
    "https://github.com/smazumdar261-IN/openhome-os/archive/refs/heads/main.tar.gz" -o "$STAGE/a.tgz"
  mkdir -p "$STAGE/src"
  tar -xzf "$STAGE/a.tgz" -C "$STAGE/src" --strip-components=1
  if [ ! -t 0 ] && { : </dev/tty; } 2>/dev/null; then
    python3 "$STAGE/src/install_openhome_router.py" --bundle "$STAGE/src" "$@" </dev/tty
  else
    python3 "$STAGE/src/install_openhome_router.py" --bundle "$STAGE/src" "$@"
  fi
}
main "$@"
