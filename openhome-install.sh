#!/usr/bin/env bash
# OpenHome OS One-Line Interactive Installer Bootstrapper
# Usage:
#   bash <(curl -fsSL https://raw.githubusercontent.com/smazumdar261-IN/openhome-os/main/openhome-install.sh)
#   # or:
#   curl -fsSL https://raw.githubusercontent.com/smazumdar261-IN/openhome-os/main/openhome-install.sh | bash
set -euo pipefail

REPO_TAR_URL="https://github.com/smazumdar261-IN/openhome-os/archive/refs/heads/main.tar.gz"

for cmd in python3 curl tar; do
    if ! command -v "$cmd" >/dev/null 2>&1; then
        echo "Error: '$cmd' is required on this computer to run the OpenHome OS installer." >&2
        exit 1
    fi
done

# Ensure interactive prompts & checklist work even if piped from curl | bash
if [ ! -t 0 ] && [ -r /dev/tty ]; then
    exec </dev/tty
fi

STAGE="$(mktemp -d)"
cleanup() {
    rm -rf "$STAGE"
}
trap cleanup EXIT

echo ">> Downloading latest OpenHome OS bundle from GitHub (smazumdar261-IN/openhome-os)..."
curl -fsSL "$REPO_TAR_URL" -o "$STAGE/openhome-os.tar.gz"
mkdir -p "$STAGE/src"
tar -xzf "$STAGE/openhome-os.tar.gz" -C "$STAGE/src" --strip-components=1

if [ ! -f "$STAGE/src/install_openhome_router.py" ]; then
    echo "Error: downloaded bundle is missing install_openhome_router.py" >&2
    exit 1
fi

python3 "$STAGE/src/install_openhome_router.py" --bundle "$STAGE/src" "$@"
