local json = require("luci.jsonc")

local method = arg[1] or ""
local raw_input = io.read("*a") or ""
local params = {}
if raw_input ~= "" then
    local ok, parsed = pcall(json.parse, raw_input)
    if ok and type(parsed) == "table" then params = parsed end
end

local function trim(s)
    return (tostring(s or ""):gsub("^%s+", ""):gsub("%s+$", ""))
end

local function read_file(path)
    local f = io.open(path, "r")
    if not f then return nil end
    local c = f:read("*a")
    f:close()
    return c
end

local function cmd_out(cmd)
    local p = io.popen(cmd, "r")
    if not p then return "" end
    local out = p:read("*a") or ""
    p:close()
    return out
end

local function reply(tbl)
    io.write(json.stringify(tbl or {}))
end

local function valid_token(s)
    return type(s) == "string" and s:match("^[A-Za-z0-9_.:-]+$") ~= nil
end

local function sysopt_info()
    local info = {
        running = false,
        available = false,
        state = nil,
        max_temp_c = nil,
        mem_pressure = 0,
        mem_avail_kb = nil,
        mem_total_kb = nil,
        cpu_governor = nil,
    }
    -- Whether the procd service is running (rc.common 'running' exits 0 when up).
    local rc = os.execute("/etc/init.d/jiohome-sysopt running >/dev/null 2>&1")
    if rc == 0 or rc == true then
        info.running = true
    end
    -- Telemetry from /tmp/jiohome-sysopt.state.json (daemon-written, atomic).
    local content = read_file("/tmp/jiohome-sysopt.state.json")
    if content then
        info.available = true
        local st_val = content:match('"sysopt_state"%s*:%s*"([^"]*)"')
        if st_val then info.state = st_val end
        local mt = content:match('"max_temp_c"%s*:%s*(%d+)')
        if mt then info.max_temp_c = tonumber(mt) end
        local mp = content:match('"mem_pressure"%s*:%s*(%d+)')
        if mp then info.mem_pressure = tonumber(mp) or 0 end
        local ma = content:match('"mem_avail_kb"%s*:%s*(%d+)')
        if ma then info.mem_avail_kb = tonumber(ma) end
        local mtk = content:match('"mem_total_kb"%s*:%s*(%d+)')
        if mtk then info.mem_total_kb = tonumber(mtk) end
        local gov = content:match('"cpu_governor"%s*:%s*"([^"]*)"')
        if gov then info.cpu_governor = gov end
    end
    return info
end

