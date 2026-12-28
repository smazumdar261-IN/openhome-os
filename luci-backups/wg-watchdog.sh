#!/bin/sh
# OpenHome DNS Failover Watchdog v3 (loop-free hysteresis + multi-mode)
#
# Automatically protects whichever active DNS provider the user selected:
#   - NextDNS / DoH (https-dns-proxy on 127.0.0.1:5053)
#   - Local AdGuard Home (127.0.0.1:<port>, default 5335)
#   - VPS AdGuard Home over WireGuard (wg_vps -> <dns_ip>:<port>)
#
# Anti-loop safeguards:
#   1. Failover requires FAIL_THRESHOLD=4 consecutive failures (~12s).
#   2. Recovery requires RECOVER_THRESHOLD=6 consecutive healthy probes AND
#      RECOVER_COOLDOWN=180s minimum dwell on fallback before switching back.
#   3. Service restarts / WireGuard bounces are gated by a 120s cooldown.
#   4. /tmp/dnsmasq.servers is diff-guarded so dnsmasq reloads only on change.
#   5. Fallback order: live WAN/ISP DNS first, public DNS second, gateway last.
#   6. Idle no-op when openhome_mesh.state.role='node' (main router owns DNS).

SERVERS_FILE="/tmp/dnsmasq.servers"
STATE_FILE="/tmp/openhome-dns-failover.state"
CFG_FILE="/etc/openhome_adguard.json"

MODE=""
ADGUARD_IP=""
ADGUARD_PORT="53"
WG_IFACE="wg_vps"
PRIMARY_LINE=""
PUBLIC_DNS="1.1.1.1 8.8.8.8 9.9.9.9"

CHECK_INTERVAL=3
FALLBACK_INTERVAL=5
FAIL_THRESHOLD=4
RECOVER_THRESHOLD=6
RECOVER_COOLDOWN=180
RESTART_COOLDOWN=120
ADGUARD_DOWN_BOUNCE=4

STATE="primary"
FAIL_COUNT=0
RECOVER_COUNT=0
LAST_SWITCH=0
LAST_BOUNCE=0
LAST_RESTART=0

run_to() {
    _secs="$1"; shift
    if command -v timeout >/dev/null 2>&1; then
        timeout "$_secs" "$@"; return $?
    fi
    "$@" & _pid=$!
    ( sleep "$_secs"; kill "$_pid" 2>/dev/null ) & _wpid=$!
    wait "$_pid" 2>/dev/null; _rc=$?
    kill "$_wpid" 2>/dev/null; wait "$_wpid" 2>/dev/null
    return $_rc
}

