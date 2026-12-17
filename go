#!/usr/bin/env bash
# OpenHome OS Cross-Platform Installer (Linux, macOS, Android Termux, Windows Git Bash / WSL)
# Usage: curl -4 -sL https://github.com/smazumdar261-IN/openhome-os/raw/main/go|bash
main() {
  set -euo pipefail

  STAGE="$(mktemp -d)"
  TEMP_TERMUX_PKGS=""
  TEMP_DEB_PKGS=""
  TEMP_PIP_DIR=""

  cleanup() {
    set +e
    if [ -n "$TEMP_TERMUX_PKGS" ] && command -v pkg >/dev/null 2>&1; then
      echo ""
      echo ">> Removing temporary Termux helper packages ($TEMP_TERMUX_PKGS)..."
      pkg uninstall -y $TEMP_TERMUX_PKGS >/dev/null 2>&1 || true
    fi
    if [ -n "$TEMP_DEB_PKGS" ] && command -v apt-get >/dev/null 2>&1; then
      echo ""
      echo ">> Removing temporary Linux GUI helper ($TEMP_DEB_PKGS)..."
      if [ "$(id -u)" -eq 0 ]; then
        apt-get remove -y $TEMP_DEB_PKGS >/dev/null 2>&1 || true
      elif command -v sudo >/dev/null 2>&1; then
        sudo apt-get remove -y $TEMP_DEB_PKGS >/dev/null 2>&1 || true
      fi
    fi
    rm -rf "$STAGE"
  }
  trap cleanup EXIT INT TERM

  echo ">> Downloading OpenHome OS bundle from GitHub (checking required tools)..."
  # Android Termux: check and temporarily install missing helpers, then clean up on exit
  if [ -n "${TERMUX_VERSION:-}" ] || [ -d /data/data/com.termux/files/usr ]; then
    _need=""
    command -v python3 >/dev/null 2>&1 || command -v python >/dev/null 2>&1 || _need="$_need python"
    command -v curl >/dev/null 2>&1 || _need="$_need curl"
    command -v tar >/dev/null 2>&1 || _need="$_need tar"
    command -v ssh >/dev/null 2>&1 || _need="$_need openssh"
    if [ -n "$_need" ] && command -v pkg >/dev/null 2>&1; then
      echo ">> Termux: temporarily installing required helper tools:$_need (will remove after finish)..."
      pkg install -y $_need
      TEMP_TERMUX_PKGS="$_need"
    fi
  fi

  # Find real Python 3 (avoids Windows Store python3.exe stub in Git Bash)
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

  # If on a Linux desktop with display, offer/install python3-tk temporarily if absent for clickable app window
  if [ -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ] && ! $PY_BIN -c "import tkinter" >/dev/null 2>&1; then
    if command -v apt-get >/dev/null 2>&1 && { [ "$(id -u)" -eq 0 ] || command -v sudo >/dev/null 2>&1; }; then
      echo ">> Installing temporary desktop app UI helper (python3-tk) — it will be removed after OpenHome OS finishes..."
      if [ "$(id -u)" -eq 0 ]; then
        apt-get update -qq >/dev/null 2>&1 && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq python3-tk >/dev/null 2>&1 && TEMP_DEB_PKGS="python3-tk" || true
      elif sudo -n true 2>/dev/null || [ -t 0 ] || [ -r /dev/tty ]; then
        if [ ! -t 0 ] && [ -r /dev/tty ]; then
          sudo apt-get update -qq </dev/tty && sudo DEBIAN_FRONTEND=noninteractive apt-get install -y -qq python3-tk </dev/tty && TEMP_DEB_PKGS="python3-tk" || true
        else
          sudo apt-get update -qq && sudo DEBIAN_FRONTEND=noninteractive apt-get install -y -qq python3-tk && TEMP_DEB_PKGS="python3-tk" || true
        fi
      fi
    fi
  fi

  # Windows Git Bash fallback: if neither tkinter nor curses is present, stage windows-curses temporarily inside $STAGE
  if ! $PY_BIN -c "import tkinter" >/dev/null 2>&1 && ! $PY_BIN -c "import curses" >/dev/null 2>&1; then
    if $PY_BIN -m pip --version >/dev/null 2>&1; then
      echo ">> Installing temporary clickable terminal UI helper (windows-curses) inside temp directory..."
      mkdir -p "$STAGE/pydeps"
      $PY_BIN -m pip install --no-cache-dir --quiet --target "$STAGE/pydeps" windows-curses >/dev/null 2>&1 && export PYTHONPATH="$STAGE/pydeps${PYTHONPATH:+:$PYTHONPATH}" || true
    fi
  fi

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