local function sys_overview()
    local storage = {}
    local seen = {}
    local df = cmd_out("df -k -P 2>/dev/null")
    for line in df:gmatch("[^\r\n]+") do
        local dev, tot, used, avail, pct, mnt = line:match("^(%S+)%s+(%d+)%s+(%d+)%s+(%d+)%s+(%d+)%%%s+(%S+)$")
        if mnt and not seen[mnt] then
            local keep = (mnt == "/overlay" or mnt == "/tmp" or mnt == "/"
                or mnt:match("^/mnt/") or mnt:match("^/media/")
                or mnt:match("^/tmp/mountd/") or mnt:match("^/tmp/run/mountd/")
                or dev:match("^/dev/sd") or dev:match("^/dev/nvme") or dev:match("^/dev/mmcblk"))
            if keep and (tonumber(tot) or 0) > 0 then
                seen[mnt] = true
                storage[#storage + 1] = {
                    device = dev,
                    mount = mnt,
                    total_kb = tonumber(tot) or 0,
                    used_kb = tonumber(used) or 0,
                    avail_kb = tonumber(avail) or 0,
                    pct = tonumber(pct) or 0
                }
            end
        end
    end

    local wg = {}
    local ifaces = {}
    local dump = cmd_out("wg show all dump 2>/dev/null")
    for line in dump:gmatch("[^\r\n]+") do
        local parts = {}
        for field in (line .. "\t"):gmatch("([^\t]*)\t") do
            parts[#parts + 1] = field
        end
        local name = parts[1]
        if name and name ~= "" then
            if #parts <= 5 then
                local obj = { iface = name, port = tonumber(parts[4]) or 0, peers = {} }
                ifaces[name] = obj
                wg[#wg + 1] = obj
            else
                local obj = ifaces[name]
                if not obj then
                    obj = { iface = name, port = 0, peers = {} }
                    ifaces[name] = obj
                    wg[#wg + 1] = obj
                end
                obj.peers[#obj.peers + 1] = {
                    endpoint = parts[4] or "",
                    allowed_ips = parts[5] or "",
                    latest_handshake = tonumber(parts[6]) or 0,
                    rx_bytes = tonumber(parts[7]) or 0,
                    tx_bytes = tonumber(parts[8]) or 0
                }
            end
        end
    end

    local load_str = trim(read_file("/proc/loadavg") or "")
    local l1, l5, l15 = load_str:match("^(%S+)%s+(%S+)%s+(%S+)")

    local ports = {}
    local port_defs = {
        { id = "lan1", name = "LAN 1", role = "lan" },
        { id = "lan2", name = "LAN 2", role = "lan" },
        { id = "lan3", name = "LAN 3", role = "lan" },
        { id = "lan4", name = "LAN 4", role = "lan" },
        { id = "wan",  name = "Internet", role = "wan" }
    }
    for _, pd in ipairs(port_defs) do
        local base = "/sys/class/net/" .. pd.id
        local carrier = read_file(base .. "/carrier")
        if carrier ~= nil then
            ports[#ports + 1] = {
                id = pd.id,
                name = pd.name,
                role = pd.role,
                up = tonumber(trim(carrier)) == 1,
                speed = tonumber(trim(read_file(base .. "/speed") or "-1")) or -1,
                rx_bytes = tonumber(trim(read_file(base .. "/statistics/rx_bytes") or "0")) or 0,
                tx_bytes = tonumber(trim(read_file(base .. "/statistics/tx_bytes") or "0")) or 0,
                mac = trim(read_file(base .. "/address") or "")
            }
        end
    end

    local nat_cnt = tonumber(trim(read_file("/proc/sys/net/netfilter/nf_conntrack_count") or "0")) or 0
    local nat_max = tonumber(trim(read_file("/proc/sys/net/netfilter/nf_conntrack_max") or "32768")) or 32768

    local cores = tonumber(trim(cmd_out("grep -c '^processor' /proc/cpuinfo 2>/dev/null"))) or 4
    local freq_khz = tonumber(trim(read_file("/sys/devices/system/cpu/cpu0/cpufreq/cpuinfo_cur_freq")
        or read_file("/sys/devices/system/cpu/cpu0/cpufreq/scaling_cur_freq") or "0")) or 0
    local temp_raw = trim(read_file("/sys/devices/virtual/thermal/thermal_zone7/temp")
        or read_file("/sys/devices/virtual/thermal/thermal_zone0/temp") or "")
    local temp_c = nil
    if temp_raw ~= "" then
        local tv = tonumber(temp_raw)
        if tv then temp_c = tv > 1000 and (tv / 1000) or tv end
    end

    local wifi = {}
    local wdevs = cmd_out("iw dev 2>/dev/null | awk '/Interface/{i=$2} /type AP/{print i}'")
    for dev in wdevs:gmatch("[^\r\n]+") do
        if valid_token(dev) then
            local info = cmd_out("iwinfo " .. dev .. " info 2>/dev/null")
            local assoc = tonumber(trim(cmd_out("iwinfo " .. dev .. " assoclist 2>/dev/null | grep -c '^[0-9A-Fa-f]'"))) or 0
            local ch_str, freq_str = info:match("Channel:%s*(%d+)%s*%(([^%)]+)%)")
            local ch = tonumber(ch_str) or tonumber(info:match("Channel:%s*(%d+)")) or 0
            local freq_txt = trim(freq_str or info:match("Frequency:%s*([%d%.]+%s*GHz)") or "")
            local htmode = info:match("HT Mode:%s*(%S+)") or ""
            local iw_freq_mhz = tonumber(freq_txt:match("([%d%.]+)%s*GHz") or 0)
            if iw_freq_mhz and iw_freq_mhz > 0 then iw_freq_mhz = iw_freq_mhz * 1000 else iw_freq_mhz = 0 end
            if ch == 0 or htmode == "" or htmode == "NOHT" then
                local iwdev = cmd_out("iw dev " .. dev .. " info 2>/dev/null")
                local dch, dfreq = iwdev:match("channel%s+(%d+)%s*%((%d+)%s*MHz%)")
                if ch == 0 and tonumber(dch) then ch = tonumber(dch) end
                if iw_freq_mhz == 0 and tonumber(dfreq) then
                    iw_freq_mhz = tonumber(dfreq)
                    if freq_txt == "" then freq_txt = string.format("%.3f GHz", iw_freq_mhz / 1000) end
                end
                local dw = iwdev:match("width:%s*(%d+)%s*MHz")
                if (htmode == "" or htmode == "NOHT") and dw then htmode = dw .. " MHz" end
            end
            local hwmode = trim(info:match("HW Mode%(s%):%s*([^\r\n]+)") or "")
            local band = "5g"
            if (ch > 0 and ch <= 14) or (iw_freq_mhz > 2000 and iw_freq_mhz < 3000) then
                band = "2g"
            elseif iw_freq_mhz >= 5900 then
                band = "6g"
            elseif ch == 0 and iw_freq_mhz == 0 and hwmode:match("[bg]") and not hwmode:match("ac") and not hwmode:match("11a") then
                band = "2g"
            end
            local br = trim(info:match("Bit Rate:%s*([^\r\n]+)") or "")
            if br == "" or br == "unknown" then br = "Auto" end
            wifi[#wifi + 1] = {
                dev = dev,
                essid = info:match('ESSID:%s*"([^"]*)"') or "",
                bssid = (info:match("Access Point:%s*([0-9A-Fa-f:]+)") or ""):upper(),
                channel = ch,
                freq = freq_txt,
                htmode = htmode,
                txpower = tonumber(info:match("Tx%-Power:%s*(%d+)")) or 0,
                noise = tonumber(info:match("Noise:%s*(-?%d+)")) or nil,
                bitrate = br,
                encryption = trim(info:match("Encryption:%s*([^\r\n]+)") or ""),
                hwmode = hwmode,
                band = band,
                clients = assoc
            }
        end
    end

    local board_info = {
        model = trim(read_file("/tmp/sysinfo/model") or read_file("/proc/device-tree/model") or ""),
        board_name = trim(read_file("/tmp/sysinfo/board_name") or ""),
    }

    reply({
        board = board_info,
        storage = storage,
        wireguard = wg,
        loadavg = { l1 or "0.00", l5 or "0.00", l15 or "0.00" },
        ports = ports,
        nat = { count = nat_cnt, max = nat_max },
        cpu = { cores = cores, freq_mhz = math.floor(freq_khz / 1000), temp_c = temp_c },
        wifi = wifi,
        sysopt = sysopt_info(),
        now = os.time()
    })
end

local function init_list()
    local skip = { rcS = true, boot = true, shutdown = true, umount = true, done = true, sysfixtime = true }
    local protected = { rpcd = true, uhttpd = true, network = true, dropbear = true }
    local enabled_map = {}
    local rc_out = cmd_out("ls /etc/rc.d/S* 2>/dev/null")
    for p in rc_out:gmatch("[^\r\n]+") do
        local name = p:match("/etc/rc%.d/S%d+(.+)$")
        if name then enabled_map[name] = true end
    end

    local items = {}
    local list_out = cmd_out("ls -1 /etc/init.d/ 2>/dev/null")
    for name in list_out:gmatch("[^\r\n]+") do
        if valid_token(name) and not skip[name] then
            local content = read_file("/etc/init.d/" .. name) or ""
            local start_prio = tonumber(content:match("START=(%d+)")) or 99
            local running = false
            local st_code = os.execute("/etc/init.d/" .. name .. " running >/dev/null 2>&1")
            if st_code == 0 or st_code == true then running = true end
            items[#items + 1] = {
                name = name,
                start = start_prio,
                enabled = enabled_map[name] == true,
                running = running,
                protected = protected[name] == true
            }
        end
    end
    table.sort(items, function(a, b)
        if a.start ~= b.start then return a.start < b.start end
        return a.name < b.name
    end)
    reply({ services = items })
end

local function init_action()
    local name = params.name
    local action = params.action
    local allowed_act = { start = true, stop = true, restart = true, enable = true, disable = true, reload = true }
    local no_stop = { rpcd = true, uhttpd = true, network = true, dropbear = true }
    if not valid_token(name) or not allowed_act[action] then
        reply({ ok = false, error = "Invalid service name or action" })
        return
    end
    if no_stop[name] and (action == "stop" or action == "disable") then
        reply({ ok = false, error = "Stopping core service '" .. name .. "' is blocked to keep management access alive" })
        return
    end
    local script = "/etc/init.d/" .. name
    local f = io.open(script, "r")
    if not f then
        reply({ ok = false, error = "Service not found" })
        return
    end
    f:close()
    local out = cmd_out(script .. " " .. action .. " 2>&1")
    reply({ ok = true, output = trim(out) })
end

local function proc_list()
    local procs = {}
    local ps = cmd_out("ps w 2>/dev/null")
    for line in ps:gmatch("[^\r\n]+") do
        local pid, user, vsz, stat, cmd = line:match("^%s*(%d+)%s+(%S+)%s+(%d+%S*)%s+(%S+)%s+(.+)$")
        if pid then
            procs[#procs + 1] = {
                pid = tonumber(pid),
                user = user,
                vsz = vsz,
                stat = stat,
                cmd = trim(cmd)
            }
        end
    end
    reply({ processes = procs })
end

local function proc_signal()
    local pid = tonumber(params.pid)
    local sig = tostring(params.sig or "TERM"):upper()
    local allowed_sig = { TERM = true, KILL = true, HUP = true }
    if not pid or pid <= 1 or pid ~= math.floor(pid) or not allowed_sig[sig] then
        reply({ ok = false, error = "Invalid PID or signal" })
        return
    end
    local out = cmd_out(string.format("kill -s %s %d 2>&1", sig, pid))
    reply({ ok = out == "", output = trim(out) })
end

local function led_list()
    local leds = {}
    local out = cmd_out("ls -1 /sys/class/leds/ 2>/dev/null")
    for name in out:gmatch("[^\r\n]+") do
        if valid_token(name) then
            local base = "/sys/class/leds/" .. name
            local b = tonumber(trim(read_file(base .. "/brightness") or "0")) or 0
            local mb = tonumber(trim(read_file(base .. "/max_brightness") or "1")) or 1
            local trig_raw = trim(read_file(base .. "/trigger") or "")
            local active = trig_raw:match("%[([^%]]+)%]") or "none"
            local avail = {}
            for tok in trig_raw:gmatch("%S+") do
                avail[#avail + 1] = tok:gsub("^%[", ""):gsub("%]$", "")
            end
            leds[#leds + 1] = {
                name = name,
                brightness = b,
                max_brightness = mb,
                active_trigger = active,
                triggers = avail
            }
        end
    end
    reply({ leds = leds })
end

local function led_apply()
    local out = cmd_out("/etc/init.d/led restart 2>&1")
    reply({ ok = true, output = trim(out) })
end

local function watchcat_apply()
    local out = cmd_out("(/etc/init.d/watchcat enabled || /etc/init.d/watchcat enable); /etc/init.d/watchcat restart 2>&1")
    reply({ ok = true, output = trim(out) })
end

local function wifi_apply()
    local out = cmd_out("/sbin/wifi reload 2>&1; [ -x /etc/init.d/usteer ] && /etc/init.d/usteer restart 2>&1 || true")
    reply({ ok = true, output = trim(out) })
end

local function parse_ubus_json(cmd)
    local out = cmd_out(cmd)
    if out == "" then return nil end
    local ok, tbl = pcall(json.parse, out)
    if ok and type(tbl) == "table" then return tbl end
    return nil
end

local function wifi_scan()
    local only_dev = valid_token(params.device) and params.device or nil
    local radios = {}
    local seen_phy = {}
    local devs = cmd_out("iw dev 2>/dev/null | awk '/Interface/{i=$2} /type AP/{print i}'")
    for dev in devs:gmatch("[^\r\n]+") do
        if valid_token(dev) then
            local info = parse_ubus_json("ubus call iwinfo info '{\"device\":\"" .. dev .. "\"}' 2>/dev/null") or {}
            local phy = info.phy or dev
            if not seen_phy[phy] then
                seen_phy[phy] = true
                local freq_tbl = parse_ubus_json("ubus call iwinfo freqlist '{\"device\":\"" .. dev .. "\"}' 2>/dev/null") or {}
                local chans = {}
                local band = 2
                for _, fr in ipairs(freq_tbl.results or {}) do
                    if fr.channel then
                        chans[#chans + 1] = fr.channel
                        if fr.band then band = fr.band end
                    end
                end
                if #chans == 0 and info.channel then
                    chans[1] = info.channel
                    band = info.channel <= 14 and 2 or 5
                end
                local band_label = band == 2 and "2.4GHz" or (band == 5 and "5GHz" or (band .. "GHz"))
                local radio_name = phy:gsub("^phy", "radio")
                local scan_res = {}
                if (not only_dev) or (only_dev == dev) then
                    local sc = parse_ubus_json("ubus call iwinfo scan '{\"device\":\"" .. dev .. "\"}' 2>/dev/null")
                    if sc and type(sc.results) == "table" then
                        scan_res = sc.results
                    end
                end
                radios[#radios + 1] = {
                    dev = dev,
                    radio_name = radio_name,
                    title = radio_name .. " (" .. band_label .. ")",
                    band = band,
                    channels = chans,
                    local_info = {
                        ssid = "Local Interface",
                        essid = info.ssid or "",
                        bssid = (info.bssid or ""):upper(),
                        mode = info.mode or "Master",
                        channel = info.channel or 0,
                        htmode = info.htmode or "HE20",
                        hwmode = info.hardware and info.hardware.name or "",
                        signal = -10,
                        encryption = info.encryption or {}
                    },
                    results = scan_res
                }
            end
        end
    end
    table.sort(radios, function(a, b)
        if a.band ~= b.band then return a.band < b.band end
        return a.radio_name < b.radio_name
    end)
    reply({ radios = radios })
end

local function wifi_optimize()
    local f = io.open("/usr/sbin/wifi-channel-optimizer", "r")
    if not f then
        reply({ ok = false, error = "wifi-channel-optimizer script not installed" })
        return
    end
    f:close()
    local out = cmd_out("/usr/sbin/wifi-channel-optimizer auto 2>&1")
    reply({ ok = true, output = trim(out) })
end

local function wol_wake()
    local mac = trim(params.mac or "")
    local iface = trim(params.iface or "br-lan")
    if not mac:match("^%x%x:%x%x:%x%x:%x%x:%x%x:%x%x$") then
        reply({ ok = false, error = "Invalid MAC address" })
        return
    end
    if not valid_token(iface) then iface = "br-lan" end
    local bin = io.open("/usr/bin/etherwake", "r") and "/usr/bin/etherwake" or "/usr/bin/ether-wake"
    local bf = io.open(bin, "r")
    if not bf then
        reply({ ok = false, error = "etherwake is not installed" })
        return
    end
    bf:close()
    local out = cmd_out(string.format("%s -D -i %s %s 2>&1; echo __RC__:$?", bin, iface, mac))
    local body, rc = out:match("^(.*)__RC__:(%d+)%s*$")
    local ok = (tonumber(rc) or 1) == 0
    reply({ ok = ok, output = trim(body or out), error = (not ok) and trim(body or out) or nil })
end


-- ---------------------------------------------------------------------------------------------
-- wifi_caps: read-only facts about what this firmware really supports for Wi-Fi / roaming / mesh.
-- Everything here is detected (files, processes, ubus objects, installed packages); nothing is
-- assumed. The UI renders "active / limited / missing" straight from this reply.
-- ---------------------------------------------------------------------------------------------
local function file_exists(path)
    local f = io.open(path, "r")
    if f then f:close() return true end
    return false
end

local function first_line(s)
    return (tostring(s or ""):match("^[^\r\n]*") or "")
end

local function wifi_caps()
    local out = {}

    -- package manager: this firmware may be apk-based (no opkg) or opkg-based
    local function has_cmd(name) return trim(cmd_out("command -v " .. name .. " 2>/dev/null")) ~= "" end
    local pm = { opkg = has_cmd("opkg"), apk = has_cmd("apk") }
    pm.name = pm.apk and "apk" or (pm.opkg and "opkg" or "none")
    out.pkg_manager = pm

    -- installed packages that matter for Wi-Fi / mesh (names + versions)
    local prefixes = { "wpad", "hostapd", "wpa-supplicant", "usteer", "luci-app-usteer", "wifischedule",
        "luci-app-wifischedule", "kmod-batman-adv", "batctl", "mesh11sd", "dawn", "prplmesh", "easymesh",
        "iwinfo", "iw", "etherwake", "kmod-mac80211" }
    local function wanted(name)
        for _, p in ipairs(prefixes) do
            if name == p or name:sub(1, #p + 1) == p .. "-" then return true end
        end
        return false
    end
    local listing = ""
    if pm.apk then
        listing = cmd_out("apk list -I 2>/dev/null")
    elseif pm.opkg then
        listing = cmd_out("opkg list-installed 2>/dev/null")
    end
    local pkgs = {}
    for line in listing:gmatch("[^\r\n]+") do
        local name, ver
        if pm.apk then
            name, ver = line:match("^([%w%._%+-]-)%-(%d[%w%._%+~-]*)%s")
        else
            name, ver = line:match("^(%S+) %- (%S+)")
        end
        if name and wanted(name) then pkgs[name] = ver or "" end
    end
    out.packages = pkgs

    -- wpad flavour (inferred from the package name; basic builds have no 802.11s mesh / full SAE)
    local wpad = { name = "", flavor = "unknown", mesh = false }
    for name in pairs(pkgs) do
        if name:match("^wpad") then
            wpad.name = name
            if name:match("basic") then wpad.flavor = "basic"
            elseif name:match("mini") then wpad.flavor = "mini"
            elseif name:match("mesh") then wpad.flavor = "mesh"; wpad.mesh = true
            else wpad.flavor = "full"; wpad.mesh = true end
        end
    end
    out.wpad = wpad

    -- ubus objects that exist right now
    local objs = {}
    for line in cmd_out("ubus list 2>/dev/null"):gmatch("[^\r\n]+") do objs[line] = true end
    out.ubus = {
        hostapd = objs["hostapd"] or false,
        iwinfo = objs["iwinfo"] or false,
        usteer = objs["usteer"] or false,
        wpa_supplicant = objs["wpa_supplicant"] or false,
        ["network.wireless"] = objs["network.wireless"] or false,
        ["untangled.mesh"] = objs["untangled.mesh"] or false,
        ["luci.easy_network"] = objs["luci.easy_network"] or false,
    }
    local function methods_of(obj)
        local list = {}
        for m in cmd_out("ubus -v list " .. obj .. " 2>/dev/null"):gmatch('"([%w_]+)"%s*:%s*{') do list[#list + 1] = m end
        return list
    end
    out.ubus_methods = {
        iwinfo = objs["iwinfo"] and methods_of("iwinfo") or {},
        usteer = objs["usteer"] and methods_of("usteer") or {},
    }

    -- EasyMesh / Multi-AP: only counts as present if a real controller/agent exists
    local multiap = false
    for name in pairs(objs) do
        if name:match("^ieee1905") or name:match("prplmesh") or name:match("mapcontroller") or name:match("^Device%.WiFi") then multiap = true end
    end
    for name in pairs(pkgs) do
        if name:match("prplmesh") or name:match("^easymesh") then multiap = true end
    end
    out.easymesh = { present = multiap }

    -- usteer: daemon, config, and live data (read as root so session ACLs cannot hide it)
    local us = {
        binary = file_exists("/sbin/usteerd") or file_exists("/usr/sbin/usteerd")
            or file_exists("/sbin/usteer") or file_exists("/usr/sbin/usteer"),
        init = file_exists("/etc/init.d/usteer"),
        config = file_exists("/etc/config/usteer"),
        running = trim(cmd_out("pidof usteerd 2>/dev/null")) ~= ""
            or trim(cmd_out("pidof usteer 2>/dev/null")) ~= "",
    }
    if objs["usteer"] then
        us.local_info = parse_ubus_json("ubus call usteer local_info 2>/dev/null")
        us.remote_hosts = parse_ubus_json("ubus call usteer remote_hosts 2>/dev/null")
        us.remote_info = parse_ubus_json("ubus call usteer remote_info 2>/dev/null")
        us.clients = parse_ubus_json("ubus call usteer get_clients 2>/dev/null")
    end
    out.usteer = us

    -- hostapd interface state (802.11k/v/r engine)
    out.hostapd = objs["hostapd"] and parse_ubus_json("ubus call hostapd status 2>/dev/null") or nil

    -- wifi schedule + channel optimizer
    local cron = read_file("/etc/crontabs/root") or ""
    local ws_cron, opt_cron = 0, nil
    for line in cron:gmatch("[^\r\n]+") do
        if line:match("wifi_schedule") then ws_cron = ws_cron + 1 end
        if line:match("wifi%-channel%-optimizer") and not line:match("^%s*#") then opt_cron = trim(line) end
    end
    out.wifi_schedule = {
        script = file_exists("/usr/bin/wifi_schedule.sh"),
        init = file_exists("/etc/init.d/wifi_schedule"),
        config = file_exists("/etc/config/wifi_schedule"),
        cron_lines = ws_cron,
    }
    out.channel_optimizer = { script = file_exists("/usr/sbin/wifi-channel-optimizer"), cron = opt_cron }

    out.tools = {
        iw = file_exists("/usr/sbin/iw") or file_exists("/usr/bin/iw"),
        hostapd_cli = file_exists("/usr/sbin/hostapd_cli"),
        wifi = file_exists("/sbin/wifi"),
        etherwake = file_exists("/usr/bin/etherwake") or file_exists("/usr/bin/ether-wake"),
    }
    out.time = os.time()
    reply(out)
end

local function term_exec()
    local cmd = trim(params.cmd or "")
    if cmd == "" then
        reply({ ok = false, output = "Empty command" })
        return
    end
    local f = io.popen("/bin/sh -c " .. string.format("%q", cmd) .. " 2>&1; echo __RC__:$?", "r")
    local raw = f and (f:read("*a") or "") or ""
    if f then f:close() end
    local body, rc = raw:match("^(.*)__RC__:(%d+)%s*$")
    reply({ ok = (tonumber(rc) or 1) == 0, code = tonumber(rc) or 1, output = body or raw })
end

local dispatch = {
    sys_overview = sys_overview,
    init_list = init_list,
    init_action = init_action,
    proc_list = proc_list,
    proc_signal = proc_signal,
    led_list = led_list,
    led_apply = led_apply,
    watchcat_apply = watchcat_apply,
    wifi_apply = wifi_apply,
    wifi_scan = wifi_scan,
    wifi_optimize = wifi_optimize,
    wifi_caps = wifi_caps,
    wol_wake = wol_wake,
    term_exec = term_exec
}

if dispatch[method] then
    dispatch[method]()
else
    reply({ error = "Unknown method: " .. tostring(method) })
end