read_cfg() {
    MODE=""
    ADGUARD_IP=""
    ADGUARD_PORT="53"
    WG_IFACE="wg_vps"
    PRIMARY_LINE=""

    PRESET=$(uci -q get openhome_dns.settings.preset 2>/dev/null || echo "")
    case "$PRESET" in
        nextdns|cloudflare|quad9|adguard)
            MODE="doh"
            PRIMARY_LINE="server=127.0.0.1#5053"
            return 0
            ;;
        adguard-home)
            UMODE=$(uci -q get openhome_dns.settings.adguard_mode 2>/dev/null || echo "")
            if [ -z "$UMODE" ] && [ -r "$CFG_FILE" ]; then
                UMODE=$(jsonfilter -i "$CFG_FILE" -e '@.mode' 2>/dev/null || echo "")
            fi
            if [ "$UMODE" = "local" ]; then
                MODE="adguard_local"
                LH=$(uci -q get openhome_dns.settings.adguard_host 2>/dev/null || echo "")
                if [ -z "$LH" ] && [ -r "$CFG_FILE" ]; then
                    LH=$(jsonfilter -i "$CFG_FILE" -e '@.dns_ip' 2>/dev/null || echo "")
                fi
                case "$LH" in ''|*'<'*|'127.0.0.1') ADGUARD_IP="127.0.0.1" ;; *) ADGUARD_IP="$LH" ;; esac
                ADGUARD_PORT=$(uci -q get openhome_dns.settings.adguard_port 2>/dev/null || echo "")
                if [ -z "$ADGUARD_PORT" ] && [ -r "$CFG_FILE" ]; then
                    ADGUARD_PORT=$(jsonfilter -i "$CFG_FILE" -e '@.port' 2>/dev/null || echo "")
                fi
                case "$ADGUARD_PORT" in
                    ''|*[!0-9]*)
                        if [ "$ADGUARD_IP" = "127.0.0.1" ]; then ADGUARD_PORT="5335"; else ADGUARD_PORT="53"; fi
                        ;;
                esac
                [ "$ADGUARD_PORT" -ge 1 ] && [ "$ADGUARD_PORT" -le 65535 ] || ADGUARD_PORT="53"
                if [ "$ADGUARD_IP" = "127.0.0.1" ] || [ "$ADGUARD_PORT" != "53" ]; then
                    PRIMARY_LINE="server=$ADGUARD_IP#$ADGUARD_PORT"
                else
                    PRIMARY_LINE="server=$ADGUARD_IP"
                fi
                return 0
            fi
            MODE="adguard_vps"
            ;;
    esac

    # Fallback detection when preset is unset (legacy/boot configurations)
    if [ -z "$MODE" ]; then
        if [ -r "$SERVERS_FILE" ] && grep -q '^server=127[.]0[.]0[.]1#5053$' "$SERVERS_FILE" 2>/dev/null; then
            MODE="doh"
            PRIMARY_LINE="server=127.0.0.1#5053"
            return 0
        fi
        if [ -r "$CFG_FILE" ]; then
            EN=$(jsonfilter -i "$CFG_FILE" -e '@.enabled' 2>/dev/null || echo "false")
            JMODE=$(jsonfilter -i "$CFG_FILE" -e '@.mode' 2>/dev/null || echo "")
            if [ "$EN" = "true" ] && [ "$JMODE" = "local" ]; then
                MODE="adguard_local"
                LH=$(jsonfilter -i "$CFG_FILE" -e '@.dns_ip' 2>/dev/null || echo "127.0.0.1")
                case "$LH" in ''|*'<'*|'127.0.0.1') ADGUARD_IP="127.0.0.1" ;; *) ADGUARD_IP="$LH" ;; esac
                ADGUARD_PORT=$(jsonfilter -i "$CFG_FILE" -e '@.port' 2>/dev/null || echo "")
                case "$ADGUARD_PORT" in
                    ''|*[!0-9]*)
                        if [ "$ADGUARD_IP" = "127.0.0.1" ]; then ADGUARD_PORT="5335"; else ADGUARD_PORT="53"; fi
                        ;;
                esac
                if [ "$ADGUARD_IP" = "127.0.0.1" ] || [ "$ADGUARD_PORT" != "53" ]; then
                    PRIMARY_LINE="server=$ADGUARD_IP#$ADGUARD_PORT"
                else
                    PRIMARY_LINE="server=$ADGUARD_IP"
                fi
                return 0
            elif [ "$EN" = "true" ] || [ "$JMODE" = "vps" ]; then
                MODE="adguard_vps"
            fi
        fi
    fi

    if [ "$MODE" = "adguard_vps" ]; then
        if [ -r "$CFG_FILE" ]; then
            V=$(jsonfilter -i "$CFG_FILE" -e '@.dns_ip' 2>/dev/null)
            case "$V" in ''|*'<'*) ;; *) ADGUARD_IP="$V" ;; esac
            V=$(jsonfilter -i "$CFG_FILE" -e '@.wg_iface' 2>/dev/null)
            [ -n "$V" ] && WG_IFACE="$V"
            V=$(jsonfilter -i "$CFG_FILE" -e '@.port' 2>/dev/null)
            case "$V" in
                ''|*[!0-9]*) ;;
                *) [ "$V" -ge 1 ] && [ "$V" -le 65535 ] && ADGUARD_PORT="$V" ;;
            esac
        fi
        case "$ADGUARD_IP" in
            ''|*'<'*)
                V=$(uci -q get openhome_dns.settings.adguard_host 2>/dev/null)
                case "$V" in ''|*'<'*) ;; *) ADGUARD_IP="$V" ;; esac
                V=$(uci -q get openhome_dns.settings.adguard_port 2>/dev/null)
                case "$V" in
                    ''|*[!0-9]*) ;;
                    *) [ "$V" -ge 1 ] && [ "$V" -le 65535 ] && ADGUARD_PORT="$V" ;;
                esac
                ;;
        esac
        case "$ADGUARD_PORT" in ''|*[!0-9]*) ADGUARD_PORT="53" ;; esac
        [ "$ADGUARD_PORT" -ge 1 ] && [ "$ADGUARD_PORT" -le 65535 ] || ADGUARD_PORT="53"
        case "$ADGUARD_IP" in
            ''|*'<'*) MODE="" ;;
            *)
                if [ "$ADGUARD_PORT" = "53" ]; then
                    PRIMARY_LINE="server=$ADGUARD_IP"
                else
                    PRIMARY_LINE="server=$ADGUARD_IP#$ADGUARD_PORT"
                fi
                ;;
        esac
    fi
    return 0
}

