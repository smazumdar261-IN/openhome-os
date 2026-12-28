# openhome-lib.sh - shared helpers for the OpenHome OS updater / rollback scripts.
# POSIX sh (busybox ash on OpenWrt). Root override via OPENHOME_ROOT for testing.
OPENHOME_ROOT="${OPENHOME_ROOT:-${JIOHOME_ROOT:-/}}"
STATE_DIR="${OPENHOME_STATE_DIR:-${JIOHOME_STATE_DIR:-/etc/openhome}}"
MANIFEST="$STATE_DIR/manifest"
mkdir -p "$STATE_DIR" 2>/dev/null || true
PREV_TGZ="$STATE_DIR/previous.tar.gz"
PREV_MANIFEST="$STATE_DIR/previous.manifest"

# Managed (custom openhome) file list: explicit files + directories (walked recursively).
OPENHOME_MANAGED_DIRS="/www/openhomeos /etc/luci-backups/claudejioidu"
OPENHOME_MANAGED_FILES="/usr/libexec/clientmonitor-backend.lua /usr/libexec/adguard-lan-backend.lua /usr/libexec/openwrt-services-backend.lua /usr/libexec/openhome-backend.lua /usr/libexec/openhome-monitor.sh /usr/bin/wifi_schedule.sh /etc/hotplug.d/dhcp/10-clientmonitor-quarantine /usr/libexec/rpcd/adguard-overview /usr/libexec/rpcd/openhome /usr/libexec/rpcd/luci.adguard_lan /usr/libexec/rpcd/luci.clientmonitor /usr/libexec/rpcd/openwrt.services /usr/share/rpcd/acl.d/clientmonitor.json /usr/share/rpcd/acl.d/adguard-overview.json /usr/share/rpcd/acl.d/luci-app-adguard-lan.json /usr/share/rpcd/acl.d/openwrt-services.json /usr/share/rpcd/acl.d/openhome.json /usr/local/sbin/openhome-apply.sh /usr/local/sbin/openhome-backup.sh /usr/local/sbin/openhome-daily-update.sh /usr/local/sbin/openhome-install-archive.sh /usr/local/sbin/openhome-lib.sh /usr/local/sbin/openhome-restore-previous.sh /usr/local/sbin/openhome-update-check.sh"
log() { printf '[openhome] %s\n' "$*"; }
warn() { printf '[openhome][WARN] %s\n' "$*" >&2; }
die() { printf '[openhome][ERR] %s\n' "$*" >&2; exit 1; }

