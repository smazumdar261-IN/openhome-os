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
    local rc = os.execute("/etc/init.d/openhome-sysopt running >/dev/null 2>&1")
    if rc == 0 or rc == true then
        info.running = true
    end
    -- Telemetry from /tmp/openhome-sysopt.state.json (daemon-written, atomic).
    local content = read_file("/tmp/openhome-sysopt.state.json")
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
    local mode = trim(cmd_out("uci -q get openhome.led.mode 2>/dev/null"))
    local out = ""
    if mode ~= "manual" and file_exists("/usr/sbin/openhome-led-sync") then
        out = cmd_out("/usr/sbin/openhome-led-sync 2>&1; (/usr/sbin/openhome-netcheck >/dev/null 2>&1 &)")
    else
        out = cmd_out("/etc/init.d/led restart 2>&1")
    end
    reply({ ok = true, mode = (mode == "manual") and "manual" or "auto", output = trim(out) })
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

local function shq(s)
    return "'" .. tostring(s or ""):gsub("'", "'\\''") .. "'"
end

local function valid_ipv4(ip)
    if type(ip) ~= "string" then return false end
    local a, b, c, d = ip:match("^(%d+)%.(%d+)%.(%d+)%.(%d+)$")
    a, b, c, d = tonumber(a), tonumber(b), tonumber(c), tonumber(d)
    if not (a and b and c and d) then return false end
    return a >= 0 and a <= 255 and b >= 0 and b <= 255 and c >= 0 and c <= 255 and d >= 0 and d <= 255
end

local function uci_get(key, cfg_dir)
    local prefix = cfg_dir and ("uci -c " .. shq(cfg_dir) .. " -q get ") or "uci -q get "
    return trim(cmd_out(prefix .. shq(key) .. " 2>/dev/null"))
end

local function uci_set(key, val, cfg_dir)
    local prefix = cfg_dir and ("uci -c " .. shq(cfg_dir) .. " -q set ") or "uci -q set "
    os.execute(prefix .. shq(key .. "=" .. tostring(val or "")) .. " >/dev/null 2>&1")
end

local function uci_del(key, cfg_dir)
    local prefix = cfg_dir and ("uci -c " .. shq(cfg_dir) .. " -q delete ") or "uci -q delete "
    os.execute(prefix .. shq(key) .. " >/dev/null 2>&1")
end

local function uci_add_list(key, val, cfg_dir)
    local prefix = cfg_dir and ("uci -c " .. shq(cfg_dir) .. " -q add_list ") or "uci -q add_list "
    os.execute(prefix .. shq(key .. "=" .. tostring(val or "")) .. " >/dev/null 2>&1")
end

local function uci_del_list(key, val, cfg_dir)
    local prefix = cfg_dir and ("uci -c " .. shq(cfg_dir) .. " -q del_list ") or "uci -q del_list "
    os.execute(prefix .. shq(key .. "=" .. tostring(val or "")) .. " >/dev/null 2>&1")
end

local function uci_commit(pkg, cfg_dir)
    local prefix = cfg_dir and ("uci -c " .. shq(cfg_dir) .. " -q commit ") or "uci -q commit "
    os.execute(prefix .. shq(pkg) .. " >/dev/null 2>&1")
end

local function ensure_mesh_cfg(cfg_dir)
    local path = (cfg_dir or "/etc/config") .. "/openhome_mesh"
    if not file_exists(path) then
        local f = io.open(path, "a")
        if f then f:close() end
    end
end

