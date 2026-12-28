#!/bin/sh
# openhome-os-smazumdar261-IN.sh
# OpenHome OS installer for OpenWrt routers over SSH.
# Project: https://github.com/smazumdar261-IN/openhome-os
# Supports both apk (OpenWrt 24.10+/25.12+) and opkg (older releases).
#
# Usage:
#   sh openhome-os-smazumdar261-IN.sh [options]
#
#   --no-packages        never install packages
#   --dry-run            print every action, change nothing
#   --destdir DIR        install under DIR instead of / (staged test, no root needed)
#   --features LIST      comma-separated feature IDs (or "all", default: default-on set)
#   --list-features      print machine/human-readable feature catalog and exit
#   -h, --help           show this help
#
# Optional environment / deploy.conf variables:
#   JIO_FEATURES=<comma-separated feature IDs, overridden by --features>
#   JIO_WG_IP=<your WireGuard/AdGuard tunnel IP, e.g. the wg peer address>
#   JIO_WG_SUBNET=<optional WireGuard subnet CIDR, defaults to <JIO_WG_IP /24>>
#   JIO_ONT_IP=<your ISP/ONT gateway IP>
#   JIO_ISP_IP=<example static ISP IP placeholder, optional>
#   JIO_DEVICE_IP=<example device IP placeholder, optional>
#   JIO_MAC=<example device MAC placeholder, optional>
# Any value you leave empty stays as its <YOUR_...> placeholder (except openhome_qos,
# which stays empty when JIO_MAC is unset so openhome-qos-apply emits no warning).
#
# Feature registry (parsed by install_openhome_router.py and --list-features):
# Format: # @FEATURE <id>|<default:on|off>|<required:0|1>|<label>|<packages>|<description>
# @FEATURE core_ui|on|1|Easy Router Dashboard & Optimizer|rpcd rpcd-mod-file rpcd-mod-luci rpcd-mod-ucode rpcd-mod-iwinfo rpcd-mod-rpcsys ucode ucode-mod-fs lua libuci-lua libubus-lua luci-lib-jsonc curl jsonfilter luci-base uhttpd uhttpd-mod-ubus ca-bundle iwinfo iw wifi-scripts irqbalance rpcd-mod-rrdns luci-light|Replaces complex LuCI menus with a clean phone/PC-friendly dashboard (/openhomeos), automatic Wi-Fi channel check every 6 hours, and memory/cooling care.
# @FEATURE client_monitor|on|1|See Connected Devices & Pause Internet|conntrack|Shows every phone, TV, and PC by name and brand, live speeds, and lets you pause or block any device with one click.
# @FEATURE smart_connect|on|1|Smart Connect, True Mesh & Roaming|usteer luci-app-usteer|Combines 2.4 GHz & 5 GHz under one Wi-Fi name and includes Wireless/LAN True Mesh, 802.11k/v/r roaming, Wi-Fi PIN Sync, Mesh Node UI lockdown, and usteer peer steering.
# @FEATURE wifi_schedule|on|1|Wi-Fi Sleep Timer (Auto Off / On)||Automatically turns home Wi-Fi off during bedtime or away hours and turns it back on cleanly.
# @FEATURE dns_filtering|on|1|Ad Blocking & Safe Internet DNS|https-dns-proxy adblock-fast luci-app-adblock-fast|Blocks annoying ads, trackers, and unsafe websites for the whole house using NextDNS, AdGuard, Cloudflare, or Quad9 — with automatic ISP backup if DNS goes down.
# @FEATURE adguard_lan|on|0|Choose Which Devices Use AdGuard| |Lets you turn AdGuard filtering on or off per phone, TV, or computer instead of all-or-nothing.
# @FEATURE qos_sqm|on|1|Smooth Video Calls & Lag-Free Gaming|sqm-scripts kmod-sched-cake|Prevents big downloads or updates from slowing down Zoom calls, movies, or online games.
# @FEATURE traffic_monitor|on|1|Daily & Monthly Data Usage History|nlbwmon luci-app-nlbwmon|Tracks how much internet data each device and the whole home use each day and month.
# @FEATURE wireguard_vps|off|0|Private VPN Tunnel & DNS Failover|wireguard-tools kmod-wireguard|Lets you connect your router to a personal WireGuard server/VPS with automatic backup DNS (tinyproxy excluded by default).
# @FEATURE network_tools_lite|off|0|Wake PC & Dynamic DNS|etherwake ddns-scripts|Lightweight Wake-on-LAN and Dynamic DNS helpers.
# @FEATURE network_tools|off|0|Backup Internet, Watchcat & Web Terminal|mwan3 watchcat ttyd|Heavy tools: second backup internet connection, Watchcat, and built-in web terminal.
# @FEATURE protection_upnp_dlna|off|0|Attack Blocker, Gaming Ports & Media Share|banip miniupnpd-nftables minidlna|Blocks known hacker IPs, opens game console ports automatically, and streams USB drives to smart TVs.
# @FEATURE restore_guard|on|1|Auto Memory Relief & Settings Protection|zram-swap|Compresses memory cleanly, backs up settings every night, and protects your OpenHome dashboard across reboots.
# @FEATURE auto_updater|on|1|Automatic OpenHome OS Updates & Undo||Automatically checks GitHub every 6 hours for improvements and keeps a 1-click undo snapshot.
# @FEATURE extra_optional|off|0|USB File Sharing & OpenVPN|openvpn-openssl ksmbd-server|Lets you share a plugged-in USB drive with Windows/Mac computers or run OpenVPN (safely skipped if unsupported).

set -u

say()  { printf '\033[1;36m>>\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33m!!\033[0m %s\n' "$*"; }
die()  { printf '\033[1;31mxx\033[0m %s\n' "$*" >&2; exit 1; }

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
FILES="$SCRIPT_DIR/files"
LBU="$SCRIPT_DIR/luci-backups"
TPL="$SCRIPT_DIR/templates"
EXTRA="$SCRIPT_DIR/extras"

# ---- feature registry helpers ---------------------------------------------
list_feature_defs() {
    sed -n 's/^# @FEATURE //p' "$0"
}

default_features_csv() {
    list_feature_defs | awk -F'|' '$2=="on" || $3=="1" { if (out!="") out=out","; out=out $1 } END { print out }'
}

all_features_csv() {
    list_feature_defs | awk -F'|' '{ if (out!="") out=out","; out=out $1 } END { print out }'
}

# ---- load optional config -------------------------------------------------
: "${JIO_WG_IP:=}" "${JIO_WG_SUBNET:=}" "${JIO_ONT_IP:=}" "${JIO_ISP_IP:=}" "${JIO_DEVICE_IP:=}" "${JIO_MAC:=}" "${JIO_FEATURES:=}"
if [ -f "$SCRIPT_DIR/deploy.conf" ]; then
    # shellcheck disable=SC1090
    . "$SCRIPT_DIR/deploy.conf"
fi
if [ -z "$JIO_WG_SUBNET" ]; then
    case "$JIO_WG_IP" in
        *.*.*.*) JIO_WG_SUBNET="${JIO_WG_IP%.*}.0/24" ;;
    esac
fi

# ---- options --------------------------------------------------------------
NO_PKGS=0
DRY_RUN=0
DESTDIR=""
CLI_FEATURES=""
CLI_PROFILE=""

while [ $# -gt 0 ]; do
    case "$1" in
        --no-packages)   NO_PKGS=1 ;;
        --dry-run)       DRY_RUN=1 ;;
        --profile)
            shift
            CLI_PROFILE="${1:-}"
            [ -n "$CLI_PROFILE" ] || die "--profile needs full, core-node, or micro-node"
            ;;
        --profile=*)     CLI_PROFILE="${1#--profile=}" ;;
        --destdir)
            shift
            DESTDIR="${1:-}"
            [ -n "$DESTDIR" ] || die "--destdir needs a directory"
            ;;
        --destdir=*)     DESTDIR="${1#--destdir=}" ;;
        --features)
            shift
            CLI_FEATURES="${1:-}"
            [ -n "$CLI_FEATURES" ] || die "--features needs a comma-separated list"
            ;;
        --features=*)    CLI_FEATURES="${1#--features=}" ;;
        --list-features)
            list_feature_defs
            exit 0
            ;;
        --uninstall)
            say "Removing OpenHome OS custom UI/scripts (keeping /etc/config/* intact)"
            rm -rf /www/openhomeos /www/jiohomeos /www/luci /usr/libexec/rpcd/openhome /usr/libexec/rpcd/jiohome /usr/libexec/rpcd/openwrt.services \
                   /usr/share/rpcd/acl.d/openhome.json /usr/share/rpcd/acl.d/jiohome.json \
                   /usr/local/sbin/openhome-apply.sh /usr/local/sbin/jiohome-apply.sh \
                   /usr/libexec/openhome-backend.lua /usr/libexec/openwrt-services-backend.lua \
                   /usr/libexec/openhome-oui-lookup.lua /usr/libexec/openhome-redact.lua /usr/libexec/openhome-board-profile.lua \
                   /usr/sbin/openhome-led-sync /etc/hotplug.d/iface/98-openhome-led /etc/hotplug.d/iface/97-openhome-mesh-failover \
                   /etc/init.d/rogue-dhcp-guard /etc/hotplug.d/iface/15-rogue-dhcp-guard /etc/hotplug.d/net/15-rogue-dhcp-guard \
                   /www/cgi-bin/openhome-mesh-announce 2>/dev/null || true
            [ -f /etc/openhome/backup/www/index.html ] && cp -f /etc/openhome/backup/www/index.html /www/index.html 2>/dev/null || true
            /etc/init.d/rpcd restart >/dev/null 2>&1 || true
            /etc/init.d/uhttpd restart >/dev/null 2>&1 || true
            say "Uninstall complete. Stock LuCI remains at /cgi-bin/luci/ and /etc/config/* was preserved."
            exit 0
            ;;
        -h|--help)       sed -n '2,25p' "$0"; exit 0 ;;
        *)               die "Unknown option: $1" ;;
    esac
    shift
done
DESTDIR=${DESTDIR%/}

# ---- hardware profile & tiered preflight gate -----------------------------
detect_mem_kb() {
    [ -r /proc/meminfo ] || { echo 0; return; }
    awk '/^MemTotal:/ {print $2; exit}' /proc/meminfo 2>/dev/null || echo 0
}
detect_overlay_kb() {
    if [ -d /overlay ]; then
        df -k /overlay 2>/dev/null | awk 'NR==2{print $4}'
    else
        df -k / 2>/dev/null | awk 'NR==2{print $4}'
    fi
}
detect_cpu_cores() {
    [ -r /proc/cpuinfo ] || { echo 1; return; }
    _c=$(grep -c '^processor[[:space:]]*:' /proc/cpuinfo 2>/dev/null || echo 1)
    [ "${_c:-0}" -ge 1 ] 2>/dev/null || _c=1
    echo "$_c"
}

