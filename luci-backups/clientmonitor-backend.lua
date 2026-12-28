#!/usr/bin/lua
local json = require "luci.jsonc"
local uci = require("uci").cursor()

local action = arg[1]
local target_mac = arg[2]
local requested_period = "current"
if action == "list" then
    requested_period = arg[2] or "current"
elseif not action or action == "" then
    requested_period = "current"
elseif action == "7d" or action == "15d" or action == "1m" or action == "6m" or action == "current" then
    requested_period = action
end
if requested_period == "" then requested_period = "current" end

local BASELINE_FILE = "/etc/clientmonitor_baseline.json"
local BLOCKED_FILE  = "/etc/clientmonitor_blocked.json"
local SETTINGS_FILE = "/etc/clientmonitor_settings.json"
local APPROVED_FILE = "/etc/clientmonitor_approved.json"
local HISTORY_FILE  = "/etc/clientmonitor_history.json"
local NAMES_FILE    = "/etc/clientmonitor_names.json"
local ICONS_FILE    = "/etc/clientmonitor_icons.json"
local VENDORS_FILE  = "/etc/clientmonitor_vendors.json"
local CACHE_FILE    = "/tmp/clientmonitor_cache.json"
local LIVE_FILE     = "/tmp/clientmonitor_live.json"