local function find_br_lan(cfg_dir)
    local prefix = cfg_dir and ("uci -c " .. shq(cfg_dir) .. " -q show network") or "uci -q show network"
    local out = cmd_out(prefix .. " 2>/dev/null")
    for line in out:gmatch("[^\r\n]+") do
        local sec = line:match("^network%.([^.=]+)%.name='br%-lan'$")
        if sec then
            local ports = {}
            local raw_ports = uci_get("network." .. sec .. ".ports", cfg_dir)
            for p in raw_ports:gmatch("%S+") do ports[#ports + 1] = p end
            return sec, ports
        end
    end
    return nil, {}
end

local function detect_wan_dev(br_ports, cfg_dir)
    local d = uci_get("network.wan.device", cfg_dir)
    if d ~= "" and valid_token(d) and not d:match("^br%-") then return d end
    d = uci_get("openhome_mesh.wan.device", cfg_dir)
    if d ~= "" and valid_token(d) and not d:match("^br%-") then return d end
    for _, p in ipairs(br_ports or {}) do
        if p == "wan" or p:match("^wan%d*$") then return p end
    end
    if file_exists("/sys/class/net/wan/address") then return "wan" end
    return ""
end

local function list_contains(arr, item)
    for _, v in ipairs(arr or {}) do
        if v == item then return true end
    end
    return false
end

local function neigh_map()
    local map = {}
    for line in cmd_out("ip neigh show dev br-lan 2>/dev/null"):gmatch("[^\r\n]+") do
        local ip = line:match("^(%d+%.%d+%.%d+%.%d+)%s+")
        local mac = line:match("lladdr%s+([%x:]+)")
        if ip and mac then
            map[ip] = { mac = mac:upper(), state = line:match("(%S+)%s*$") or "" }
        end
    end
    return map
end

local function lease_map()
    local map = {}
    local raw = read_file("/tmp/dhcp.leases") or ""
    for line in raw:gmatch("[^\r\n]+") do
        local _, mac, ip, host = line:match("^(%S+)%s+(%S+)%s+(%S+)%s+(%S+)")
        if ip and mac then
            map[ip] = { mac = mac:upper(), hostname = (host ~= "*" and host or "") }
        end
    end
    return map
end

local function gen_pin_6()
    local f = io.open("/dev/urandom", "rb")
    local n = 0
    if f then
        local b = f:read(4)
        f:close()
        if b and #b == 4 then
            n = ((b:byte(1) * 16777216) + (b:byte(2) * 65536) + (b:byte(3) * 256) + b:byte(4)) % 900000 + 100000
        end
    end
    if n == 0 then
        math.randomseed(os.time())
        n = math.random(100000, 999999)
    end
    return tostring(n)
end

local function ensure_sync_pin(regen)
    local cur = uci_get("openhome_mesh.sync.pin")
    if regen or not cur:match("^%d%d%d%d%d%d$") then
        ensure_mesh_cfg()
        cur = gen_pin_6()
        uci_set("openhome_mesh.sync", "sync_cfg")
        uci_set("openhome_mesh.sync.pin", cur)
        if uci_get("openhome_mesh.sync.allow") == "" then
            uci_set("openhome_mesh.sync.allow", "1")
        end
        uci_commit("openhome_mesh")
    end
    return cur
end

local function local_wifi_clients_count()
    local total = 0
    local ws = parse_ubus_json("ubus call network.wireless status 2>/dev/null") or {}
    for _, rdata in pairs(ws) do
        if type(rdata) == "table" and type(rdata.interfaces) == "table" then
            for _, iface in ipairs(rdata.interfaces) do
                local cfg = type(iface.config) == "table" and iface.config or {}
                if iface.ifname and valid_token(iface.ifname) and cfg.mode == "ap" then
                    local out = cmd_out("iw dev " .. shq(iface.ifname) .. " station dump 2>/dev/null")
                    for _ in out:gmatch("Station%s+[%x:]+") do total = total + 1 end
                end
            end
        end
    end
    return total
end

local function detect_backhaul_type(br_ports)
    for _, p in ipairs(br_ports or {}) do
        if not p:match("^phy") and not p:match("^wlan") and not p:match("^ath") and not p:match("^mt76") and not p:match("mesh") then
            if trim(read_file("/sys/class/net/" .. p .. "/carrier") or "0") == "1" then
                return "wired"
            end
        end
    end
    if uci_get("wireless.mesh0") ~= "" and uci_get("wireless.mesh0.disabled") ~= "1" then
        return "802.11s"
    end
    return "wired"
end

local function saved_mesh_nodes()
    local nodes = {}
    local out = cmd_out("uci -q show openhome_mesh 2>/dev/null")
    local order = {}
    for line in out:gmatch("[^\r\n]+") do
        local sec = line:match("^openhome_mesh%.([^.=]+)=node$")
        if sec and not nodes[sec] then
            nodes[sec] = { id = sec }
            order[#order + 1] = sec
        end
    end
    local res = {}
    for _, sec in ipairs(order) do
        local ip = uci_get("openhome_mesh." .. sec .. ".ip")
        if valid_ipv4(ip) then
            res[#res + 1] = {
                id = sec,
                ip = ip,
                mac = uci_get("openhome_mesh." .. sec .. ".mac"):upper(),
                hostname = uci_get("openhome_mesh." .. sec .. ".hostname"),
                kind = uci_get("openhome_mesh." .. sec .. ".kind"),
                model = uci_get("openhome_mesh." .. sec .. ".model"),
                paired = (uci_get("openhome_mesh." .. sec .. ".pin") ~= ""),
                source = "saved",
            }
        end
    end
    return res
end

local function mesh_status()
    local br_sec, br_ports = find_br_lan()
    local wan_dev = detect_wan_dev(br_ports)
    local has_wan = uci_get("network.wan") ~= ""
    local wan_as_lan = (not has_wan) and wan_dev ~= "" and list_contains(br_ports, wan_dev)
    local wan_carrier = false
    if wan_dev ~= "" then
        wan_carrier = trim(read_file("/sys/class/net/" .. wan_dev .. "/carrier") or "0") == "1"
    end

    local dhcp_ignore = uci_get("dhcp.lan.ignore")
    local dhcp_v4 = uci_get("dhcp.lan.dhcpv4")
    local dhcp_v6 = uci_get("dhcp.lan.dhcpv6")
    local dhcp_ra = uci_get("dhcp.lan.ra")
    local dhcp_disabled = (dhcp_ignore == "1" or dhcp_v4 == "disabled")
    local dhcp_bak = uci_get("openhome_mesh.dhcp_bak.saved") == "1"

    local role = uci_get("openhome_mesh.state.role")
    if role ~= "main" and role ~= "node" then
        role = dhcp_disabled and "node" or "main"
    end

    local lan_st = parse_ubus_json("ubus call network.interface.lan status 2>/dev/null") or {}
    local lan_ip = (lan_st["ipv4-address"] and lan_st["ipv4-address"][1] and lan_st["ipv4-address"][1].address) or uci_get("network.lan.ipaddr"):match("^([^/]+)") or ""
    local lan_mask = (lan_st["ipv4-address"] and lan_st["ipv4-address"][1] and lan_st["ipv4-address"][1].mask) or 24
    local lan_proto = uci_get("network.lan.proto")
    local lan_gw = uci_get("network.lan.gateway")
    local lan_mac = trim(read_file("/sys/class/net/br-lan/address") or ""):upper()
    local hostname = uci_get("system.@system[0].hostname")
    if hostname == "" then hostname = trim(cmd_out("uname -n 2>/dev/null")) end

    local mesh_if = uci_get("wireless.mesh0")
    local wmesh_on = (mesh_if ~= "" and uci_get("wireless.mesh0.disabled") ~= "1")
    local wmesh_dev = uci_get("wireless.mesh0.device")
    local wmesh_band = wmesh_dev ~= "" and uci_get("wireless." .. wmesh_dev .. ".band") or ""

    local n_map = neigh_map()
    local l_map = lease_map()
    local usteer_hosts = parse_ubus_json("ubus call usteer remote_hosts 2>/dev/null") or {}
    local usteer_info = parse_ubus_json("ubus call usteer remote_info 2>/dev/null") or {}

    local peers_by_ip = {}
    for _, sn in ipairs(saved_mesh_nodes()) do
        peers_by_ip[sn.ip] = sn
    end
    for ip, _ in pairs(usteer_hosts) do
        if valid_ipv4(ip) then
            local p = peers_by_ip[ip] or { ip = ip, source = "usteer", kind = "openwrt" }
            p.usteer_peer = true
            local ni = n_map[ip]
            local li = l_map[ip]
            if (p.mac or "") == "" then p.mac = (ni and ni.mac) or (li and li.mac) or "" end
            if (p.hostname or "") == "" then p.hostname = (li and li.hostname) or "" end
            peers_by_ip[ip] = p
        end
    end
    local announced = {}
    local ann_raw = read_file("/tmp/openhome-mesh-nodes.json") or ""
    if ann_raw ~= "" then
        local oka, parsed = pcall(json.parse, ann_raw)
        if oka and type(parsed) == "table" then
            for _, av in pairs(parsed) do
                if type(av) == "table" and valid_ipv4(av.ip or "") then
                    announced[av.ip] = av
                end
            end
        end
    end

    -- Parallel live ICMP probe (1 pkt, 1s timeout) for instant, subnet-agnostic mesh node status.
    -- Total wall time stays <= ~1s regardless of node count; avoids STALE ARP / expiring usteer TTL ghosts.
    local live_ping = {}
    local probe_ips = {}
    for ip, _ in pairs(peers_by_ip) do
        if valid_ipv4(ip) then probe_ips[#probe_ips + 1] = ip end
    end
    if #probe_ips > 0 then
        local cmds = {}
        for _, ip in ipairs(probe_ips) do
            cmds[#cmds + 1] = "(ping -c 1 -W 1 " .. shq(ip) .. " >/dev/null 2>&1 && echo " .. shq(ip .. " 1") .. " || echo " .. shq(ip .. " 0") .. ") &"
        end
        cmds[#cmds + 1] = "wait"
        local out = cmd_out(table.concat(cmds, " "))
        for line in out:gmatch("[^\r\n]+") do
            local pip, ok = line:match("^(%d+%.%d+%.%d+%.%d+)%s+([01])$")
            if pip then live_ping[pip] = (ok == "1") end
        end
    end

    for ip, p in pairs(peers_by_ip) do
        local ni = n_map[ip]
        local li = l_map[ip]
        local ai = announced[ip]
        if (p.mac or "") == "" and ni then p.mac = ni.mac end
        if (p.mac or "") == "" and li then p.mac = li.mac end
        if (p.mac or "") == "" and ai and type(ai.mac) == "string" then p.mac = ai.mac:upper() end
        if (p.hostname or "") == "" and li then p.hostname = li.hostname end
        if (p.hostname or "") == "" and ai and type(ai.hostname) == "string" then p.hostname = ai.hostname end
        if (p.model or "") == "" and ai and type(ai.model) == "string" then p.model = ai.model end
        if ai and type(ai.backhaul) == "string" and ai.backhaul ~= "" then p.backhaul = ai.backhaul end
        local n_state = ni and ni.state or ""
        local neigh_active = (n_state == "REACHABLE" or n_state == "DELAY" or n_state == "PERMANENT")
        if live_ping[ip] == true then
            p.online = true
        elseif live_ping[ip] == false then
            p.online = false
        else
            p.online = neigh_active
        end
        if p.usteer_peer == true and not p.online then
            p.usteer_stale = true
        end
        p.radios = {}
        local u_clients = 0
        for rk, rv in pairs(usteer_info) do
            if type(rk) == "string" and rk:sub(1, #ip + 1) == (ip .. "#") and type(rv) == "table" then
                u_clients = u_clients + (tonumber(rv.n_assoc) or 0)
                p.radios[#p.radios + 1] = {
                    iface = rk:sub(#ip + 2),
                    ssid = rv.ssid,
                    freq = rv.freq,
                    n_assoc = rv.n_assoc,
                    load = rv.load,
                }
            end
        end
        p.clients = (#p.radios > 0) and u_clients or (ai and tonumber(ai.clients) or 0)
    end
    local mac_owner = {}
    if lan_mac ~= "" and lan_ip ~= "" then mac_owner[lan_mac:upper()] = lan_ip end
    for ip, p in pairs(peers_by_ip) do
        local pm = trim(p.mac or ""):upper()
        if pm ~= "" then
            if mac_owner[pm] and mac_owner[pm] ~= ip then
                p.mac_conflict = true
                p.conflict_with = mac_owner[pm]
            else
                mac_owner[pm] = ip
            end
        end
    end
    -- Second pass so the first-seen peer also gets flagged when two peers share a MAC.
    local mac_count = {}
    for _, p in pairs(peers_by_ip) do
        local pm = trim(p.mac or ""):upper()
        if pm ~= "" then mac_count[pm] = (mac_count[pm] or 0) + 1 end
    end
    for ip, p in pairs(peers_by_ip) do
        local pm = trim(p.mac or ""):upper()
        if pm ~= "" and not p.mac_conflict and (mac_count[pm] or 0) > 1 then
            for oip, op in pairs(peers_by_ip) do
                if oip ~= ip and trim(op.mac or ""):upper() == pm then
                    p.mac_conflict = true
                    p.conflict_with = oip
                    break
                end
            end
        end
    end
    local nodes = {}
    for _, p in pairs(peers_by_ip) do nodes[#nodes + 1] = p end
    table.sort(nodes, function(a, b) return (a.ip or "") < (b.ip or "") end)

    local sync_allow = (uci_get("openhome_mesh.sync.allow") ~= "0")
    local sync_pin = (role == "node") and ensure_sync_pin(false) or nil

    reply({
        role = role,
        hostname = hostname,
        lan = { ip = lan_ip, mask = lan_mask, proto = lan_proto, gateway = lan_gw, mac = lan_mac },
        wan_as_lan = wan_as_lan,
        wan_device = wan_dev,
        wan_carrier = wan_carrier,
        wan_backup = uci_get("openhome_mesh.wan.device") ~= "",
        br_lan_section = br_sec or "",
        br_lan_ports = br_ports,
        dhcp = {
            disabled = dhcp_disabled,
            ignore = dhcp_ignore,
            dhcpv4 = dhcp_v4,
            dhcpv6 = dhcp_v6,
            ra = dhcp_ra,
            backup_saved = dhcp_bak,
        },
        wireless_mesh = {
            enabled = wmesh_on,
            mesh_id = uci_get("wireless.mesh0.mesh_id"),
            band = wmesh_band,
            device = wmesh_dev,
        },
        lan_mesh = {
            enabled = uci_get("openhome_mesh.lan_mesh.enabled") == "1",
            main_ip = uci_get("openhome_mesh.lan_mesh.main_ip"),
            announced_at = tonumber(uci_get("openhome_mesh.lan_mesh.announced_at")) or 0,
        },
        sync = {
            allow = sync_allow,
            pin = sync_pin,
            last_sync_at = tonumber(uci_get("openhome_mesh.sync.last_sync_at")) or 0,
            last_from = uci_get("openhome_mesh.sync.last_from"),
        },
        nodes = nodes,
    })
end

local function mesh_wan_as_lan()
    local enable = (params.enable == true)
    local dry_run = (params.dry_run == true)
    local cfg_dir = nil
    if dry_run then
        cfg_dir = "/tmp/mesh-wan-dryrun-" .. tostring(os.time())
        os.execute("mkdir -p " .. shq(cfg_dir) .. " && cp /etc/config/network " .. shq(cfg_dir .. "/network") .. " && ([ -f /etc/config/openhome_mesh ] && cp /etc/config/openhome_mesh " .. shq(cfg_dir .. "/openhome_mesh") .. " || touch " .. shq(cfg_dir .. "/openhome_mesh") .. ")")
    else
        ensure_mesh_cfg()
    end

    local br_sec, br_ports = find_br_lan(cfg_dir)
    if not br_sec then
        if dry_run then os.execute("rm -rf " .. shq(cfg_dir)) end
        reply({ ok = false, error = "Could not find br-lan device section in /etc/config/network" })
        return
    end
    local wan_dev = detect_wan_dev(br_ports, cfg_dir)
    if wan_dev == "" or not valid_token(wan_dev) or wan_dev:match("^br%-") then
        if dry_run then os.execute("rm -rf " .. shq(cfg_dir)) end
        reply({ ok = false, error = "Could not detect a valid physical WAN port device" })
        return
    end

    if enable then
        if uci_get("network.wan", cfg_dir) ~= "" then
            uci_set("openhome_mesh.wan", "wan_backup", cfg_dir)
            uci_set("openhome_mesh.wan.device", wan_dev, cfg_dir)
            local wp = uci_get("network.wan.proto", cfg_dir)
            uci_set("openhome_mesh.wan.proto", wp ~= "" and wp or "dhcp", cfg_dir)
            local w6p = uci_get("network.wan6.proto", cfg_dir)
            uci_set("openhome_mesh.wan.wan6_proto", w6p ~= "" and w6p or "dhcpv6", cfg_dir)
            uci_del("network.wan", cfg_dir)
            uci_del("network.wan6", cfg_dir)
        elseif uci_get("openhome_mesh.wan.device", cfg_dir) == "" then
            uci_set("openhome_mesh.wan", "wan_backup", cfg_dir)
            uci_set("openhome_mesh.wan.device", wan_dev, cfg_dir)
            uci_set("openhome_mesh.wan.proto", "dhcp", cfg_dir)
            uci_set("openhome_mesh.wan.wan6_proto", "dhcpv6", cfg_dir)
        end
        uci_del_list("network." .. br_sec .. ".ports", wan_dev, cfg_dir)
        uci_add_list("network." .. br_sec .. ".ports", wan_dev, cfg_dir)
    else
        uci_del_list("network." .. br_sec .. ".ports", wan_dev, cfg_dir)
        local wp = uci_get("openhome_mesh.wan.proto", cfg_dir)
        if wp == "" then wp = "dhcp" end
        local w6p = uci_get("openhome_mesh.wan.wan6_proto", cfg_dir)
        if w6p == "" then w6p = "dhcpv6" end
        uci_set("network.wan", "interface", cfg_dir)
        uci_set("network.wan.device", wan_dev, cfg_dir)
        uci_set("network.wan.proto", wp, cfg_dir)
        uci_set("network.wan6", "interface", cfg_dir)
        uci_set("network.wan6.device", wan_dev, cfg_dir)
        uci_set("network.wan6.proto", w6p, cfg_dir)
    end

    uci_commit("openhome_mesh", cfg_dir)
    uci_commit("network", cfg_dir)

    if dry_run then
        local preview = cmd_out("uci -c " .. shq(cfg_dir) .. " -q show network 2>/dev/null")
        local mesh_preview = cmd_out("uci -c " .. shq(cfg_dir) .. " -q show openhome_mesh.wan 2>/dev/null")
        os.execute("rm -rf " .. shq(cfg_dir))
        reply({ ok = true, dry_run = true, enable = enable, wan_device = wan_dev, uci_network = preview, uci_backup = mesh_preview })
        return
    end

    -- Non-destructive reload guard: reply first, reload netifd after 1s so HTTP/ubus call returns cleanly.
    os.execute("(sleep 1; ubus call network reload >/dev/null 2>&1) >/dev/null 2>&1 &")
    local _, updated_ports = find_br_lan()
    reply({ ok = true, dry_run = false, enable = enable, wan_device = wan_dev, br_lan_ports = updated_ports })
end

local function find_radio_by_band(band)
    local out = cmd_out("uci -q show wireless 2>/dev/null")
    local first_radio = nil
    for line in out:gmatch("[^\r\n]+") do
        local sec = line:match("^wireless%.([^.=]+)=wifi%-device$")
        if sec then
            if not first_radio then first_radio = sec end
            if uci_get("wireless." .. sec .. ".band") == band then return sec end
        end
    end
    return first_radio
end

local function mesh_wireless_apply()
    local enable = (params.enable == true)
    local role = (params.role == "node") and "node" or "main"
    ensure_mesh_cfg()
    uci_set("openhome_mesh.state", "mesh_state")
    uci_set("openhome_mesh.state.role", role)

    local net_changed = false
    if enable then
        local mesh_id = trim(params.mesh_id or "OpenHomeMesh")
        local key = tostring(params.key or "")
        local band = (params.band == "2g") and "2g" or "5g"
        if mesh_id == "" or #mesh_id > 32 or not mesh_id:match("^[A-Za-z0-9_.-]+$") then
            reply({ ok = false, error = "Mesh ID must be 1-32 letters, numbers, '.', '_' or '-'." })
            return
        end
        if #key < 8 or #key > 63 then
            reply({ ok = false, error = "Mesh password must be 8-63 characters for SAE encryption." })
            return
        end
        local radio = find_radio_by_band(band)
        if not radio then
            reply({ ok = false, error = "No wireless radio found." })
            return
        end

        if role == "node" then
            local lan_mode = (params.lan_mode == "dhcp") and "dhcp" or "static"
            local cur_proto = uci_get("network.lan.proto")
            local cur_ip = uci_get("network.lan.ipaddr"):match("^([^/]+)") or ""
            local static_ip = trim(params.static_ip or cur_ip)
            local gw = trim(params.gateway or uci_get("network.lan.gateway") or "192.168.1.1")

            if lan_mode == "static" then
                if not valid_ipv4(static_ip) or not valid_ipv4(gw) then
                    reply({ ok = false, error = "Enter a valid non-colliding static IP and Main Router gateway (or pick DHCP)." })
                    return
                end
                if static_ip == gw or static_ip == "192.168.1.1" then
                    reply({ ok = false, error = "Collision guard: Node LAN IP (" .. static_ip .. ") cannot match the Main Router IP (" .. gw .. ")." })
                    return
                end
                if cur_proto ~= "static" or cur_ip ~= static_ip or uci_get("network.lan.gateway") ~= gw then
                    if uci_get("openhome_mesh.net_bak.saved") ~= "1" then
                        uci_set("openhome_mesh.net_bak", "net_backup")
                        uci_set("openhome_mesh.net_bak.saved", "1")
                        uci_set("openhome_mesh.net_bak.proto", cur_proto)
                        uci_set("openhome_mesh.net_bak.ipaddr", uci_get("network.lan.ipaddr"))
                        uci_set("openhome_mesh.net_bak.netmask", uci_get("network.lan.netmask"))
                        uci_set("openhome_mesh.net_bak.gateway", uci_get("network.lan.gateway"))
                    end
                    uci_del("network.lan.ipaddr")
                    uci_set("network.lan.proto", "static")
                    uci_set("network.lan.ipaddr", static_ip)
                    uci_set("network.lan.netmask", "255.255.255.0")
                    uci_set("network.lan.gateway", gw)
                    uci_del("network.lan.dns")
                    uci_add_list("network.lan.dns", gw)
                    uci_del("network.lan.ip6assign")
                    net_changed = true
                end
            else
                if cur_proto ~= "dhcp" then
                    if uci_get("openhome_mesh.net_bak.saved") ~= "1" then
                        uci_set("openhome_mesh.net_bak", "net_backup")
                        uci_set("openhome_mesh.net_bak.saved", "1")
                        uci_set("openhome_mesh.net_bak.proto", cur_proto)
                        uci_set("openhome_mesh.net_bak.ipaddr", uci_get("network.lan.ipaddr"))
                        uci_set("openhome_mesh.net_bak.netmask", uci_get("network.lan.netmask"))
                        uci_set("openhome_mesh.net_bak.gateway", uci_get("network.lan.gateway"))
                    end
                    uci_set("network.lan.proto", "dhcp")
                    uci_del("network.lan.ipaddr")
                    uci_del("network.lan.netmask")
                    uci_del("network.lan.gateway")
                    uci_del("network.lan.dns")
                    uci_del("network.lan.ip6assign")
                    net_changed = true
                end
            end

            -- Auto-lock LAN DHCP on Mesh Node after saving prior values once
            if uci_get("openhome_mesh.dhcp_bak.saved") ~= "1" then
                uci_set("openhome_mesh.dhcp_bak", "dhcp_backup")
                uci_set("openhome_mesh.dhcp_bak.saved", "1")
                uci_set("openhome_mesh.dhcp_bak.ignore", uci_get("dhcp.lan.ignore"))
                uci_set("openhome_mesh.dhcp_bak.dhcpv4", uci_get("dhcp.lan.dhcpv4"))
                uci_set("openhome_mesh.dhcp_bak.dhcpv6", uci_get("dhcp.lan.dhcpv6"))
                uci_set("openhome_mesh.dhcp_bak.ra", uci_get("dhcp.lan.ra"))
            end
            uci_set("dhcp.lan.ignore", "1")
            uci_set("dhcp.lan.dhcpv4", "disabled")
            uci_set("dhcp.lan.dhcpv6", "disabled")
            uci_set("dhcp.lan.ra", "disabled")
        else
            -- Main Router: keep LAN DHCP enabled
            uci_del("dhcp.lan.ignore")
            uci_set("dhcp.lan.dhcpv4", "server")
        end

        uci_set("wireless." .. radio .. ".disabled", "0")
        uci_set("wireless.mesh0", "wifi-iface")
        uci_set("wireless.mesh0.device", radio)
        uci_set("wireless.mesh0.network", "lan")
        uci_set("wireless.mesh0.mode", "mesh")
        uci_set("wireless.mesh0.mesh_id", mesh_id)
        uci_set("wireless.mesh0.mesh_fwding", "1")
        uci_set("wireless.mesh0.mesh_rssi_threshold", "-80")
        uci_set("wireless.mesh0.encryption", "sae")
        uci_set("wireless.mesh0.key", key)
        uci_set("wireless.mesh0.disabled", "0")

        -- Enable 802.11k/v/r + usteer local_mode=0 for seamless roaming
        local wout = cmd_out("uci -q show wireless 2>/dev/null")
        local main_ssid = ""
        for line in wout:gmatch("[^\r\n]+") do
            local sec = line:match("^wireless%.([^.=]+)=wifi%-iface$")
            if sec and sec ~= "mesh0" and uci_get("wireless." .. sec .. ".mode") == "ap"
               and uci_get("wireless." .. sec .. ".network") == "lan"
               and uci_get("wireless." .. sec .. ".disabled") ~= "1" then
                if main_ssid == "" then main_ssid = uci_get("wireless." .. sec .. ".ssid") end
                uci_set("wireless." .. sec .. ".ieee80211k", "1")
                uci_set("wireless." .. sec .. ".rrm_neighbor_report", "1")
                uci_set("wireless." .. sec .. ".rrm_beacon_report", "1")
                uci_set("wireless." .. sec .. ".ieee80211v", "1")
                uci_set("wireless." .. sec .. ".bss_transition", "1")
                uci_set("wireless." .. sec .. ".ieee80211r", "1")
                uci_set("wireless." .. sec .. ".ft_over_ds", "0")
                uci_set("wireless." .. sec .. ".ft_psk_generate_local", "1")
                local md = uci_get("wireless." .. sec .. ".mobility_domain")
                if md == "" then uci_set("wireless." .. sec .. ".mobility_domain", "e048") end
            end
        end
        if file_exists("/etc/config/usteer") then
            uci_set("usteer.@usteer[0].enabled", "1")
            uci_set("usteer.@usteer[0].network", "lan")
            uci_set("usteer.@usteer[0].local_mode", "0")
            uci_set("usteer.@usteer[0].assoc_steering", "1")
            uci_set("usteer.@usteer[0].roam_scan_snr", "-68")
            uci_set("usteer.@usteer[0].roam_trigger_snr", "-74")
            uci_set("usteer.@usteer[0].roam_trigger_interval", "30000")
            uci_set("usteer.@usteer[0].roam_kick_delay", "5000")
            uci_set("usteer.@usteer[0].signal_diff_threshold", "10")
            uci_set("usteer.@usteer[0].min_snr", "-85")
            uci_set("usteer.@usteer[0].min_snr_kick_delay", "5000")
            uci_set("usteer.@usteer[0].band_steering_min_snr", "-68")
            uci_set("usteer.@usteer[0].band_steering_interval", "30000")
            uci_set("usteer.@usteer[0].sta_block_timeout", "10000")
            if main_ssid ~= "" and uci_get("usteer.@usteer[0].ssid_list") == "" then
                uci_add_list("usteer.@usteer[0].ssid_list", main_ssid)
            end
            uci_commit("usteer")
        end

        uci_commit("openhome_mesh")
        uci_commit("dhcp")
        uci_commit("network")
        uci_commit("wireless")
        if role == "node" then
            os.execute("[ -x /etc/init.d/rogue-dhcp-guard ] && { /etc/init.d/rogue-dhcp-guard stop >/dev/null 2>&1; /etc/init.d/rogue-dhcp-guard disable >/dev/null 2>&1; } || true")
        else
            os.execute("[ -x /etc/init.d/rogue-dhcp-guard ] && { /etc/init.d/rogue-dhcp-guard enable >/dev/null 2>&1; /etc/init.d/rogue-dhcp-guard restart >/dev/null 2>&1; } || true")
        end
        os.execute("(sleep 1; " .. (net_changed and "ubus call network reload; " or "") .. "/etc/init.d/dnsmasq restart >/dev/null 2>&1; /etc/init.d/odhcpd restart >/dev/null 2>&1; wifi reload >/dev/null 2>&1; [ -x /etc/init.d/usteer ] && /etc/init.d/usteer restart >/dev/null 2>&1) >/dev/null 2>&1 &")
        reply({ ok = true, enabled = true, role = role, dhcp_locked = (role == "node"), net_changed = net_changed })
        return
    else
        -- Disable Wireless True Mesh: tear down 802.11s and cleanly revert DHCP from backup
        uci_del("wireless.mesh0")
        uci_commit("wireless")
        local dhcp_reverted = false
        if uci_get("openhome_mesh.dhcp_bak.saved") == "1" then
            local function restore_opt(opt)
                local v = uci_get("openhome_mesh.dhcp_bak." .. opt)
                if v ~= "" then uci_set("dhcp.lan." .. opt, v) else uci_del("dhcp.lan." .. opt) end
            end
            restore_opt("ignore")
            restore_opt("dhcpv4")
            restore_opt("dhcpv6")
            restore_opt("ra")
            uci_del("openhome_mesh.dhcp_bak")
            uci_commit("dhcp")
            dhcp_reverted = true
        end
        uci_commit("openhome_mesh")
        os.execute("(sleep 1; /etc/init.d/dnsmasq restart >/dev/null 2>&1; /etc/init.d/odhcpd restart >/dev/null 2>&1; [ -x /etc/init.d/rogue-dhcp-guard ] && { /etc/init.d/rogue-dhcp-guard enable >/dev/null 2>&1; /etc/init.d/rogue-dhcp-guard restart >/dev/null 2>&1; }; wifi reload >/dev/null 2>&1) >/dev/null 2>&1 &")
        reply({ ok = true, enabled = false, role = role, dhcp_reverted = dhcp_reverted })
    end
end

local function mesh_lan_announce()
    local role = (params.role == "node") and "node" or "main"
    local enabled = (params.enable ~= false)
    local target_ip = trim(params.target_ip or uci_get("network.lan.gateway"))
    if target_ip ~= "" and not valid_ipv4(target_ip) then target_ip = "" end

    ensure_mesh_cfg()
    uci_set("openhome_mesh.state", "mesh_state")
    uci_set("openhome_mesh.state.role", role)
    uci_set("openhome_mesh.lan_mesh", "lan_mesh_cfg")
    uci_set("openhome_mesh.lan_mesh.enabled", enabled and "1" or "0")
    if target_ip ~= "" then uci_set("openhome_mesh.lan_mesh.main_ip", target_ip) end
    uci_set("openhome_mesh.lan_mesh.announced_at", tostring(os.time()))
    uci_commit("openhome_mesh")

    local lan_st = parse_ubus_json("ubus call network.interface.lan status 2>/dev/null") or {}
    local ip = (lan_st["ipv4-address"] and lan_st["ipv4-address"][1] and lan_st["ipv4-address"][1].address) or uci_get("network.lan.ipaddr"):match("^([^/]+)") or ""
    local mac = trim(read_file("/sys/class/net/br-lan/address") or ""):upper()
    local hostname = uci_get("system.@system[0].hostname")
    if hostname == "" then hostname = trim(cmd_out("uname -n 2>/dev/null")) end
    local board = parse_ubus_json("ubus call system board 2>/dev/null") or {}
    local _, br_ports = find_br_lan()
    local backhaul = detect_backhaul_type(br_ports)
    local clients_cnt = local_wifi_clients_count()

    local payload = {
        openhome = true,
        role = role,
        enabled = enabled,
        ip = ip,
        mac = mac,
        hostname = hostname,
        model = board.model or "",
        backhaul = backhaul,
        clients = clients_cnt,
        ts = os.time(),
    }
    local f = io.open("/www/openhome-node.json", "w")
    if f then f:write(json.stringify(payload)); f:close(); os.execute("chmod 644 /www/openhome-node.json >/dev/null 2>&1") end

    if enabled and file_exists("/etc/config/usteer") then
        uci_set("usteer.@usteer[0].enabled", "1")
        uci_set("usteer.@usteer[0].network", "lan")
        uci_set("usteer.@usteer[0].local_mode", "0")
        uci_set("usteer.@usteer[0].assoc_steering", "1")
        uci_set("usteer.@usteer[0].roam_scan_snr", "-68")
        uci_set("usteer.@usteer[0].roam_trigger_snr", "-74")
        uci_set("usteer.@usteer[0].roam_trigger_interval", "30000")
        uci_set("usteer.@usteer[0].roam_kick_delay", "5000")
        uci_set("usteer.@usteer[0].signal_diff_threshold", "10")
        uci_set("usteer.@usteer[0].min_snr", "-85")
        uci_set("usteer.@usteer[0].min_snr_kick_delay", "5000")
        uci_set("usteer.@usteer[0].band_steering_min_snr", "-68")
        uci_set("usteer.@usteer[0].band_steering_interval", "30000")
        uci_set("usteer.@usteer[0].sta_block_timeout", "10000")
        uci_commit("usteer")
        os.execute("/etc/init.d/usteer restart >/dev/null 2>&1 &")
    end
    if role == "node" and enabled then
        os.execute("[ -x /etc/init.d/rogue-dhcp-guard ] && { /etc/init.d/rogue-dhcp-guard stop >/dev/null 2>&1; /etc/init.d/rogue-dhcp-guard disable >/dev/null 2>&1; } || true")
        if target_ip ~= "" and ip ~= "" then
            local body_str = json.stringify(payload)
            local ann_cmd = "(ping -c 1 -W 1 " .. shq(target_ip) .. " >/dev/null 2>&1; "
                .. "command -v arping >/dev/null 2>&1 && arping -c 2 -U -I br-lan " .. shq(ip) .. " >/dev/null 2>&1; "
                .. "resp=$(curl -skL --connect-timeout 3 --max-time 5 --post301 --post302 --post303 -H 'Content-Type: application/json' --data " .. shq(body_str) .. " " .. shq("http://" .. target_ip .. "/cgi-bin/openhome-mesh-announce") .. " 2>/dev/null); "
                .. "case \"$resp\" in '{'*) ;; *) "
                .. "curl -skL --connect-timeout 3 --max-time 5 --post301 --post302 --post303 -H 'Content-Type: application/json' --data " .. shq(body_str) .. " " .. shq("https://" .. target_ip .. "/cgi-bin/openhome-mesh-announce") .. " >/dev/null 2>&1 ;; esac) >/dev/null 2>&1 &"
            os.execute(ann_cmd)
        end
        ensure_sync_pin(false)
        if uci_get("wireless.mesh0") ~= "" then
            local wired_up = (backhaul == "wired")
            local cur_dis = uci_get("wireless.mesh0.disabled")
            if wired_up and cur_dis ~= "1" then
                uci_set("wireless.mesh0.disabled", "1"); uci_commit("wireless"); os.execute("wifi reload >/dev/null 2>&1 &")
            elseif (not wired_up) and cur_dis == "1" then
                uci_set("wireless.mesh0.disabled", "0"); uci_commit("wireless"); os.execute("wifi reload >/dev/null 2>&1 &")
            end
        end
    else
        os.execute("[ -x /etc/init.d/rogue-dhcp-guard ] && { /etc/init.d/rogue-dhcp-guard enable >/dev/null 2>&1; /etc/init.d/rogue-dhcp-guard restart >/dev/null 2>&1; } || true")
    end
    reply({ ok = true, node = payload, main_ip = target_ip })
end

local function detect_mac_conflict(ip, mac)
    local m = trim(mac or ""):upper()
    if m == "" then return false, "" end
    local self_mac = trim(read_file("/sys/class/net/br-lan/address") or ""):upper()
    local self_st = parse_ubus_json("ubus call network.interface.lan status 2>/dev/null") or {}
    local self_ip = (self_st["ipv4-address"] and self_st["ipv4-address"][1] and self_st["ipv4-address"][1].address) or uci_get("network.lan.ipaddr"):match("^([^/]+)") or ""
    if self_mac ~= "" and self_mac == m and ip ~= self_ip then
        return true, (self_ip ~= "" and self_ip or "main router")
    end
    for _, sn in ipairs(saved_mesh_nodes()) do
        if sn.ip ~= ip and trim(sn.mac or ""):upper() == m then
            return true, sn.ip
        end
    end
    local n_map = neigh_map()
    for nip, ni in pairs(n_map) do
        if nip ~= ip and trim((ni and ni.mac) or ""):upper() == m then
            return true, nip
        end
    end
    return false, ""
end

local function post_node_json(ip, payload_str)
    local last_code = ""
    for attempt = 1, 2 do
        if attempt == 2 then
            os.execute("ping -c 1 -W 1 " .. shq(ip) .. " >/dev/null 2>&1")
        end
        for _, scheme in ipairs({ "http", "https" }) do
            local url = scheme .. "://" .. ip .. "/cgi-bin/openhome-mesh-announce"
            local out = cmd_out("curl -skL --connect-timeout 3 --max-time 10 --post301 --post302 --post303 -w '\n%{http_code}' -H 'Content-Type: application/json' --data " .. shq(payload_str) .. " " .. shq(url) .. " 2>/dev/null")
            local code = trim(out:match("\n(%d%d%d)%s*$") or "")
            local body = trim(out:gsub("\n%d%d%d%s*$", ""))
            if code ~= "" and code ~= "000" then last_code = code end
            if body ~= "" and body:sub(1, 1) == "{" then
                local okp, parsed = pcall(json.parse, body)
                if okp and type(parsed) == "table" then
                    return true, parsed, code
                end
            end
        end
    end
    return false, nil, last_code
end

local function mesh_probe_node()
    local ip = trim(params.ip or "")
    if not valid_ipv4(ip) then
        reply({ ok = false, error = "Invalid IPv4 address" })
        return
    end
    local rc_ping = os.execute("ping -c 1 -W 1 " .. shq(ip) .. " >/dev/null 2>&1")
    local reachable = (rc_ping == 0 or rc_ping == true)
    local n_map = neigh_map()
    local l_map = lease_map()
    local ni = n_map[ip]
    local li = l_map[ip]
    local mac = (ni and ni.mac) or (li and li.mac) or ""
    local hostname = trim(params.name or "")
    if hostname == "" and li then hostname = li.hostname end

    local usteer_hosts = parse_ubus_json("ubus call usteer remote_hosts 2>/dev/null") or {}
    local usteer_peer = (usteer_hosts[ip] ~= nil)

    local openhome = false
    local model = ""
    local kind = "unknown"
    local node_json = ""
    for _, scheme in ipairs({ "http", "https" }) do
        node_json = trim(cmd_out("curl -skL --connect-timeout 2 --max-time 4 " .. shq(scheme .. "://" .. ip .. "/openhome-node.json") .. " 2>/dev/null"))
        if node_json ~= "" and node_json:sub(1, 1) == "{" then
            local ok, parsed = pcall(json.parse, node_json)
            if ok and type(parsed) == "table" and parsed.openhome then
                openhome = true
                kind = "openhome"
                if type(parsed.hostname) == "string" and parsed.hostname ~= "" and hostname == "" then hostname = parsed.hostname end
                -- Trust the node's self-reported MAC over ARP if ARP is flapping due to a cloned MAC.
                if type(parsed.mac) == "string" and parsed.mac ~= "" then mac = parsed.mac:upper() end
                if type(parsed.model) == "string" then model = parsed.model end
                break
            end
        end
    end
    if not openhome then
        for _, scheme in ipairs({ "http", "https" }) do
            local hdr = cmd_out("curl -skIL --connect-timeout 2 --max-time 4 " .. shq(scheme .. "://" .. ip .. "/") .. " 2>/dev/null")
            local body = cmd_out("curl -skL --connect-timeout 2 --max-time 4 " .. shq(scheme .. "://" .. ip .. "/") .. " 2>/dev/null | head -c 1024")
            if body:match("OpenHome OS") or hdr:match("/openhomeos/") then
                openhome = true
                kind = "openhome"
                break
            elseif hdr:match("/cgi%-bin/luci") or body:match("LuCI") or hdr:match("uhttpd") then
                kind = "stock_openwrt"
            end
        end
    end
    if usteer_peer and kind == "unknown" then kind = "openwrt" end

    local mac_conflict, conflict_with = detect_mac_conflict(ip, mac)

    if params.save == true then
        ensure_mesh_cfg()
        local sec = "n_" .. ip:gsub("%.", "_")
        uci_set("openhome_mesh." .. sec, "node")
        uci_set("openhome_mesh." .. sec .. ".ip", ip)
        if mac ~= "" then uci_set("openhome_mesh." .. sec .. ".mac", mac) end
        if hostname ~= "" then uci_set("openhome_mesh." .. sec .. ".hostname", hostname) end
        uci_set("openhome_mesh." .. sec .. ".kind", kind)
        if model ~= "" then uci_set("openhome_mesh." .. sec .. ".model", model) end
        uci_commit("openhome_mesh")
    end

    reply({
        ok = true,
        ip = ip,
        mac = mac,
        hostname = hostname,
        reachable = reachable,
        openhome = openhome,
        usteer_peer = usteer_peer,
        kind = kind,
        model = model,
        mac_conflict = mac_conflict,
        conflict_with = conflict_with,
        needs_script = (not openhome),
    })
end

local function mesh_remove_node()
    local ip = trim(params.ip or "")
    if not valid_ipv4(ip) then
        reply({ ok = false, error = "Invalid IPv4 address" })
        return
    end
    local sec = "n_" .. ip:gsub("%.", "_")
    uci_del("openhome_mesh." .. sec)
    uci_commit("openhome_mesh")
    reply({ ok = true, ip = ip })
end

local MONTHS = { Jan = 1, Feb = 2, Mar = 3, Apr = 4, May = 5, Jun = 6, Jul = 7, Aug = 8, Sep = 9, Oct = 10, Nov = 11, Dec = 12 }

local function parse_log_ts(line)
    local mon, day, hh, mm, ss, yr = line:match("^%a+%s+(%a+)%s+(%d+)%s+(%d+):(%d+):(%d+)%s+(%d%d%d%d)%s")
    if not mon or not MONTHS[mon] then return nil end
    return os.time({
        year = tonumber(yr),
        month = MONTHS[mon],
        day = tonumber(day),
        hour = tonumber(hh),
        min = tonumber(mm),
        sec = tonumber(ss),
    })
end

local function wifi_link_check()
    local mode = (params.mode == "mesh") and "mesh" or "sta"
    local ssid = trim(params.ssid or "")
    local now = os.time()
    local since = tonumber(params.since) or 0
    if since <= 0 then since = now - 45 end

    local ws = parse_ubus_json("ubus call network.wireless status 2>/dev/null") or {}
    local ifname = ""
    local radio_up = false
    local pending = false
    for _, rdata in pairs(ws) do
        if type(rdata) == "table" and type(rdata.interfaces) == "table" then
            for _, iface in ipairs(rdata.interfaces) do
                local cfg = type(iface.config) == "table" and iface.config or {}
                local match = false
                if mode == "sta" and cfg.mode == "sta" then
                    match = (ssid == "" or cfg.ssid == ssid)
                elseif mode == "mesh" and cfg.mode == "mesh" then
                    match = (ssid == "" or cfg.mesh_id == ssid)
                end
                if match then
                    ifname = trim(iface.ifname or "")
                    radio_up = (rdata.up == true)
                    pending = (rdata.pending == true)
                    break
                end
            end
        end
        if ifname ~= "" or pending then break end
    end

    local linked = false
    local bssid = ""
    local peers = 0
    local ip = ""
    if ifname ~= "" and valid_token(ifname) then
        if mode == "sta" then
            local lnk = cmd_out("iw dev " .. shq(ifname) .. " link 2>/dev/null")
            if lnk:find("Connected to ") then
                linked = true
                bssid = lnk:match("Connected to ([%x:]+)") or ""
            end
            local wwan = parse_ubus_json("ubus call network.interface.wwan status 2>/dev/null")
            if type(wwan) == "table" and type(wwan["ipv4-address"]) == "table" and wwan["ipv4-address"][1] then
                ip = wwan["ipv4-address"][1].address or ""
            end
            if linked then
                reply({ ok = true, status = "connected", linked = true, ifname = ifname, bssid = bssid, ip = ip, server_ts = now })
                return
            end
        else
            local dump = cmd_out("iw dev " .. shq(ifname) .. " station dump 2>/dev/null")
            for _ in dump:gmatch("mesh plink:%s*ESTAB") do peers = peers + 1 end
            if peers > 0 then
                reply({ ok = true, status = "connected", peers = peers, ifname = ifname, server_ts = now })
                return
            end
        end
    end

    -- Check recent syslog entries since `since` for WPA/PSK/SAE authentication failure
    local logs = cmd_out("logread -l 80 2>/dev/null")
    local wrong_reason = ""
    for line in logs:gmatch("[^\r\n]+") do
        local ts = parse_log_ts(line)
        if not ts or ts >= since then
            local low = line:lower()
            if (mode == "sta" and (low:find("pre%-shared key may be incorrect")
                or low:find("4%-way handshake failed")
                or low:find("wrong_key")
                or low:find("ctrl%-event%-assoc%-reject")
                or low:find("sae.*fail")
                or low:find("auth.*failed")
                or (low:find("wpa_supplicant") and (low:find("reason=15") or low:find("reason=2") or low:find("status_code=15")))))
                or (mode == "mesh" and (low:find("pre%-shared key")
                or low:find("wrong_key")
                or low:find("sae.*fail")
                or low:find("sae confirm")
                or low:find("authentication.*failed")
                or (low:find("mesh") and (low:find("reason=15") or low:find("mic failure") or low:find("invalid key"))))) then
                wrong_reason = line:sub(-140)
            end
        end
    end

    if wrong_reason ~= "" then
        reply({ ok = true, status = "wrong_key", reason = wrong_reason, ifname = ifname, up = radio_up, pending = pending, peers = peers, server_ts = now })
        return
    end

    reply({ ok = true, status = "pending", ifname = ifname, up = radio_up, pending = pending, peers = peers, ip = ip, server_ts = now })
end

local function main_wifi_bands()
    local bands = {}
    local wshow = cmd_out("uci -q show wireless 2>/dev/null")
    local dev_band = {}
    local order = {}
    for line in wshow:gmatch("[^\r\n]+") do
        local r = line:match("^wireless%.([^.=]+)=wifi%-device$")
        if r then dev_band[r] = uci_get("wireless." .. r .. ".band") end
        local s = line:match("^wireless%.([^.=]+)=wifi%-iface$")
        if s and s ~= "mesh0" then order[#order + 1] = s end
    end
    for _, sec in ipairs(order) do
        local dev = uci_get("wireless." .. sec .. ".device")
        local bd = dev_band[dev] or uci_get("wireless." .. dev .. ".band")
        if (bd == "2g" or bd == "5g")
           and uci_get("wireless." .. sec .. ".mode") == "ap"
           and uci_get("wireless." .. sec .. ".network") == "lan"
           and uci_get("wireless." .. sec .. ".disabled") ~= "1"
           and not bands[bd] then
            local ssid = uci_get("wireless." .. sec .. ".ssid")
            if ssid ~= "" then
                local cfg = {
                    ssid = ssid,
                    encryption = uci_get("wireless." .. sec .. ".encryption"),
                    key = uci_get("wireless." .. sec .. ".key"),
                    mobility_domain = uci_get("wireless." .. sec .. ".mobility_domain"),
                }
                for _, opt in ipairs({ "ieee80211k", "rrm_neighbor_report", "rrm_beacon_report", "ieee80211v", "bss_transition", "ieee80211r", "ft_over_ds", "ft_psk_generate_local" }) do
                    local val = uci_get("wireless." .. sec .. "." .. opt)
                    if val ~= "" then cfg[opt] = val end
                end
                bands[bd] = cfg
            end
        end
    end
    return bands
end

local function mesh_sync_node()
    -- Mode A: Node settings update (allow toggle / regenerate 6-digit Pairing PIN)
    if params.allow ~= nil or params.regen_pin == true then
        ensure_mesh_cfg()
        uci_set("openhome_mesh.sync", "sync_cfg")
        if params.allow ~= nil then
            uci_set("openhome_mesh.sync.allow", params.allow and "1" or "0")
        end
        local pin = ensure_sync_pin(params.regen_pin == true)
        uci_commit("openhome_mesh")
        reply({ ok = true, allow = (uci_get("openhome_mesh.sync.allow") ~= "0"), pin = pin })
        return
    end

    -- Mode B: Main Router -> push Wi-Fi config by band (2g/5g) to paired Node(s)
    local role = uci_get("openhome_mesh.state.role")
    if role == "node" then
        reply({ ok = false, error = "Switch this router to Main Router role to push Wi-Fi settings." })
        return
    end
    local bands = main_wifi_bands()
    if not bands["2g"] and not bands["5g"] then
        reply({ ok = false, error = "No active 2.4 GHz or 5 GHz LAN SSID found on Main Router." })
        return
    end

    local targets = {}
    local one_ip = trim(params.ip or "")
    local one_pin = trim(params.pin or "")
    if one_ip ~= "" then
        if not valid_ipv4(one_ip) then
            reply({ ok = false, error = "Invalid Node IP address" })
            return
        end
        local sec = "n_" .. one_ip:gsub("%.", "_")
        local use_pin = (one_pin ~= "") and one_pin or uci_get("openhome_mesh." .. sec .. ".pin")
        if not use_pin:match("^%d%d%d%d%d%d$") then
            reply({ ok = false, error = "Enter the Node's 6-digit Pairing PIN (shown on the Node's True Mesh page)." })
            return
        end
        targets[#targets + 1] = { ip = one_ip, pin = use_pin, save_pin = (one_pin ~= "") }
    else
        for _, n in ipairs(saved_mesh_nodes()) do
            local pin = uci_get("openhome_mesh." .. n.id .. ".pin")
            if pin:match("^%d%d%d%d%d%d$") then
                targets[#targets + 1] = { ip = n.ip, pin = pin, save_pin = false }
            end
        end
        if #targets == 0 then
            reply({ ok = false, error = "No paired Nodes saved yet. Pair a Node using its IP and 6-digit PIN first." })
            return
        end
    end

    local payload_str = nil
    local synced = {}
    local failed = {}
    for _, t in ipairs(targets) do
        local sec = "n_" .. t.ip:gsub("%.", "_")
        local cur_mac = uci_get("openhome_mesh." .. sec .. ".mac")
        local mac_conflict, conflict_with = detect_mac_conflict(t.ip, cur_mac)
        local mac_fixed = false
        local new_mac = ""

        -- Auto-fix cloned/duplicate MAC addresses before pushing Wi-Fi so L2 switching and Client Monitor stay clean.
        if mac_conflict then
            local fix_payload = json.stringify({ action = "fix_mac", pin = t.pin, avoid_mac = cur_mac })
            local ok_fix, fix_res = post_node_json(t.ip, fix_payload)
            if ok_fix and fix_res and fix_res.ok and type(fix_res.mac) == "string" and fix_res.mac ~= "" then
                mac_fixed = true
                new_mac = fix_res.mac:upper()
                ensure_mesh_cfg()
                uci_set("openhome_mesh." .. sec, "node")
                uci_set("openhome_mesh." .. sec .. ".ip", t.ip)
                uci_set("openhome_mesh." .. sec .. ".mac", new_mac)
                uci_commit("openhome_mesh")
                os.execute("sleep 5; ip neigh del " .. shq(t.ip) .. " dev br-lan >/dev/null 2>&1; ping -c 1 -W 1 " .. shq(t.ip) .. " >/dev/null 2>&1")
            end
        end

        payload_str = json.stringify({ action = "sync_wifi", pin = t.pin, bands = bands })
        local okp, res, http_code = post_node_json(t.ip, payload_str)
        if okp and type(res) == "table" and res.ok then
            if t.save_pin then
                ensure_mesh_cfg()
                uci_set("openhome_mesh." .. sec, "node")
                uci_set("openhome_mesh." .. sec .. ".ip", t.ip)
                uci_set("openhome_mesh." .. sec .. ".kind", "openhome")
                uci_set("openhome_mesh." .. sec .. ".pin", t.pin)
                if new_mac ~= "" then uci_set("openhome_mesh." .. sec .. ".mac", new_mac) end
                uci_commit("openhome_mesh")
            end
            synced[#synced + 1] = {
                ip = t.ip,
                updated = res.updated or 0,
                bands = res.bands or {},
                mac_fixed = mac_fixed,
                new_mac = (new_mac ~= "" and new_mac or nil),
                conflict_with = (mac_fixed and conflict_with or nil),
            }
        else
            local err_msg
            if okp and type(res) == "table" and res.error then
                err_msg = res.error
            elseif http_code == "404" then
                err_msg = "Sync endpoint missing on " .. t.ip .. " (reinstall/update OpenHome OS on that node)"
            elseif http_code ~= "" then
                err_msg = "Unexpected HTTP " .. http_code .. " response from " .. t.ip
            else
                err_msg = "Node " .. t.ip .. " unreachable (check cable/IP and try again)"
            end
            failed[#failed + 1] = { ip = t.ip, error = err_msg }
        end
    end

    reply({ ok = (#synced > 0 and #failed == 0), synced = synced, failed = failed, error = (#failed > 0 and failed[1].error or nil) })
end

local function doctor_report()
    local profile = { id = "generic", label = "Generic OpenWrt", soc_family = "unknown", offload_kind = "sw", wed_supported = false, wed_active = false }
    if file_exists("/usr/libexec/openhome-board-profile.lua") then
        local okp, pmod = pcall(dofile, "/usr/libexec/openhome-board-profile.lua")
        if okp and type(pmod) == "table" and pmod.detect then profile = pmod.detect() end
    end

    local dump = parse_ubus_json("ubus call network.interface dump 2>/dev/null") or {}
    local clat = { present = false, up = false, ifname = "", ip4 = "" }
    local wan_vlan = nil
    local ipv6_pd = ""
    local wan_proto = ""
    for _, iface in ipairs(type(dump.interface) == "table" and dump.interface or {}) do
        local p = tostring(iface.proto or "")
        local nm = tostring(iface.interface or "")
        local dev = tostring(iface.l3_device or iface.device or "")
        if p == "464xlat" or nm:match("clat") or dev:match("^464%-") then
            clat.present = true
            clat.up = (iface.up == true)
            clat.ifname = (dev ~= "" and dev or nm)
            if type(iface["ipv4-address"]) == "table" and iface["ipv4-address"][1] then
                clat.ip4 = iface["ipv4-address"][1].address or ""
            end
        end
        if nm == "wan" then
            wan_proto = p
            wan_vlan = tonumber(dev:match("%.([0-9]+)$"))
        end
        if nm == "wan6" and type(iface["ipv6-prefix"]) == "table" and iface["ipv6-prefix"][1] then
            local pf = iface["ipv6-prefix"][1]
            if pf.address and pf.mask then ipv6_pd = pf.address .. "/" .. tostring(pf.mask) end
        end
    end

    local conntrack_acct = trim(read_file("/proc/sys/net/netfilter/nf_conntrack_acct") or "") == "1"
    local flow_sw = uci_get("firewall.@defaults[0].flow_offloading") == "1"
    local flow_hw = uci_get("firewall.@defaults[0].flow_offloading_hw") == "1"

    local crashes = {}
    local ps_out = cmd_out("ls -1 /sys/fs/pstore/ 2>/dev/null | head -n 5")
    for fname in ps_out:gmatch("[^\r\n]+") do
        if valid_token(fname) then crashes[#crashes + 1] = fname end
    end

    local red_sample = ""
    if file_exists("/usr/libexec/openhome-redact.lua") then
        local okr, rmod = pcall(dofile, "/usr/libexec/openhome-redact.lua")
        if okr and type(rmod) == "table" and rmod.new then
            local R = rmod.new()
            local hname = uci_get("system.@system[0].hostname")
            if hname ~= "" then R.learn(hname, "Host") end
            local wshow = cmd_out("uci -q show wireless 2>/dev/null")
            for s in wshow:gmatch("%.ssid='([^']+)'") do R.learn(s, "SSID") end
            red_sample = R.text(cmd_out("uci -q show network 2>/dev/null | head -n 40"))
        end
    end

    reply({
        ok = true,
        profile = profile,
        wan = {
            proto = wan_proto,
            vlan = wan_vlan,
            ipv6_pd = ipv6_pd,
            clat = clat,
            flow_offloading = flow_sw,
            flow_offloading_hw = flow_hw,
            conntrack_acct = conntrack_acct,
        },
        pstore_files = crashes,
        redacted_network_preview = red_sample,
        split_tunnel_groups = {
            { id = "upi_in", label = "Indian Banking & UPI (bypass VPN)", domains = { "upi.npci.org.in", "onlinesbi.sbi", "hdfcbank.com", "icicibank.com", "axisbank.com", "paytm.in", "phonepe.com" } },
            { id = "streaming", label = "Streaming (Netflix / Prime / Hotstar)", domains = { "netflix.com", "primevideo.com", "hotstar.com" } },
            { id = "dev", label = "Developer & Cloud (GitHub / Docker)", domains = { "github.com", "docker.io", "npmjs.org" } },
        },
    })
end

local function compat_cmd_ok(bin)
    return trim(cmd_out("command -v " .. bin .. " 2>/dev/null")) ~= ""
end

local function compat_report()
    local profile = { id = "generic", label = "Generic OpenWrt", soc_family = "unknown", target = "", board_name = "", model = "", offload_kind = "sw", wed_supported = false, wed_active = false, mem_total_kb = 0, overlay_free_kb = 0, cpu_cores = 1, tier = "core-node" }
    if file_exists("/usr/libexec/openhome-board-profile.lua") then
        local okp, pmod = pcall(dofile, "/usr/libexec/openhome-board-profile.lua")
        if okp and type(pmod) == "table" and pmod.detect then profile = pmod.detect() end
    end

    local rel = read_file("/etc/openwrt_release") or ""
    local ow_release = rel:match("DISTRIB_RELEASE='([^']+)'") or ""
    local ow_rev = rel:match("DISTRIB_REVISION='([^']+)'") or ""
    local ow_arch = rel:match("DISTRIB_ARCH='([^']+)'") or ""
    local ow_desc = rel:match("DISTRIB_DESCRIPTION='([^']+)'") or ""
    local kernel = trim(cmd_out("uname -r 2>/dev/null"))

    local meminfo = read_file("/proc/meminfo") or ""
    local mem_total_kb = tonumber(meminfo:match("MemTotal:%s*(%d+)")) or tonumber(profile.mem_total_kb) or 0
    local mem_avail_kb = tonumber(meminfo:match("MemAvailable:%s*(%d+)")) or tonumber(meminfo:match("MemFree:%s*(%d+)")) or 0

    local df_line = cmd_out("df -k /overlay 2>/dev/null || df -k / 2>/dev/null"):match("[^\r\n]+\r?\n([^\r\n]+)") or ""
    local _, df_total, df_used, df_avail, df_pct = df_line:match("(%S+)%s+(%S+)%s+(%S+)%s+(%S+)%s+(%S+)")
    local overlay_total_kb = tonumber(df_total) or 0
    local overlay_used_kb = tonumber(df_used) or 0
    local overlay_free_kb = tonumber(df_avail) or tonumber(profile.overlay_free_kb) or 0

    local pkg_mgr = compat_cmd_ok("apk") and "apk" or (compat_cmd_ok("opkg") and "opkg" or "none")
    local fw_backend = compat_cmd_ok("fw4") and "fw4 (nftables)" or (compat_cmd_ok("fw3") and "fw3 (iptables)" or "unknown")
    local tun_ok = file_exists("/dev/net/tun")
    local wg_ok = compat_cmd_ok("wg")
    local cake_ok = trim(cmd_out("lsmod 2>/dev/null | grep -c '^sch_cake'")) ~= "0" or file_exists("/usr/lib/sqm/layer_cake.qos")
    local flow_sw = uci_get("firewall.@defaults[0].flow_offloading") == "1"
    local flow_hw = uci_get("firewall.@defaults[0].flow_offloading_hw") == "1"
    local conntrack_acct = trim(read_file("/proc/sys/net/netfilter/nf_conntrack_acct") or "") == "1"

    local radio_count = tonumber(trim(cmd_out("uci -q show wireless 2>/dev/null | grep -c '=wifi-device'"))) or 0
    local tools_check = {
        { name = "curl", ok = compat_cmd_ok("curl"), note = "Speed test, OTA & HTTPS probes" },
        { name = "iw", ok = compat_cmd_ok("iw"), note = "Wi-Fi scan, mesh & channel info" },
        { name = "nft", ok = compat_cmd_ok("nft"), note = "Firewall, per-device DNS & Rogue DHCP guard" },
        { name = "ip", ok = compat_cmd_ok("ip"), note = "Routing & interface checks" },
        { name = "nslookup", ok = compat_cmd_ok("nslookup"), note = "DNS lookup & health checks" },
        { name = "traceroute", ok = compat_cmd_ok("traceroute"), note = "Route path diagnostics" },
        { name = "mtr", ok = compat_cmd_ok("mtr"), note = "Optional continuous hop loss tool" },
        { name = "tcpdump", ok = compat_cmd_ok("tcpdump"), note = "Optional packet capture" },
        { name = "conntrack", ok = compat_cmd_ok("conntrack"), note = "Live connection tracking CLI" },
        { name = "usteer", ok = compat_cmd_ok("usteer"), note = "Smart Connect & mesh roaming" },
        { name = "https-dns-proxy", ok = compat_cmd_ok("https-dns-proxy"), note = "Encrypted DoH / NextDNS" },
        { name = "AdGuardHome", ok = compat_cmd_ok("AdGuardHome") or compat_cmd_ok("adguardhome"), note = "Local AdGuard Home binary" },
        { name = "mwan3", ok = compat_cmd_ok("mwan3"), note = "Dual-WAN failover & load balancing" },
        { name = "nlbwmon", ok = compat_cmd_ok("nlbwmon"), note = "Bandwidth usage history" },
        { name = "tailscale", ok = compat_cmd_ok("tailscale"), note = "Tailscale mesh VPN" },
        { name = "sqm", ok = file_exists("/etc/init.d/sqm"), note = "CAKE / fq_codel SQM QoS" },
    }
    local tool_map = {}
    for _, t in ipairs(tools_check) do tool_map[t.name] = t.ok end

    local mem_mb = math.floor(mem_total_kb / 1024 + 0.5)
    local flash_mb = math.floor(overlay_free_kb / 1024 * 10 + 0.5) / 10
    local function feat(id, name, status, reason, hint)
        return { id = id, name = name, status = status, reason = reason, hint = hint or "" }
    end

    local features = {
        feat("core-ui", "OpenHome Dashboard & Client Monitor", "suitable",
            string.format("RAM %d MB · Flash free %.1f MB", mem_mb, flash_mb)),
        feat("wifi-mesh", "True Mesh & Roaming (802.11s / usteer)",
            (radio_count >= 1 and tool_map.iw and tool_map.usteer) and "suitable" or (radio_count >= 1 and "partial" or "unsupported"),
            radio_count >= 1 and (tool_map.usteer and (radio_count .. " radio(s) · usteer ready") or (radio_count .. " radio(s) · usteer not installed")) or "No Wi-Fi radios detected",
            tool_map.usteer and "" or "Install usteer for roaming assist"),
        feat("dns-doh", "Encrypted DNS (DoH / NextDNS)",
            tool_map["https-dns-proxy"] and "suitable" or "partial",
            tool_map["https-dns-proxy"] and "https-dns-proxy installed" or "https-dns-proxy not installed",
            tool_map["https-dns-proxy"] and "" or "Enable from System → Software Packages"),
        feat("adguard-local", "Local AdGuard Home on Router",
            tool_map.AdGuardHome and ((mem_mb >= 220 and flash_mb >= 25) and "suitable" or "partial") or ((mem_mb >= 256 and flash_mb >= 32) and "partial" or "unsupported"),
            tool_map.AdGuardHome and string.format("Binary installed · %d MB RAM / %.1f MB free", mem_mb, flash_mb) or string.format("Needs ~32 MB flash & >=256 MB RAM (have %d MB / %.1f MB)", mem_mb, flash_mb),
            "Or point to a LAN / VPS AdGuard Home host"),
        feat("sqm-qos", "SQM QoS (CAKE / fq_codel)",
            tool_map.sqm and (cake_ok and "suitable" or "partial") or "partial",
            tool_map.sqm and (cake_ok and "sqm-scripts + CAKE ready" or "sqm-scripts installed (fq_codel)") or "sqm-scripts not installed",
            "Note: SQM disables flow offloading while active"),
        feat("wireguard", "WireGuard VPN",
            (wg_ok and tun_ok) and "suitable" or (wg_ok and "suitable" or "partial"),
            wg_ok and "wireguard-tools ready" or "wireguard-tools not installed",
            wg_ok and "" or "Install wireguard-tools + kmod-wireguard"),
        feat("dualwan", "Dual WAN Failover (mwan3)",
            tool_map.mwan3 and "suitable" or "partial",
            tool_map.mwan3 and "mwan3 installed" or "mwan3 not installed",
            tool_map.mwan3 and "" or "Install from System → Software Packages"),
        feat("speedtest", "Router Speed Test (jitter & history)",
            tool_map.curl and "suitable" or "unsupported",
            tool_map.curl and "curl available for multi-stream tests" or "curl is missing",
            tool_map.curl and "" or "Install curl"),
        feat("nlbwmon", "Usage History (nlbwmon)",
            tool_map.nlbwmon and "suitable" or "partial",
            tool_map.nlbwmon and "nlbwmon installed" or "nlbwmon not installed",
            "Recommended for Full / Core-Node tiers"),
        feat("tailscale", "Tailscale Mesh VPN",
            tool_map.tailscale and "suitable" or ((mem_mb >= 256 and flash_mb >= 32) and "partial" or "unsupported"),
            tool_map.tailscale and "Tailscale binary found" or string.format("Not installed (needs >=256 MB RAM / ~30 MB flash; have %d MB / %.1f MB)", mem_mb, flash_mb),
            "Optional package"),
        feat("rogue-dhcp", "Rogue DHCP Boot Guard (nftables)",
            (fw_backend:find("fw4", 1, true) and tool_map.nft) and "suitable" or "unsupported",
            (fw_backend:find("fw4", 1, true) and tool_map.nft) and "fw4 / nftables available" or "Requires fw4 (nftables)"),
    }

    local crashes = {}
    local ps_out = cmd_out("ls -1 /sys/fs/pstore/ 2>/dev/null | head -n 5")
    for fname in ps_out:gmatch("[^\r\n]+") do
        if valid_token(fname) then crashes[#crashes + 1] = fname end
    end

    local net_state = read_file("/tmp/openhome-net.state") or ""
    local outages_tail = cmd_out("tail -n 20 /tmp/openhome-outages.log 2>/dev/null")
    local log_tail = cmd_out("logread -l 35 2>/dev/null")
    local net_uci = cmd_out("uci -q show network 2>/dev/null")
    local wifi_uci = cmd_out("uci -q show wireless 2>/dev/null")
    local dhcp_uci = cmd_out("uci -q show dhcp 2>/dev/null | head -n 60")
    local fw_uci = cmd_out("uci -q show firewall 2>/dev/null | head -n 60")

    local lines = {
        "=== OpenHome OS Support Report (Privacy-Redacted) ===",
        "Generated: " .. os.date("!%Y-%m-%dT%H:%M:%SZ"),
        "Model: " .. tostring(profile.model or "unknown"),
        "Board: " .. tostring(profile.board_name or "unknown"),
        "Profile: " .. tostring(profile.label or "Generic") .. " (" .. tostring(profile.id or "generic") .. ")",
        "Tier: " .. tostring(profile.tier or "core-node"),
        "Target: " .. tostring(profile.target or "unknown"),
        "OpenWrt: " .. (ow_desc ~= "" and ow_desc or (ow_release .. " " .. ow_rev)),
        "Arch: " .. (ow_arch ~= "" and ow_arch or "unknown"),
        "Kernel: " .. (kernel ~= "" and kernel or "unknown"),
        "CPU Cores: " .. tostring(profile.cpu_cores or 1),
        string.format("RAM: %d MB total / %d MB available", mem_mb, math.floor(mem_avail_kb / 1024 + 0.5)),
        string.format("Overlay Flash: %.1f MB free / %.1f MB total (%s used)", flash_mb, math.floor(overlay_total_kb / 1024 * 10 + 0.5) / 10, tostring(df_pct or "?")),
        "Package Manager: " .. pkg_mgr,
        "Firewall: " .. fw_backend,
        string.format("Offload: SW=%s HW=%s WED=%s (supported=%s) conntrack_acct=%s", tostring(flow_sw), tostring(flow_hw), tostring(profile.wed_active), tostring(profile.wed_supported), tostring(conntrack_acct)),
        "TUN Device: " .. tostring(tun_ok) .. " | WireGuard CLI: " .. tostring(wg_ok) .. " | Radios: " .. tostring(radio_count),
        "pstore Crashes: " .. (#crashes > 0 and table.concat(crashes, ", ") or "none"),
        "",
        "--- Feature Compatibility ---",
    }
    for _, f in ipairs(features) do
        lines[#lines + 1] = string.format("[%s] %s — %s", f.status:upper(), f.name, f.reason)
    end
    lines[#lines + 1] = ""
    lines[#lines + 1] = "--- Tools ---"
    for _, t in ipairs(tools_check) do
        lines[#lines + 1] = string.format("[%s] %s (%s)", t.ok and "OK" or "MISSING", t.name, t.note)
    end
    if trim(net_state) ~= "" then
        lines[#lines + 1] = ""
        lines[#lines + 1] = "--- Last Net Probe ---"
        lines[#lines + 1] = trim(net_state)
    end
    if trim(outages_tail) ~= "" then
        lines[#lines + 1] = ""
        lines[#lines + 1] = "--- Recent Outage / DNS Events ---"
        lines[#lines + 1] = trim(outages_tail)
    end
    if trim(net_uci) ~= "" then
        lines[#lines + 1] = ""
        lines[#lines + 1] = "--- UCI network (redacted) ---"
        lines[#lines + 1] = trim(net_uci)
    end
    if trim(wifi_uci) ~= "" then
        lines[#lines + 1] = ""
        lines[#lines + 1] = "--- UCI wireless (redacted) ---"
        lines[#lines + 1] = trim(wifi_uci)
    end
    if trim(dhcp_uci) ~= "" then
        lines[#lines + 1] = ""
        lines[#lines + 1] = "--- UCI dhcp (head, redacted) ---"
        lines[#lines + 1] = trim(dhcp_uci)
    end
    if trim(fw_uci) ~= "" then
        lines[#lines + 1] = ""
        lines[#lines + 1] = "--- UCI firewall (head, redacted) ---"
        lines[#lines + 1] = trim(fw_uci)
    end
    if trim(log_tail) ~= "" then
        lines[#lines + 1] = ""
        lines[#lines + 1] = "--- System Log (last 35 lines, redacted) ---"
        lines[#lines + 1] = trim(log_tail)
    end

    local raw_report = table.concat(lines, "\n")
    local redacted_report = raw_report
    local redactor_ok = false
    if file_exists("/usr/libexec/openhome-redact.lua") then
        local okr, rmod = pcall(dofile, "/usr/libexec/openhome-redact.lua")
        if okr and type(rmod) == "table" and rmod.new then
            local R = rmod.new()
            local hname = uci_get("system.@system[0].hostname")
            if hname ~= "" then R.learn(hname, "Host") end
            for s in wifi_uci:gmatch("%.ssid='([^']+)'") do R.learn(s, "SSID") end
            redacted_report = R.text(raw_report)
            redactor_ok = true
        end
    end

    reply({
        ok = true,
        generated_at = os.time(),
        profile = profile,
        os = {
            release = ow_release,
            revision = ow_rev,
            description = ow_desc,
            arch = ow_arch,
            kernel = kernel,
        },
        resources = {
            mem_total_kb = mem_total_kb,
            mem_avail_kb = mem_avail_kb,
            overlay_total_kb = overlay_total_kb,
            overlay_used_kb = overlay_used_kb,
            overlay_free_kb = overlay_free_kb,
            overlay_pct = tostring(df_pct or ""),
        },
        capabilities = {
            pkg_mgr = pkg_mgr,
            fw_backend = fw_backend,
            tun = tun_ok,
            wireguard = wg_ok,
            cake = cake_ok,
            flow_offloading = flow_sw,
            flow_offloading_hw = flow_hw,
            conntrack_acct = conntrack_acct,
            radios = radio_count,
        },
        tools = tools_check,
        features = features,
        pstore_files = crashes,
        redactor_active = redactor_ok,
        support_report = redactor_ok and redacted_report or "Privacy redactor (openhome-redact.lua) not found on router; report withheld for safety.",
    })
end

local dispatch = {
    sys_overview = sys_overview,
    doctor_report = doctor_report,
    compat_report = compat_report,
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
    wifi_link_check = wifi_link_check,
    wol_wake = wol_wake,
    term_exec = term_exec,
    mesh_status = mesh_status,
    mesh_wan_as_lan = mesh_wan_as_lan,
    mesh_wireless_apply = mesh_wireless_apply,
    mesh_lan_announce = mesh_lan_announce,
    mesh_probe_node = mesh_probe_node,
    mesh_remove_node = mesh_remove_node,
    mesh_sync_node = mesh_sync_node
}

if dispatch[method] then
    dispatch[method]()
else
    reply({ error = "Unknown method: " .. tostring(method) })
end