HW_MEM_KB=$(detect_mem_kb)
HW_FREE_KB=$(detect_overlay_kb)
HW_CORES=$(detect_cpu_cores)
case "$HW_MEM_KB" in ''|*[!0-9]*) HW_MEM_KB=0 ;; esac
case "$HW_FREE_KB" in ''|*[!0-9]*) HW_FREE_KB=0 ;; esac

case "$CLI_PROFILE" in
    full|core-node|micro-node)
        HW_PROFILE="$CLI_PROFILE"
        ;;
    "")
        if [ -n "$DESTDIR" ] || [ "$DRY_RUN" -eq 1 ]; then
            HW_PROFILE="full"
        elif [ "$HW_MEM_KB" -ge 262144 ] && [ "$HW_FREE_KB" -ge 32768 ]; then
            HW_PROFILE="full"
        elif [ "$HW_MEM_KB" -ge 98304 ] && [ "$HW_FREE_KB" -ge 4096 ]; then
            HW_PROFILE="core-node"
        else
            HW_PROFILE="micro-node"
        fi
        ;;
    *)
        die "Invalid --profile '$CLI_PROFILE' (expected: full, core-node, or micro-node)"
        ;;
esac
say "Hardware profile: $HW_PROFILE (RAM=${HW_MEM_KB} KB, free /overlay=${HW_FREE_KB} KB, cores=${HW_CORES})"

# Preflight /overlay floor check BEFORE any package install or file write
if [ -z "$DESTDIR" ] && [ "$DRY_RUN" -eq 0 ] && [ -d /overlay ]; then
    case "$HW_PROFILE" in
        micro-node)
            if [ "$HW_FREE_KB" -lt 2048 ]; then
                die "Not enough free flash on /overlay for micro-node (${HW_FREE_KB} KB free; need >= 2048 KB). Free space and retry."
            fi
            ;;
        core-node)
            if [ "$NO_PKGS" -eq 0 ] && [ "$HW_FREE_KB" -lt 4096 ]; then
                die "Not enough free flash on /overlay for core-node optional packages (${HW_FREE_KB} KB free; need >= 4096 KB). Free space or rerun with --profile=micro-node --no-packages."
            fi
            ;;
        full)
            if [ "$HW_FREE_KB" -lt 1024 ]; then
                die "Not enough free flash on /overlay (${HW_FREE_KB} KB free; need >= 1024 KB). Free space and retry."
            fi
            ;;
    esac
fi

SEL_FEATURES="${CLI_FEATURES:-$JIO_FEATURES}"
if [ -z "$SEL_FEATURES" ]; then
    case "$HW_PROFILE" in
        full)
            # Preserve full-tier behavior completely unchanged (excluding tinyproxy from wireguard_vps)
            SEL_FEATURES=$(all_features_csv)
            ;;
        core-node)
            SEL_FEATURES="core_ui,client_monitor,smart_connect,wifi_schedule,dns_filtering,adguard_lan,restore_guard"
            ;;
        micro-node)
            SEL_FEATURES="core_ui,client_monitor,smart_connect,wifi_schedule"
            ;;
    esac
elif [ "$SEL_FEATURES" = "all" ]; then
    SEL_FEATURES=$(all_features_csv)
fi
# Always include required features (core_ui, client_monitor, smart_connect, wifi_schedule, ...)
SEL_FEATURES_NORM=",$SEL_FEATURES,"
for req_f in $(list_feature_defs | awk -F'|' '$3=="1" {print $1}'); do
    # On micro-node, do not force heavy required packages like sqm/traffic_monitor/restore_guard/auto_updater
    if [ "$HW_PROFILE" = "micro-node" ]; then
        case "$req_f" in
            qos_sqm|traffic_monitor|dns_filtering|restore_guard|auto_updater) continue ;;
        esac
    fi
    case "$SEL_FEATURES_NORM" in
        *",$req_f,"*) ;;
        *) SEL_FEATURES_NORM="${SEL_FEATURES_NORM}${req_f}," ;;
    esac
done
# Strip incompatible heavy features automatically on micro-node
if [ "$HW_PROFILE" = "micro-node" ]; then
    for drop_f in extra_optional protection_upnp_dlna network_tools network_tools_lite wireguard_vps qos_sqm traffic_monitor dns_filtering adguard_lan auto_updater; do
        SEL_FEATURES_NORM=$(printf '%s' "$SEL_FEATURES_NORM" | sed "s/,$drop_f,/,/g")
    done
fi

feature_enabled() {
    case "$SEL_FEATURES_NORM" in
        *",$1,"*) return 0 ;;
        *)        return 1 ;;
    esac
}

if [ "$(id -u)" != 0 ] && [ -z "$DESTDIR" ] && [ "$DRY_RUN" -eq 0 ]; then
    die "Run this as root on the router (or use --destdir for a staged test)."
fi
[ -d "$FILES" ] || die "Bundle folder 'files/' not found next to the installer."

target() { printf '%s%s' "$DESTDIR" "$1"; }

say "Enabled features: $(printf '%s' "$SEL_FEATURES_NORM" | sed 's/^,//; s/,$//')"

# ---- package manager ------------------------------------------------------
if command -v apk >/dev/null 2>&1; then
    PKG="apk"
elif command -v opkg >/dev/null 2>&1; then
    PKG="opkg"
else
    PKG=""
fi
say "Package manager: ${PKG:-none found}"

PKG_LOG="${TMPDIR:-/tmp}/openhome-pkg-install.log"

pkg_present() {
    p="$1"
    # On OpenWrt 25.12 (apk), /usr/bin/iwinfo is often owned by wifi-scripts,
    # and on some builds iw is provided by iw-full. Avoid false-missing errors.
    if [ "$p" = "iwinfo" ] && command -v iwinfo >/dev/null 2>&1; then
        return 0
    fi
    if [ "$p" = "iw" ] && command -v iw >/dev/null 2>&1; then
        return 0
    fi
    case "$PKG" in
        apk)  apk info -e "$p" >/dev/null 2>&1 ;;
        opkg) opkg status "$p" 2>/dev/null | grep -q "Status:.*installed" ;;
        *)    return 1 ;;
    esac
}

pkg_install_one() {
    p="$1"
    out=""
    rc=1
    case "$PKG" in
        apk)  out=$(apk add "$p" 2>&1); rc=$? ;;
        opkg) out=$(opkg install "$p" 2>&1); rc=$? ;;
        *)    return 1 ;;
    esac
    printf '=== %s add %s (rc=%s) ===\n%s\n' "$PKG" "$p" "$rc" "$out" >> "$PKG_LOG" 2>/dev/null || true
    if [ "$rc" -ne 0 ]; then
        printf '%s\n' "$out" | tail -n 5 >&2
        return 1
    fi
    pkg_present "$p" || return 1
    return 0
}

pkg_install() {
    p="$1"
    if pkg_present "$p"; then
        say "   already installed: $p"
        return 0
    fi
    if pkg_install_one "$p"; then
        return 0
    fi
    # Cross-target / OpenWrt release fallbacks (e.g., JIDU 6401 / 6411 / older feeds)
    case "$p" in
        iw)
            warn "Retrying iw via iw-full fallback"
            pkg_install_one iw-full && return 0
            ;;
        miniupnpd-nftables)
            warn "Retrying miniupnpd-nftables via miniupnpd fallback"
            pkg_install_one miniupnpd && return 0
            ;;
    esac
    return 1
}

pkg_update() {
    out=""
    rc=1
    case "$PKG" in
        apk)  out=$(apk update 2>&1); rc=$? ;;
        opkg) out=$(opkg update 2>&1); rc=$? ;;
        *)    return 1 ;;
    esac
    printf '=== %s update (rc=%s) ===\n%s\n' "$PKG" "$rc" "$out" >> "$PKG_LOG" 2>/dev/null || true
    if [ "$rc" -ne 0 ]; then
        printf '%s\n' "$out" | tail -n 5 >&2
        return 1
    fi
    return 0
}

route_check() {
    if command -v ip >/dev/null 2>&1; then
        ip route show default 2>/dev/null | grep -q '^default' && return 0
    elif [ -r /proc/net/route ]; then
        grep -q '^[^[:space:]]*[[:space:]]00000000[[:space:]]' /proc/net/route && return 0
    fi
    return 1
}

pkg_update_retry() {
    i=1
    while [ "$i" -le 3 ]; do
        pkg_update && return 0
        if [ "$i" -lt 3 ]; then
            warn "Package list update failed (try $i/3). Retrying in 5 seconds."
            sleep 5
        fi
        i=$((i + 1))
    done
    return 1
}

# Build package lists dynamically from the selected features and hardware profile.
REQUIRED="rpcd rpcd-mod-file rpcd-mod-luci rpcd-mod-ucode rpcd-mod-iwinfo rpcd-mod-rpcsys ucode ucode-mod-fs lua libuci-lua libubus-lua luci-lib-jsonc curl jsonfilter luci-base uhttpd uhttpd-mod-ubus ca-bundle iwinfo iw wifi-scripts"
SERVICE_PKGS="rpcd-mod-rrdns luci-light"
# Disable/skip irqbalance on 1-core CPUs
if [ "$HW_CORES" -gt 1 ]; then
    SERVICE_PKGS="irqbalance $SERVICE_PKGS"
else
    say "Single-core CPU detected (${HW_CORES} core): skipping irqbalance."
fi
OPTIONAL_PKGS=""

feature_enabled smart_connect && REQUIRED="$REQUIRED usteer" && SERVICE_PKGS="$SERVICE_PKGS luci-app-usteer"
feature_enabled client_monitor && SERVICE_PKGS="$SERVICE_PKGS conntrack"
if feature_enabled dns_filtering; then
    SERVICE_PKGS="$SERVICE_PKGS https-dns-proxy"
    # Heavy adblock-fast lists only on full profile
    [ "$HW_PROFILE" = "full" ] && SERVICE_PKGS="$SERVICE_PKGS adblock-fast luci-app-adblock-fast"