-- Live per-device throughput (bytes/second).
-- nlbwmon counters stop moving while flow offloading is on, so read the sources that still count:
--   Wi-Fi  -> per-station rx/tx bytes from iw
--   wired  -> per-LAN-port byte counters, mapped to MACs through the bridge FDB
local function sh_lines(cmd)
    local out = {}
    local p = io.popen(cmd, "r")
    if p then
        for line in p:lines() do out[#out + 1] = line end
        p:close()
    end
    return out
end

local function read_num(path)
    local f = io.open(path, "r")
    if not f then return nil end
    local v = tonumber(f:read("*l"))
    f:close()
    return v
end

-- rx = bytes the router received from the station (upload), tx = bytes sent to it (download)
local function wifi_counters()
    local out = {}
    local mac = nil
    for _, line in ipairs(sh_lines('for d in /sys/class/net/phy*-ap*; do iw dev "${d##*/}" station dump 2>/dev/null; done')) do
        local m = line:match("^Station%s+([%x:]+)")
        if m then
            mac = m:lower()
            out[mac] = out[mac] or { rx = 0, tx = 0 }
        elseif mac then
            local rb = line:match("^%s*rx bytes:%s*(%d+)")
            local tb = line:match("^%s*tx bytes:%s*(%d+)")
            if rb then out[mac].rx = out[mac].rx + tonumber(rb) end
            if tb then out[mac].tx = out[mac].tx + tonumber(tb) end
        end
    end
    return out
end

-- bridge port number -> interface name (lan1..lan4, phy0-ap0, ...)
local function port_names()
    local by_no, name_no = {}, {}
    -- port_no is printed in hex (0x1, 0x3, ...) on this kernel; accept decimal too
    for _, line in ipairs(sh_lines('for d in /sys/class/net/*; do [ -r "$d/brport/port_no" ] && echo "$(cat "$d/brport/port_no") ${d##*/}"; done')) do
        local hexno, name = line:match("^0x(%x+)%s+(%S+)")
        local num = hexno and tonumber(hexno, 16) or nil
        if not num then
            local decno, dname = line:match("^(%d+)%s+(%S+)")
            if decno then num, name = tonumber(decno), dname end
        end
        if num and name then
            by_no[num] = name
            name_no[name] = num
        end
    end
    return by_no, name_no
end

-- Fractional uptime gives a sub-second delta, so the first live poll can show a
-- real rate instead of a same-second zero.
local function sys_uptime()
    local f = io.open("/proc/uptime", "r")
    if not f then return os.time() end
    local line = f:read("*l")
    f:close()
    return tonumber((line or ""):match("^(%d+%.?%d*)")) or os.time()
end

local MIN_DT = 0.3   -- shorter delta: reuse the last real rate, do not report a spike
local MAX_DT = 120   -- longer gap: start a new baseline instead of averaging it
local MAP_TTL = 6    -- the bridge port map changes rarely; reuse it for a few ticks

-- Returns speeds, measured, secs.
--   measured = false -> there is no delta baseline yet, so the caller must show
--   "Measuring..." (or its cached value) instead of 0.
local function sample_rates()
    local speeds = {}
    local now = os.time()
    local now_u = sys_uptime()
    local prev, prev_t = nil, 0
    local f = io.open(LIVE_FILE, "r")
    if f then
        local content = f:read("*a")
        f:close()
        local parsed = content and content ~= "" and json.parse(content)
        if parsed and parsed.t then
            prev = parsed
            prev_t = tonumber(parsed.t) or 0
        end
    end
    local prev_u = prev and tonumber(prev.u) or nil

    local wifi = wifi_counters()
    -- The port map (bridge MAC -> LAN port) and its port numbers change only when a
    -- cable is plugged or a device drops. Reuse the cached copy for a few ticks, so a
    -- 1.5 s poll runs one shell (iw) instead of three.
    local mac_port, map_t
    if prev and prev.mac_port and prev.map_t and (now_u - (tonumber(prev.map_t) or 0)) < MAP_TTL then
        mac_port, map_t = prev.mac_port, tonumber(prev.map_t)
    else
        local by_no = port_names()
        mac_port, map_t = {}, now_u
        for _, line in ipairs(sh_lines("brctl showmacs br-lan 2>/dev/null")) do
            local pno, bmac, local_ = line:match("^%s*(%d+)%s+([%x:]+)%s+(%a+)")
            if pno and bmac and local_ == "no" then
                local name = by_no[tonumber(pno)]
                if name and name:match("^lan") then mac_port[bmac:lower()] = name end
            end
        end
    end
    -- Only LAN ports that carry a mapped MAC can have traffic; read just those counters.
    local ports = {}
    for _, name in pairs(mac_port) do
        if not ports[name] then
            local rx = read_num("/sys/class/net/" .. name .. "/statistics/rx_bytes")
            local tx = read_num("/sys/class/net/" .. name .. "/statistics/tx_bytes")
            if rx and tx then ports[name] = { rx = rx, tx = tx } end
        end
    end

    local dt = now_u - (prev_u or prev_t)
    if prev and not prev_u then dt = now - prev_t end
    -- The list view and the live poll share this sample. Reuse the last real result for a
    -- very short window instead of dividing a few bytes by a near-zero time delta.
    if prev and dt >= 0 and dt < MIN_DT then
        return prev.speeds or {}, prev.measured == true, dt
    end
    local measured = prev ~= nil and dt >= MIN_DT and dt <= MAX_DT
    if measured then
        for mac, cur in pairs(wifi) do
            local old = prev.wifi and prev.wifi[mac]
            if old then
                local down = math.max(0, (cur.tx or 0) - (tonumber(old.tx) or 0))
                local up = math.max(0, (cur.rx or 0) - (tonumber(old.rx) or 0))
                speeds[mac] = { rx = math.floor(down / dt), tx = math.floor(up / dt) }
            end
        end
        -- Count wired devices per port so a shared port is split between them
        local per_port = {}
        for _, name in pairs(mac_port) do per_port[name] = (per_port[name] or 0) + 1 end
        for mac, name in pairs(mac_port) do
            local cur, old = ports[name], prev.ports and prev.ports[name]
            if cur and old then
                local n = math.max(1, per_port[name] or 1)
                local down = math.max(0, (cur.tx or 0) - (tonumber(old.tx) or 0))
                local up = math.max(0, (cur.rx or 0) - (tonumber(old.rx) or 0))
                speeds[mac] = { rx = math.floor(down / dt / n), tx = math.floor(up / dt / n) }
            end
        end
    end

    local snapshot = { t = now, u = now_u, measured = measured, wifi = {}, ports = {}, mac_port = mac_port, map_t = map_t, speeds = speeds }
    for mac, cur in pairs(wifi) do snapshot.wifi[mac] = { rx = cur.rx, tx = cur.tx } end
    for name, cur in pairs(ports) do snapshot.ports[name] = { rx = cur.rx, tx = cur.tx } end
    local w = io.open(LIVE_FILE, "w")
    if w then
        w:write(json.stringify(snapshot))
        w:close()
    end
    return speeds, measured, dt
end

-- Read-only helper for getClients ("list") so listing devices never overwrites
-- LIVE_FILE's baseline timestamps and never triggers dt < MIN_DT collisions in getLive.
local function read_cached_rates()
    local f = io.open(LIVE_FILE, "r")
    if not f then return {} end
    local content = f:read("*a")
    f:close()
    local parsed = content and content ~= "" and json.parse(content)
    if not parsed or type(parsed.speeds) ~= "table" then return {} end
    local age = sys_uptime() - (tonumber(parsed.u) or 0)
    if parsed.u and age >= 0 and age <= MAX_DT then
        return parsed.speeds
    end
    if not parsed.u and parsed.t and (os.time() - (tonumber(parsed.t) or 0)) <= MAX_DT then
        return parsed.speeds
    end
    return {}
end


-- Dynamically detect ALL local MACs, WAN devices, WAN IPs, WAN subnets, WAN gateway MACs, and router interface IPs
local local_macs = {}
local p_if = io.popen("cat /sys/class/net/*/address 2>/dev/null", "r")
if p_if then
    for lmac in p_if:lines() do
        local clean = lmac:match("^([%x:]+)$")
        if clean then
            local_macs[clean:lower()] = true
        end
    end
    p_if:close()
end

local wan_devs = { wan = true }
local wan_ips = {}
local wan_subnets = {}
local wan_macs = {}
local router_ips = {}

local p_route = io.popen("ip -4 route 2>/dev/null", "r")
if p_route then
    for line in p_route:lines() do
        local gw, dev = line:match("^default via (%d+%.%d+%.%d+%.%d+) dev (%S+)")
        if gw and dev then
            wan_devs[dev] = true
            wan_ips[gw] = true
        end
        local subnet, sdev = line:match("^(%d+%.%d+%.%d+)%.%d+/%d+ dev (%S+)")
        if subnet and sdev and (wan_devs[sdev] or sdev == "wan") then
            wan_subnets[subnet] = true
        end
    end
    p_route:close()
end

local p_addr = io.popen("ip -4 addr 2>/dev/null", "r")
if p_addr then
    for line in p_addr:lines() do
        local ip, dev = line:match("inet (%d+%.%d+%.%d+%.%d+)/%d+.*scope.- (%S+)")
        if ip then
            router_ips[ip] = true
            if dev and wan_devs[dev] then
                wan_ips[ip] = true
                local prefix = ip:match("^(%d+%.%d+%.%d+)%.")
                if prefix then wan_subnets[prefix] = true end
            end
        end
    end
    p_addr:close()
end

local p_arp_wan = io.popen("cat /proc/net/arp 2>/dev/null", "r")
if p_arp_wan then
    for line in p_arp_wan:lines() do
        local a_ip, a_flags, a_mac, a_dev = line:match("(%d+%.%d+%.%d+%.%d+)%s+%w+%s+(%w+)%s+([%x:]+)%s+[%*%s]+%s+(%S+)")
        if a_ip and a_mac and (wan_devs[a_dev] or wan_ips[a_ip]) then
            wan_macs[a_mac:lower()] = true
            wan_ips[a_ip] = true
        end
    end
    p_arp_wan:close()
end

local function is_wan_or_router(ip, mac)
    if mac then
        local cm = mac:lower()
        if local_macs[cm] or wan_macs[cm] then
            return true
        end
    end
    if ip and ip ~= "" and ip ~= "-" then
        if router_ips[ip] or wan_ips[ip] then
            return true
        end
        if ip:find("^fd") or ip:find("^fe80") or ip:find("^127%.") or ip:find("^169%.254%.") then
            return true
        end
        local prefix = ip:match("^(%d+%.%d+%.%d+)%.")
        if prefix and wan_subnets[prefix] then
            return true
        end
    end
    return false
end

local function load_history()
    local f = io.open(CACHE_FILE, "r")
    if not f then
        f = io.open(HISTORY_FILE, "r")
    end
    local hist = { daily = {}, last_raw = {}, last_disk_save = 0 }
    if f then
        local content = f:read("*a")
        f:close()
        if content and content ~= "" then
            local parsed = json.parse(content)
            if parsed and type(parsed.daily) == "table" then
                hist = parsed
                hist.daily = hist.daily or {}
                hist.last_raw = hist.last_raw or {}
                hist.last_disk_save = tonumber(hist.last_disk_save) or 0
            end
        end
    end
    return hist
end

local function save_history(hist, force_disk)
    local now = os.time()
    local str = json.stringify(hist)
    local f_cache = io.open(CACHE_FILE, "w")
    if f_cache then
        f_cache:write(str)
        f_cache:close()
    end

    if force_disk or (now - (hist.last_disk_save or 0) >= 300) then
        hist.last_disk_save = now
        local cutoff_time = now - (185 * 86400)
        local cutoff_date = os.date("%Y-%m-%d", cutoff_time)
        for date_str, _ in pairs(hist.daily) do
            if date_str < cutoff_date then
                hist.daily[date_str] = nil
            end
        end
        local f_disk = io.open(HISTORY_FILE, "w")
        if f_disk then
            f_disk:write(json.stringify(hist))
            f_disk:close()
        end
    end
end

local function update_history_with_raw(hist, raw_counters)
    local today = os.date("%Y-%m-%d")
    hist.daily[today] = hist.daily[today] or {}
    local is_first_run = (next(hist.last_raw) == nil and next(hist.daily[today]) == nil)

    for mac, cur in pairs(raw_counters) do
        local prev = hist.last_raw[mac]
        local delta_rx = 0
        local delta_tx = 0

        if is_first_run then
            delta_rx = cur.rx
            delta_tx = cur.tx
        elseif prev then
            if cur.rx >= prev.rx and cur.tx >= prev.tx then
                delta_rx = cur.rx - prev.rx
                delta_tx = cur.tx - prev.tx
            else
                delta_rx = cur.rx
                delta_tx = cur.tx
            end
        else
            delta_rx = cur.rx
            delta_tx = cur.tx
        end

        if delta_rx > 0 or delta_tx > 0 then
            hist.daily[today][mac] = hist.daily[today][mac] or { rx = 0, tx = 0 }
            hist.daily[today][mac].rx = (hist.daily[today][mac].rx or 0) + delta_rx
            hist.daily[today][mac].tx = (hist.daily[today][mac].tx or 0) + delta_tx
        end
    end

    hist.last_raw = raw_counters
    save_history(hist, false)
end

local function parse_date_to_time(date_str)
    if not date_str then return nil end
    local y, m, d = date_str:match("^(%d%d%d%d)%-(%d%d)%-(%d%d)$")
    if y and m and d then
        return os.time({ year = tonumber(y), month = tonumber(m), day = tonumber(d), hour = 0, min = 0, sec = 0 })
    end
    return nil
end

local function get_period_totals(hist, period, raw_counters, baseline, day0_date)
    -- Trailing windows: 7d/15d/1m/6m always mean "the last N calendar days including today",
    -- independent of settings.day0_date. If less history exists than the window, the label
    -- says how many days are actually recorded instead of pretending the window is full.
    local period_stats = {}
    local period_label = "Current Session"
    local period_completed = true
    local now = os.time()
    local t = os.date("*t", now)

    local first_date = nil
    for d, _ in pairs(hist.daily or {}) do
        if type(d) == "string" and d:match("^%d%d%d%d%-%d%d%-%d%d$") and (not first_date or d < first_date) then
            first_date = d
        end
    end
    local first_time = first_date and parse_date_to_time(first_date) or nil
    local data_days = 1
    if first_time then
        data_days = math.max(1, math.floor((now - first_time) / 86400) + 1)
    end

    local windows = {
        ["7d"]  = { days = 7,   name = "Last 7 Days" },
        ["15d"] = { days = 15,  name = "Last 15 Days" },
        ["1m"]  = { days = 30,  name = "Last 30 Days (1 Month)" },
        ["6m"]  = { days = 180, name = "Last 180 Days (6 Months)" },
    }
    local win = windows[period]

    if win then
        local target_days = win.days
        period_completed = data_days >= target_days
        if period_completed then
            period_label = win.name
        else
            period_label = string.format("%s · %d day%s recorded so far", win.name, data_days, data_days == 1 and "" or "s")
        end
        -- Step by calendar day at noon so DST changes can never skip or repeat a date.
        for i = 0, target_days - 1 do
            local day_str = os.date("%Y-%m-%d", os.time({ year = t.year, month = t.month, day = t.day - i, hour = 12 }))
            local day_data = hist.daily and hist.daily[day_str]
            if day_data then
                for mac, d in pairs(day_data) do
                    if not period_stats[mac] then
                        period_stats[mac] = { rx = 0, tx = 0 }
                    end
                    period_stats[mac].rx = period_stats[mac].rx + (d.rx or 0)
                    period_stats[mac].tx = period_stats[mac].tx + (d.tx or 0)
                end
            end
        end
        return period_stats, period, period_label, period_completed, math.min(data_days, target_days), first_date or os.date("%Y-%m-%d")
    end

    period = "current"
    period_label = "Current Session"
    for mac, cur in pairs(raw_counters) do
        local base_rx = (baseline[mac] and baseline[mac].rx) or 0
        local base_tx = (baseline[mac] and baseline[mac].tx) or 0
        period_stats[mac] = {
            rx = math.max(0, cur.rx - base_rx),
            tx = math.max(0, cur.tx - base_tx)
        }
    end
    return period_stats, period, period_label, true, data_days, first_date or os.date("%Y-%m-%d")
end

local function load_settings()
    local s = { auto_quarantine = false, day0_date = os.date("%Y-%m-01") }
    local f = io.open(SETTINGS_FILE, "r")
    if f then
        local content = f:read("*a")
        f:close()
        if content and content ~= "" then
            local parsed = json.parse(content)
            if parsed then
                if parsed.auto_quarantine ~= nil then
                    s.auto_quarantine = (parsed.auto_quarantine == true or parsed.auto_quarantine == "true" or parsed.auto_quarantine == "1" or parsed.auto_quarantine == 1)
                end
                if parsed.day0_date and type(parsed.day0_date) == "string" and parsed.day0_date:match("^%d%d%d%d%-%d%d%-%d%d$") then
                    s.day0_date = parsed.day0_date
                end
            end
        end
    end
    if not s.day0_date or s.day0_date == "" then
        s.day0_date = os.date("%Y-%m-01")
    end
    return s
end

local function save_settings(s)
    local f = io.open(SETTINGS_FILE, "w")
    if f then
        f:write(json.stringify(s))
        f:close()
    end
end

local function load_approved_map()
    local map = {}
    local f = io.open(APPROVED_FILE, "r")
    if f then
        local content = f:read("*a")
        f:close()
        if content and content ~= "" then
            map = json.parse(content) or {}
        end
    end
    return map
end

local function save_approved_map(map)
    local f = io.open(APPROVED_FILE, "w")
    if f then
        f:write(json.stringify(map))
        f:close()
    end
end

-- Helpers: Load and save custom display names (without touching UCI static DHCP leases)
local function load_names_map()
    local map = {}
    local f = io.open(NAMES_FILE, "r")
    if f then
        local content = f:read("*a")
        f:close()
        if content and content ~= "" then
            local parsed = json.parse(content)
            if type(parsed) == "table" then
                for k, v in pairs(parsed) do
                    if type(v) == "string" and v ~= "" then
                        map[tostring(k):lower()] = v
                    end
                end
            end
        end
    end
    return map
end

local function save_names_map(map)
    local f = io.open(NAMES_FILE, "w")
    if f then
        f:write(json.stringify(map))
        f:close()
    end
end

-- ===== Device icon categories =============================================================
-- 14 fixed categories. An icon is either auto-detected (hostname, DHCP vendor class, MAC OUI)
-- or chosen by the user. Manual choices win and are stored by normalized MAC so they survive
-- DHCP renewal and reboot.
local ICON_KINDS = {
    mobile = true, tablet = true, laptop = true, desktop = true, tv = true, tv_stick = true,
    console = true, speaker = true, camera = true, printer = true, nas = true, router = true,
    ap = true, iot = true, smart_device = true, watch = true, generic = true,
    ac = true, fridge = true, smart_plug = true, smart_light = true,
    washing_machine = true, smart_fan = true,
}

-- aa:bb:cc:dd:ee:ff, lowercase, colons. Returns nil when the input is not a MAC.
local function normalize_mac(mac)
    if type(mac) ~= "string" then return nil end
    local s = mac:lower():gsub("%-", ":")
    local parts = {}
    for p in s:gmatch("[%x]+") do
        if #p > 2 then return nil end
        parts[#parts + 1] = string.format("%02x", tonumber(p, 16) or 0)
    end
    if #parts ~= 6 then return nil end
    return table.concat(parts, ":")
end

local function load_icons_map()
    local map = {}
    local f = io.open(ICONS_FILE, "r")
    if f then
        local content = f:read("*a")
        f:close()
        if content and content ~= "" then
            local parsed = json.parse(content)
            if type(parsed) == "table" then
                for k, v in pairs(parsed) do
                    local nm = normalize_mac(k)
                    if nm and type(v) == "string" and ICON_KINDS[v] then
                        if v == "smart_device" then v = "iot" end
                        map[nm] = v
                    end
                end
            end
        end
    end
    return map
end

local function save_icons_map(map)
    local f = io.open(ICONS_FILE, "w")
    if f then
        f:write(json.stringify(map))
        f:close()
    end
end

-- DHCP vendor class (option 60) captured by the dnsmasq hotplug hook, keyed by normalized MAC.
local function load_vendors_map()
    local map = {}
    local f = io.open(VENDORS_FILE, "r")
    if f then
        local content = f:read("*a")
        f:close()
        if content and content ~= "" then
            local parsed = json.parse(content)
            if type(parsed) == "table" then
                for k, v in pairs(parsed) do
                    local nm = normalize_mac(k)
                    if nm and type(v) == "string" then map[nm] = v end
                end
            end
        end
    end
    return map
end

local function save_vendors_map(map)
    local f = io.open(VENDORS_FILE, "w")
    if f then
        f:write(json.stringify(map))
        f:close()
    end
end

-- MAC OUI (first 3 bytes) -> device category. Vendor prefixes only, no per-device names.
local OUI_GROUPS = {
    mobile  = { "00:1b:63","00:03:93","00:0a:27","00:0d:93","00:17:f2","00:1e:c2","00:23:df","00:25:00","00:26:bb","3c:07:54","60:33:4b","7c:d1:c3","a4:83:e7","f0:18:98","00:12:fb","00:15:99","00:16:32","00:1d:25","00:21:19","00:23:39","08:37:3d","34:23:ba","5c:0a:5b","78:1f:db","84:25:db","c0:bd:d1","e8:50:8b","d0:22:be","00:9e:c8","0c:1d:af","28:6c:07","34:ce:00","50:8f:4c","64:b4:73","78:11:dc","98:fa:e3","74:23:44","00:18:82","00:25:9e","04:bd:70","0c:37:dc","10:47:80","24:69:a5","48:db:50","5c:7d:5e","78:f5:fd","88:53:95","ac:e2:15","e0:24:7f","64:a2:f9","c0:ee:fb","94:65:2d","9c:28:ef" },
    tablet  = { "e0:b9:ba","f0:99:bf","a4:5e:60","7c:61:66","08:00:27" },
    laptop  = { "3c:5a:b4","94:eb:2c","f4:f5:d8","da:a1:19","54:60:09","6c:ad:f8" },
    desktop = { "00:12:5a","00:15:5d","00:17:fa","00:1d:d8","28:18:78","7c:1e:52","98:5f:d3","c8:3f:26","00:1b:78","00:1f:29","3c:d9:2b","6c:3b:6b","94:57:a5","9c:b6:54","b0:5a:da","d4:85:64","ec:b1:d7","f4:ce:46","00:14:22","00:21:9b","18:03:73","24:b6:fd","34:17:eb","44:a8:42","5c:f9:dd","b0:83:fe","d0:67:e5","f8:bc:12","00:12:fe","20:16:d8","28:d2:44","3c:97:0e","54:ee:75","68:f7:28","74:e5:43","c8:5b:76","e8:6a:64" },
    tv      = { "00:0d:4b","08:05:81","20:f1:9c","2c:aa:8e","ac:3a:7a","b0:a7:37","cc:6d:a0","d8:31:34","dc:3a:5e","00:1c:62","00:24:83","04:1b:ba","10:f9:6f","2c:54:cf","3c:cd:5d","58:3f:54","6c:40:08","a8:16:b2","c4:36:6c","cc:2d:1b","00:bb:3a","0c:47:c9","34:d2:70","40:b4:cd","44:65:0d","50:dc:e7","68:37:e9","74:c2:46","84:d6:d0","f0:27:2d","fc:65:de" },
    console = { "00:09:bf","00:17:ab","58:bd:a3","78:a2:a0","98:b6:e9","9c:e6:35","b8:ae:6e","e0:0c:7f","e8:4e:ce","60:45:bd","00:04:1f","00:13:15","00:1d:ba","00:24:8c","30:f9:ed","54:42:49","78:84:3c","fc:0f:e6" },
    speaker = { "00:0e:58","34:7e:5c","48:a6:b8","5c:aa:fd","78:28:ca","b8:e9:37" },
    camera  = { "00:80:f0","2c:aa:8e","3c:ef:8c","44:19:b6","58:8f:cf","68:57:2d","9c:8e:cd","bc:32:5f","c0:56:e3","ec:71:db" },
    printer = { "00:00:85","00:1e:8f","2c:9e:fc","88:87:17","f4:81:39","00:00:48","08:00:37","38:9d:92","a4:ee:57","d8:49:2f","00:80:77","30:05:5c","00:1b:a9" },
    nas     = { "00:11:32","90:09:d0","00:08:9b","24:5e:be" },
    router  = { "00:0a:eb","00:1d:0f","14:cc:20","3c:46:d8","50:c7:bf","a4:2b:b0","c0:4a:00","ec:08:6b","f4:f2:6d","00:09:5b","00:14:6c","00:1b:2f","20:4e:7f","2c:30:33","44:94:fc","a0:40:a0","c0:3f:0e","e0:46:9a","00:0c:6e","00:11:2f","00:1a:92","04:d4:c4","08:60:6e","1c:87:2c","2c:56:dc","38:d5:47","ac:9e:17","00:15:6d","04:18:d6","24:a4:3c","44:d9:e7","68:d7:9a","74:ac:b9","78:8a:20","80:2a:a8","dc:9f:db","f0:9f:c2" },
    iot     = { "24:0a:c4","24:6f:28","30:ae:a4","3c:61:05","3c:71:bf","5c:cf:7f","7c:9e:bd","84:cc:a8","a0:20:a6","ac:67:b2","b4:e6:2d","cc:50:e3","dc:4f:22","ec:fa:bc","b8:27:eb","dc:a6:32","e4:5f:01","2c:cf:67","34:ab:95","84:f3:eb","8c:aa:b5","c4:5b:be","d8:1f:12","10:d5:61","18:69:d8","84:e3:42","50:02:91","54:48:e6","60:01:94","68:c6:3a","a4:cf:12","e8:68:e7" },
    watch   = { "00:1b:dc","04:6c:59","1c:66:6d","2c:41:a1","60:c7:98","d4:7c:44","e8:9f:80" },
}

local OUI_KIND = {}
for kind, list in pairs(OUI_GROUPS) do
    for _, prefix in ipairs(list) do OUI_KIND[prefix] = kind end
end

local function icon_from_hostname(h)
    if h == "" or h == "unknown client" then return nil end
    -- Streaming sticks and HDMI dongles come before the full-TV check.
    if h:find("fire%s*%-?tv%s*%-?stick") or h:find("firetvstick") or h:find("firestick") or h:find("chromecast") or h:find("roku%s*%-?stick") or h:find("streaming%s*%-?stick") or h:find("tv%s*%-?stick") or h:find("mi%s*%-?box") or h:find("onn%s*%-?stick") or h:find("dongle") then return "tv_stick" end
    if h:find("appletv") or h:find("apple%-tv") or h:find("android%-?tv") or h:find("firetv") or h:find("fire%-tv") or h:find("roku") or h:find("bravia") or h:find("googletv") or h:find("smart%-?tv") or h:find("%f[%w]tv%f[%W]") then return "tv" end
    if h:find("playstation") or h:find("%f[%w]ps[45]%f[%W]") or h:find("xbox") or h:find("nintendo") or h:find("steamdeck") then return "console" end
    if h:find("homepod") or h:find("sonos") or h:find("speaker") or h:find("soundbar") or h:find("%f[%w]echo%f[%W]") or h:find("%f[%w]alexa%f[%W]") then return "speaker" end
    if h:find("camera") or h:find("ipcam") or h:find("ip%-cam") or h:find("%f[%w]nvr%f[%W]") or h:find("doorbell") or h:find("cctv") or h:find("webcam") then return "camera" end
    if h:find("printer") or h:find("epson") or h:find("officejet") or h:find("laserjet") or h:find("deskjet") or h:find("pixma") or h:find("%f[%w]hp%f[%W]") then return "printer" end
    if h:find("%f[%w]nas%f[%W]") or h:find("synology") or h:find("diskstation") or h:find("qnap") or h:find("readynas") or h:find("truenas") then return "nas" end
    -- Mesh nodes, extenders and access points come before the router check.
    if h:find("extender") or h:find("repeater") or h:find("mesh") or h:find("%f[%w]ap%f[%W]") or h:find("access%s*%-?point") or h:find("eero") or h:find("deco") or h:find("orbi") or h:find("unifi%s*ap") then return "ap" end
    if h:find("router") or h:find("openwrt") or h:find("unifi") or h:find("%f[%w]ubnt%f[%W]") then return "router" end
    if h:find("watch") or h:find("fitbit") or h:find("garmin") or h:find("mi%-?band") or h:find("%f[%w]band%d*%f[%W]") then return "watch" end
    if h:find("ipad") or h:find("tablet") or h:find("kindle") or h:find("galaxy%-?tab") or h:find("%f[%w]tab%d*%f[%W]") then return "tablet" end
    if h:find("macbook") or h:find("laptop") or h:find("notebook") or h:find("thinkpad") or h:find("ideapad") or h:find("zenbook") or h:find("vivobook") or h:find("ultrabook") or h:find("elitebook") or h:find("probook") or h:find("chromebook") or h:find("vaio") then return "laptop" end
    if h:find("desktop") or h:find("optiplex") or h:find("workstation") or h:find("imac") or h:find("mac%-?mini") or h:find("mac%-?studio") or h:find("%-pc%f[%W]") or h:find("^pc%-") or h:find("%f[%w]pc%f[%W]") then return "desktop" end
    if h:find("iphone") or h:find("android") or h:find("galaxy") or h:find("pixel") or h:find("redmi") or h:find("poco") or h:find("oneplus") or h:find("oppo") or h:find("vivo") or h:find("realme") or h:find("moto") or h:find("phone") or h:find("infinix") or h:find("tecno") or h:find("honor") then return "mobile" end
  -- Smart-home appliances: specific keywords first, then the generic IoT seeds.
    if h:find("daikin") or h:find("voltas") or h:find("lloyd") or h:find("lg%-?ac") or h:find("%f[%w]ac%f[%W]") or h:find("split%-?ac") or h:find("aircon") then return "ac" end
    if h:find("fridge") or h:find("refrigerator") then return "fridge" end
    if h:find("washing") or h:find("washer") or h:find("laundry") then return "washing_machine" end
    if h:find("atomberg") or h:find("purifier") or h:find("%f[%w]fan%f[%W]") then return "smart_fan" end
    if h:find("smart%-?plug") or h:find("plug") or h:find("socket") then return "smart_plug" end
    if h:find("bulb") or h:find("lamp") or h:find("smart%-?light") or h:find("wyze%-?light") or h:find("%f[%w]led%f[%W]") or h:find("led%-?bulb") or h:find("%f[%w]light%f[%W]") then return "smart_light" end
    if h:find("shelly") or h:find("tasmota") or h:find("tuya") or h:find("tapo") or h:find("kasa") or h:find("wled") or h:find("sonoff") or h:find("wipro") or h:find("syska") or h:find("esp32") or h:find("esp8266") or h:find("esp%_") or h:find("thermostat") or h:find("roborock") or h:find("vacuum") then return "iot" end
    return nil
end

local function icon_from_vendor(v)
    if v == "" then return nil end
    if v:find("android") then return "mobile" end
    if v:find("msft") or v:find("pxeclient") or v:find("microsoft") then return "desktop" end
    if v:find("sonos") then return "speaker" end
    if v:find("roku") or v:find("kodi") or v:find("boxee") then return "tv" end
    if v:find("playstation") or v:find("xbox") or v:find("nintendo") then return "console" end
    if v:find("hewlett") or v:find("%f[%w]hp%f[%W]") or v:find("epson") or v:find("canon") or v:find("brother") then return "printer" end
    if v:find("eero") or v:find("plume") then return "ap" end
    if v:find("cisco") or v:find("ubiquiti") or v:find("tp%-link") or v:find("mikrotik") then return "router" end
    if v:find("daikin") or v:find("voltas") or v:find("lloyd") then return "ac" end
    if v:find("atomberg") then return "smart_fan" end
    if v:find("shelly") or v:find("sonoff") or v:find("wipro") or v:find("syska") or v:find("tasmota") then return "iot" end
    if v:find("espressif") then return "iot" end
    if v:find("dhcpcd") or v:find("udhcp") or v:find("busybox") then return "iot" end
    return nil
end

-- Hostname, then DHCP vendor class, then MAC OUI. Falls back to generic.
local function detect_icon(mac, hostname, vendor)
    local kind = icon_from_hostname(tostring(hostname or ""):lower())
    if kind then return kind, "hostname" end
    kind = icon_from_vendor(tostring(vendor or ""):lower())
    if kind then return kind, "vendor" end
    local nm = normalize_mac(mac)
    if nm then
        local prefix = nm:sub(1, 8)
        if OUI_KIND[prefix] then return OUI_KIND[prefix], "oui" end
    end
    return "generic", "none"
end

-- Helpers: Load and save blocked map
local function load_blocked_map()
    local map = {}
    local f = io.open(BLOCKED_FILE, "r")
    if f then
        local content = f:read("*a")
        f:close()
        if content and content ~= "" then
            map = json.parse(content) or {}
        end
    end
    -- Also sync with existing UCI firewall DROP rules
    uci:foreach("firewall", "rule", function(s)
        if s.target == "DROP" and s.src_mac then
            for smac in s.src_mac:gmatch("[%x:]+") do
                smac = smac:lower()
                if not map[smac] then
                    map[smac] = {
                        mac = smac,
                        name = s.name and s.name:gsub("^Block_", ""):gsub("^BlockInput_", "") or "",
                        ip = "",
                        blocked_at = os.time()
                    }
                end
            end
        end
    end)
    return map
end

local function save_blocked_map(map)
    local f = io.open(BLOCKED_FILE, "w")
    if f then
        f:write(json.stringify(map))
        f:close()
    end
end

-- Synchronize persistent /etc/nftables.d/20-clientmonitor-block.nft with current blocked map
-- Discover all IPs (IPv4 and IPv6) associated with a MAC
local function get_all_ips_for_mac(mac)
    local ips = {}
    mac = mac:lower()

    local f = io.open("/tmp/dhcp.leases", "r")
    if f then
        for line in f:lines() do
            local _, l_mac, l_ip = line:match("^(%d+)%s+([%x:]+)%s+([%d%.]+)")
            if l_mac and l_mac:lower() == mac and l_ip then
                ips[l_ip] = true
            end
        end
        f:close()
    end

    f = io.open("/proc/net/arp", "r")
    if f then
        for line in f:lines() do
            local l_ip, _, _, l_mac = line:match("^([%d%.]+)%s+([%w]+)%s+([%w]+)%s+([%x:]+)")
            if l_mac and l_mac:lower() == mac and l_ip then
                ips[l_ip] = true
            end
        end
        f:close()
    end

    local p = io.popen("ip neigh show dev br-lan 2>/dev/null")
    if p then
        for line in p:lines() do
            local l_ip, l_mac = line:match("^([%w%.:]+)%s+dev%s+br%-lan%s+lladdr%s+([%x:]+)")
            if l_mac and l_mac:lower() == mac and l_ip then
                ips[l_ip] = true
            end
        end
        p:close()
    end

    return ips
end

-- Deauth and ban/unban on all hostapd APs (TP-Link instant drop / connect behavior)
local function hostapd_manage_sta(mac, is_block)
    mac = mac:lower()
    local p = io.popen("ubus list 'hostapd.*' 2>/dev/null")
    if p then
        for ap in p:lines() do
            ap = ap:match("^%s*(.-)%s*$")
            if ap and ap ~= "" then
                if is_block then
                    os.execute(string.format("ubus call %s del_client '{\"addr\":\"%s\", \"reason\":1, \"deauth\":true, \"ban_time\":86400000}' >/dev/null 2>&1", ap, mac))
                else
                    os.execute(string.format("ubus call %s del_client '{\"addr\":\"%s\", \"ban_time\":0}' >/dev/null 2>&1", ap, mac))
                    os.execute(string.format("ubus call %s del_client '{\"addr\":\"%s\", \"reason\":1, \"deauth\":true}' >/dev/null 2>&1", ap, mac))
                end
            end
        end
        p:close()
    end
end

-- Synchronize persistent /etc/nftables.d/20-clientmonitor-block.nft with current blocked map
local function sync_nftables_file(blocked_map)
    local elements = {}
    local ip_elements = {}
    local ip6_elements = {}

    for mac, data in pairs(blocked_map) do
        table.insert(elements, "        " .. mac:lower())
        local ips = get_all_ips_for_mac(mac)
        if data.ip and data.ip ~= "" and data.ip ~= "-" then
            ips[data.ip] = true
        end
        for tip, _ in pairs(ips) do
            if tip:find(":") then
                table.insert(ip6_elements, "        " .. tip)
            else
                table.insert(ip_elements, "        " .. tip)
            end
        end
    end

    local f = io.open("/etc/nftables.d/20-clientmonitor-block.nft", "w")
    if f then
        f:write("set clientmonitor_blocked {\n")
        f:write("    type ether_addr\n")
        f:write("    flags interval\n")
        if #elements > 0 then
            f:write("    elements = {\n")
            f:write(table.concat(elements, ",\n") .. "\n")
            f:write("    }\n")
        end
        f:write("}\n\n")

        f:write("set clientmonitor_blocked_ips {\n")
        f:write("    type ipv4_addr\n")
        f:write("    flags interval\n")
        if #ip_elements > 0 then
            f:write("    elements = {\n")
            f:write(table.concat(ip_elements, ",\n") .. "\n")
            f:write("    }\n")
        end
        f:write("}\n\n")

        f:write("set clientmonitor_blocked_ip6s {\n")
        f:write("    type ipv6_addr\n")
        f:write("    flags interval\n")
        if #ip6_elements > 0 then
            f:write("    elements = {\n")
            f:write(table.concat(ip6_elements, ",\n") .. "\n")
            f:write("    }\n")
        end
        f:write("}\n\n")

        f:write("chain clientmonitor_block_input {\n")
        f:write("    type filter hook input priority -10; policy accept;\n")
        f:write("    meta l4proto tcp ether saddr @clientmonitor_blocked reject with tcp reset\n")
        f:write("    meta l4proto tcp ip saddr @clientmonitor_blocked_ips reject with tcp reset\n")
        f:write("    meta l4proto tcp ip6 saddr @clientmonitor_blocked_ip6s reject with tcp reset\n")
        f:write("    ether saddr @clientmonitor_blocked reject with icmpx type admin-prohibited\n")
        f:write("    ip saddr @clientmonitor_blocked_ips reject with icmpx type admin-prohibited\n")
        f:write("    ip6 saddr @clientmonitor_blocked_ip6s reject with icmpx type admin-prohibited\n")
        f:write("}\n\n")

        f:write("chain clientmonitor_block_forward {\n")
        f:write("    type filter hook forward priority -10; policy accept;\n")
        f:write("    meta l4proto tcp ether saddr @clientmonitor_blocked reject with tcp reset\n")
        f:write("    meta l4proto tcp ether daddr @clientmonitor_blocked reject with tcp reset\n")
        f:write("    meta l4proto tcp ip saddr @clientmonitor_blocked_ips reject with tcp reset\n")
        f:write("    meta l4proto tcp ip daddr @clientmonitor_blocked_ips reject with tcp reset\n")
        f:write("    meta l4proto tcp ip6 saddr @clientmonitor_blocked_ip6s reject with tcp reset\n")
        f:write("    meta l4proto tcp ip6 daddr @clientmonitor_blocked_ip6s reject with tcp reset\n")
        f:write("    ether saddr @clientmonitor_blocked reject with icmpx type admin-prohibited\n")
        f:write("    ether daddr @clientmonitor_blocked reject with icmpx type admin-prohibited\n")
        f:write("    ip saddr @clientmonitor_blocked_ips reject with icmpx type admin-prohibited\n")
        f:write("    ip daddr @clientmonitor_blocked_ips reject with icmpx type admin-prohibited\n")
        f:write("    ip6 saddr @clientmonitor_blocked_ip6s reject with icmpx type admin-prohibited\n")
        f:write("    ip6 daddr @clientmonitor_blocked_ip6s reject with icmpx type admin-prohibited\n")
        f:write("}\n")
        f:close()
    end
end

-- Fast instant kernel reject via nftables and instant Wi-Fi kick/ban (Priority -10, instantaneous)
local function nft_block_mac(mac, block, ip)
    mac = mac:lower()
    local ips = get_all_ips_for_mac(mac)
    if ip and ip ~= "" and ip ~= "-" then
        ips[ip] = true
    end

    if block then
        os.execute(string.format("nft add element inet fw4 clientmonitor_blocked '{ %s }' 2>/dev/null", mac))
        for tip, _ in pairs(ips) do
            if tip:find(":") then
                os.execute(string.format("nft add element inet fw4 clientmonitor_blocked_ip6s '{ %s }' 2>/dev/null", tip))
            else
                os.execute(string.format("nft add element inet fw4 clientmonitor_blocked_ips '{ %s }' 2>/dev/null", tip))
            end
        end
    else
        os.execute(string.format("nft delete element inet fw4 clientmonitor_blocked '{ %s }' 2>/dev/null", mac))
        for tip, _ in pairs(ips) do
            if tip:find(":") then
                os.execute(string.format("nft delete element inet fw4 clientmonitor_blocked_ip6s '{ %s }' 2>/dev/null", tip))
            else
                os.execute(string.format("nft delete element inet fw4 clientmonitor_blocked_ips '{ %s }' 2>/dev/null", tip))
            end
        end
    end

    -- Destroy conntrack flows and ARP cache entries so sockets drop/restore instantly
    for tip, _ in pairs(ips) do
        os.execute(string.format("conntrack -D -s %s >/dev/null 2>&1; conntrack -D -d %s >/dev/null 2>&1", tip, tip))
        os.execute(string.format("ip neigh del %s dev br-lan >/dev/null 2>&1", tip))
    end

    -- Trigger hostapd kick & ban / unban
    hostapd_manage_sta(mac, block)
end

-- Action: Set Setting (e.g. auto_quarantine)
if action == "set_setting" then
    local key = arg[2]
    local val = arg[3]
    local settings = load_settings()
    if key == "day0_date" then
        if val and val:match("^%d%d%d%d%-%d%d%-%d%d$") then
            settings.day0_date = val
            save_settings(settings)
            print(json.stringify({ success = true, day0_date = settings.day0_date }))
            os.exit(0)
        else
            print(json.stringify({ error = "Invalid date format, expected YYYY-MM-DD" }))
            os.exit(1)
        end
    elseif key == "auto_quarantine" then
        local enable = (val == "true" or val == "1" or val == true)
        settings.auto_quarantine = enable
        save_settings(settings)

        if enable then
            -- Seed approved map with all currently known active devices and LAN hosts
            local approved_map = load_approved_map()
            local p_leases = io.open("/tmp/dhcp.leases", "r")
            if p_leases then
                for line in p_leases:lines() do
                    local exp, mac, ip, name = line:match("(%d+)%s+([%x:]+)%s+([%d%.]+)%s+([%S]+)")
                    if mac then
                        mac = mac:lower()
                        if not approved_map[mac] then
                            approved_map[mac] = { mac = mac, name = (name ~= "*" and name) or "Approved Device", ip = ip, approved_at = os.time() }
                        end
                    end
                end
                p_leases:close()
            end
            local p_arp = io.open("/proc/net/arp", "r")
            if p_arp then
                for line in p_arp:lines() do
                    local ip, hw, flags, mac = line:match("^(%d+%.%d+%.%d+%.%d+)%s+0x%x+%s+0x(%x+)%s+([%x:]+)")
                    if mac and mac ~= "00:00:00:00:00:00" and flags ~= "0" then
                        mac = mac:lower()
                        if not approved_map[mac] then
                            approved_map[mac] = { mac = mac, name = "Approved Device", ip = ip, approved_at = os.time() }
                        end
                    end
                end
                p_arp:close()
            end
            save_approved_map(approved_map)
        end
        print(json.stringify({ success = true, auto_quarantine = settings.auto_quarantine }))
        os.exit(0)
    end
    print(json.stringify({ error = "Unknown setting key" }))
    os.exit(1)
end

-- Action: Live throughput per device (bytes/second) for the 3 s Client Monitor poll
if action == "live" then
    local speeds, measured, secs = sample_rates()
    print(json.stringify({
        success = true,
        timestamp = os.time(),
        speeds = speeds,
        measured = measured and true or false,
        elapsed_ms = math.floor((tonumber(secs) or 0) * 1000),
    }))
    os.exit(0)
end

-- Action: Apply / Sync all block & quarantine rules
if action == "apply" then
    local blocked_map = load_blocked_map()
    sync_nftables_file(blocked_map)
    os.execute("/etc/init.d/firewall reload >/dev/null 2>&1")
    for mac, _ in pairs(blocked_map) do
        hostapd_manage_sta(mac, true)
    end
    print(json.stringify({ success = true, applied = true }))
    os.exit(0)
end

-- Action: Approve Device
if action == "approve" and target_mac and target_mac:match("^[%x:]+$") then
    target_mac = target_mac:lower()
    local name = arg[3] or "Approved Device"
    local ip = arg[4] or ""

    local approved_map = load_approved_map()
    approved_map[target_mac] = {
        mac = target_mac,
        name = name,
        ip = ip,
        approved_at = os.time()
    }
    save_approved_map(approved_map)

    local blocked_map = load_blocked_map()
    if blocked_map[target_mac] then
        blocked_map[target_mac] = nil
        save_blocked_map(blocked_map)
        sync_nftables_file(blocked_map)
        nft_block_mac(target_mac, false, ip)
    end

    print(json.stringify({ success = true, mac = target_mac, approved = true, action = "approved" }))
    os.exit(0)
end

-- Action: Check single MAC for DHCP hotplug auto-quarantine
if action == "check_mac" and target_mac and target_mac:match("^[%x:]+$") then
    target_mac = target_mac:lower()
    local name = arg[3] or "New Device"
    local ip = arg[4] or ""
    local settings = load_settings()
    if settings.auto_quarantine then
        local approved_map = load_approved_map()
        local blocked_map = load_blocked_map()
        if not approved_map[target_mac] and not blocked_map[target_mac] then
            blocked_map[target_mac] = {
                mac = target_mac,
                name = name,
                ip = ip,
                quarantined = true,
                blocked_at = os.time()
            }
            save_blocked_map(blocked_map)
            sync_nftables_file(blocked_map)
            nft_block_mac(target_mac, true, ip)
            if ip and ip ~= "" and ip ~= "-" then
                os.execute(string.format("conntrack -D -s %s >/dev/null 2>&1; conntrack -D -d %s >/dev/null 2>&1", ip, ip))
                os.execute(string.format("ip neigh del %s dev br-lan >/dev/null 2>&1", ip))
            end
            print(json.stringify({ quarantined = true, mac = target_mac }))
            os.exit(0)
        end
    end
    print(json.stringify({ quarantined = false, mac = target_mac }))
    os.exit(0)
end

-- Action: Reset Data Consumption
if action == "reset" then
    local target_mac = arg[2]

    if target_mac and target_mac ~= "" and target_mac ~= "all" and target_mac:match("^[%x:]+$") then
        target_mac = target_mac:lower()

        local baseline = {}
        local f_base_read = io.open(BASELINE_FILE, "r")
        if f_base_read then
            local content = f_base_read:read("*a")
            f_base_read:close()
            if content and content ~= "" then
                baseline = json.parse(content) or {}
            end
        end

        local cur_rx = 0
        local cur_tx = 0
        local p_nlbw = io.popen("nlbw -c json -g mac 2>/dev/null", "r")
        if p_nlbw then
            local content = p_nlbw:read("*a")
            p_nlbw:close()
            local parsed = json.parse(content)
            if parsed and parsed.data then
                for _, row in ipairs(parsed.data) do
                    local mac = row[1]
                    if mac and mac:lower() == target_mac then
                        cur_rx = tonumber(row[3]) or 0
                        cur_tx = tonumber(row[5]) or 0
                        break
                    end
                end
            end
        end

        baseline[target_mac] = { rx = cur_rx, tx = cur_tx }

        -- Also wipe this device from the 7d..6m daily history (cache + disk), otherwise the
        -- UI promise "reset covers live session and history" is false.
        do
            local h = load_history()
            for _, day in pairs(h.daily or {}) do
                for m in pairs(day) do
                    if tostring(m):lower() == target_mac then day[m] = nil end
                end
            end
            save_history(h, true)
        end

        local f_base = io.open(BASELINE_FILE, "w")
        if f_base then
            f_base:write(json.stringify(baseline))
            f_base:close()
        end

        print(json.stringify({ success = true, action = "reset_device", mac = target_mac }))
        os.exit(0)
    else
        local new_baseline = {}
        local p_nlbw = io.popen("nlbw -c json -g mac 2>/dev/null", "r")
        if p_nlbw then
            local content = p_nlbw:read("*a")
            p_nlbw:close()
            local parsed = json.parse(content)
            if parsed and parsed.data then
                for _, row in ipairs(parsed.data) do
                    local mac = row[1]
                    if mac and mac ~= "00:00:00:00:00:00" then
                        mac = mac:lower()
                        new_baseline[mac] = {
                            rx = tonumber(row[3]) or 0,
                            tx = tonumber(row[5]) or 0
                        }
                    end
                end
            end
        end

        local f_base = io.open(BASELINE_FILE, "w")
        if f_base then
            f_base:write(json.stringify(new_baseline))
            f_base:close()
        end

        do
            local h = load_history()
            h.daily = {}
            save_history(h, true)
        end

        print(json.stringify({ success = true, action = "reset_all" }))
        os.exit(0)
    end
end

-- Action: Toggle / Set Block or Unblock Rule
if action == "toggle" and target_mac and target_mac:match("^[%x:]+$") then
    target_mac = target_mac:lower()
    local name = arg[3] or ""
    local ip = arg[4] or ""
    local explicit_state = arg[5] -- "block" | "unblock" | nil

    local blocked_map = load_blocked_map()
    local is_currently_blocked = (blocked_map[target_mac] ~= nil)

    local new_blocked_state
    if explicit_state == "block" then
        new_blocked_state = true
    elseif explicit_state == "unblock" then
        new_blocked_state = false
    else
        new_blocked_state = not is_currently_blocked
    end

    -- Also check UCI firewall rules for existing DROP
    if not is_currently_blocked then
        uci:foreach("firewall", "rule", function(s)
            if s.src_mac and s.target == "DROP" then
                for m in s.src_mac:gmatch("[%x:]+") do
                    if m:lower() == target_mac then
                        is_currently_blocked = true
                        break
                    end
                end
            end
        end)
    end

    -- state set above

    if new_blocked_state then
        -- Find friendly hostname if not passed
        if name == "" or not name then
            local names_map = load_names_map()
            name = names_map[target_mac] or ""
        end
        if name == "" or not name then
            uci:foreach("dhcp", "host", function(s)
                if s.mac and s.mac:lower() == target_mac and s.name then
                    name = s.name
                end
            end)
        end
        if (name == "" or not name) and ip and ip ~= "" then
            name = "Device (" .. ip .. ")"
        end

        blocked_map[target_mac] = {
            mac = target_mac,
            name = name,
            ip = ip,
            blocked_at = os.time()
        }
        save_blocked_map(blocked_map)
        sync_nftables_file(blocked_map)

        -- 1. Instantaneous kernel drop (0.005 seconds)
        nft_block_mac(target_mac, true, ip)

        -- 2. Flush conntrack flows and ARP cache
        if ip and ip ~= "" and ip ~= "-" then
            os.execute(string.format("conntrack -D -s %s >/dev/null 2>&1; conntrack -D -d %s >/dev/null 2>&1", ip, ip))
            os.execute(string.format("ip neigh del %s dev br-lan >/dev/null 2>&1", ip))
        end

        print(json.stringify({ success = true, mac = target_mac, blocked = true, action = "blocked", name = name }))
    else
        blocked_map[target_mac] = nil
        save_blocked_map(blocked_map)
        sync_nftables_file(blocked_map)

        -- 1. Instantaneous kernel unblock (0.005 seconds)
        nft_block_mac(target_mac, false, ip)

        -- Ensure unblocked device is marked as approved so auto-quarantine does not re-quarantine it
        local approved_map = load_approved_map()
        if not approved_map[target_mac] then
            approved_map[target_mac] = {
                mac = target_mac,
                name = name or "Approved Device",
                ip = ip or "",
                approved_at = os.time()
            }
            save_approved_map(approved_map)
        end

        print(json.stringify({ success = true, mac = target_mac, blocked = false, action = "unblocked" }))
    end    os.exit(0)
end

-- Action: Rename / Set Custom Name (label only; never creates a static DHCP reservation)
if action == "rename" and target_mac and target_mac:match("^[%x:]+$") then
    local new_name = arg[3]
    if new_name and new_name ~= "" then
        target_mac = target_mac:lower()
        local names_map = load_names_map()
        names_map[target_mac] = new_name
        save_names_map(names_map)

        -- Never write invalid DNS characters (e.g. spaces) into UCI dhcp.@host; keep display label in NAMES_FILE
        local dns_safe = new_name:gsub("[^%w%-]+", "-"):gsub("^%-+", ""):gsub("%-+$", "")
        if dns_safe == "" then dns_safe = "dev-" .. target_mac:gsub(":", ""):sub(7, 12) end
        local updated_uci = false
        uci:foreach("dhcp", "host", function(s)
            if s.mac and s.mac:lower() == target_mac then
                uci:set("dhcp", s[".name"], "name", dns_safe)
                updated_uci = true
            elseif s.name and tostring(s.name) ~= "" and tostring(s.name):match("[^%w%-]") then
                local m = tostring(s.mac or ""):lower():gsub(":", ""):sub(7, 12)
                local safe = tostring(s.name):gsub("[^%w%-]+", "-"):gsub("^%-+", ""):gsub("%-+$", "")
                if safe == "" then safe = "dev-" .. (m ~= "" and m or "host") end
                uci:set("dhcp", s[".name"], "name", safe)
                updated_uci = true
            end
        end)
        if updated_uci then
            uci:commit("dhcp")
            os.execute("/etc/init.d/dnsmasq restart >/dev/null 2>&1")
        end

        -- Update name in approved / blocked maps if present
        local approved_map = load_approved_map()
        if approved_map[target_mac] then
            approved_map[target_mac].name = new_name
            save_approved_map(approved_map)
        end
        local blocked_map = load_blocked_map()
        if blocked_map[target_mac] then
            blocked_map[target_mac].name = new_name
            save_blocked_map(blocked_map)
        end

        print(json.stringify({ success = true, mac = target_mac, name = new_name }))
        os.exit(0)
    end
end

-- Action: Set a manual device icon for one MAC (empty icon clears it and returns to auto-detect)
if action == "set_icon" then
    local mac = normalize_mac(target_mac)
    local icon = arg[3] and arg[3]:lower() or ""
    if not mac then
        print(json.stringify({ success = false, error = "invalid mac" }))
        os.exit(0)
    end
    local icons_map = load_icons_map()
    if icon == "" or icon == "auto" then
        icons_map[mac] = nil
    elseif ICON_KINDS[icon] then
        icons_map[mac] = icon
    else
        print(json.stringify({ success = false, error = "invalid icon", mac = mac }))
        os.exit(0)
    end
    save_icons_map(icons_map)
    print(json.stringify({ success = true, mac = mac, icon = icons_map[mac] or "auto" }))
    os.exit(0)
end

-- Action: Store the DHCP vendor class (option 60) reported for one MAC
if action == "record_vendor" then
    local mac = normalize_mac(target_mac)
    local vendor = arg[3] or ""
    if mac and vendor ~= "" then
        local vendors = load_vendors_map()
        if vendors[mac] ~= vendor then
            vendors[mac] = vendor:sub(1, 120)
            save_vendors_map(vendors)
        end
    end
    os.exit(0)
end

-- (local_macs & WAN info loaded globally at start)

-- Load baseline offsets
local baseline = {}
local f_base_read = io.open(BASELINE_FILE, "r")
if f_base_read then
    local content = f_base_read:read("*a")
    f_base_read:close()
    if content and content ~= "" then
        baseline = json.parse(content) or {}
    end
end

-- Active Wi-Fi stations and high-precision inactivity monitoring
local wifi_online = {}
local wifi_sta = {}
local p_iw = io.popen("for dev in $(iw dev 2>/dev/null | awk '/Interface/{i=$2} /type AP/{print i}'); do iw dev \"$dev\" station dump 2>/dev/null; done", "r")
if p_iw then
    local cur_mac = nil
    for line in p_iw:lines() do
        local m = line:match("^Station%s+([%x:]+)")
        if m then
            cur_mac = m:lower()
            wifi_sta[cur_mac] = { inactive_ms = 999999 }
            wifi_online[cur_mac] = true
        elseif cur_mac then
            local inact = line:match("inactive time:%s+(%d+)%s+ms")
            if inact then
                wifi_sta[cur_mac].inactive_ms = tonumber(inact) or 0
                cur_mac = nil
            end
        end
    end
    p_iw:close()
end

-- Fallback to hostapd get_clients to ensure any station seen by hostapd is captured
local p_wifi = io.popen("for ap in $(ubus list 'hostapd.*'); do ubus call $ap get_clients 2>/dev/null; done", "r")
if p_wifi then
    local wifi_str = p_wifi:read("*a")
    p_wifi:close()
    if wifi_str and wifi_str ~= "" then
        for block in wifi_str:gmatch("%b{}") do
            local res = json.parse(block)
            if res and res.clients then
                for wmac, _ in pairs(res.clients) do
                    local lwmac = wmac:lower()
                    wifi_online[lwmac] = true
                    if not wifi_sta[lwmac] then
                        wifi_sta[lwmac] = { inactive_ms = 0 }
                    end
                end
            end
        end
    end
end

-- Bridge FDB for wired LAN and active bridge MACs (ports 1-4 = lan1-lan4; ports 5-7 = Wi-Fi)
local br_sta = {}
local p_br = io.popen("brctl showmacs br-lan 2>/dev/null", "r")
if p_br then
    for line in p_br:lines() do
        local port, bmac, is_loc, age = line:match("^%s*(%d+)%s+([%x:]+)%s+(%a+)%s+([%d%.]+)")
        if bmac and is_loc == "no" then
            local p_num = tonumber(port) or 0
            br_sta[bmac:lower()] = {
                port = p_num,
                is_wired = (p_num >= 1 and p_num <= 4),
                age = tonumber(age) or 999
            }
        end
    end
    p_br:close()
end

-- Kernel IP neighbor table status
local neigh_online = {}
local neigh_failed = {}
local neigh_mac = {}
local p_neigh = io.popen("ip -4 neigh show dev br-lan 2>/dev/null", "r")
if p_neigh then
    for line in p_neigh:lines() do
        local nip = line:match("^(%d+%.%d+%.%d+%.%d+)")
        local nmac = line:match("lladdr%s+([%x:]+)")
        local state = line:match("(%u+)%s*$")
        if nip and nmac then
            neigh_mac[nip] = nmac:lower()
        end
        if nip and state then
            if state == "REACHABLE" or state == "DELAY" or state == "PERMANENT" then
                neigh_online[nip] = true
            elseif state == "FAILED" or state == "INCOMPLETE" then
                neigh_failed[nip] = true
            elseif state == "STALE" then
                -- Trigger unicast ARP probe for any LAN subnet (no hardcoded 192.168.1.x)
                os.execute(string.format("ip neigh change %s dev br-lan nud probe >/dev/null 2>&1 &", nip))
            end
        end
    end
    p_neigh:close()
end

-- Active conntrack connection counts per IP
local ct_counts = {}
local p_ct = io.popen("conntrack -L 2>/dev/null", "r")
if p_ct then
    for line in p_ct:lines() do
        local src_ip = line:match("src=(%d+%.%d+%.%d+%.%d+)")
        if src_ip and not is_wan_or_router(src_ip, nil) then
            ct_counts[src_ip] = (ct_counts[src_ip] or 0) + 1
        end
    end
    p_ct:close()
end

-- ARP table lookup (filter out WAN interface and ISP gateway addresses)
local arp_table = {}
local arp_online = {}
local f_arp = io.open("/proc/net/arp", "r")
if f_arp then
    for line in f_arp:lines() do
        if not line:find("IP address") then
            local a_ip, a_flags, a_mac, a_dev = line:match("(%d+%.%d+%.%d+%.%d+)%s+%w+%s+(%w+)%s+([%x:]+)%s+[%*%s]+%s+(%S+)")
            if a_ip and a_mac and a_mac ~= "00:00:00:00:00:00" and not wan_devs[a_dev] and not is_wan_or_router(a_ip, a_mac) and not a_ip:find("^169%.254%.") then
                local clean_mac = a_mac:lower()
                arp_table[clean_mac] = a_ip
                if a_flags and a_flags ~= "0x0" then
                    arp_online[clean_mac] = a_ip
                end
            end
        end
    end
    f_arp:close()
end

local clients = {}

-- 1a. Parse active DHCP leases
local f_dhcp = io.open("/tmp/dhcp.leases", "r")
if f_dhcp then
    for line in f_dhcp:lines() do
        local expires, mac, ip, name = line:match("(%d+)%s+([%x:]+)%s+([%d%.]+)%s+(%S+)")
        if mac and ip and not is_wan_or_router(ip, mac) then
            mac = mac:lower()
            if not name or name == "*" or name == "" then
                name = "Unknown Client"
            end
            clients[mac] = {
                mac = mac,
                ip = ip,
                hostname = name,
                lease_expires = tonumber(expires) or 0,
                rx_bytes = 0,
                tx_bytes = 0,
                conns = 0,
                online = false,
                blocked = false
            }
        end
    end
    f_dhcp:close()
end

-- 1c. Announced / Saved / usteer Mesh Nodes
local mesh_by_mac = {}
local mesh_by_ip = {}
local ip_to_mac = {}
for m, ip in pairs(arp_table) do ip_to_mac[ip] = m end
for _, c in pairs(clients) do
    if c.ip and c.ip ~= "" and c.mac then ip_to_mac[c.ip] = c.mac:lower() end
end

local function reg_mesh_node(ip, mac, hostname, role, src)
    local cmac = mac and mac ~= "" and mac:lower() or (ip and ip_to_mac[ip])
    if ip and ip ~= "" and cmac and cmac ~= "" then
        local info = { ip = ip, mac = cmac, hostname = hostname or "", role = role or "node", source = src or "mesh" }
        mesh_by_mac[cmac] = info
        mesh_by_ip[ip] = info
        if not clients[cmac] and not is_wan_or_router(ip, cmac) then
            clients[cmac] = {
                mac = cmac,
                ip = ip,
                hostname = (hostname and hostname ~= "" and hostname) or "Mesh Node",
                lease_expires = 0,
                rx_bytes = 0,
                tx_bytes = 0,
                conns = 0,
                online = true,
                blocked = false
            }
        elseif clients[cmac] and hostname and hostname ~= "" and (clients[cmac].hostname == "" or clients[cmac].hostname == "Unknown Client") then
            clients[cmac].hostname = hostname
        end
    elseif ip and ip ~= "" then
        mesh_by_ip[ip] = { ip = ip, mac = "", hostname = hostname or "", role = role or "node", source = src or "mesh" }
    end
end

-- From usteer remote_hosts
local p_us = io.popen("ubus call usteer remote_hosts 2>/dev/null", "r")
if p_us then
    local raw_us = p_us:read("*a") or ""
    p_us:close()
    local ok_u, parsed_u = pcall(json.parse, raw_us)
    if ok_u and type(parsed_u) == "table" then
        for rip, _ in pairs(parsed_u) do
            reg_mesh_node(rip, ip_to_mac[rip], nil, "node", "usteer")
        end
    end
end

-- From /etc/config/openhome_mesh saved nodes
local p_jm = io.popen("uci -q show openhome_mesh 2>/dev/null", "r")
if p_jm then
    local raw_jm = p_jm:read("*a") or ""
    p_jm:close()
    local secs = {}
    for line in raw_jm:gmatch("[^\r\n]+") do
        local s = line:match("^openhome_mesh%.([^.=]+)=node$")
        if s then secs[#secs + 1] = s end
    end
    for _, s in ipairs(secs) do
        local function jget(opt)
            local p = io.popen("uci -q get openhome_mesh." .. s .. "." .. opt .. " 2>/dev/null", "r")
            local v = p and (p:read("*a") or ""):gsub("%s+$", "") or ""
            if p then p:close() end
            return v
        end
        reg_mesh_node(jget("ip"), jget("mac"), jget("hostname"), "node", "saved")
    end
end

-- From /tmp/openhome-mesh-nodes.json (LAN announcements)
local f_mn = io.open("/tmp/openhome-mesh-nodes.json", "r")
if f_mn then
    local raw_mn = f_mn:read("*a") or ""
    f_mn:close()
    local ok_m, parsed_m = pcall(json.parse, raw_mn)
    if ok_m and type(parsed_m) == "table" then
        for _, entry in pairs(parsed_m) do
            if type(entry) == "table" and entry.role == "node" then
                reg_mesh_node(entry.ip, entry.mac, entry.hostname, entry.role, "announced")
            end
        end
    end
end

-- 1b. Static Devices in ARP table
for mac, ip in pairs(arp_table) do
    if not clients[mac] and not is_wan_or_router(ip, mac) then
        clients[mac] = {
            mac = mac,
            ip = ip,
            hostname = "Static Device (" .. ip .. ")",
            lease_expires = 0,
            rx_bytes = 0,
            tx_bytes = 0,
            conns = 0,
            online = false,
            blocked = false
        }
    end
end

-- 1c. Override with UCI Static Hostnames (/etc/config/dhcp) & Client Monitor custom names (/etc/clientmonitor_names.json)
uci:foreach("dhcp", "host", function(s)
    if s.mac and s.name and s.name ~= "" then
        for m in s.mac:gmatch("[%x:]+") do
            local clean_m = m:lower()
            if not is_wan_or_router(s.ip, clean_m) then
                if clients[clean_m] then
                    clients[clean_m].hostname = s.name
                else
                    clients[clean_m] = {
                        mac = clean_m,
                        ip = s.ip or "",
                        hostname = s.name,
                        lease_expires = 0,
                        rx_bytes = 0,
                        tx_bytes = 0,
                        conns = 0,
                        online = false,
                        blocked = false
                    }
                end
            end
        end
    end
end)

local names_map = load_names_map()
for clean_m, cname in pairs(names_map) do
    if not is_wan_or_router(nil, clean_m) and clients[clean_m] then
        clients[clean_m].hostname = cname
    end
end

-- 2. Parse Cumulative Traffic Counters from nlbwmon (nlbw -c json -g mac,ip)
local raw_counters = {}
local p_nlbw = io.popen("nlbw -c json -g mac,ip 2>/dev/null", "r")
if p_nlbw then
    local content = p_nlbw:read("*a")
    p_nlbw:close()
    local parsed = json.parse(content)
    if parsed and parsed.data then
        for _, row in ipairs(parsed.data) do
            local mac = row[1]
            local ip = row[2]
            local conns = tonumber(row[3]) or 0
            local rx = tonumber(row[4]) or 0
            local tx = tonumber(row[6]) or 0
            if mac and mac ~= "00:00:00:00:00:00" and not is_wan_or_router(ip, mac) then
                mac = mac:lower()
                if not raw_counters[mac] then
                    raw_counters[mac] = { rx = 0, tx = 0, conns = 0 }
                end
                raw_counters[mac].rx = raw_counters[mac].rx + rx
                raw_counters[mac].tx = raw_counters[mac].tx + tx
                raw_counters[mac].conns = raw_counters[mac].conns + conns

                if not clients[mac] and ip and ip ~= "" and not is_wan_or_router(ip, mac) then
                    clients[mac] = {
                        mac = mac,
                        ip = ip,
                        hostname = "Client (" .. ip .. ")",
                        lease_expires = 0,
                        rx_bytes = 0,
                        tx_bytes = 0,
                        conns = 0,
                        online = false,
                        blocked = false
                    }
                end
                if clients[mac] and (not clients[mac].ip or clients[mac].ip == "") and ip and ip ~= "" and not ip:find("^fd") and not ip:find("^fe80") then
                    clients[mac].ip = ip
                end
            end
        end
    end
end

-- Update rolling historical snapshots and calculate active period consumption
local settings = load_settings()
local hist = load_history()

-- Monotonicity safeguard: ensure raw_counters never drop below previously known raw counters in hist.last_raw
if hist and hist.last_raw then
    for mac, prev in pairs(hist.last_raw) do
        if not raw_counters[mac] then
            raw_counters[mac] = { rx = prev.rx or 0, tx = prev.tx or 0, conns = 0 }
        else
            if (raw_counters[mac].rx or 0) < (prev.rx or 0) then
                raw_counters[mac].rx = prev.rx
            end
            if (raw_counters[mac].tx or 0) < (prev.tx or 0) then
                raw_counters[mac].tx = prev.tx
            end
        end
    end
end

local live_speeds = read_cached_rates()

update_history_with_raw(hist, raw_counters)
local period_stats, active_period, period_label, period_completed, elapsed_days, day0_date = get_period_totals(hist, requested_period, raw_counters, baseline, settings.day0_date)

for mac, c in pairs(clients) do
    local stats = period_stats[mac] or { rx = 0, tx = 0 }
    c.rx_bytes = stats.rx
    c.tx_bytes = stats.tx
    c.raw_rx = (raw_counters[mac] and raw_counters[mac].rx) or 0
    c.raw_tx = (raw_counters[mac] and raw_counters[mac].tx) or 0
    local sp = live_speeds[mac] or { rx = 0, tx = 0 }
    c.rx_speed = sp.rx
    c.tx_speed = sp.tx
end

-- 3. Load Blocked Devices from /etc/clientmonitor_blocked.json and UCI Firewall
local blocked_map = load_blocked_map()
local approved_map = load_approved_map()
local settings = load_settings()
local icons_map = load_icons_map()
local vendors_map = load_vendors_map()
local ok_oui, oui_mod = pcall(dofile, "/usr/libexec/openhome-oui-lookup.lua")
if not (ok_oui and type(oui_mod) == "table" and oui_mod.lookup) then
    oui_mod = nil
end

for b_mac, b_info in pairs(blocked_map) do
    b_mac = b_mac:lower()
    if not clients[b_mac] then
        clients[b_mac] = {
            mac = b_mac,
            ip = b_info.ip or "",
            hostname = (b_info.name and b_info.name ~= "") and b_info.name or ((b_info.quarantined and "Quarantined Device (" .. b_mac .. ")") or ("Blocked Client (" .. b_mac .. ")")),
            lease_expires = 0,
            rx_bytes = 0,
            tx_bytes = 0,
            conns = 0,
            online = false,
            blocked = true,
            quarantined = (b_info.quarantined == true),
            blocked_at = b_info.blocked_at or os.time()
        }
    else
        clients[b_mac].blocked = true
        clients[b_mac].quarantined = (b_info.quarantined == true)
        if b_info.name and b_info.name ~= "" and (clients[b_mac].hostname == "Unknown Client" or clients[b_mac].hostname:find("^Static") or clients[b_mac].hostname:find("^Client")) then
            clients[b_mac].hostname = b_info.name
        end
    end
end

-- If Auto-Quarantine is enabled, quarantine any active client that is neither approved nor blocked
if settings.auto_quarantine then
    local new_quarantines = false
    for mac, c in pairs(clients) do
        mac = mac:lower()
        local is_active = (wifi_online[mac] or (c.ip and neigh_online[c.ip]) or (br_sta[mac] and br_sta[mac].age < 45))
        if is_active and not approved_map[mac] and not blocked_map[mac] and not is_wan_or_router(c.ip, mac) then
            blocked_map[mac] = {
                mac = mac,
                name = c.hostname or "New Device",
                ip = c.ip or "",
                quarantined = true,
                blocked_at = os.time()
            }
            c.blocked = true
            c.quarantined = true
            nft_block_mac(mac, true, c.ip)
            if c.ip and c.ip ~= "" and c.ip ~= "-" then
                os.execute(string.format("conntrack -D -s %s >/dev/null 2>&1; conntrack -D -d %s >/dev/null 2>&1", c.ip, c.ip))
                os.execute(string.format("ip neigh del %s dev br-lan >/dev/null 2>&1", c.ip))
            end
            new_quarantines = true
        end
    end
    if new_quarantines then
        save_blocked_map(blocked_map)
        sync_nftables_file(blocked_map)
    end
end

-- 4. Calculate definitive Online status, Active Connections, and Apply Reset Baseline
local online_count = 0
local total_count = 0
local blocked_count = 0
local quarantined_count = 0
local list = {}

for mac, c in pairs(clients) do
    if not is_wan_or_router(c.ip, mac) then
        total_count = total_count + 1

        if c.blocked then
            blocked_count = blocked_count + 1
            if c.quarantined then
                quarantined_count = quarantined_count + 1
            end
            c.online = false
            c.conns = 0
        else
            local is_online = false
            local ip = c.ip

            -- Rule 1: Definitive OFFLINE if kernel ARP resolution failed or is incomplete
            if ip and ip ~= "" and neigh_failed[ip] and (not neigh_mac[ip] or neigh_mac[ip] == mac) then
                is_online = false

            -- Rule 2: Active Wi-Fi client (in station dump with recent traffic < 15 seconds)
            elseif wifi_sta[mac] and wifi_sta[mac].inactive_ms < 15000 then
                is_online = true

            -- Rule 3: Active Wired LAN client (in bridge FDB on wired port 1-4 with recent frame < 20 seconds)
            elseif br_sta[mac] and br_sta[mac].is_wired and br_sta[mac].age < 20 then
                is_online = true

            -- Rule 4: Kernel neighbor entry confirmed REACHABLE, DELAY, or PERMANENT (never PROBE)
            elseif ip and ip ~= "" and neigh_online[ip] and neigh_mac[ip] == mac then
                -- Check for inactive Wi-Fi client that hostapd has not dropped yet
                if wifi_sta[mac] and wifi_sta[mac].inactive_ms >= 20000 then
                    is_online = false
                elseif br_sta[mac] and br_sta[mac].is_wired and br_sta[mac].age >= 30 then
                    is_online = false
                else
                    is_online = true
                end

            -- Rule 5: Wi-Fi client associated in hostapd and bridge seen frame in last 10s
            elseif wifi_online[mac] and br_sta[mac] and br_sta[mac].age < 10 then
                is_online = true

            else
                is_online = false
            end

            -- Trigger background ARP probe for any unverified or STALE IP so kernel neighbor table stays fresh
            if ip and ip ~= "" and not is_online and not neigh_failed[ip] and (not neigh_mac[ip] or neigh_mac[ip] == mac) then
                os.execute(string.format("ip neigh change %s dev br-lan lladdr %s nud probe >/dev/null 2>&1 &", ip, mac))
            end

            c.online = is_online
            c.conns = (is_online and ip and (not neigh_mac[ip] or neigh_mac[ip] == mac) and ct_counts[ip]) or 0

            if is_online then
                online_count = online_count + 1
            end
        end

        -- Baseline offset already calculated in get_period_totals for the requested period

        -- Approval only matters while auto-quarantine is on. With it off every device may connect.
        c.approved = (not settings.auto_quarantine) or (approved_map[mac] ~= nil)

        -- Device icon: a manual choice (stored by normalized MAC) beats auto-detection.
        local nmac = normalize_mac(mac) or mac
        local oui_v = nil
        if oui_mod then
            local ok_l, v = pcall(oui_mod.lookup, mac)
            if ok_l and v and v ~= "" then oui_v = v end
        end
        c.oui_vendor = oui_v
        c.vendor = vendors_map[nmac] or oui_v or nil
        local mnode = mesh_by_mac[mac:lower()] or (c.ip and mesh_by_ip[c.ip])
        if mnode then
            c.mesh_node = true
            c.mesh_role = mnode.role or "node"
            c.mesh_source = mnode.source or "mesh"
        end
        local auto_icon, auto_src = detect_icon(nmac, c.hostname, c.vendor)
        if mnode and auto_icon == "generic" then
            auto_icon = "ap"
            auto_src = "mesh"
        end
        if icons_map[nmac] then
            c.icon = icons_map[nmac]
            c.icon_source = "manual"
            c.icon_auto = auto_icon
            c.icon_manual = true
        else
            c.icon = auto_icon
            c.icon_source = auto_src
            c.icon_manual = false
        end
        table.insert(list, c)
    end
end

-- Sort: Online clients first, then offline unblocked, then blocked clients at bottom
table.sort(list, function(a, b)
    if a.blocked ~= b.blocked then
        return not a.blocked
    end
    if a.online ~= b.online then
        return a.online and not b.online
    end
    return (a.rx_bytes or 0) > (b.rx_bytes or 0)
end)

print(json.stringify({
    clients = list,
    online_count = online_count,
    total_count = total_count,
    blocked_count = blocked_count,
    quarantined_count = quarantined_count,
    auto_quarantine = settings.auto_quarantine,
    period = active_period,
    period_label = period_label,
    period_completed = period_completed,
    elapsed_days = elapsed_days,
    day0_date = day0_date,
    timestamp = os.time()
}))