get_lan_ip() {
    uci -q get network.lan.ipaddr 2>/dev/null | awk -F/ '{print $1; exit}'
}

get_fallback_dns() {
    GW_IP=$(ip -4 route show default 2>/dev/null | awk '{print $3; exit}')
    LAN_IP=$(get_lan_ip)
    AUTO_IPS=""
    for rf in /tmp/resolv.conf.d/resolv.conf.auto /tmp/resolv.conf.auto; do
        if [ -r "$rf" ]; then
            AUTO_IPS="$AUTO_IPS $(awk '/^nameserver[[:space:]]+[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$/ { print $2 }' "$rf")"
        fi
    done
    {
        printf '%s\n' $AUTO_IPS
        printf '%s\n' $PUBLIC_DNS
        [ -n "$GW_IP" ] && printf '%s\n' "$GW_IP"
    } | awk -v lan="$LAN_IP" -v adg="$ADGUARD_IP" '
        NF && $1 != lan && $1 != adg && $1 !~ /^127\./ && $1 != "0.0.0.0" && !seen[$1]++ { print $1 }
    '
}

dns_works() {
    run_to 3 nslookup google.com "$1" >/dev/null 2>&1 && return 0
    run_to 3 nslookup cloudflare.com "$1" >/dev/null 2>&1
}

dns_works_port() {
    _ip="$1"
    _port="$2"
    if [ "$_port" = "53" ] || [ -z "$_port" ]; then
        run_to 3 nslookup google.com "$_ip" >/dev/null 2>&1 && return 0
        run_to 3 nslookup cloudflare.com "$_ip" >/dev/null 2>&1
    else
        run_to 3 nslookup google.com "${_ip}:${_port}" >/dev/null 2>&1 && return 0
        run_to 3 nslookup cloudflare.com "${_ip}:${_port}" >/dev/null 2>&1
    fi
}

order_validated() {
    WORKING=""
    OTHER=""
    I=0
    for ip in $1; do
        I=$((I + 1))
        if [ "$I" -le 4 ] && dns_works "$ip"; then
            WORKING="$WORKING $ip"
        else
            OTHER="$OTHER $ip"
        fi
    done
    printf '%s\n' $WORKING $OTHER
}

wg_route_up() {
    [ -n "$WG_IFACE" ] || return 0
    ip route get "$ADGUARD_IP" 2>/dev/null | grep -q "dev $WG_IFACE"
}

wg_handshake_fresh() {
    [ -n "$WG_IFACE" ] || return 0
    LAST_HS=$(wg show "$WG_IFACE" latest-handshakes 2>/dev/null | awk 'NR==1 {print $2}')
    [ -n "$LAST_HS" ] && [ "$LAST_HS" -gt 0 ] 2>/dev/null || return 1
    NOW=$(date +%s)
    [ $((NOW - LAST_HS)) -lt 150 ]
}

