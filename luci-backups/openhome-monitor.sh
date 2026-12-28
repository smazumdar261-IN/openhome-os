#!/bin/sh
# OpenHome OS hardware monitor.
# Logs a warning when the SoC runs hot or one CPU core stays pinned.
# Logs an emergency alert and reboots when the critical temperature is reached.
# It never opens /dev/watchdog, so the procd hardware watchdog keeps its role.

TAG=openhome-monitor
STATE=/tmp/openhome-monitor.state
LOCK=/var/lock/openhome-monitor.lock

# Only one monitor at a time. A stale lock from a killed process is taken over.
if ! mkdir "$LOCK" 2>/dev/null; then
    OTHER="$(cat "$LOCK/pid" 2>/dev/null)"
    if [ -n "$OTHER" ] && kill -0 "$OTHER" 2>/dev/null; then exit 0; fi
    rm -rf "$LOCK"
    mkdir "$LOCK" 2>/dev/null || exit 0
fi
echo $$ > "$LOCK/pid"
trap 'rm -rf "$LOCK"' EXIT
HIGH=/tmp/openhome-monitor.high
CACHE=/tmp/openhome-monitor.cache

get_opt() {
    v="$(uci -q get "openhome.monitor.$1" 2>/dev/null)"
    case "$v" in
        ''|*[!0-9]*) echo "$2" ;;
        *) echo "$v" ;;
    esac
}

TEMP_WARN=$(get_opt temp_warn 75)
TEMP_CRIT=$(get_opt temp_critical 85)
CPU_HIGH=$(get_opt cpu_high 95)
CPU_SECS=$(get_opt cpu_high_secs 120)
SAMPLE=$(get_opt interval 30)
[ "$SAMPLE" -ge 10 ] || SAMPLE=30
[ "$TEMP_CRIT" -gt "$TEMP_WARN" ] || TEMP_CRIT=85

log_warn() { logger -t "$TAG" -p daemon.warn "$1"; }

write_state() {
    printf 'temp=%s\n' "$1" > "$STATE"
    printf 'zone=%s\n' "$2" >> "$STATE"
    printf 'last_alert=%s\n' "$3" >> "$STATE"
    printf 'last_alert_at=%s\n' "$4" >> "$STATE"
    printf 'irqbalance=%s\n' "$5" >> "$STATE"
}

irqbalance_on() {
    [ "$(uci -q get irqbalance.@irqbalance[0].enabled 2>/dev/null)" = "1" ]
}

max_temp() {
    MAXT=0
    MAXZ=""
    for z in /sys/class/thermal/thermal_zone*; do
        [ -r "$z/temp" ] || continue
        t="$(cat "$z/temp" 2>/dev/null)"
        case "$t" in ''|*[!0-9-]*) continue ;; esac
        c=$((t / 1000))
        if [ "$c" -gt "$MAXT" ]; then
            MAXT=$c
            MAXZ="$(cat "$z/type" 2>/dev/null)"
        fi
    done
}

cpu_snapshot() {
    awk '/^cpu[0-9]+ /{ tot=0; for (i=2; i<=NF; i++) tot+=$i; printf "%s %s %s\n", $1, tot, $5 }' /proc/stat
}

# Compare two snapshots and print "cpuN usage" for each core.
cpu_usage() {
    cpu_snapshot > "$CACHE.1"
    sleep 5
    cpu_snapshot > "$CACHE.2"
    awk 'NR==FNR { t1[$1]=$2; i1[$1]=$3; next }
         { dt=$2-t1[$1]; di=$3-i1[$1]; if (dt > 0) printf "%s %d\n", $1, int((dt-di)*100/dt) }' \
        "$CACHE.1" "$CACHE.2"
}

LAST_ALERT=""
LAST_ALERT_AT=0

while true; do
    max_temp

    IRQ_ON=0
    irqbalance_on && IRQ_ON=1

    # --- temperature warning, at most one log line per 10 minutes
    NOW=$(date +%s)
    if [ "$MAXT" -ge "$TEMP_WARN" ] && [ "$MAXT" -lt "$TEMP_CRIT" ]; then
        if [ $((NOW - LAST_ALERT_AT)) -ge 600 ] || [ "$LAST_ALERT" != "temperature" ]; then
            log_warn "SoC temperature ${MAXT}C (${MAXZ}) is above the ${TEMP_WARN}C warning level. Check airflow and vents."
            LAST_ALERT="temperature"
            LAST_ALERT_AT=$NOW
        fi
    fi

    # --- critical temperature: log, sync, reboot once
    if [ "$MAXT" -ge "$TEMP_CRIT" ] && [ ! -e /tmp/openhome-monitor.rebooted ]; then
        logger -t "$TAG" -p daemon.crit "SoC temperature ${MAXT}C reached the ${TEMP_CRIT}C safety limit. Rebooting now to protect the hardware."
        : > /tmp/openhome-monitor.rebooted
        LAST_ALERT="critical-reboot"
        LAST_ALERT_AT=$NOW
        write_state "$MAXT" "$MAXZ" "$LAST_ALERT" "$LAST_ALERT_AT" "$IRQ_ON"
        sync
        reboot
        exit 0
    fi

    # --- pinned CPU core, only while irqbalance is active
    if [ "$IRQ_ON" = "1" ]; then
        : > "$CACHE.new"
        cpu_usage | while read -r core pct; do
            idx="${core#cpu}"
            [ "$pct" -ge "$CPU_HIGH" ] || { echo "$core 0" >> "$CACHE.new"; continue; }
            prev=0
            [ -r "$HIGH" ] && prev="$(awk -v c="$core" '$1==c {print $2}' "$HIGH")"
            total=$(( ${prev:-0} + SAMPLE ))
            echo "$core $total" >> "$CACHE.new"
            if [ "$total" -ge "$CPU_SECS" ]; then
                log_warn "CPU core ${idx} has stayed at ${pct}% for over ${CPU_SECS} seconds while irqbalance is active. A driver or process may be stuck."
                echo "$core 0" >> "$CACHE.new"
            fi
        done
        [ -s "$CACHE.new" ] && mv "$CACHE.new" "$HIGH" || : > "$HIGH"
    else
        : > "$HIGH"
    fi

    write_state "$MAXT" "$MAXZ" "$LAST_ALERT" "$LAST_ALERT_AT" "$IRQ_ON"

    # Keep internet/DNS status LED fresh without adding an extra background daemon.
    if [ "$(uci -q get openhome.led.mode 2>/dev/null || echo auto)" != "manual" ]; then
        _nc_at=0
        [ -r /tmp/openhome-net.state ] && _nc_at=$(sed -n 's/^checked_at=//p' /tmp/openhome-net.state 2>/dev/null | head -n1)
        case "$_nc_at" in ''|*[!0-9]*) _nc_at=0 ;; esac
        if [ $((NOW - _nc_at)) -ge 25 ] && [ -x /usr/sbin/openhome-netcheck ]; then
            /usr/sbin/openhome-netcheck >/dev/null 2>&1 &
        elif [ -x /usr/sbin/openhome-led-sync ]; then
            /usr/sbin/openhome-led-sync >/dev/null 2>&1 || true
        fi
    fi

    sleep "$SAMPLE"
done
