#!/bin/sh
# jiohome-update-check.sh -- check whether the upstream GitHub jiohome-os repo
# has a newer commit than the installed build. Read-only: never downloads or applies.
# Uses GitHub git-upload-pack (no API rate limit) with API fallback, and verifies
# that the remote branch contains jiohome-os-smazumdar261-IN.sh before flagging OTA.
. "$(dirname "$0")/jiohome-lib.sh"

CONF="/etc/jiohome_update.conf"
VER_SHA_FILE="/etc/jiohome_version"
VER_DATE_FILE="/usr/local/share/jiohome/version"
STATE_FILE="/tmp/jiohome_ota_state"

REPO="smazumdar261-IN/openhome-os"
BRANCH="main"
if [ -f "$CONF" ]; then
    v="$(sed -n 's/^repo=//p' "$CONF" | tail -n1 | tr -d ' \t\r\n')"
    [ -n "$v" ] && REPO="$v"
    v="$(sed -n 's/^branch=//p' "$CONF" | tail -n1 | tr -d ' \t\r\n')"
    [ -n "$v" ] && BRANCH="$v"
fi

write_state() {
    # Preserve 'applying' / 'downloading' if caller passes keep_busy
    st_tmp="${STATE_FILE}.tmp.$$"
    {
        printf 'state=%s\n' "$1"
        printf 'last_status=%s\n' "$2"
        printf 'last_check=%s\n' "$(date +%s 2>/dev/null || echo 0)"
        printf 'local_sha=%s\n' "${LOCAL_SHA:-local}"
        printf 'remote_sha=%s\n' "${REMOTE_SHA:-}"
        printf 'update_available=%s\n' "$3"
        printf 'legacy_layout=%s\n' "$4"
        printf 'repo=%s\n' "$REPO"
        printf 'branch=%s\n' "$BRANCH"
        printf 'message=%s\n' "$5"
    } > "$st_tmp" && mv -f "$st_tmp" "$STATE_FILE"
}

LOCAL_SHA=""
[ -r "$VER_SHA_FILE" ] && LOCAL_SHA="$(tr -d ' \t\r\n' < "$VER_SHA_FILE")"
[ -z "$LOCAL_SHA" ] && LOCAL_SHA="local"

INSTALLED_VER="unknown"
[ -r "$VER_DATE_FILE" ] && INSTALLED_VER="$(tr -d ' \t\r\n' < "$VER_DATE_FILE")"

http_get() {
    url="$1"
    if command -v curl >/dev/null 2>&1; then
        curl -fsSL --max-time 10 "$url" 2>/dev/null
    elif command -v wget >/dev/null 2>&1; then
        wget -qO- --timeout=10 "$url" 2>/dev/null
    else
        return 1
    fi
}

http_head_ok() {
    url="$1"
    if command -v curl >/dev/null 2>&1; then
        curl -fsSLI --max-time 8 "$url" >/dev/null 2>&1
    elif command -v wget >/dev/null 2>&1; then
        wget --spider -q --timeout=8 "$url" >/dev/null 2>&1
    else
        return 1
    fi
}

REMOTE_SHA=""
REFS_OUT="$(http_get "https://github.com/${REPO}.git/info/refs?service=git-upload-pack" || true)"
if [ -n "$REFS_OUT" ]; then
    REMOTE_SHA="$(printf '%s' "$REFS_OUT" | tr '\000' '\n' | sed -n "s/.*\([0-9a-f]\{40\}\) refs\/heads\/${BRANCH}.*/\1/p" | head -n1)"
fi

if [ -z "$REMOTE_SHA" ]; then
    API_OUT="$(http_get "https://api.github.com/repos/${REPO}/commits/${BRANCH}" || true)"
    [ -n "$API_OUT" ] && REMOTE_SHA="$(printf '%s' "$API_OUT" | grep -o '"sha": *"[0-9a-f]\{40\}"' | head -n1 | cut -d'"' -f4)"
fi

if [ -z "$REMOTE_SHA" ]; then
    warn "remote version check unavailable (network or GitHub unreachable)"
    write_state "idle" "error" "0" "0" "Could not reach GitHub ($REPO/$BRANCH)"
    exit 0
fi

log "Installed commit: $LOCAL_SHA (build $INSTALLED_VER)"
log "Remote    commit: $REMOTE_SHA ($REPO@$BRANCH)"

if [ "$REMOTE_SHA" = "$LOCAL_SHA" ]; then
    write_state "idle" "up_to_date" "0" "0" "Already on latest commit"
    log "RESULT: already up to date"
    exit 0
fi

# Safety guard: ensure upstream branch carries the new bundle installer before advertising OTA
if ! http_head_ok "https://raw.githubusercontent.com/${REPO}/${BRANCH}/jiohome-os-smazumdar261-IN.sh"; then
    write_state "idle" "legacy_layout" "0" "1" "Remote GitHub branch still has legacy layout; push github-jiohome-os to enable OTA"
    log "RESULT: remote uses legacy layout (push github-jiohome-os to GitHub main to enable OTA)"
    exit 0
fi

write_state "idle" "update_available" "1" "0" "New GitHub commit available"
log "RESULT: update available (remote $REMOTE_SHA != installed $LOCAL_SHA)"