fi
feature_enabled qos_sqm && [ "$HW_PROFILE" != "micro-node" ] && SERVICE_PKGS="$SERVICE_PKGS sqm-scripts kmod-sched-cake"
feature_enabled traffic_monitor && [ "$HW_PROFILE" != "micro-node" ] && SERVICE_PKGS="$SERVICE_PKGS nlbwmon luci-app-nlbwmon"
feature_enabled wireguard_vps && [ "$HW_PROFILE" != "micro-node" ] && SERVICE_PKGS="$SERVICE_PKGS wireguard-tools kmod-wireguard"
feature_enabled network_tools_lite && [ "$HW_PROFILE" != "micro-node" ] && SERVICE_PKGS="$SERVICE_PKGS etherwake ddns-scripts"
feature_enabled network_tools && [ "$HW_PROFILE" = "full" ] && SERVICE_PKGS="$SERVICE_PKGS mwan3 watchcat ttyd"
feature_enabled protection_upnp_dlna && [ "$HW_PROFILE" = "full" ] && SERVICE_PKGS="$SERVICE_PKGS banip miniupnpd-nftables minidlna"
feature_enabled restore_guard && [ "$HW_PROFILE" != "micro-node" ] && SERVICE_PKGS="$SERVICE_PKGS zram-swap"
feature_enabled extra_optional && [ "$HW_PROFILE" = "full" ] && OPTIONAL_PKGS="$OPTIONAL_PKGS openvpn-openssl ksmbd-server"

PKG_FAILED=0
if [ -n "$DESTDIR" ] || [ "$DRY_RUN" -eq 1 ]; then
    say "Staged/dry run: skipping package installation."
elif [ "$NO_PKGS" -eq 1 ]; then
    say "Packages skipped (--no-packages)."
elif [ -n "$PKG" ]; then
    say "Package log: $PKG_LOG"
    route_check || warn "No default route before package install. WAN may be down."
    say "Refreshing package lists"
    MISSING_REQUIRED=""; MISSING_SERVICE=""; MISSING_OPTIONAL=""
    if pkg_update_retry; then
        say "Installing required packages"
        for p in $REQUIRED; do
            pkg_install "$p" || { warn "Could not install required package: $p"; MISSING_REQUIRED="$MISSING_REQUIRED $p"; }
        done
        if [ -n "$SERVICE_PKGS" ]; then
            say "Installing service and feature packages"
            for p in $SERVICE_PKGS; do
                pkg_install "$p" || { warn "Service package not installed: $p"; MISSING_SERVICE="$MISSING_SERVICE $p"; }
            done
        fi
        if [ -n "$OPTIONAL_PKGS" ]; then
            say "Installing optional feature packages"
            for p in $OPTIONAL_PKGS; do
                pkg_install "$p" || { warn "Optional package not installed: $p"; MISSING_OPTIONAL="$MISSING_OPTIONAL $p"; }
            done
        fi
    else
        PKG_FAILED=1
        MISSING_REQUIRED="$REQUIRED"
        MISSING_SERVICE="$SERVICE_PKGS"
        warn "Package list update failed after 3 tries (see $PKG_LOG)."
        route_check || warn "No default route. Connect WAN, then rerun this script."
        warn "Skipped package installation because the package index is not available."
    fi
    [ -z "$MISSING_REQUIRED" ] || { warn "Required packages still missing:$MISSING_REQUIRED"; PKG_FAILED=1; }
    [ -z "$MISSING_SERVICE" ]  || warn "Service packages still missing:$MISSING_SERVICE"
    [ -z "$MISSING_OPTIONAL" ] || warn "Optional packages still missing:$MISSING_OPTIONAL"
else
    PKG_FAILED=1
    warn "No apk/opkg found. Skipping package installation."
fi

# ---- placeholder substitution --------------------------------------------
build_sed() {
    S=""
    [ -n "$JIO_WG_IP" ]     && S="$S s#<YOUR_WG_IP>#$JIO_WG_IP#g;"
    [ -n "$JIO_WG_SUBNET" ] && S="$S s#<YOUR_WG_SUBNET>#$JIO_WG_SUBNET#g;"
    [ -n "$JIO_ONT_IP" ]    && S="$S s#<YOUR_ONT_IP>#$JIO_ONT_IP#g;"
    [ -n "$JIO_ISP_IP" ]    && S="$S s#<YOUR_ISP_IP>#$JIO_ISP_IP#g;"
    [ -n "$JIO_DEVICE_IP" ] && S="$S s#<YOUR_DEVICE_IP>#$JIO_DEVICE_IP#g;"
    [ -n "$JIO_MAC" ]       && S="$S s#<YOUR_MAC>#$JIO_MAC#g;"
    printf '%s' "$S"
}
SED_RULES=$(build_sed)

src_has_placeholder_after_sed() {
    src="$1"
    if [ -n "$SED_RULES" ]; then
        sed "$SED_RULES" "$src" 2>/dev/null | grep -q '<YOUR_'
    else
        grep -q '<YOUR_' "$src" 2>/dev/null
    fi
}

# Store backups in /etc/openhome/backup/<relpath> instead of inline *.pre-openhome.bak
# inside /etc/init.d, /etc/hotplug.d, or /usr/libexec/rpcd where OpenWrt scans all files.
BACKUP_ROOT=$(target /etc/openhome/backup)

backup_if_diff() {
    dst="$1"
    rel="${dst#"$DESTDIR"}"
    bak="$BACKUP_ROOT$rel"
    if [ "$DRY_RUN" -eq 1 ]; then
        printf '   [dry-run] backup %s -> %s (if new)\n' "$dst" "$bak"
        return 0
    fi
    if [ -f "$dst" ] && [ ! -f "$bak" ]; then
        mkdir -p "$(dirname "$bak")"
        cp -f "$dst" "$bak"
    fi
}

is_exec_file() {
    dst="$1"; src="$2"
    [ -x "$src" ] && return 0
    case "$dst" in
        */etc/init.d/*|*/etc/hotplug.d/*/*|*/usr/libexec/rpcd/*|*/usr/sbin/*|*/usr/bin/*|*/usr/local/sbin/*|*/www/cgi-bin/*|*/etc/luci-backups/rpcd/*|*.sh)
            return 0 ;;
    esac
    case "${dst##*/}" in
        rogue-dhcp-guard|15-rogue-dhcp-guard-*|97-openhome-mesh-failover|openhome-mesh-announce|restore_luci_mods|wifi-channel-optimizer|openhome-check|openhome-netcheck|openhome-led-sync|98-openhome-led|openhome-qos|openhome-qos-apply|openhome-sysopt|openhome-sysoptd|openhome-version-check|wg-dns-init|wg-watchdog|wg-watchdog.sh|40-openhome-qos|99-wg-dns-failover|10-clientmonitor-quarantine|20-clientmonitor-vendor)
            return 0 ;;
    esac
    case "$(sed -n '1p' "$src" 2>/dev/null)" in
        '#!'*) return 0 ;;
    esac
    return 1
}

deploy_file() {
    src="$1"; dst="$2"
    [ -f "$src" ] || { warn "Missing source: $src"; return 1; }
    backup_if_diff "$dst"
    if [ "$DRY_RUN" -eq 1 ]; then
        printf '   [dry-run] install %s -> %s\n' "$src" "$dst"
        return 0
    fi
    mkdir -p "$(dirname "$dst")"
    case "$src" in
        *.png|*.jpg|*.jpeg|*.gif)
            cp -f "$src" "$dst"
            ;;
        *)
            if [ -n "$SED_RULES" ]; then
                sed "$SED_RULES" "$src" > "$dst.tmp" && mv -f "$dst.tmp" "$dst"
            else
                cp -f "$src" "$dst"
            fi
            ;;
    esac
    if is_exec_file "$dst" "$src"; then
        chmod 755 "$dst" 2>/dev/null || true
    else
        chmod 644 "$dst" 2>/dev/null || true
    fi
}

deploy_tree_dir() {
    src_dir="$1"; dst_dir="$2"
    [ -d "$src_dir" ] || return 0
    find "$src_dir" -type f | while read -r src; do
        rel=${src#"$src_dir"/}
        deploy_file "$src" "$dst_dir/$rel"
    done
}

# Deploy a file from luci-backups/ to both its live target and /etc/luci-backups/
deploy_lbu_pair() {
    lbu_rel="$1"; live_abs="$2"
    src="$LBU/$lbu_rel"
    [ -f "$src" ] || { warn "Missing luci-backup source: $src"; return 0; }
    deploy_file "$src" "$(target "$live_abs")"
    deploy_file "$src" "$(target "/etc/luci-backups/$lbu_rel")"
}

# Mirror an already-deployed file under files/ into /etc/luci-backups/
sync_lbu_only() {
    lbu_rel="$1"
    src="$LBU/$lbu_rel"
    [ -f "$src" ] || return 0
    deploy_file "$src" "$(target "/etc/luci-backups/$lbu_rel")"
}

# ---- flash space guard (keep >= 1 MB free on /overlay) --------------------
if [ -z "$DESTDIR" ] && [ "$DRY_RUN" -eq 0 ] && [ -d /overlay ]; then
    _free_kb=$(df -k /overlay 2>/dev/null | awk 'NR==2{print $4}')
    case "$_free_kb" in
        ''|*[!0-9]*) ;;
        *)
            if [ "$_free_kb" -lt 1024 ]; then
                die "Not enough free flash on /overlay (${_free_kb} KB free; need >= 1024 KB). Free space and retry."
            fi
            ;;
    esac
fi