# rel_of <abs-path> -> path relative to OPENHOME_ROOT
rel_of() {
    p="$1"
    case "$p" in
        "$OPENHOME_ROOT"|"$OPENHOME_ROOT"/*) p="${p#"$OPENHOME_ROOT"}" ;;
    esac
    printf '%s\n' "${p#/}"
}

# avail_kb -> free KB on the filesystem holding OPENHOME_ROOT
avail_kb() {
    df -k "$OPENHOME_ROOT" 2>/dev/null | awk 'NR==2{print $4}'
}

# collect_manifest <outfile> -> write sorted list of managed files (relative paths)
collect_manifest() {
    out="$1"
    : > "$out"
    for d in $OPENHOME_MANAGED_DIRS; do
        [ -d "$OPENHOME_ROOT$d" ] || continue
        (cd "$OPENHOME_ROOT$d" && find . -type f) | sed 's|^\./||' | while IFS= read -r f; do
            printf '%s\n' "$(rel_of "$d/$f")"
        done >> "$out"
    done
    for f in $OPENHOME_MANAGED_FILES; do
        [ -f "$OPENHOME_ROOT$f" ] && printf '%s\n' "$(rel_of "$f")" >> "$out"
    done
    sort -u "$out"
}

# write_manifest -> (re)create the current manifest from the live filesystem
write_manifest() {
    collect_manifest "$MANIFEST"
}

# manifest_list <manifest-file> -> print paths
manifest_list() {
    [ -f "$1" ] || return 0
    sed '/^#/d; /^$/d' "$1"
}

# require_cmd <cmd> -> die if missing
require_cmd() {
    command -v "$1" >/dev/null 2>&1 || die "Required tool missing: $1"
}

# restart_rpcd -> restart rpcd service if present
restart_rpcd() {
    if [ -x "/etc/init.d/rpcd" ]; then
        /etc/init.d/rpcd restart >/dev/null 2>&1 || /etc/init.d/rpcd reload >/dev/null 2>&1 || true
    elif command -v rpcd >/dev/null 2>&1; then
        rpcd reload >/dev/null 2>&1 || true
    fi
}

# stage_list <dir> -> print relative file paths under dir (files only)
stage_list() {
    (cd "$1" && find . -type f) | sed 's|^\./||'
}

# previous_save -> create the single-slot previous snapshot from the CURRENT state.
# Removes any previous archive/manifest first (only one slot).
previous_save() {
    if [ ! -s "$MANIFEST" ]; then
        collect_manifest "$MANIFEST"
    fi
    curtmp="$(mktemp)"
    manifest_list "$MANIFEST" > "$curtmp"
    bad=0
    while IFS= read -r p; do
        [ -n "$p" ] || continue
        [ -f "$OPENHOME_ROOT/$p" ] || { warn "previous_save: missing file $p (skip)"; bad=1; }
    done < "$curtmp"
    rm -f "$PREV_TGZ" "$PREV_MANIFEST"
    if [ -s "$curtmp" ]; then
        tar -C "$OPENHOME_ROOT" -czf "$PREV_TGZ" -T "$curtmp" || die "tar failed"
    else
        tar -czf "$PREV_TGZ" -T /dev/null || true
    fi
    cp "$curtmp" "$PREV_MANIFEST"
    rm -f "$curtmp"
}

# remove_stale <current_manifest> <new_list-file> -> delete files present in current
# but absent from the new version (prevents overlapping files).
remove_stale() {
    cur="$1"; new="$2"
    [ -f "$cur" ] || return 0
    curtmp="$(mktemp)"
    newtmp="$(mktemp)"
    manifest_list "$cur" > "$curtmp"
    manifest_list "$new" > "$newtmp" 2>/dev/null || : > "$newtmp"
    while IFS= read -r p; do
        [ -n "$p" ] || continue
        if ! grep -qxF "$p" "$newtmp"; then
            rm -f -- "$OPENHOME_ROOT/$p"
        fi
    done < "$curtmp"
    rm -f "$curtmp" "$newtmp"
}

# install_from_stage <stage_dir> <list-file> -> copy listed files from stage into root
install_from_stage() {
    stage="$1"; list="$2"
    while IFS= read -r rel; do
        [ -n "$rel" ] || continue
        src="$stage/$rel"
        [ -f "$src" ] || { warn "install_from_stage: missing staged file $rel"; continue; }
        dest="$OPENHOME_ROOT/$rel"
        mkdir -p "$(dirname "$dest")"
        cp -a "$src" "$dest" || die "copy failed for $rel"
    done < "$list"
}

# free_space_check <stage_dir> -> die if insufficient free space on root fs
free_space_check() {
    stage="$1"
    avail="$(avail_kb)"
    [ -n "$avail" ] || die "cannot determine free space on $OPENHOME_ROOT"
    need_kb="$(du -sk "$stage" 2>/dev/null | awk '{print $1}')"
    need_kb="${need_kb:-0}"
    min=$(( need_kb + need_kb / 4 ))
    if [ "$avail" -lt "$min" ]; then
        die "insufficient free space: have ${avail}KB, need ~${min}KB (stage needs ${need_kb}KB). Aborting without changes."
    fi
}

# Probe common tools/services; warn (do not die) if missing.
probe_tools() {
    for t in tar gzip find df cp rm mkdir sed grep mktemp awk wc cut sha256sum curl wget uclient-fetch; do
        command -v "$t" >/dev/null 2>&1 || warn "tool not found: $t"
    done
    command -v ubus >/dev/null 2>&1 || warn "tool not found: ubus"
    command -v uci >/dev/null 2>&1 || warn "tool not found: uci"
    command -v crond >/dev/null 2>&1 || warn "tool not found: crond"
    [ -x /etc/init.d/rpcd ] || warn "/etc/init.d/rpcd not found"
}
probe_tools
