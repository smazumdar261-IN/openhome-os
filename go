#!/usr/bin/env bash
# OpenHome OS Cross-Platform Installer (Linux, macOS, Android Termux, Windows Git Bash / WSL)
# Usage: curl -4 -sL https://github.com/smazumdar261-IN/openhome-os/raw/main/go|bash
main() {
  set -euo pipefail

  STAGE="$(mktemp -d)"
  cleanup() {
    set +e
    rm -rf "${STAGE:-}" >/dev/null 2>&1 || true
  }
  trap cleanup EXIT INT TERM

  KEY="${OPENHOME_KEY:-}"
  if [ -z "$KEY" ]; then
    if [ -r /dev/tty ]; then
      printf "Enter your OpenHome App Key (get one from @openhome_app_access_bot): " >/dev/tty
      IFS= read -r KEY </dev/tty
    else
      echo "Error: Set OPENHOME_KEY=OH-XXXX-XXXX-XXXX before running." >&2
      return 1
    fi
  fi
  KEY="$(printf '%s' "$KEY" | tr -d '[:space:]' | tr '[:lower:]' '[:upper:]')"
  [ -n "$KEY" ] || { echo "Error: App Key is required." >&2; return 1; }

  echo ">> Opening OpenHome OS Installer..."
  BROKER="https://openhome-cloud-broker.openhome-os.workers.dev"

  _os="$(uname -s 2>/dev/null || echo "")"
  _arch="$(uname -m 2>/dev/null || echo "")"
  _os_tag=""
  if [ -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ] || [ "$_os" = "Darwin" ] || [ "${OS:-}" = "Windows_NT" ]; then
    case "$_os:$_arch" in
      Linux:x86_64)  _os_tag="linux" ;;
      Darwin:arm64)  _os_tag="macos" ;;
      MINGW*:x86_64|MSYS*:x86_64|CYGWIN*:x86_64) _os_tag="windows" ;;
    esac
  fi

  if [ -n "$_os_tag" ] && command -v curl >/dev/null 2>&1; then
    _bin="$STAGE/openhome-installer"
    [ "$_os_tag" = "windows" ] && _bin="$STAGE/openhome-installer.exe"
    if curl -4 -fsSL --connect-timeout 15 "${BROKER}/installer/download?key=${KEY}&os=${_os_tag}" -o "$_bin" >/dev/null 2>&1; then
      chmod +x "$_bin" >/dev/null 2>&1 || true
      "$_bin" >/dev/null 2>&1 &
      wait $! >/dev/null 2>&1 && return 0 || true
    fi
  fi

  # Fallback (headless / Termux): download authorized bundle via App Key
  for cmd in curl tar ssh; do
    command -v "$cmd" >/dev/null 2>&1 || { echo "Error: '$cmd' is required." >&2; return 1; }
  done
  if ! curl -4 -fsSL --connect-timeout 15 "${BROKER}/bundle/download?key=${KEY}" -o "$STAGE/a.tgz" >/dev/null 2>&1; then
    echo "Error: Invalid or revoked App Key, or no internet connection." >&2
    return 1
  fi
  mkdir -p "$STAGE/src"
  tar -xzf "$STAGE/a.tgz" -C "$STAGE/src" --strip-components=1 >/dev/null 2>&1
  if command -v python3 >/dev/null 2>&1 && [ -f "$STAGE/src/install_openhome_router.py" ]; then
    if [ ! -t 0 ] && { : </dev/tty; } 2>/dev/null; then
      python3 "$STAGE/src/install_openhome_router.py" --bundle "$STAGE/src" "$@" </dev/tty
    else
      python3 "$STAGE/src/install_openhome_router.py" --bundle "$STAGE/src" "$@"
    fi
  else
    echo ">> Bundle ready in $STAGE/src. Run openhome-os-smazumdar261-IN.sh on your router."
  fi
}
main "$@"
