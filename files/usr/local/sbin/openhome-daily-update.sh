#!/bin/sh
# openhome-daily-update.sh -- scheduled & on-demand GitHub OTA updater.
# Reads auto_update, repo, branch from /etc/openhome_update.conf (default ON).
# Options: --check-only | --force | --now
. "$(dirname "$0")/openhome-lib.sh"

CONF="/etc/openhome_update.conf"
STATE_FILE="/tmp/openhome_ota_state"
LOCK_DIR="/var/lock/openhome-ota.lock"
SELF_DIR="$(dirname "$0")"

CHECK_ONLY=0
FORCE=0
while [ $# -gt 0 ]; do
    case "$1" in
        --check-only) CHECK_ONLY=1; shift ;;
        --force|--now) FORCE=1; shift ;;
        *) shift ;;
    esac
done

mkdir -p /var/lock 2>/dev/null || true
if ! mkdir "$LOCK_DIR" 2>/dev/null; then
    # Clear stale lock older than 10 minutes
    if [ -n "$(find "$LOCK_DIR" -maxdepth 0 -mmin +10 2>/dev/null)" ]; then
        rmdir "$LOCK_DIR" 2>/dev/null || true
        mkdir "$LOCK_DIR" 2>/dev/null || { warn "OTA updater already running."; exit 0; }
    else
        warn "OTA updater already running."
        exit 0
    fi
fi
TMP=""
cleanup_ota() {
    [ -n "$TMP" ] && rm -rf "$TMP"
    rmdir "$LOCK_DIR" 2>/dev/null || true
}
trap cleanup_ota EXIT

REPO="smazumdar261-IN/openhome-os"
BRANCH="main"
AUTO=1
if [ -f "$CONF" ]; then
    v="$(sed -n 's/^repo=//p' "$CONF" | tail -n1 | tr -d ' \t\r\n')"
    [ -n "$v" ] && REPO="$v"
    v="$(sed -n 's/^branch=//p' "$CONF" | tail -n1 | tr -d ' \t\r\n')"
    [ -n "$v" ] && BRANCH="$v"
    val="$(sed -n 's/^auto_update=//p' "$CONF" | tail -n1 | tr -d ' \t\r\n')"
    [ -n "$val" ] && case "$val" in 0|false|off|no) AUTO=0 ;; esac
fi

TARBALL_URL="https://github.com/$REPO/archive/refs/heads/$BRANCH.tar.gz"

write_ota_state() {
    local_sha="$(tr -d ' \t\r\n' < /etc/openhome_version 2>/dev/null || echo local)"
    st_tmp="${STATE_FILE}.tmp.$$"
    {
        printf 'state=%s\n' "$1"
        printf 'last_status=%s\n' "$2"
        printf 'last_check=%s\n' "$(date +%s 2>/dev/null || echo 0)"
        printf 'local_sha=%s\n' "${local_sha:-local}"
        printf 'remote_sha=%s\n' "${3:-}"
        printf 'update_available=%s\n' "${4:-0}"
        printf 'legacy_layout=%s\n' "${5:-0}"
        printf 'repo=%s\n' "$REPO"
        printf 'branch=%s\n' "$BRANCH"
        printf 'message=%s\n' "$6"
    } > "$st_tmp" && mv -f "$st_tmp" "$STATE_FILE"
}

CHECK_OUT="$(sh "$SELF_DIR/openhome-update-check.sh" 2>&1)"
printf '%s\n' "$CHECK_OUT"
[ "$CHECK_ONLY" = "1" ] && exit 0

REMOTE_SHA="$(sed -n 's/^remote_sha=//p' "$STATE_FILE" 2>/dev/null | tail -n1)"

case "$CHECK_OUT" in
    *"RESULT: update available"*)
        if [ "$AUTO" != "1" ] && [ "$FORCE" != "1" ]; then
            log "Auto-update disabled by user; update ready for manual install."
            exit 0
        fi
        log "Downloading update from $TARBALL_URL..."
        write_ota_state "downloading" "downloading" "$REMOTE_SHA" "1" "0" "Downloading OpenHome OS archive from GitHub..."
        TMP="$(mktemp -d)"
        TAR="$TMP/openhome.tar.gz"
        dl_ok=0
        if command -v curl >/dev/null 2>&1; then
            curl -fsSL --max-time 90 "$TARBALL_URL" -o "$TAR" && dl_ok=1
        elif command -v wget >/dev/null 2>&1; then
            wget -qO "$TAR" --timeout=90 "$TARBALL_URL" && dl_ok=1
        else
            write_ota_state "idle" "error" "$REMOTE_SHA" "1" "0" "Neither curl nor wget found"
            warn "no curl/wget; cannot download"; exit 1
        fi
        if [ "$dl_ok" != "1" ] || [ ! -s "$TAR" ]; then
            write_ota_state "idle" "error" "$REMOTE_SHA" "1" "0" "Failed to download GitHub archive"
            warn "download failed"; exit 1
        fi

        mkdir -p "$TMP/src"
        EXCL="$TMP/exclude"
        printf '*/screenshots\n*/screenshots/*\n*/docs\n*/docs/*\n' > "$EXCL"
        if ! tar -xzf "$TAR" -X "$EXCL" -C "$TMP/src" 2>/dev/null; then
            tar -xzf "$TAR" -C "$TMP/src" || {
                write_ota_state "idle" "error" "$REMOTE_SHA" "1" "0" "Downloaded archive is invalid or corrupt"
                warn "extract failed"; exit 1
            }
        fi

        BUNDLE=""
        for d in "$TMP/src" "$TMP/src"/*; do
            [ -d "$d" ] || continue
            if [ -f "$d/openhome-os-smazumdar261-IN.sh" ] && [ -f "$d/files/www/claudejioidu/index.html" ]; then
                BUNDLE="$d"
                break
            fi
        done
        if [ -z "$BUNDLE" ]; then
            write_ota_state "idle" "legacy_layout" "$REMOTE_SHA" "0" "1" "Archive missing openhome-os-smazumdar261-IN.sh; skipped for safety"
            warn "Archive does not contain openhome-os-smazumdar261-IN.sh; aborting apply."
            exit 0
        fi

        write_ota_state "applying" "applying" "$REMOTE_SHA" "1" "0" "Installing update and refreshing services..."
        if sh "$SELF_DIR/openhome-apply.sh" --source "$BUNDLE" --sha "$REMOTE_SHA"; then
            [ -n "$REMOTE_SHA" ] && printf '%s\n' "$REMOTE_SHA" > /etc/openhome_version
            write_ota_state "idle" "updated" "$REMOTE_SHA" "0" "0" "Updated cleanly to GitHub commit ${REMOTE_SHA%"${REMOTE_SHA#???????}"}"
        else
            write_ota_state "idle" "error" "$REMOTE_SHA" "1" "0" "Update apply failed — check /tmp/openhome_ota.log"
            exit 1
        fi
        ;;
    *)
        log "No update to apply."
        ;;
esac