# ---- migrate legacy jiohome_* files/configs to openhome_* (zero data loss) ---
migrate_jiohome_to_openhome() {
    _etc_old=$(target /etc/jiohome)
    _etc_new=$(target /etc/openhome)
    if [ -d "$_etc_old" ] && [ ! -L "$_etc_old" ]; then
        if [ "$DRY_RUN" -eq 1 ]; then
            printf '   [dry-run] migrate %s -> %s (and leave compat symlink)\n' "$_etc_old" "$_etc_new"
        else
            mkdir -p "$_etc_new"
            # Copy only missing files so existing openhome data is never overwritten
            (cd "$_etc_old" && find . -mindepth 1) | while IFS= read -r _rel; do
                _s="$_etc_old/${_rel#./}"
                _d="$_etc_new/${_rel#./}"
                if [ -d "$_s" ]; then
                    mkdir -p "$_d"
                elif [ -f "$_s" ] && [ ! -e "$_d" ]; then
                    mkdir -p "$(dirname "$_d")"
                    cp -a "$_s" "$_d" 2>/dev/null || cp -f "$_s" "$_d" 2>/dev/null || true
                fi
            done
            rm -rf "$_etc_old"
            ln -sfn openhome "$_etc_old" 2>/dev/null || true
            say "Migrated /etc/jiohome -> /etc/openhome (compat symlink kept)"
        fi
    fi

    for _cname in openhome openhome_dns openhome_qos openhome_mesh; do
        _oldn="jiohome${_cname#openhome}"
        _c_old=$(target "/etc/config/$_oldn")
        _c_new=$(target "/etc/config/$_cname")
        if [ -f "$_c_old" ] && [ ! -f "$_c_new" ]; then
            if [ "$DRY_RUN" -eq 1 ]; then
                printf '   [dry-run] migrate %s -> %s\n' "$_c_old" "$_c_new"
            else
                mkdir -p "$(dirname "$_c_new")"
                sed -e "s/^config ${_oldn}\$/config ${_cname}/" -e "s/^config ${_oldn}\\([[:space:]]\\)/config ${_cname}\\1/" "$_c_old" > "$_c_new"
                if [ "$_cname" = "openhome_mesh" ]; then
                    chmod 600 "$_c_new" 2>/dev/null || true
                else
                    chmod 644 "$_c_new" 2>/dev/null || true
                fi
                say "Migrated UCI config /etc/config/$_oldn -> /etc/config/$_cname"
            fi
        fi
    done

    for _pair in \
        "jiohome_update.conf:openhome_update.conf" \
        "jiohome_version:openhome_version" \
        "jiohome_adguard.json:openhome_adguard.json"
    do
        _fo=$(target "/etc/${_pair%%:*}")
        _fn=$(target "/etc/${_pair#*:}")
        if [ -f "$_fo" ] && [ ! -f "$_fn" ]; then
            if [ "$DRY_RUN" -eq 1 ]; then
                printf '   [dry-run] migrate %s -> %s\n' "$_fo" "$_fn"
            else
                mkdir -p "$(dirname "$_fn")"
                cp -a "$_fo" "$_fn" 2>/dev/null || cp -f "$_fo" "$_fn" 2>/dev/null || true
                if [ "${_pair#*:}" = "openhome_update.conf" ]; then
                    sed 's|^repo=smazumdar261-IN/jiohome-os$|repo=smazumdar261-IN/openhome-os|' "$_fn" > "${_fn}.tmp" && mv -f "${_fn}.tmp" "$_fn"
                fi
                say "Migrated /etc/${_pair%%:*} -> /etc/${_pair#*:}"
            fi
        fi
    done

    _cron=$(target /etc/crontabs/root)
    if [ -f "$_cron" ] && grep -q 'jiohome-' "$_cron" 2>/dev/null; then
        if [ "$DRY_RUN" -eq 1 ]; then
            printf '   [dry-run] rewrite jiohome-* entries in %s\n' "$_cron"
        else
            sed 's/jiohome-daily-update/openhome-daily-update/g; s/jiohome-auto-reboot/openhome-auto-reboot/g; s/jiohome-check/openhome-check/g; s/jiohome-qos-apply/openhome-qos-apply/g' "$_cron" > "${_cron}.tmp" && mv -f "${_cron}.tmp" "$_cron"
            say "Updated crontab entries from jiohome-* to openhome-*"
        fi
    fi

    # On live routers, migrate usteer section name & stop obsolete jiohome-* init services
    if [ -z "$DESTDIR" ] && [ "$DRY_RUN" -ne 1 ]; then
        if command -v uci >/dev/null 2>&1 && uci -q get usteer.jiohome >/dev/null 2>&1 && ! uci -q get usteer.openhome >/dev/null 2>&1; then
            uci rename usteer.jiohome=openhome >/dev/null 2>&1 && uci commit usteer >/dev/null 2>&1 || true
        fi
        for _osvc in jiohome-monitor jiohome-perf jiohome-qos jiohome-sysopt; do
            if [ -x "/etc/init.d/$_osvc" ]; then
                /etc/init.d/"$_osvc" stop >/dev/null 2>&1 || true
                /etc/init.d/"$_osvc" disable >/dev/null 2>&1 || true
                rm -f "/etc/init.d/$_osvc" 2>/dev/null || true
            fi
        done
    fi
}
migrate_jiohome_to_openhome

# Persist selected hardware profile for backends, updater, and UI
if [ "$DRY_RUN" -eq 1 ]; then
    printf '   [dry-run] write profile=%s to %s\n' "$HW_PROFILE" "$(target /etc/openhome/profile)"
else
    mkdir -p "$(target /etc/openhome)"
    printf '%s\n' "$HW_PROFILE" > "$(target /etc/openhome/profile)"
    chmod 644 "$(target /etc/openhome/profile)" 2>/dev/null || true
fi

# ---- deploy frontend, backend, scripts and hotplug hooks by feature -------
say "Deploying Core OpenHome OS Web UI & backends (profile=$HW_PROFILE)"
if [ "$DRY_RUN" -ne 1 ] && [ -L "$(target /www/openhomeos)" ]; then
    rm -f "$(target /www/openhomeos)"
fi
deploy_tree_dir "$FILES/www/claudejioidu" "$(target /www/openhomeos)"
if [ "$HW_PROFILE" = "micro-node" ]; then
    say "micro-node: skipping duplicate /etc/luci-backups/claudejioidu/ copy and large mode PNG assets"
    if [ "$DRY_RUN" -ne 1 ]; then
        rm -rf "$(target /etc/luci-backups/claudejioidu)" \
               "$(target /www/openhomeos/assets/openhome-light-mode.png)" \
               "$(target /www/openhomeos/assets/openhome-dark-mode.png)" 2>/dev/null || true
    fi
else
    deploy_tree_dir "$LBU/claudejioidu" "$(target /etc/luci-backups/claudejioidu)"
fi
deploy_file "$FILES/www/index.html" "$(target /www/index.html)"
[ "$HW_PROFILE" != "micro-node" ] && sync_lbu_only root-index.html
deploy_file "$FILES/www/luci/index.html" "$(target /www/luci/index.html)"
if [ "$DRY_RUN" -eq 1 ]; then
    printf '   [dry-run] install %s; symlink %s -> openhomeos; /claudejioidu disabled unless enabled\n' "$(target /www/openhomeos)" "$(target /www/jiohomeos)"
else
    mkdir -p "$(target /www)"
    _jlnk="$(target /www/jiohomeos)"
    if [ -d "$_jlnk" ] && [ ! -L "$_jlnk" ]; then
        rm -rf "$_jlnk"
    fi
    ln -sfn openhomeos "$_jlnk" || warn "Could not create $_jlnk symlink"
    _clnk="$(target /www/claudejioidu)"
    _en_cl="${OPENHOME_ENABLE_CLAUDEJIOIDU:-$(uci -q get openhome.web.enable_claudejioidu 2>/dev/null || echo 0)}"
    if [ "$_en_cl" = "1" ]; then
        [ -d "$_clnk" ] && [ ! -L "$_clnk" ] && rm -rf "$_clnk"
        ln -sfn openhomeos "$_clnk" || warn "Could not create $_clnk symlink"
    elif [ -L "$_clnk" ]; then
        rm -f "$_clnk" 2>/dev/null || true
    fi
    # Remove retired legacy logo PNGs/JPEGs & renamed pre-OpenHome filenames cleanly
    rm -f "$(target /www/openhomeos/assets/jio-home-light-mode.png)" \
          "$(target /www/openhomeos/assets/jio-home-dark-mode.png)" \
          "$(target /www/openhomeos/assets/openhome-light-mode.jpg)" \
          "$(target /www/openhomeos/assets/openhome-dark-mode.jpg)" \
          "$(target /etc/luci-backups/claudejioidu/assets/jio-home-light-mode.png)" \
          "$(target /etc/luci-backups/claudejioidu/assets/jio-home-dark-mode.png)" \
          "$(target /etc/luci-backups/claudejioidu/assets/openhome-light-mode.jpg)" \
          "$(target /etc/luci-backups/claudejioidu/assets/openhome-dark-mode.jpg)" \
          "$(target /usr/libexec/jiohome-backend.lua)" \
          "$(target /etc/luci-backups/jiohome-backend.lua)" \
          "$(target /usr/sbin/jiohome-version-check)" \
          "$(target /etc/luci-backups/jiohome-version-check)" \
          "$(target /usr/local/sbin/jiohome-daily-update.sh)" \
          "$(target /usr/local/sbin/jiohome-update-check.sh)" 2>/dev/null || true
fi

for f in \
    /usr/libexec/openhome-backend.lua \
    /usr/libexec/openhome-oui-lookup.lua \
    /usr/libexec/openhome-redact.lua \
    /usr/libexec/openhome-board-profile.lua \
    /usr/libexec/rpcd/openhome \
    /usr/share/rpcd/acl.d/openhome.json \
    /www/cgi-bin/openhome-mesh-announce \
    /etc/init.d/rogue-dhcp-guard \
    /etc/hotplug.d/iface/15-rogue-dhcp-guard \
    /etc/hotplug.d/net/15-rogue-dhcp-guard \
    /usr/libexec/openhome-monitor.sh \
    /etc/init.d/openhome-monitor \
    /etc/init.d/openhome-perf \
    /etc/init.d/openhome-sysopt \
    /etc/sysctl.d/99-performance-buffers.conf \
    /usr/sbin/openhome-check \
    /usr/sbin/openhome-netcheck \
    /usr/sbin/openhome-led-sync \
    /etc/hotplug.d/iface/98-openhome-led \
    /etc/hotplug.d/iface/97-openhome-mesh-failover \
    /usr/sbin/openhome-version-check \
    /usr/sbin/openhome-sysoptd
do
    deploy_file "$FILES$f" "$(target "$f")"
done
for l in \
    openhome-backend.lua rpcd/openhome acl/openhome.json \
    openhome-mesh-announce \
    rogue-dhcp-guard 15-rogue-dhcp-guard-iface 15-rogue-dhcp-guard-net \
    openhome-check openhome-netcheck openhome-led-sync 98-openhome-led 97-openhome-mesh-failover openhome-version-check \
    openhome-sysopt openhome-sysoptd openhome-monitor.sh
do
    sync_lbu_only "$l"
done
# Transition compat shims so already-open tabs / older clients calling `ubus call jiohome` keep working
if [ "$DRY_RUN" -eq 1 ]; then
    printf '   [dry-run] create rpcd/jiohome -> openhome symlink and compat acl.d/jiohome.json\n'
else
    mkdir -p "$(target /usr/libexec/rpcd)" "$(target /usr/share/rpcd/acl.d)"
    ln -sfn openhome "$(target /usr/libexec/rpcd/jiohome)" || warn "Could not create rpcd/jiohome compat symlink"
    sed -e 's/"openhome": {/"jiohome": {/' -e 's/"openhome": \[/"jiohome": \[/g' \
        "$FILES/usr/share/rpcd/acl.d/openhome.json" > "$(target /usr/share/rpcd/acl.d/jiohome.json)"
    chmod 644 "$(target /usr/share/rpcd/acl.d/jiohome.json)" 2>/dev/null || true
    # Clean retired pre-rename scripts (now replaced by openhome-* above)
    for _obsolete in \
        /usr/libexec/jiohome-monitor.sh \
        /usr/sbin/jiohome-check /usr/sbin/jiohome-netcheck /usr/sbin/jiohome-sysoptd /usr/sbin/jiohome-qos-apply \
        /etc/hotplug.d/dhcp/99-jiohome-qos /etc/hotplug.d/iface/40-jiohome-qos /etc/hotplug.d/iface/99-jiohome-qos
    do
        rm -f "$(target "$_obsolete")" 2>/dev/null || true
    done
