#!/bin/sh
# openhome-apply.sh -- apply a new version of OpenHome OS or a custom files archive.
# Usage: openhome-apply.sh --source <tar.gz or directory> [--sha <commit_sha>] [--dry-run]
# Supports:
#   1) Full GitHub/bundle tarball or directory containing openhome-os-smazumdar261-IN.sh + files/
#      (saves single-slot previous snapshot, checks free space, invokes installer --no-packages)
#   2) Root-relative .tar.gz or directory (and <top>/files/ or <top>/rootfs/ archives)
. "$(dirname "$0")/openhome-lib.sh"

DRY=0
SOURCE=""
TARGET_SHA=""
TMP_EXTRACT=""
cleanup() {
    [ -n "$TMP_EXTRACT" ] && rm -rf "$TMP_EXTRACT"
}
trap cleanup EXIT

while [ $# -gt 0 ]; do
    case "$1" in
        --source) SOURCE="$2"; shift 2 ;;
        --sha) TARGET_SHA="$2"; shift 2 ;;
        --dry-run) DRY=1; shift ;;
        *) die "unknown argument: $1" ;;
    esac
done
[ -n "$SOURCE" ] || die "usage: openhome-apply.sh --source <tar.gz|dir> [--sha <sha>] [--dry-run]"

STAGE=""
case "$SOURCE" in
    *.tar.gz|*.tgz)
        require_cmd tar
        TMP_EXTRACT="$(mktemp -d)"
        log "Extracting source archive to staging..."
        tar -xzf "$SOURCE" -C "$TMP_EXTRACT" || die "failed to extract $SOURCE"
        STAGE="$TMP_EXTRACT"
        ;;
    *)
        [ -d "$SOURCE" ] || die "source is not a directory: $SOURCE"
        STAGE="$SOURCE"
        ;;
esac

# Detect top-level single directory (e.g. jiohome-os-main/)
BUNDLE_DIR="$STAGE"
if [ ! -f "$BUNDLE_DIR/openhome-os-smazumdar261-IN.sh" ] && [ ! -f "$BUNDLE_DIR/jiohome-os-smazumdar261-IN.sh" ] && [ ! -d "$BUNDLE_DIR/files" ] && [ ! -d "$BUNDLE_DIR/www" ]; then
    first_sub=""
    sub_count=0
    for d in "$STAGE"/*; do
        [ -d "$d" ] || continue
        first_sub="$d"
        sub_count=$((sub_count + 1))
    done
    if [ "$sub_count" -eq 1 ] && [ -d "$first_sub" ]; then
        BUNDLE_DIR="$first_sub"
    fi
fi

# Case 1: Full OpenHome OS bundle (openhome-os-smazumdar261-IN.sh + files/)
INST_SH="$BUNDLE_DIR/openhome-os-smazumdar261-IN.sh"
[ -f "$INST_SH" ] || INST_SH="$BUNDLE_DIR/jiohome-os-smazumdar261-IN.sh"
if [ -f "$INST_SH" ] && [ -d "$BUNDLE_DIR/files" ]; then
    if [ "$DRY" = "1" ]; then
        log "[dry-run] detected full OpenHome OS bundle at $BUNDLE_DIR"
        log "[dry-run] would save previous snapshot, verify space, and run $(basename "$INST_SH") --no-packages"
        exit 0
    fi
    [ -s "$MANIFEST" ] || write_manifest
    free_space_check "$BUNDLE_DIR/files"
    _ov_kb=$(df -k /overlay 2>/dev/null | awk 'NR==2{print $4}')
    case "$_ov_kb" in ''|*[!0-9]*) _ov_kb=0 ;; esac
    if [ "$_ov_kb" -ge 6144 ] || [ ! -d /overlay ]; then
        log "Creating single-slot previous snapshot..."
        previous_save
    else
        warn "Skipping previous.tar.gz snapshot (free /overlay=${_ov_kb} KB < 6144 KB)"
    fi
    log "Running OpenHome OS bundle installer (--no-packages)..."
    OPENHOME_TARGET_SHA="$TARGET_SHA" sh "$INST_SH" --no-packages || die "bundle installer failed"
    write_manifest
    log "Bundle apply complete."
    exit 0
fi

# Case 2: Unwrap <top>/files or <top>/rootfs if present, else direct rootfs archive
ROOTFS_STAGE="$BUNDLE_DIR"
if [ -d "$BUNDLE_DIR/files" ]; then
    ROOTFS_STAGE="$BUNDLE_DIR/files"
elif [ -d "$BUNDLE_DIR/rootfs" ]; then
    ROOTFS_STAGE="$BUNDLE_DIR/rootfs"
fi

NEWLIST="$(mktemp)"
stage_list "$ROOTFS_STAGE" > "$NEWLIST"
bad=0
while IFS= read -r rel; do
    [ -n "$rel" ] || continue
    case "$rel" in
        /*|*..*) warn "rejecting unsafe path in source: $rel"; bad=1 ;;
    esac
done < "$NEWLIST"
if [ "$bad" != "0" ]; then
    rm -f "$NEWLIST"
    die "unsafe paths in source"
fi

if [ ! -s "$MANIFEST" ]; then
    write_manifest
fi

if [ "$DRY" = "1" ]; then
    log "[dry-run] would: create single-slot previous snapshot"
    log "[dry-run] would: remove stale files (present in current manifest, absent in new version)"
    log "[dry-run] would: install $(wc -l < "$NEWLIST" | tr -d ' ') new files"
    rm -f "$NEWLIST"
    exit 0
fi

free_space_check "$ROOTFS_STAGE"
_ov_kb=$(df -k /overlay 2>/dev/null | awk 'NR==2{print $4}')
case "$_ov_kb" in ''|*[!0-9]*) _ov_kb=0 ;; esac
if [ "$_ov_kb" -ge 6144 ] || [ ! -d /overlay ]; then
    log "Creating single-slot previous snapshot..."
    previous_save
else
    warn "Skipping previous.tar.gz snapshot (free /overlay=${_ov_kb} KB < 6144 KB)"
fi
remove_stale "$MANIFEST" "$NEWLIST"
log "Installing new version files..."
install_from_stage "$ROOTFS_STAGE" "$NEWLIST"
cp "$NEWLIST" "$MANIFEST"
rm -f "$NEWLIST"
restart_rpcd
log "Apply complete."
