#!/usr/bin/env bash
# OpenHome OS Short Terminal Installer — https://github.com/smazumdar261-IN/openhome-os
# Usage: curl -sL https://github.com/smazumdar261-IN/openhome-os/raw/main/go|bash
set -euo pipefail
for cmd in python3 curl tar; do
  command -v "$cmd" >/dev/null 2>&1 || { echo "Missing required tool: $cmd" >&2; exit 1; }
done
[ -t 0 ] || [ ! -r /dev/tty ] || exec </dev/tty
STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"' EXIT
echo ">> Downloading OpenHome OS installer..."
curl -fsSL "https://github.com/smazumdar261-IN/openhome-os/archive/refs/heads/main.tar.gz" -o "$STAGE/a.tgz"
mkdir -p "$STAGE/src"
tar -xzf "$STAGE/a.tgz" -C "$STAGE/src" --strip-components=1
python3 "$STAGE/src/install_openhome_router.py" --bundle "$STAGE/src" "$@"