fi

# Core LuCI status + easy-network + openwrt.services backends (used by UI pages)
deploy_lbu_pair easy-network-backend.lua /usr/libexec/easy-network-backend.lua
deploy_lbu_pair rpcd/luci.easy_network /usr/libexec/rpcd/luci.easy_network
deploy_lbu_pair acl/luci-app-easy-network.json /usr/share/rpcd/acl.d/luci-app-easy-network.json
deploy_lbu_pair menu/luci-app-easy-network.json /usr/share/luci/menu.d/luci-app-easy-network.json
deploy_lbu_pair view/network/easy-setup.js /www/luci-static/resources/view/network/easy-setup.js

deploy_lbu_pair openwrt-services-backend.lua /usr/libexec/openwrt-services-backend.lua
deploy_lbu_pair rpcd/openwrt.services /usr/libexec/rpcd/openwrt.services
deploy_lbu_pair acl/openwrt-services.json /usr/share/rpcd/acl.d/openwrt-services.json

# Leave stock OpenWrt LuCI Status Overview untouched so /luci opens pure stock LuCI for safe-mode diagnosis.

if feature_enabled client_monitor; then
    say "Deploying Client Monitor & Quarantine"
    deploy_lbu_pair clientmonitor-backend.lua /usr/libexec/clientmonitor-backend.lua
    deploy_lbu_pair rpcd/luci.clientmonitor /usr/libexec/rpcd/luci.clientmonitor
    deploy_lbu_pair acl/clientmonitor.json /usr/share/rpcd/acl.d/clientmonitor.json
    deploy_lbu_pair menu/luci-app-clientmonitor.json /usr/share/luci/menu.d/luci-app-clientmonitor.json
    deploy_lbu_pair clientmonitor.js /www/luci-static/resources/view/clientmonitor.js
    deploy_lbu_pair 20-clientmonitor-block.nft /etc/nftables.d/20-clientmonitor-block.nft
    deploy_lbu_pair 20-clientmonitor-vendor /etc/hotplug.d/dhcp/20-clientmonitor-vendor
    deploy_lbu_pair 10-clientmonitor-quarantine /etc/hotplug.d/dhcp/10-clientmonitor-quarantine
fi

# Wi-Fi Channel Optimizer runs every 6h regardless of whether Smart Connect (usteer) is enabled.
say "Deploying 6-hour Wi-Fi Channel Optimizer"
deploy_file "$FILES/usr/sbin/wifi-channel-optimizer" "$(target /usr/sbin/wifi-channel-optimizer)"
sync_lbu_only wifi-channel-optimizer
if [ "$DRY_RUN" -eq 0 ]; then
    mkdir -p "$(target /usr/sbin)"
    ln -sf wifi-channel-optimizer "$(target /usr/sbin/wifi-scan-adjust)" 2>/dev/null || true
fi

if feature_enabled smart_connect; then
    say "Deploying Wi-Fi Smart Connect (usteer) LuCI view"
    deploy_lbu_pair view/usteer/usteer.js /www/luci-static/resources/view/usteer/usteer.js
fi

if feature_enabled wifi_schedule; then
    say "Deploying Wi-Fi Schedule"
    deploy_file "$FILES/usr/bin/wifi_schedule.sh" "$(target /usr/bin/wifi_schedule.sh)"
    deploy_file "$FILES/etc/init.d/wifi_schedule" "$(target /etc/init.d/wifi_schedule)"
fi

if feature_enabled adguard_lan; then
    say "Deploying AdGuard LAN Filter & Overview"
    deploy_lbu_pair adguard-lan-backend.lua /usr/libexec/adguard-lan-backend.lua
    deploy_lbu_pair rpcd/luci.adguard_lan /usr/libexec/rpcd/luci.adguard_lan
    deploy_lbu_pair acl/luci-app-adguard-lan.json /usr/share/rpcd/acl.d/luci-app-adguard-lan.json
    deploy_lbu_pair menu/luci-app-adguard-lan.json /usr/share/luci/menu.d/luci-app-adguard-lan.json
    deploy_lbu_pair view/services/adguard-lan.js /www/luci-static/resources/view/services/adguard-lan.js
    deploy_lbu_pair rpcd/adguard-overview /usr/libexec/rpcd/adguard-overview
    deploy_lbu_pair acl/adguard-overview.json /usr/share/rpcd/acl.d/adguard-overview.json
    if src_has_placeholder_after_sed "$LBU/25-adguard-lan.nft"; then
        warn "Skipped 25-adguard-lan.nft: placeholder values remain until deploy.conf is configured."
    else
        deploy_lbu_pair 25-adguard-lan.nft /etc/nftables.d/25-adguard-lan.nft
    fi
fi

if feature_enabled qos_sqm; then
    say "Deploying Per-Device QoS"
    for f in \
        /etc/init.d/openhome-qos \
        /usr/sbin/openhome-qos-apply \
        /etc/hotplug.d/iface/40-openhome-qos \
        /etc/hotplug.d/iface/99-openhome-qos \
        /etc/hotplug.d/dhcp/99-openhome-qos
    do
        deploy_file "$FILES$f" "$(target "$f")"
    done
    sync_lbu_only openhome-qos
    sync_lbu_only openhome-qos-apply
    sync_lbu_only 40-openhome-qos
fi

if feature_enabled core_ui || feature_enabled wireguard_vps || feature_enabled dns_filtering || feature_enabled adguard_lan; then
    say "Deploying Loop-Free DNS Failover Watchdog"
    for f in /etc/init.d/wg-dns-init /etc/init.d/wg-watchdog /usr/sbin/wg-watchdog.sh /etc/hotplug.d/iface/99-wg-dns-failover; do
        deploy_file "$FILES$f" "$(target "$f")"
    done
    for l in wg-dns-init wg-watchdog wg-watchdog.sh 99-wg-dns-failover; do
        sync_lbu_only "$l"
    done
fi

if feature_enabled wireguard_vps; then
    say "Deploying WireGuard & VPN Failover Hotplugs"
    for f in \
        /etc/hotplug.d/iface/99-wg-vps-wan
    do
        deploy_file "$FILES$f" "$(target "$f")"
    done
    if src_has_placeholder_after_sed "$LBU/30-vpn-masq.nft"; then
        warn "Skipped 30-vpn-masq.nft: placeholder values remain until deploy.conf is configured."
    else
        deploy_lbu_pair 30-vpn-masq.nft /etc/nftables.d/30-vpn-masq.nft
    fi
fi

if feature_enabled restore_guard && [ "$HW_PROFILE" != "micro-node" ]; then
    say "Deploying restore_luci_mods persistence service"
    deploy_file "$FILES/etc/init.d/restore_luci_mods" "$(target /etc/init.d/restore_luci_mods)"
    sync_lbu_only restore_luci_mods
fi

if feature_enabled auto_updater; then
    say "Deploying OpenHome OS updater & rollback helpers"
    deploy_tree_dir "$FILES/usr/local/sbin" "$(target /usr/local/sbin)"
    # Compat wrapper so an older running updater calling jiohome-apply.sh completes cleanly
    if [ "$DRY_RUN" -ne 1 ]; then
        _japp=$(target /usr/local/sbin/jiohome-apply.sh)
        mkdir -p "$(dirname "$_japp")"
        printf '#!/bin/sh\nexec /usr/local/sbin/openhome-apply.sh "$@"\n' > "$_japp"
        chmod 755 "$_japp" 2>/dev/null || true
    fi
    UPD_CONF=$(target /etc/openhome_update.conf)
    VER_SHARE=$(target /usr/local/share/openhome/version)
    VER_SHA=$(target /etc/openhome_version)
    if [ "$DRY_RUN" -eq 1 ]; then
        [ -f "$UPD_CONF" ] || printf '   [dry-run] create %s (auto_update=1)\n' "$UPD_CONF"
        printf '   [dry-run] write build version to %s\n' "$VER_SHARE"
    else
        if [ ! -f "$UPD_CONF" ]; then
            mkdir -p "$(dirname "$UPD_CONF")"
            printf 'auto_update=1\nrepo=smazumdar261-IN/openhome-os\nbranch=main\n' > "$UPD_CONF"
            chmod 644 "$UPD_CONF" 2>/dev/null || true
        elif grep -q '^repo=smazumdar261-IN/jiohome-os$' "$UPD_CONF" 2>/dev/null; then
            sed 's|^repo=smazumdar261-IN/jiohome-os$|repo=smazumdar261-IN/openhome-os|' "$UPD_CONF" > "${UPD_CONF}.tmp" && mv -f "${UPD_CONF}.tmp" "$UPD_CONF"
        fi
        mkdir -p "$(dirname "$VER_SHARE")"
        if [ -f "$SCRIPT_DIR/VERSION" ]; then
            cp "$SCRIPT_DIR/VERSION" "$VER_SHARE"
        else
            date +%Y.%m.%d > "$VER_SHARE"
        fi
        chmod 644 "$VER_SHARE" 2>/dev/null || true
        _tgt_sha="${OPENHOME_TARGET_SHA:-${JIOHOME_TARGET_SHA:-}}"
        if [ -n "$_tgt_sha" ]; then
            printf '%s\n' "$_tgt_sha" > "$VER_SHA"
        elif [ ! -s "$VER_SHA" ]; then
            printf 'local\n' > "$VER_SHA"
        fi
        chmod 644 "$VER_SHA" 2>/dev/null || true
    fi
fi

# ---- config: only create when missing (never overwrite a live config) -----
say "Installing config templates (only if absent)"
install_cfg_if_absent() {
    name="$1"
    src="$FILES/etc/config/$name"
    dst=$(target "/etc/config/$name")
    [ -f "$src" ] || return 0
    if [ ! -f "$dst" ]; then
        deploy_file "$src" "$dst"
    else
        warn "Kept existing $dst"
    fi
}
install_cfg_if_absent openhome
MESH_DST=$(target /etc/config/openhome_mesh)
if [ ! -f "$MESH_DST" ]; then
    if [ "$DRY_RUN" -eq 1 ]; then
        printf '   [dry-run] create clean empty %s\n' "$MESH_DST"
    else
        mkdir -p "$(dirname "$MESH_DST")"
        printf '# Mesh state & backups (managed by OpenHome OS)\n' > "$MESH_DST"
        chmod 644 "$MESH_DST" 2>/dev/null || true
    fi
