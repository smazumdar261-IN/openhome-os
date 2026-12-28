#!/bin/sh
# openhome-backup.sh -- create a custom-only backup/export of the openhome
# frontend (/www/claudejioidu) and custom backend / rpcd / ACL / helper files,
# plus a version & file manifest. The .tar.gz is placed in /www so uhttpd
# serves it at http://<router>/.openhome-custom-backup.tar.gz
. "$(dirname "$0")/openhome-lib.sh"

require_cmd tar
[ -d "$OPENHOME_ROOT/www/openhomeos" ] || [ -d "$OPENHOME_ROOT/www/claudejioidu" ] || warn "no /www/openhomeos on this router"

# Use the current manifest if present, otherwise collect it
if [ ! -s "$MANIFEST" ]; then
    write_manifest
fi

OUT="${OPENHOME_BACKUP_OUT:-/www/.openhome-custom-backup.tar.gz}"
STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"' EXIT

# Copy managed files into the staging dir (entries relative to /)
: > "$STAGE/list"
for rel in $(manifest_list "$MANIFEST"); do
    [ -n "$rel" ] || continue
    [ -f "$OPENHOME_ROOT/$rel" ] || { warn "backup: skipping missing $rel"; continue; }
    mkdir -p "$STAGE/$(dirname "$rel")"
    cp -a "$OPENHOME_ROOT/$rel" "$STAGE/$rel"
    printf '%s\n' "$rel" >> "$STAGE/list"
done

# Build the version & file manifest inside the archive
MAN="$STAGE/openhome-manifest"
{
    printf 'version=%s\n' "$(cat "${OPENHOME_VERSION_FILE:-/usr/local/share/openhome/version}" 2>/dev/null || echo unknown)"
    for rel in $(manifest_list "$MANIFEST"); do
        [ -n "$rel" ] || continue
        [ -f "$STAGE/$rel" ] || continue
        sum="$(sha256sum "$STAGE/$rel" 2>/dev/null | cut -d' ' -f1)"
        [ -n "$sum" ] || sum="cksum:$(cksum "$STAGE/$rel" | cut -d' ' -f1)"
        sz="$(wc -c < "$STAGE/$rel" | tr -d ' ')"
        printf '%s sha256=%s size=%s\n' "$rel" "$sum" "$sz"
    done
} > "$MAN"
printf 'openhome-manifest\n' >> "$STAGE/list"

# Tar the staged files (relative entries) into the output archive
tar -C "$STAGE" -czf "$OUT" -T "$STAGE/list"
log "Custom backup written to $OUT"
log "URL: http://<router>/.openhome-custom-backup.tar.gz"
ls -l "$OUT"
