#!/bin/sh
# openhome-install-archive.sh -- manual archive install: install a local .tar.gz
# archive (e.g. uploaded by the user) using the same safety as openhome-apply.sh:
# free-space check, single-slot previous backup, manifest-based stale removal,
# and rpcd restart.
[ $# -ge 1 ] || { echo "usage: openhome-install-archive.sh <archive.tar.gz> [--dry-run]" >&2; exit 1; }
ARCHIVE="$1"
shift
exec sh "$(dirname "$0")/openhome-apply.sh" --source "$ARCHIVE" "$@"