else
    warn "Kept existing $MESH_DST"
fi
feature_enabled dns_filtering && install_cfg_if_absent openhome_dns
feature_enabled wifi_schedule && install_cfg_if_absent wifi_schedule
if feature_enabled qos_sqm; then
    QOS_DST=$(target /etc/config/openhome_qos)
    if [ ! -f "$QOS_DST" ]; then
        if [ -n "$JIO_MAC" ]; then
            deploy_file "$FILES/etc/config/openhome_qos" "$QOS_DST"
        elif [ "$DRY_RUN" -eq 1 ]; then
            printf '   [dry-run] create clean empty %s (no placeholder MAC)\n' "$QOS_DST"
        else
            mkdir -p "$(dirname "$QOS_DST")"
            printf '# Per-device QoS rules (managed by OpenHome OS)\n' > "$QOS_DST"
            chmod 644 "$QOS_DST" 2>/dev/null || true
        fi
    else
        warn "Kept existing $QOS_DST"
    fi
fi

# ---- credentials: create from template only when missing -----------------
if feature_enabled adguard_lan || feature_enabled dns_filtering; then
    say "Preparing credential templates"
    CRED_ADG=$(target /etc/adguard-overview.cred)
    CRED_NXT=$(target /etc/nextdns-overview.cred)
    if feature_enabled adguard_lan && [ ! -f "$CRED_ADG" ]; then
        if [ "$DRY_RUN" -eq 1 ]; then
            printf '   [dry-run] create %s from template (mode 600)\n' "$CRED_ADG"
        else
            mkdir -p "$(dirname "$CRED_ADG")"
            grep -v '^#' "$TPL/adguard-overview.cred.example" | sed '/^$/d' > "$CRED_ADG"
            chmod 600 "$CRED_ADG"
        fi
        warn "Created $CRED_ADG from template. Edit it with your AdGuard user:pass."
    fi
    if feature_enabled dns_filtering && [ ! -f "$CRED_NXT" ]; then
        if [ "$DRY_RUN" -eq 1 ]; then
            printf '   [dry-run] create %s from template (mode 600)\n' "$CRED_NXT"
        else
            mkdir -p "$(dirname "$CRED_NXT")"
            cp "$TPL/nextdns-overview.cred.example" "$CRED_NXT"
            chmod 600 "$CRED_NXT"
        fi
        warn "Created $CRED_NXT from template. Add your NextDNS profile/API key."
    fi
fi

# ---- AdGuard Home VPS seed (from deploy.conf) ----------------------------
ADG_CFG=$(target /etc/openhome_adguard.json)
if feature_enabled adguard_lan && [ -n "$JIO_WG_IP" ] && [ ! -f "$ADG_CFG" ]; then
    if [ "$DRY_RUN" -eq 1 ]; then
        printf '   [dry-run] seed %s with the AdGuard VPS DNS from deploy.conf\n' "$ADG_CFG"
    else
        mkdir -p "$(dirname "$ADG_CFG")"
        printf '{"mode":"vps","enabled":true,"dns_ip":"%s","port":53,"wg_iface":"wg_vps"}\n' "$JIO_WG_IP" > "$ADG_CFG"
        chmod 644 "$ADG_CFG" 2>/dev/null || true
    fi
fi

# ---- nftables placeholder guard ------------------------------------------
NFT_REMOVED=0
for LIVE_NFT in "$(target /etc/nftables.d/25-adguard-lan.nft)" "$(target /etc/nftables.d/30-vpn-masq.nft)"; do
    if [ -f "$LIVE_NFT" ] && grep -q '<YOUR_' "$LIVE_NFT" 2>/dev/null; then
        if [ "$DRY_RUN" -eq 1 ]; then
            printf '   [dry-run] remove unconfigured placeholder %s\n' "$LIVE_NFT"
        else
            rm -f "$LIVE_NFT"
            warn "Removed unconfigured placeholder: $LIVE_NFT (fw4 cannot load it until real IPs are set)."
            NFT_REMOVED=1
        fi
    fi
done
for LBU_NFT in "$(target /etc/luci-backups/25-adguard-lan.nft)" "$(target /etc/luci-backups/30-vpn-masq.nft)"; do
    if [ -f "$LBU_NFT" ] && grep -q '<YOUR_' "$LBU_NFT" 2>/dev/null; then
        [ "$DRY_RUN" -eq 1 ] || rm -f "$LBU_NFT"
    fi
done

# ---- /etc/sysupgrade.conf entries ----------------------------------------
say "Updating /etc/sysupgrade.conf"
SYSUP=$(target /etc/sysupgrade.conf)
if [ "$DRY_RUN" -eq 1 ]; then
    printf '   [dry-run] append missing entries to %s\n' "$SYSUP"
else
    mkdir -p "$(dirname "$SYSUP")"
    touch "$SYSUP"
    while IFS= read -r line; do
        case "$line" in ''|\#*) continue ;; esac
        grep -qxF "$line" "$SYSUP" || printf '%s\n' "$line" >> "$SYSUP"
    done < "$EXTRA/sysupgrade.conf.reference"
fi

# ---- crontab entries (filtered by enabled features) ----------------------
say "Merging cron entries"
CRON=$(target /etc/crontabs/root)
if [ "$DRY_RUN" -eq 1 ]; then
    printf '   [dry-run] append feature-enabled cron entries to %s\n' "$CRON"
else
    mkdir -p "$(dirname "$CRON")"
    touch "$CRON"
    while IFS= read -r line; do
        case "$line" in ''|\#*) continue ;; esac
        case "$line" in
            *wifi-channel-optimizer*) ;;
            *restore_luci_mods*)      feature_enabled restore_guard || continue ;;
            *zram*)                   feature_enabled restore_guard || continue ;;
            *openhome-daily-update*|*openhome-daily-update*)
                feature_enabled auto_updater || continue
                if grep -q 'openhome-daily-update\.sh' "$CRON" 2>/dev/null; then
                    grep -v 'openhome-daily-update\.sh' "$CRON" > "$CRON.tmp" && mv -f "$CRON.tmp" "$CRON"
                fi
                grep -q 'openhome-daily-update\.sh' "$CRON" 2>/dev/null && continue
                ;;
        esac
        grep -qxF "$line" "$CRON" || printf '%s\n' "$line" >> "$CRON"
    done < "$EXTRA/crontab.snippet"
    if [ -z "$DESTDIR" ] && [ -x /etc/init.d/cron ]; then
        /etc/init.d/cron restart >/dev/null 2>&1 || true
    fi
fi

# ---- rc.local merge -------------------------------------------------------
if feature_enabled client_monitor || feature_enabled restore_guard; then
    say "Merging /etc/rc.local"
    RCLOCAL=$(target /etc/rc.local)
    if [ "$DRY_RUN" -eq 1 ]; then
        printf '   [dry-run] merge rc.local snippet into %s\n' "$RCLOCAL"
    else
        mkdir -p "$(dirname "$RCLOCAL")"
        if [ ! -f "$RCLOCAL" ]; then
            printf '# Put your custom commands here\n' > "$RCLOCAL"
        else
            backup_if_diff "$RCLOCAL"
        fi
        grep -v '^[[:space:]]*exit 0[[:space:]]*$' "$RCLOCAL" > "$RCLOCAL.new" 2>/dev/null || : > "$RCLOCAL.new"
        if ! grep -q 'swapon /overlay/swapfile' "$RCLOCAL.new" 2>/dev/null; then
            printf '[ -f /overlay/swapfile ] && swapon /overlay/swapfile 2>/dev/null\n' >> "$RCLOCAL.new"
        fi
        if feature_enabled client_monitor && ! grep -q 'clientmonitor_blocked.json' "$RCLOCAL.new" 2>/dev/null; then
            cat >> "$RCLOCAL.new" <<'RCEOF'
# Re-apply hardware Wi-Fi bans for blocked devices on boot
(sleep 10 && for mac in $(grep -oE "([0-9a-fA-F]{2}:){5}[0-9a-fA-F]{2}" /etc/clientmonitor_blocked.json 2>/dev/null); do
    for ap in $(ubus list "hostapd.*"); do
        ubus call $ap del_client "{\"addr\":\"$mac\",\"reason\":5,\"deauth\":true,\"ban_time\":86400000}" >/dev/null 2>&1
    done
done) &
RCEOF
        fi
        if feature_enabled restore_guard && ! grep -q 'restore_luci_mods start' "$RCLOCAL.new" 2>/dev/null; then
            printf '[ -x /etc/init.d/restore_luci_mods ] && /etc/init.d/restore_luci_mods start\n' >> "$RCLOCAL.new"
        fi
        printf 'exit 0\n' >> "$RCLOCAL.new"
        mv -f "$RCLOCAL.new" "$RCLOCAL"
        chmod 755 "$RCLOCAL" 2>/dev/null || true
    fi
fi

# ---- wireless macfilter guard (fresh OpenWrt) ------------------------------
say "Checking wireless MAC filter values"
MACF_FIXED=0
if [ -n "$DESTDIR" ] || [ "$DRY_RUN" -eq 1 ]; then
    printf '   [staged] would remove invalid wireless macfilter values (anything but allow/deny), commit wireless, wifi reload\n'
else
    if command -v uci >/dev/null 2>&1; then
        for line in $(uci show wireless 2>/dev/null | grep '\.macfilter=' || true); do
            sec=$(printf '%s' "$line" | cut -d= -f1 | sed 's/\.macfilter$//')
            val=$(printf '%s' "$line" | cut -d= -f2- | tr -d "'\"")
            case "$val" in
                allow|deny) ;;
                *)
                    uci delete "$sec.macfilter" 2>/dev/null || true
                    say "   removed invalid macfilter from $sec (was '$val')"
                    MACF_FIXED=1
                    ;;
            esac
        done
        if [ "$MACF_FIXED" -eq 1 ]; then
            uci commit wireless 2>/dev/null || true
            if command -v wifi >/dev/null 2>&1; then
                wifi reload >/dev/null 2>&1 || warn "wifi reload failed; radios may still be down"
            fi
        else
            say "   wireless macfilter values OK (none, allow, or deny)"
        fi
    fi
fi

# ---- helper, lock and Wi-Fi tool checks -----------------------------------
say "Checking helper scripts, lock utilities and Wi-Fi survey tools"
HAVE_LOCK_CMD=1
if [ -n "$DESTDIR" ] || [ "$DRY_RUN" -eq 1 ]; then
    printf '   [staged] check helpers, lock, iw and sysctl on target\n'