wan_ok() {
    run_to 3 nc 1.1.1.1 53 </dev/null >/dev/null 2>&1 && return 0
    run_to 3 nc 8.8.8.8 53 </dev/null >/dev/null 2>&1 && return 0
    curl -s -m 3 -o /dev/null http://1.1.1.1/ 2>/dev/null && return 0
    dns_works 8.8.8.8 && return 0
    dns_works 9.9.9.9 && return 0
    return 1
}

write_state() {
    printf 'mode=%s\nstate=%s\nfail_count=%s\nrecover_count=%s\n' \
        "$MODE" "$STATE" "$FAIL_COUNT" "$RECOVER_COUNT" > "$STATE_FILE.tmp" 2>/dev/null && \
        mv -f "$STATE_FILE.tmp" "$STATE_FILE" 2>/dev/null || true
}

set_servers_primary() {
    [ -n "$PRIMARY_LINE" ] || return 0
    if [ "$(cat "$SERVERS_FILE" 2>/dev/null)" != "$PRIMARY_LINE" ]; then
        printf '%s\n' "$PRIMARY_LINE" > "$SERVERS_FILE"
        chmod 644 "$SERVERS_FILE"
        /etc/init.d/dnsmasq reload >/dev/null 2>&1
        logger -t wg-watchdog "Primary DNS ($MODE: $PRIMARY_LINE) healthy; switched dnsmasq back"
    fi
    STATE="primary"
    LAST_SWITCH=$(date +%s)
    write_state
}

set_servers_fallback() {
    CANDIDATES=$(get_fallback_dns)
    [ -n "$CANDIDATES" ] || CANDIDATES="$PUBLIC_DNS"
    FALLBACK_IPS=$(order_validated "$CANDIDATES")
    NEW_CONTENT=$(printf '%s\n' "$FALLBACK_IPS" | awk 'NF { printf "server=%s\n", $1 }')
    if [ "$(cat "$SERVERS_FILE" 2>/dev/null)" != "$NEW_CONTENT" ]; then
        printf '%s\n' "$NEW_CONTENT" > "$SERVERS_FILE"
        chmod 644 "$SERVERS_FILE"
        /etc/init.d/dnsmasq reload >/dev/null 2>&1
        logger -t wg-watchdog "Primary DNS ($MODE) unreachable; failed over dnsmasq to $(echo "$FALLBACK_IPS" | tr '\n' ' ')"
    fi
    STATE="fallback"
    RECOVER_COUNT=0
    LAST_SWITCH=$(date +%s)
    write_state
}

restart_doh_once() {
    pgrep -f '[/]usr/sbin/https-dns-proxy' >/dev/null 2>&1 && return 0
    NOW=$(date +%s)
    [ $((NOW - LAST_RESTART)) -ge "$RESTART_COOLDOWN" ] || return 1
    LAST_RESTART="$NOW"
    /etc/init.d/https-dns-proxy enable >/dev/null 2>&1 || true
    /etc/init.d/https-dns-proxy restart >/dev/null 2>&1 || true
    logger -t wg-watchdog "Restarted stopped https-dns-proxy"
}

restart_local_adguard_once() {
    pgrep -f '[/](opt/AdGuardHome/)?AdGuardHome' >/dev/null 2>&1 && return 0
    [ -x /etc/init.d/adguardhome ] || return 1
    NOW=$(date +%s)
    [ $((NOW - LAST_RESTART)) -ge "$RESTART_COOLDOWN" ] || return 1
    LAST_RESTART="$NOW"
    /etc/init.d/adguardhome restart >/dev/null 2>&1 || true
    logger -t wg-watchdog "Restarted stopped local AdGuardHome"
}

