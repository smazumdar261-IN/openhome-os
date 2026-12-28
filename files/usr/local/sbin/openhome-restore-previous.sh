#!/bin/sh
# openhome-restore-previous.sh -- restore the single-slot previous snapshot.
# Restores files from /etc/openhome/previous.tar.gz, removes obsolete
# files (manifest-based stale removal), and restarts rpcd.
. "$(dirname "$0")/openhome-lib.sh"

[ -f "$PREV_TGZ" ] || die "no previous snapshot at $PREV_TGZ"

STAGE="$(mktemp -d)"
log "Extracting previous snapshot to staging..."
tar -xzf "$PREV_TGZ" -C "$STAGE" || die "failed to extract previous snapshot"

NEWLIST="$(mktemp)"
stage_list "$STAGE" > "$NEWLIST"

# Ensure manifest exists
if [ ! -s "$MANIFEST" ]; then
    write_manifest
fi

# Remove files that are in the current version but not in the previous one
remove_stale "$MANIFEST" "$NEWLIST"

# Install previous version files
install_from_stage "$STAGE" "$NEWLIST"

# Manifest = previous version's file list
cp "$NEWLIST" "$MANIFEST"

restart_rpcd

log "Restore previous version complete."
rm -rf "$STAGE"