else
    if command -v lock >/dev/null 2>&1; then
        say "   lock utility: $(command -v lock)"
    else
        HAVE_LOCK_CMD=0
        feature_enabled wifi_schedule && warn "lock command is missing. /usr/bin/wifi_schedule.sh needs it."
    fi
    if command -v iw >/dev/null 2>&1; then
        say "   iw utility: $(command -v iw)"
    else
        warn "iw is missing. Wi-Fi channel scan and survey will skip cleanly."
    fi
    if [ -f /etc/sysctl.d/99-performance-buffers.conf ] && command -v sysctl >/dev/null 2>&1; then
        if [ "$HW_MEM_KB" -ge 262144 ]; then
            sysctl -p /etc/sysctl.d/99-performance-buffers.conf >/dev/null 2>&1 || true
            say "   sysctl buffers applied: /etc/sysctl.d/99-performance-buffers.conf"
        else
            say "   low-RAM (${HW_MEM_KB} KB): dynamic buffer scaling delegated to openhome-sysoptd / openhome-perf"
        fi
    fi
fi

svc_purpose() {
    case "$1" in
        openhome-monitor)       echo "monitors router CPU & temperature every 30s" ;;
        openhome-perf)          echo "applies kernel/network buffer tuning at boot" ;;
        openhome-sysopt)        echo "low-CPU RAM/cache & thermal optimizer daemon" ;;
        openhome-qos)           echo "applies per-device QoS bandwidth limits & DSCP" ;;
        wg-dns-init)           echo "seeds /tmp/dnsmasq.servers early at boot" ;;
        wg-watchdog)           echo "auto DNS failover to ISP DNS & loop-free recovery" ;;
        restore_luci_mods)     echo "keeps custom OpenHome OS UI/RPCD/ACL files intact" ;;
        wifi_schedule)         echo "turns Wi-Fi off/on on your saved schedule" ;;
        cron)                  echo "runs scheduled optimizer, backup, zram & update jobs" ;;
        firewall)              echo "enforces nftables firewall & block rules" ;;
        rogue-dhcp-guard)      echo "blocks rogue LAN DHCP offers at port ingress" ;;
        dnsmasq)               echo "local DNS forwarder & DHCP server" ;;
        network)               echo "manages LAN, WAN & tunnel interfaces" ;;
        odhcpd)                echo "IPv6 DHCPv6 & router advertisements" ;;
        rpcd)                  echo "handles ubus RPC calls for the OpenHome OS web UI" ;;
        uhttpd)                echo "serves /openhomeos, root / redirect & /cgi-bin/luci/" ;;
        wpad)                  echo "runs Wi-Fi AP & WPA2/WPA3 security" ;;
        sysntpd)               echo "keeps router clock synced for schedules & logs" ;;
        packet_steering)       echo "spreads network packet handling across CPU cores" ;;
        zram)                  echo "compressed RAM swap to prevent out-of-memory" ;;
        irqbalance)            echo "balances hardware interrupts across CPU cores" ;;
        usteer)                echo "Smart Connect 2.4/5 GHz band steering" ;;
        nlbwmon)               echo "records per-device daily/monthly data usage" ;;
        etherwake)             echo "Wake-on-LAN magic packet helper" ;;
        watchcat)              echo "auto-recovers WAN or reboots if offline" ;;
        https-dns-proxy)       echo "encrypted DoH proxy for NextDNS/Cloudflare/Quad9" ;;
        mwan3)                 echo "multi-WAN / dual-internet failover" ;;
        miniupnpd)             echo "automatic UPnP / NAT-PMP port mapping" ;;
        sqm)                   echo "CAKE Smart Queue Management against bufferbloat" ;;
        tinyproxy)             echo "lightweight HTTP/HTTPS proxy helper" ;;
        wifi-channel-optimizer) echo "checks every 6h for less-crowded Wi-Fi channels" ;;
        openhome-daily-update) echo "checks GitHub every 6h for OpenHome OS updates" ;;
        *)                     echo "system service" ;;
    esac
}

# ---- enable and start custom services ------------------------------------
say "Enabling and starting custom services"
CUSTOM_SVCS="openhome-monitor openhome-perf openhome-sysopt"
feature_enabled qos_sqm && CUSTOM_SVCS="$CUSTOM_SVCS openhome-qos"
if feature_enabled wireguard_vps || feature_enabled dns_filtering || feature_enabled adguard_lan; then
    CUSTOM_SVCS="$CUSTOM_SVCS wg-dns-init wg-watchdog"
fi
feature_enabled restore_guard && CUSTOM_SVCS="$CUSTOM_SVCS restore_luci_mods"
feature_enabled wifi_schedule && CUSTOM_SVCS="$CUSTOM_SVCS wifi_schedule"
ACTIVE_SUMMARY=""

for svc in $CUSTOM_SVCS; do
    _purp=$(svc_purpose "$svc")
    if [ -n "$DESTDIR" ] || [ "$DRY_RUN" -eq 1 ]; then
        printf '   [staged] would enable and start /etc/init.d/%s (%s)\n' "$svc" "$_purp"
        continue
    fi
    case "$svc" in
        openhome-monitor)
            [ -x /usr/libexec/openhome-monitor.sh ] || { warn "Skipped $svc: /usr/libexec/openhome-monitor.sh is missing"; continue; }
            ;;
        openhome-sysopt)
            [ -x /usr/sbin/openhome-sysoptd ] || { warn "Skipped $svc: /usr/sbin/openhome-sysoptd is missing"; continue; }
            ;;
        wifi_schedule)
            [ -x /usr/bin/wifi_schedule.sh ] || { warn "Skipped $svc: /usr/bin/wifi_schedule.sh is missing"; continue; }
            [ "$HAVE_LOCK_CMD" -eq 1 ] || { warn "Skipped $svc: lock command is missing"; continue; }
            ;;
        wg-dns-init|wg-watchdog)
            _jpreset=$(uci -q get openhome_dns.settings.preset 2>/dev/null || echo "")
            if [ -z "$JIO_WG_IP" ]; then
                case "$_jpreset" in
                    nextdns|cloudflare|quad9|adguard|adguard-home) ;;
                    *)
                        warn "Skipped $svc: auto-activates when NextDNS/DoH or AdGuard is enabled in UI ($_purp)"
                        continue
                        ;;
                esac
            fi
            ;;
    esac
    if [ -x "/etc/init.d/$svc" ]; then
        /etc/init.d/"$svc" enable >/dev/null 2>&1 || true
        if [ "$svc" = "openhome-monitor" ] || [ "$svc" = "openhome-sysopt" ] || [ "$svc" = "openhome-qos" ] || [ "$svc" = "wg-watchdog" ]; then
            /etc/init.d/"$svc" restart >/dev/null 2>&1 || /etc/init.d/"$svc" start >/dev/null 2>&1 || warn "Could not start $svc (check logs)"
        else
            /etc/init.d/"$svc" start >/dev/null 2>&1 || warn "Could not start $svc (check logs)"
        fi
        say "   active: $svc — $_purp"
        ACTIVE_SUMMARY="${ACTIVE_SUMMARY}${svc}|${_purp}
"
    else
        warn "Init script missing: /etc/init.d/$svc"
    fi
done

# ---- enable stock boot services (guarded; never overwrite UCI) ------------
say "Enabling stock boot services (guarded)"
_is_mesh_node=0
if [ -z "$DESTDIR" ] && [ "$DRY_RUN" -eq 0 ] && command -v uci >/dev/null 2>&1; then
    [ "$(uci -q get dhcp.lan.ignore 2>/dev/null || echo 0)" = "1" ] && _is_mesh_node=1
    [ "$(uci -q get openhome_mesh.state.role 2>/dev/null || echo main)" = "node" ] && _is_mesh_node=1
fi
if [ "$_is_mesh_node" -eq 1 ]; then
    BOOT_SVCS="cron network rpcd uhttpd wpad sysntpd packet_steering"
    [ "$HW_PROFILE" != "micro-node" ] && BOOT_SVCS="$BOOT_SVCS zram"
    [ "$HW_CORES" -gt 1 ] && BOOT_SVCS="$BOOT_SVCS irqbalance"
    say "   detected Mesh Node mode: keeping dnsmasq/odhcpd/firewall/rogue-dhcp-guard disabled"
    [ -x /etc/init.d/rogue-dhcp-guard ] && { /etc/init.d/rogue-dhcp-guard stop >/dev/null 2>&1 || true; /etc/init.d/rogue-dhcp-guard disable >/dev/null 2>&1 || true; }
else
    BOOT_SVCS="cron firewall dnsmasq rogue-dhcp-guard network odhcpd rpcd uhttpd wpad sysntpd packet_steering"
    [ "$HW_PROFILE" != "micro-node" ] && BOOT_SVCS="$BOOT_SVCS zram"
    [ "$HW_CORES" -gt 1 ] && BOOT_SVCS="$BOOT_SVCS irqbalance"
    if [ -z "$DESTDIR" ] && [ "$DRY_RUN" -eq 0 ] && command -v uci >/dev/null 2>&1 && [ -f /etc/config/dhcp ]; then
        if [ "$(uci -q get dhcp.lan.force 2>/dev/null || echo 0)" != "1" ]; then
            uci set dhcp.lan.force='1' >/dev/null 2>&1 && uci commit dhcp >/dev/null 2>&1 || true
        fi
    fi
    if [ -z "$DESTDIR" ] && [ "$DRY_RUN" -eq 0 ] && [ -x /etc/init.d/rogue-dhcp-guard ]; then
        /etc/init.d/rogue-dhcp-guard enable >/dev/null 2>&1 || true
        /etc/init.d/rogue-dhcp-guard restart >/dev/null 2>&1 || /etc/init.d/rogue-dhcp-guard start >/dev/null 2>&1 || true
        say "   active: rogue-dhcp-guard — $(svc_purpose rogue-dhcp-guard)"
    fi
fi
if [ "$HW_CORES" -le 1 ] && [ -z "$DESTDIR" ] && [ "$DRY_RUN" -eq 0 ] && [ -x /etc/init.d/irqbalance ]; then
    /etc/init.d/irqbalance stop >/dev/null 2>&1 || true
    /etc/init.d/irqbalance disable >/dev/null 2>&1 || true
    say "   disabled irqbalance (1-core CPU)"
fi
feature_enabled smart_connect && BOOT_SVCS="$BOOT_SVCS usteer"
feature_enabled traffic_monitor && BOOT_SVCS="$BOOT_SVCS nlbwmon"
feature_enabled network_tools_lite && BOOT_SVCS="$BOOT_SVCS etherwake"
feature_enabled network_tools && BOOT_SVCS="$BOOT_SVCS watchcat"