bounce_tunnel() {
    [ -n "$WG_IFACE" ] || return 0
    logger -t wg-watchdog "WireGuard $WG_IFACE needs a restart (fail_count=$FAIL_COUNT); bouncing $WG_IFACE"
    ifdown "$WG_IFACE" >/dev/null 2>&1
    sleep 2
    ifup "$WG_IFACE" >/dev/null 2>&1
    N=0
    while [ "$N" -lt 6 ]; do
        sleep 2
        N=$((N + 1))
        if wg_route_up && wg_handshake_fresh && dns_works_port "$ADGUARD_IP" "$ADGUARD_PORT"; then
            return 0
        fi
    done
    return 1
}

primary_healthy() {
    case "$MODE" in
        doh)
            restart_doh_once || true
            pgrep -f '[/]usr/sbin/https-dns-proxy' >/dev/null 2>&1 || return 1
            dns_works_port 127.0.0.1 5053
            ;;
        adguard_local)
            if [ -n "$ADGUARD_IP" ] && [ "$ADGUARD_IP" != "127.0.0.1" ]; then
                dns_works_port "$ADGUARD_IP" "$ADGUARD_PORT"
            else
                restart_local_adguard_once || true
                pgrep -f '[/](opt/AdGuardHome/)?AdGuardHome' >/dev/null 2>&1 || return 1
                dns_works_port 127.0.0.1 "$ADGUARD_PORT"
            fi
            ;;
        adguard_vps)
            wg_route_up || return 1
            if [ "$STATE" = "fallback" ]; then
                wg_handshake_fresh || return 1
            fi
            dns_works_port "$ADGUARD_IP" "$ADGUARD_PORT"
            ;;
        *)
            return 1
            ;;
    esac
}

is_mesh_node() {
    [ "$(uci -q get openhome_mesh.state.role 2>/dev/null)" = "node" ]
}

read_cfg
if ! is_mesh_node && [ -r "$SERVERS_FILE" ] && [ -n "$PRIMARY_LINE" ] && [ "$(cat "$SERVERS_FILE" 2>/dev/null)" != "$PRIMARY_LINE" ]; then
    STATE="fallback"
fi
if ! is_mesh_node; then
    write_state
fi

while true; do
    if is_mesh_node; then
        FAIL_COUNT=0
        RECOVER_COUNT=0
        sleep 30
        continue
    fi
    read_cfg
    if [ -z "$MODE" ]; then
        sleep 30
        continue
    fi

    if primary_healthy; then
        FAIL_COUNT=0
        if [ "$STATE" = "fallback" ]; then
            RECOVER_COUNT=$((RECOVER_COUNT + 1))
            NOW=$(date +%s)
            if [ "$RECOVER_COUNT" -ge "$RECOVER_THRESHOLD" ] && [ $((NOW - LAST_SWITCH)) -ge "$RECOVER_COOLDOWN" ]; then
                RECOVER_COUNT=0
                set_servers_primary
            else
                write_state
            fi
        else
            set_servers_primary
        fi
    else
        RECOVER_COUNT=0
        FAIL_COUNT=$((FAIL_COUNT + 1))
        if [ "$FAIL_COUNT" -ge "$FAIL_THRESHOLD" ]; then
            if [ "$STATE" != "fallback" ]; then
                set_servers_fallback
            else
                write_state
            fi

            if [ "$MODE" = "adguard_vps" ]; then
                NEED_BOUNCE=0
                if ! wg_route_up || ! wg_handshake_fresh; then
                    NEED_BOUNCE=1
                fi
                if [ "$FAIL_COUNT" -ge "$ADGUARD_DOWN_BOUNCE" ]; then
                    NEED_BOUNCE=1
                fi
                if [ "$NEED_BOUNCE" -eq 1 ] && wan_ok; then
                    NOW=$(date +%s)
                    if [ $((NOW - LAST_BOUNCE)) -ge "$BOUNCE_COOLDOWN" ]; then
                        LAST_BOUNCE="$NOW"
                        bounce_tunnel || true
                    fi
                fi
            fi
        else
            write_state
        fi
    fi

    if [ "$STATE" = "fallback" ]; then
        sleep "$FALLBACK_INTERVAL"
    else
        sleep "$CHECK_INTERVAL"
    fi
done
