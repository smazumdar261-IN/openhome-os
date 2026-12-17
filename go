#!/usr/bin/env bash
# OpenHome OS Cross-Platform Installer (Linux, macOS, Android Termux, Windows Git Bash / WSL)
# Usage: curl -4 -sL https://github.com/smazumdar261-IN/openhome-os/raw/main/go|bash
main() {
  set -euo pipefail

  # Auto-install prerequisites on Android Termux when missing
  if [ -n "${TERMUX_VERSION:-}" ] || [ -d /data/data/com.termux/files/usr ]; then
    _need=""
    command -v python3 >/dev/null 2>&1 || command -v python >/dev/null 2>&1 || _need="$_need python"
    command -v curl >/dev/null 2>&1 || _need="$_need curl"
    command -v tar >/dev/null 2>&1 || _need="$_need tar"
    command -v ssh >/dev/null 2>&1 || _need="$_need openssh"
    if [ -n "$_need" ] && command -v pkg >/dev/null 2>&1; then
      echo ">> Termux detected: installing required packages:$_need"
      pkg install -y $_need
    fi
  fi

  # Find a working Python 3 interpreter (avoids Windows Store stub python3.exe in Git Bash)
  PY_BIN=""
  for _cand in python3 python "py -3"; do
    if $_cand -c "import sys; raise SystemExit(0 if sys.version_info[0] == 3 else 1)" >/dev/null 2>&1; then
      PY_BIN="$_cand"
      break
    fi
  done
  [ -n "$PY_BIN" ] || { echo "Error: Python 3 is required. Install Python 3 and retry." >&2; return 1; }

  for cmd in curl tar ssh; do
    command -v "$cmd" >/dev/null 2>&1 || { echo "Error: '$cmd' is required and not found in PATH." >&2; return 1; }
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
    $PY_BIN "$STAGE/src/install_openhome_router.py" --bundle "$STAGE/src" "$@" </dev/tty
  else
    $PY_BIN "$STAGE/src/install_openhome_router.py" --bundle "$STAGE/src" "$@"
  fi
}
main "$@"