# Ensure usteer allows LAN peer communication (local_mode=0) and uses active true-mesh roaming thresholds out of the box
if feature_enabled smart_connect && [ -z "$DESTDIR" ] && [ "$DRY_RUN" -eq 0 ] && command -v uci >/dev/null 2>&1 && [ -f /etc/config/usteer ]; then
    _us_dirty=0
    [ -z "$(uci -q get usteer.@usteer[0].network 2>/dev/null || echo '')" ] && { uci set usteer.@usteer[0].network='lan'; _us_dirty=1; }
    if [ "$(uci -q get usteer.@usteer[0].local_mode 2>/dev/null || echo '')" = "1" ]; then
        uci set usteer.@usteer[0].local_mode='0'
        _us_dirty=1
    fi
    _rt=$(uci -q get usteer.@usteer[0].roam_trigger_snr 2>/dev/null || echo '')
    if [ -z "$_rt" ] || [ "$_rt" = "0" ] || [ "$_rt" -le -80 ] 2>/dev/null; then
        uci set usteer.@usteer[0].assoc_steering='1'
        uci set usteer.@usteer[0].roam_scan_snr='-68'
        uci set usteer.@usteer[0].roam_trigger_snr='-74'
        uci set usteer.@usteer[0].roam_trigger_interval='30000'
        uci set usteer.@usteer[0].roam_kick_delay='5000'
        uci set usteer.@usteer[0].signal_diff_threshold='10'
        uci set usteer.@usteer[0].min_snr='-85'
        uci set usteer.@usteer[0].min_snr_kick_delay='5000'
        uci set usteer.@usteer[0].band_steering_min_snr='-68'
        uci set usteer.@usteer[0].band_steering_interval='30000'
        uci set usteer.@usteer[0].sta_block_timeout='10000'
        _us_dirty=1
    fi
    if [ "$_us_dirty" -eq 1 ]; then
        uci commit usteer >/dev/null 2>&1 || true
        [ -x /etc/init.d/usteer ] && /etc/init.d/usteer restart >/dev/null 2>&1 || true
    fi
fi

for svc in $BOOT_SVCS; do
    _purp=$(svc_purpose "$svc")
    if [ -n "$DESTDIR" ] || [ "$DRY_RUN" -eq 1 ]; then
        printf '   [staged] would enable /etc/init.d/%s (boot only, %s)\n' "$svc" "$_purp"
        continue
    fi
    if [ -x "/etc/init.d/$svc" ]; then
        if "/etc/init.d/$svc" enabled >/dev/null 2>&1; then
            say "   already boot-enabled: $svc — $_purp"
        else
            "/etc/init.d/$svc" enable >/dev/null 2>&1 && say "   boot-enabled: $svc — $_purp" || warn "Could not enable $svc"
        fi
        ACTIVE_SUMMARY="${ACTIVE_SUMMARY}${svc}|${_purp}
"
    else
        warn "Stock service not present, skipped: $svc"
    fi
done

_jpreset_boot=$(uci -q get openhome_dns.settings.preset 2>/dev/null || echo "")
for pair in "https-dns-proxy https-dns-proxy.@https-dns-proxy[0].enabled" \
            "mwan3 mwan3.wanb.enabled" \
            "miniupnpd miniupnpd.config.enabled" \
            "banip banip.global.ban_enabled" \
            "minidlna minidlna.config.enabled" \
            "sqm sqm.@queue[0].enabled" \
            "tinyproxy tinyproxy.@tinyproxy[0].enabled"; do
    svc=${pair%% *}; ucikey=${pair#* }
    _purp=$(svc_purpose "$svc")
    if [ -n "$DESTDIR" ] || [ "$DRY_RUN" -eq 1 ]; then
        printf '   [staged] would boot-enable %s only if configured (%s)\n' "$svc" "$_purp"
        continue
    fi
    [ -x "/etc/init.d/$svc" ] || continue
    uval=$(uci -q get "$ucikey" 2>/dev/null || echo "")
    _enable_it=0
    case "$svc" in
        https-dns-proxy)
            case "$_jpreset_boot" in nextdns|cloudflare|quad9|adguard) [ "$uval" = "1" ] && _enable_it=1 ;; esac
            ;;
        *)
            [ "$uval" = "1" ] && _enable_it=1
            ;;
    esac
    if [ "$_enable_it" -eq 1 ]; then
        "/etc/init.d/$svc" enable >/dev/null 2>&1 && say "   boot-enabled (UCI on): $svc — $_purp" || warn "Could not enable $svc"
        ACTIVE_SUMMARY="${ACTIVE_SUMMARY}${svc}|${_purp}
"
    else
        "/etc/init.d/$svc" stop >/dev/null 2>&1 || true
        "/etc/init.d/$svc" disable >/dev/null 2>&1 || true
        if [ "$svc" = "https-dns-proxy" ]; then
            uci -q del_list dhcp.@dnsmasq[0].server='127.0.0.1#5053' 2>/dev/null || true
            uci -q del_list dhcp.@dnsmasq[0].server='127.0.0.1#5054' 2>/dev/null || true
            uci -q delete dhcp.@dnsmasq[0].doh_server 2>/dev/null || true
            uci -q delete dhcp.@dnsmasq[0].doh_backup_server 2>/dev/null || true
            uci -q delete dhcp.@dnsmasq[0].doh_backup_noresolv 2>/dev/null || true
            uci commit dhcp >/dev/null 2>&1 || true
        fi
        say "   kept disabled (not configured yet): $svc"
    fi
done

# ---- restart core daemons -------------------------------------------------
if [ -n "$DESTDIR" ] || [ "$DRY_RUN" -eq 1 ]; then
    say "Staged/dry run: skipped uhttpd UCI check, rpcd and uhttpd restart"
else
    if command -v uci >/dev/null 2>&1; then
        _uh_dirty=0
        _uh_home=$(uci -q get uhttpd.main.home 2>/dev/null || echo "")
        if [ -z "$_uh_home" ]; then
            uci set uhttpd.main.home='/www' 2>/dev/null || true
            _uh_dirty=1
        fi
        _uh_idx=$(uci -q get uhttpd.main.index_page 2>/dev/null || echo "")
        if [ "$_uh_idx" != "index.html" ]; then
            uci delete uhttpd.main.index_page 2>/dev/null || true
            uci add_list uhttpd.main.index_page='index.html' 2>/dev/null || true
            _uh_dirty=1
        fi
        _uh_err=$(uci -q get uhttpd.main.error_page 2>/dev/null || echo "")
        case "$_uh_err" in
            *cgi-bin/luci*)
                uci delete uhttpd.main.error_page 2>/dev/null || true
                _uh_dirty=1
                ;;
        esac
        [ "$_uh_dirty" -eq 1 ] && uci commit uhttpd 2>/dev/null || true

        # Ensure rpcd allows root session login (including blank password on fresh OpenWrt)
        # with full ACLs; keep rpcd script-exec timeout at safe stock bounds (30s).
        _rp_dirty=0
        _rp_has_root=$(uci -q show rpcd 2>/dev/null | grep -E "\.username='root'$") || true
        if [ -z "$_rp_has_root" ]; then
            _rp_sec=$(uci add rpcd login 2>/dev/null || echo "")
            if [ -n "$_rp_sec" ]; then
                uci set "rpcd.${_rp_sec}.username=root"
                uci set "rpcd.${_rp_sec}.password=\$p\$root"
                uci add_list "rpcd.${_rp_sec}.read=*"
                uci add_list "rpcd.${_rp_sec}.write=*"
                _rp_dirty=1
            fi
        fi
        _rp_to=$(uci -q get rpcd.@rpcd[0].timeout 2>/dev/null || echo "")
        if [ -z "$_rp_to" ] || [ "${_rp_to:-0}" -gt 120 ] 2>/dev/null; then
            uci set rpcd.@rpcd[0].timeout='30' 2>/dev/null || true
            _rp_dirty=1
        fi
        [ "$_rp_dirty" -eq 1 ] && uci commit rpcd 2>/dev/null || true
    fi
    say "Restarting rpcd and uhttpd"
    rm -f /tmp/luci-indexcache* /tmp/luci-modulecache/* /tmp/nextdns-analytics-*.json 2>/dev/null || true
    rm -f /tmp/openhome-net.state 2>/dev/null || true
    /etc/init.d/rpcd restart   >/dev/null 2>&1 || warn "rpcd restart failed"
    _w=0
    while [ "$_w" -lt 6 ]; do
        ubus list openhome >/dev/null 2>&1 && ubus list openwrt.services >/dev/null 2>&1 && break
        sleep 1
        _w=$((_w + 1))
    done
    /etc/init.d/uhttpd restart >/dev/null 2>&1 || warn "uhttpd restart failed"
fi

if [ "$NFT_REMOVED" -eq 1 ] && [ -z "$DESTDIR" ] && [ "$DRY_RUN" -eq 0 ]; then
    say "Reloading firewall after removing placeholder nft file"
    /etc/init.d/firewall reload >/dev/null 2>&1 || warn "firewall reload failed"
fi

# ---- summary --------------------------------------------------------------
echo
if [ "$PKG_FAILED" -eq 1 ]; then
    warn "Install finished with required package errors. See $PKG_LOG."
    warn "Fix WAN or feed errors, then rerun this script."
    exit 1
fi
say "Install complete."
if [ -n "$ACTIVE_SUMMARY" ]; then
    say "Active startup services & autoscripts:"
    printf '%s' "$ACTIVE_SUMMARY" | while IFS='|' read -r _sn _sp; do
        [ -n "$_sn" ] && printf '   * %-22s -> %s\n' "$_sn" "$_sp"
    done
fi
if [ -z "$DESTDIR" ] && [ "$DRY_RUN" -eq 0 ]; then
    printf '   * %-22s -> %s\n' "wifi-channel-optimizer" "$(svc_purpose wifi-channel-optimizer)"
    feature_enabled auto_updater && printf '   * %-22s -> %s\n' "openhome-daily-update" "$(svc_purpose openhome-daily-update)"
    if feature_enabled wireguard_vps || feature_enabled dns_filtering || feature_enabled adguard_lan; then
        printf '   * %-22s -> %s\n' "wg-watchdog (auto)" "auto-starts on NextDNS / DoH / AdGuard Home enable"
    fi
fi
echo "Open:  http://<ROUTER_LAN_IP>/openhomeos (or http://<ROUTER_LAN_IP>/)"
echo "LuCI:  http://<ROUTER_LAN_IP>/cgi-bin/luci/ (fallback)"
echo "Check: ubus -v list openhome   (should list the openhome methods)"
echo "If a placeholder is still present, edit the file or rerun with deploy.conf."
