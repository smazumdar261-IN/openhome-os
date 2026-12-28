#!/usr/bin/lua
local json = require "luci.jsonc"
local uci = require("uci").cursor()

local CLIENTS_FILE = "/etc/adguard_lan_clients.json"
local NFT_FILE     = "/etc/nftables.d/25-adguard-lan.nft"
local SERVERS_FILE = "/tmp/dnsmasq.servers"
local ADGUARD_CFG  = "/etc/openhome_adguard.json"
local WG_IFACE     = "wg_vps"

local action = arg[1] or "status"

local function trim(s)
    return (s or ""):match("^%s*(.-)%s*$")
end

local function valid_host(s)
    s = trim(s)
    if s == "" or s:find("<", 1, true) or s:find(">", 1, true) then return "" end
    if not s:match("^[%w%.%-:]+$") then return "" end
    return s
end

-- AdGuard VPS address is saved by the Web UI in /etc/openhome_adguard.json
-- (UCI openhome_dns mirrors the same values). Treat missing/placeholder
-- addresses, and Local-on-router mode, as not configured in the VPS chain
-- instead of probing an invalid host.
local function get_adguard_config()
    local host, port, iface, mode = "", 0, WG_IFACE, ""
    local json_host, json_enabled = "", nil
    local f = io.open(ADGUARD_CFG, "r")
    if f then
        local raw = f:read("*a") or ""
        f:close()
        local ok, parsed = pcall(json.parse, raw)
        if ok and type(parsed) == "table" then
            host = ""
            mode = trim(tostring(parsed.mode or ""))
            json_enabled = parsed.enabled
            json_host = valid_host(parsed.dns_ip)
            port = tonumber(parsed.port) or 0
            local wi = trim(tostring(parsed.wg_iface or ""))
            if wi:match("^[%w_%-]+$") then iface = wi end
        end
    end
    local ucimode = uci:get("openhome_dns", "settings", "adguard_mode")
    if type(ucimode) == "table" then ucimode = ucimode[1] end
    ucimode = trim(tostring(ucimode or ""))
    if mode == "" then mode = ucimode end
    -- Local mode keeps any saved LAN node IP (e.g. 192.168.1.2) or 127.0.0.1.
    local use_vps = (mode ~= "local")
    if use_vps and json_enabled == false and mode == "" then use_vps = false end
    if use_vps then
        host = json_host
        if host == "" then
            local v = uci:get("openhome_dns", "settings", "adguard_host")
            if type(v) == "table" then v = v[1] end
            host = valid_host(v)
        end
        if host == "" and os.execute("ip link show " .. iface .. " >/dev/null 2>&1") == 0 then
            local lan = get_lan_ip()
            local fn = io.open(NFT_FILE, "r")
            if fn then
                local raw = fn:read("*a") or ""
                fn:close()
                local nh = valid_host(raw:match("dnat%s+ip%s+to%s+([%d%.]+):"))
                if nh ~= "" and not nh:match("^127%.") and nh ~= lan then host = nh end
            end
            if host == "" then
                local fs = io.open(SERVERS_FILE, "r")
                if fs then
                    for line in fs:lines() do
                        local sh = valid_host(line:match("^server=([%d%.]+)$"))
                        if sh ~= "" and not sh:match("^127%.") and sh ~= lan then host = sh; break end
                    end
                    fs:close()
                end
            end
        end
    else
        host = json_host
        if host == "" then
            local v = uci:get("openhome_dns", "settings", "adguard_host")
            if type(v) == "table" then v = v[1] end
            host = valid_host(v)
        end
        if host == "" then host = "127.0.0.1" end
    end
    if port <= 0 then
        local v = uci:get("openhome_dns", "settings", "adguard_port")
        if type(v) == "table" then v = v[1] end
        port = tonumber(v) or 0
    end
    if port <= 0 or port > 65535 then port = 53 end
    local eff_mode = mode ~= "" and mode or (use_vps and "vps" or "local")
    return { host = host, port = port, iface = iface, mode = eff_mode, configured = host ~= "" }
end

local function load_clients()
    local f = io.open(CLIENTS_FILE, "r")
    if not f then return {} end
    local raw = f:read("*a")
    f:close()
    local parsed = json.parse(raw or "")
    return (type(parsed) == "table") and parsed or {}
end

local function save_clients(map)
    local f = io.open(CLIENTS_FILE, "w")
    if f then
        f:write(json.stringify(map))
        f:close()
    end
end

local function get_lan_ip()
    local raw = uci:get("network", "lan", "ipaddr")
    if type(raw) == "table" then raw = raw[1] end
    local ip = tostring(raw or "192.168.1.1"):match("^([%d%.]+)")
    return ip or "192.168.1.1"
end

local function get_ont_dns()
    local gw = nil
    local p = io.popen("ip -4 route show default 2>/dev/null", "r")
    if p then
        for line in p:lines() do
            local g = line:match("^default via ([%d%.]+)")
            if g then gw = g break end
        end
        p:close()
    end
    if gw and gw ~= "" then return gw end

    local f = io.open("/tmp/resolv.conf.d/resolv.conf.auto", "r")
    if f then
        for line in f:lines() do
            local ns = line:match("^nameserver%s+([%d%.]+)")
            if ns then f:close(); return ns end
        end
        f:close()
    end
    return "<YOUR_ONT_IP>"
end

local function get_static_leases()
    local by_mac = {}
    uci:foreach("dhcp", "host", function(s)
        if s.mac and s.ip and s.ip ~= "" then
            local m = tostring(s.mac):lower()
            by_mac[m] = {
                section = s[".name"],
                mac = m,
                ip = s.ip or "",
                name = s.name or ""
            }
        end
    end)
    return by_mac
end

local function sanitize_all_dhcp_hosts()
    local fixed = false
    uci:foreach("dhcp", "host", function(s)
        if s.name and tostring(s.name) ~= "" and tostring(s.name):match("[^%w%-]") then
            local m = tostring(s.mac or ""):lower():gsub(":", ""):sub(7, 12)
            local safe = tostring(s.name):gsub("[^%w%-]+", "-"):gsub("^%-+", ""):gsub("%-+$", "")
            if safe == "" then safe = "dev-" .. (m ~= "" and m or "host") end
            uci:set("dhcp", s[".name"], "name", safe)
            fixed = true
        end
    end)
    return fixed
end

local function bind_static_lease_in_uci(mac, ip, name)
    mac = mac:lower()
    if not ip or not ip:match("^%d+%.%d+%.%d+%.%d+$") then
        return false, "Valid IPv4 address required to bind static lease"
    end
    local clean_name = trim(name):gsub("[^%w%-]+", "-"):gsub("^%-+", ""):gsub("%-+$", "")
    if clean_name == "" or clean_name == "*" then
        clean_name = "adguard-" .. mac:gsub(":", ""):sub(7, 12)
    end

    sanitize_all_dhcp_hosts()

    local found_sec = nil
    uci:foreach("dhcp", "host", function(s)
        if s.mac and tostring(s.mac):lower() == mac then
            found_sec = s[".name"]
        end
    end)

    if found_sec then
        uci:set("dhcp", found_sec, "ip", ip)
        local cur_n = tostring(uci:get("dhcp", found_sec, "name") or "")
        if cur_n == "" or cur_n:match("[^%w%-]") then
            uci:set("dhcp", found_sec, "name", clean_name)
        end
    else
        local sid = uci:add("dhcp", "host")
        uci:set("dhcp", sid, "mac", mac)
        uci:set("dhcp", sid, "ip", ip)
        uci:set("dhcp", sid, "name", clean_name)
        uci:set("dhcp", sid, "dns", "1")
    end
    return true
end

local function flush_dns_conntrack(ip)
    if ip and ip:match("^%d+%.%d+%.%d+%.%d+$") then
        os.execute(string.format("conntrack -D -p udp --dport 53 -s %s >/dev/null 2>&1; conntrack -D -p tcp --dport 53 -s %s >/dev/null 2>&1", ip, ip))
    end
end

local function valid_ipv4(ip)
    return type(ip) == "string" and ip:match("^%d+%.%d+%.%d+%.%d+$") ~= nil
end

local function sync_nftables(clients_map, changed_ips)
    local lan_ip = get_lan_ip()
    local ont_dns = get_ont_dns()
    -- Never write an unconfigured placeholder into nftables: fw4 would fail.
    if not valid_ipv4(lan_ip) or not valid_ipv4(ont_dns) then
        local f = io.open(NFT_FILE, "r")
        if f then
            local raw = f:read("*a") or ""
            f:close()
            if raw:find("<YOUR_", 1, true) then os.remove(NFT_FILE) end
        end
        return
    end
    local static_by_mac = get_static_leases()

    local ip_set = {}
    local ip_list = {}
    for mac, entry in pairs(clients_map) do
        if type(entry) == "table" and entry.enabled then
            local static = static_by_mac[mac:lower()]
            local ip = (static and static.ip ~= "" and static.ip) or entry.ip
            if ip and ip:match("^%d+%.%d+%.%d+%.%d+$") and not ip_set[ip] then
                ip_set[ip] = true
                table.insert(ip_list, ip)
            end
        end
    end
    table.sort(ip_list)

    local f = io.open(NFT_FILE, "w")
    if f then
        f:write("set adguard_lan_ips {\n")
        f:write("    type ipv4_addr\n")
        f:write("    flags interval\n")
        if #ip_list > 0 then
            f:write("    elements = {\n")
            for idx, ip in ipairs(ip_list) do
                f:write("        " .. ip .. (idx < #ip_list and ",\n" or "\n"))
            end
            f:write("    }\n")
        end
        f:write("}\n\n")
        f:write("chain adguard_lan_dstnat {\n")
        f:write("    type nat hook prerouting priority dstnat - 1; policy accept;\n")
        f:write(string.format("    iifname \"br-lan\" ip saddr @adguard_lan_ips meta l4proto { tcp, udp } th dport 53 dnat ip to %s:53\n", lan_ip))
        f:write(string.format("    iifname \"br-lan\" ip saddr != @adguard_lan_ips ip daddr %s meta l4proto { tcp, udp } th dport 53 dnat ip to %s:53\n", lan_ip, ont_dns))
        f:write("}\n\n")
        f:write("chain adguard_lan_dot_reject {\n")
        f:write("    type filter hook forward priority filter - 5; policy accept;\n")
        f:write("    iifname \"br-lan\" oifname != \"br-lan\" ip saddr @adguard_lan_ips meta l4proto { tcp, udp } th dport 853 reject with icmpx type admin-prohibited\n")
        f:write("}\n")
        f:close()
    end

    -- Check if set/chains already exist in fw4; if so and ONT DNS matches, fast-swap set elements, else reload firewall
    local has_set = (os.execute("nft list set inet fw4 adguard_lan_ips >/dev/null 2>&1") == 0)
    local has_chain = (os.execute("nft list chain inet fw4 adguard_lan_dstnat >/dev/null 2>&1") == 0)
    local need_reload = (not has_set or not has_chain)
    if has_chain then
        local p = io.popen("nft list chain inet fw4 adguard_lan_dstnat 2>/dev/null", "r")
        local out = p and p:read("*a") or ""
        if p then p:close() end
        if not out:find(ont_dns, 1, true) or not out:find(lan_ip, 1, true) then
            need_reload = true
        end
    end

    if need_reload then
        os.execute("/etc/init.d/firewall reload >/dev/null 2>&1")
    else
        os.execute("nft flush set inet fw4 adguard_lan_ips >/dev/null 2>&1")
        if #ip_list > 0 then
            os.execute(string.format("nft add element inet fw4 adguard_lan_ips '{ %s }' >/dev/null 2>&1", table.concat(ip_list, ", ")))
        end
    end

    if changed_ips then
        for _, cip in ipairs(changed_ips) do
            flush_dns_conntrack(cip)
        end
    end

    -- Mirror router-approved LAN device allowlist to the external LAN AdGuard node (e.g. 192.168.1.2)
    -- via the dedicated forced-command dropbear key so unauthorized LAN devices cannot bypass 192.168.1.1.
    local adg = get_adguard_config()
    if adg.mode == "local" and valid_ipv4(adg.host) and adg.host ~= "127.0.0.1" and adg.host ~= lan_ip then
        local sync_key = "/etc/dropbear/id_adgsync"
        local kf = io.open(sync_key, "r")
        if kf then
            kf:close()
            local payload = table.concat(ip_list, " ")
            os.execute(string.format(
                "printf '%%s\\n' '%s' | (command -v timeout >/dev/null 2>&1 && timeout 3 dbclient -y -i %s root@%s || dbclient -y -i %s root@%s) >/dev/null 2>&1",
                payload, sync_key, adg.host, sync_key, adg.host
            ))
        end
    end
end

local function collect_devices()
    local local_macs = {}
    local p_if = io.popen("cat /sys/class/net/*/address 2>/dev/null", "r")
    if p_if then
        for lmac in p_if:lines() do
            local clean = lmac:match("^([%x:]+)$")
            if clean then local_macs[clean:lower()] = true end
        end
        p_if:close()
    end

    local lan_ip = get_lan_ip()
    local lan_prefix = lan_ip:match("^(%d+%.%d+%.%d+%.)") or "192.168.1."

    local devices = {}
    local function ensure(mac)
        mac = mac:lower()
        if not devices[mac] then
            devices[mac] = {
                mac = mac,
                ip = "",
                hostname = "",
                online = false,
                conn_type = "",
                is_static = false,
                adguard_enabled = false
            }
        end
        return devices[mac]
    end

    -- 1. Online Wi-Fi stations
    local p_iw = io.popen("for dev in $(iw dev 2>/dev/null | awk '/Interface/{i=$2} /type AP/{print i}'); do iw dev \"$dev\" station dump 2>/dev/null; done", "r")
    if p_iw then
        local cur_mac = nil
        for line in p_iw:lines() do
            local m = line:match("^Station%s+([%x:]+)")
            if m then
                cur_mac = m:lower()
                if not local_macs[cur_mac] then
                    local d = ensure(cur_mac)
                    d.online = true
                    d.conn_type = "Wi-Fi"
                end
            elseif cur_mac and not local_macs[cur_mac] then
                local inact = line:match("inactive time:%s+(%d+)%s+ms")
                if inact and tonumber(inact) > 300000 then
                    devices[cur_mac].online = false
                end
            end
        end
        p_iw:close()
    end

    -- 2. Wired bridge MACs (ports 1-4 = lan1-lan4)
    local p_br = io.popen("brctl showmacs br-lan 2>/dev/null", "r")
    if p_br then
        for line in p_br:lines() do
            local port, bmac, is_loc, age = line:match("^%s*(%d+)%s+([%x:]+)%s+(%a+)%s+([%d%.]+)")
            if bmac and is_loc == "no" then
                bmac = bmac:lower()
                if not local_macs[bmac] and (tonumber(age) or 999) < 180 then
                    local d = ensure(bmac)
                    d.online = true
                    local p_num = tonumber(port) or 0
                    if d.conn_type == "" then
                        d.conn_type = (p_num >= 1 and p_num <= 4) and "Ethernet" or "Wi-Fi"
                    end
                end
            end
        end
        p_br:close()
    end

    -- 3. Neighbor table on br-lan (IPv4 + online state)
    local p_neigh = io.popen("ip -4 neigh show dev br-lan 2>/dev/null", "r")
    if p_neigh then
        for line in p_neigh:lines() do
            local ip, mac, state = line:match("^([%d%.]+)%s+lladdr%s+([%x:]+)%s+(%S+)")
            if ip and mac and ip:sub(1, #lan_prefix) == lan_prefix then
                mac = mac:lower()
                if not local_macs[mac] then
                    local d = ensure(mac)
                    d.ip = ip
                    if state == "REACHABLE" or state == "DELAY" or state == "PROBE" then
                        d.online = true
                    end
                end
            end
        end
        p_neigh:close()
    end

    -- 4. /proc/net/arp fallback
    local f_arp = io.open("/proc/net/arp", "r")
    if f_arp then
        for line in f_arp:lines() do
            local ip, hw, flags, mac, mask, dev = line:match("^(%d+%.%d+%.%d+%.%d+)%s+%S+%s+(%S+)%s+([%x:]+)%s+%S+%s+(%S+)")
            if ip and mac and dev == "br-lan" and mac ~= "00:00:00:00:00:00" and ip:sub(1, #lan_prefix) == lan_prefix then
                mac = mac:lower()
                if not local_macs[mac] then
                    local d = ensure(mac)
                    if d.ip == "" then d.ip = ip end
                    if flags == "0x2" and d.conn_type == "" then
                        d.conn_type = "LAN"
                    end
                end
            end
        end
        f_arp:close()
    end

    -- 5. Active DHCP leases
    local f_leases = io.open("/tmp/dhcp.leases", "r")
    if f_leases then
        for line in f_leases:lines() do
            local _, mac, ip, name = line:match("^(%d+)%s+([%x:]+)%s+([%d%.]+)%s+(%S+)")
            if mac and ip and ip:sub(1, #lan_prefix) == lan_prefix then
                mac = mac:lower()
                if not local_macs[mac] then
                    local d = ensure(mac)
                    if d.ip == "" then d.ip = ip end
                    if d.hostname == "" and name and name ~= "*" then
                        d.hostname = name
                    end
                end
            end
        end
        f_leases:close()
    end

    -- 6. Static DHCP leases (UCI dhcp host)
    local static_by_mac = get_static_leases()
    for mac, st in pairs(static_by_mac) do
        if not local_macs[mac] then
            local d = ensure(mac)
            d.is_static = true
            if st.ip ~= "" then d.ip = st.ip end
            if st.name ~= "" then d.hostname = st.name end
        end
    end

    -- 6b. Custom display names from Client Monitor (without marking as Static Bound)
    local f_names = io.open("/etc/clientmonitor_names.json", "r")
    if f_names then
        local raw_n = f_names:read("*a")
        f_names:close()
        local parsed_n = json.parse(raw_n or "")
        if type(parsed_n) == "table" then
            for mac, cname in pairs(parsed_n) do
                mac = tostring(mac):lower()
                if type(cname) == "string" and cname ~= "" and devices[mac] then
                    devices[mac].hostname = cname
                end
            end
        end
    end

    -- 7. AdGuard enabled clients map
    local clients_map = load_clients()
    for mac, entry in pairs(clients_map) do
        mac = mac:lower()
        if type(entry) == "table" and entry.enabled and not local_macs[mac] then
            local d = ensure(mac)
            d.adguard_enabled = true
            if d.ip == "" and entry.ip then d.ip = entry.ip end
            if d.hostname == "" and entry.name then d.hostname = entry.name end
        end
    end

    local list = {}
    for _, d in pairs(devices) do
        if d.hostname == "" then d.hostname = "Unknown Device" end
        if d.conn_type == "" then d.conn_type = "LAN" end
        table.insert(list, d)
    end

    table.sort(list, function(a, b)
        if a.online ~= b.online then return a.online end
        if a.adguard_enabled ~= b.adguard_enabled then return a.adguard_enabled end
        if a.is_static ~= b.is_static then return a.is_static end
        return (a.hostname:lower() < b.hostname:lower())
    end)

    return list
end

local function get_tunnel_status()
    local adg = get_adguard_config()
    local wg_up = false
    local hs_age = nil
    local iface = adg.iface ~= "" and adg.iface or WG_IFACE
    local p_wg = io.popen("wg show " .. iface .. " latest-handshakes 2>/dev/null", "r")
    if p_wg then
        local out = p_wg:read("*a") or ""
        p_wg:close()
        local ts = tonumber(out:match("%s+(%d+)"))
        if ts and ts > 0 then
            hs_age = os.time() - ts
            wg_up = (hs_age < 180)
        end
    end
    local route_ok = false
    local dns_ok = false
    if adg.configured then
        local host = adg.host
        local is_lan_host = (host:match("^192%.168%.") or host:match("^172%.1[6-9]%.") or host:match("^172%.2[0-9]%.") or host:match("^172%.3[0-1]%.") or (host:match("^10%.") and not host:match("^10%.66%.66%."))) ~= nil
        local nslookup_cmd = "(command -v timeout >/dev/null 2>&1 && timeout 2 nslookup google.com " .. host .. " || nslookup google.com " .. host .. ") >/dev/null 2>&1"
        if adg.mode == "local" or is_lan_host then
            route_ok = false
            dns_ok = (os.execute(nslookup_cmd) == 0)
        else
            route_ok = (os.execute("ip route get " .. host .. " 2>/dev/null | grep -q 'dev " .. iface .. "'") == 0)
            dns_ok = route_ok and (os.execute(nslookup_cmd) == 0)
        end
    end

    local nft_active = (os.execute("nft list chain inet fw4 adguard_lan_dstnat >/dev/null 2>&1") == 0)
    local nft_elements = 0
    if nft_active then
        local p_nft = io.popen("nft list set inet fw4 adguard_lan_ips 2>/dev/null", "r")
        if p_nft then
            local nout = p_nft:read("*a") or ""
            p_nft:close()
            for _ in nout:gmatch("(%d+%.%d+%.%d+%.%d+)") do nft_elements = nft_elements + 1 end
        end
    end

    local active_servers = ""
    local f_srv = io.open(SERVERS_FILE, "r")
    if f_srv then
        active_servers = trim(f_srv:read("*a")):gsub("\n", ", ")
        f_srv:close()
    end

    local using_adguard = adg.configured and (active_servers:find(adg.host, 1, true) ~= nil)
    return {
        wg_up = wg_up,
        wg_route = route_ok,
        handshake_age_sec = hs_age,
        adguard_dns_ok = dns_ok,
        router_using_adguard = using_adguard,
        active_servers = active_servers,
        ont_dns = get_ont_dns(),
        lan_ip = get_lan_ip(),
        adguard_host = adg.host,
        adguard_port = adg.port,
        adguard_mode = adg.mode,
        adguard_configured = adg.configured,
        nft_rules_active = nft_active,
        nft_elements = nft_elements,
        wg_iface = iface,
    }
end

-- ------------------------------------------------------- NextDNS per-device filter
-- NextDNS filtering happens at the shared DoH proxy, so "enabled" means the
-- device keeps using the router's NextDNS path and "disabled" means the device
-- is DNAT'd straight to the measured ISP/gateway DNS (a real bypass). Only the
-- bypass exceptions are stored, so the list stays small and defaults to on.
local NEXTDNS_STATE = "/etc/nextdns_device_filter.json"
local NEXTDNS_NFT   = "/etc/nftables.d/26-nextdns-bypass.nft"

local function load_nextdns_state()
    local st = { devices = {} }
    local f = io.open(NEXTDNS_STATE, "r")
    if f then
        local raw = f:read("*a")
        f:close()
        local ok, parsed = pcall(json.parse, raw or "")
        if ok and type(parsed) == "table" then
            st = parsed
            if type(st.devices) ~= "table" then st.devices = {} end
        end
    end
    return st
end

local function save_nextdns_state(st)
    st.updated = os.time()
    local f = io.open(NEXTDNS_STATE, "w")
    if not f then return false end
    f:write(json.stringify(st))
    f:close()
    return true
end

local function nextdns_running()
    local p = io.popen("pgrep -f '[/]usr/sbin/https-dns-proxy' 2>/dev/null", "r")
    local out = p and p:read("*a") or ""
    if p then p:close() end
    return out:match("%d") ~= nil
end

local function nextdns_info()
    local info = { profile = "", listen = "", port = 0, resolver = "", running = nextdns_running(), active = false }
    for i = 0, 3 do
        local url = uci:get("https-dns-proxy", "@https-dns-proxy[" .. i .. "]", "resolver_url")
        if type(url) == "table" then url = url[1] end
        if url and tostring(url):find("nextdns", 1, true) then
            info.resolver = tostring(url)
            info.profile = tostring(url):match("dns%.nextdns%.io/([%w%-]+)") or ""
            info.port = tonumber(uci:get("https-dns-proxy", "@https-dns-proxy[" .. i .. "]", "listen_port")) or 5053
            info.listen = tostring(uci:get("https-dns-proxy", "@https-dns-proxy[" .. i .. "]", "listen_addr") or "127.0.0.1")
            break
        end
    end
    local upstream = uci:get("dhcp", "@dnsmasq[0]", "server")
    local ups = type(upstream) == "table" and table.concat(upstream, " ") or tostring(upstream or "")
    local servers = ""
    local f = io.open(SERVERS_FILE, "r")
    if f then servers = f:read("*a") or ""; f:close() end
    local needle = "127.0.0.1#" .. tostring(info.port)
    local via_proxy = info.port > 0
        and (ups:find(needle, 1, true) ~= nil or servers:find(needle, 1, true) ~= nil)
    info.active = info.profile ~= "" and info.running and via_proxy
    return info
end

local function nextdns_rule_count()
    local n = 0
    local f = io.open(NEXTDNS_NFT, "r")
    if f then
        for line in f:lines() do
            if line:match("^%s*%d+%.%d+%.%d+%.%d+") then n = n + 1 end
        end
        f:close()
    end
    return n
end

-- Rewrite /etc/nftables.d/26-nextdns-bypass.nft from the saved exceptions and
-- hot-swap the fw4 set when the chain already exists.
local function nextdns_apply()
    local st = load_nextdns_state()
    local target = get_ont_dns()
    if not valid_ipv4(target) then
        return false, "No ISP/gateway DNS address measured yet."
    end
    local seen, ips = {}, {}
    for _, d in ipairs(collect_devices()) do
        local off = (st.devices[(d.mac or ""):lower()] == false)
        if off and not d.adguard_enabled and valid_ipv4(d.ip) and not seen[d.ip] then
            seen[d.ip] = true
            ips[#ips + 1] = d.ip
        end
    end
    table.sort(ips)

    local tmp = NEXTDNS_NFT .. ".tmp"
    local f = io.open(tmp, "w")
    if not f then return false, "Cannot write " .. tmp end
    f:write("set nextdns_bypass_ips {\n    type ipv4_addr\n    flags interval\n")
    if #ips > 0 then
        f:write("    elements = {\n")
        for i, ip in ipairs(ips) do
            f:write("        " .. ip .. (i < #ips and ",\n" or "\n"))
        end
        f:write("    }\n")
    end
    f:write("}\n\nchain nextdns_bypass_dstnat {\n")
    f:write("    type nat hook prerouting priority dstnat + 1; policy accept;\n")
    f:write(string.format('    iifname "br-lan" ip saddr @nextdns_bypass_ips meta l4proto { tcp, udp } th dport 53 dnat ip to %s:53\n', target))
    f:write("}\n")
    f:close()

    -- Never let a malformed include reach fw4: validate it inside a table wrapper first.
    local ok_syntax = (os.execute(string.format(
        "(echo 'table inet fw4 {'; cat '%s'; echo '}') | nft -c -f - >/dev/null 2>&1", tmp)) == 0)
    if not ok_syntax then
        os.remove(tmp)
        return false, "Generated nftables rules failed syntax validation."
    end
    os.rename(tmp, NEXTDNS_NFT)

    local has_chain = (os.execute("nft list chain inet fw4 nextdns_bypass_dstnat >/dev/null 2>&1") == 0)
    local need_reload = not has_chain
    if has_chain then
        local p = io.popen("nft list chain inet fw4 nextdns_bypass_dstnat 2>/dev/null", "r")
        local out = p and p:read("*a") or ""
        if p then p:close() end
        if not out:find(target, 1, true) then need_reload = true end
    end
    if need_reload then
        os.execute("/etc/init.d/firewall reload >/dev/null 2>&1")
    else
        os.execute("nft flush set inet fw4 nextdns_bypass_ips >/dev/null 2>&1")
        if #ips > 0 then
            os.execute(string.format("nft add element inet fw4 nextdns_bypass_ips '{ %s }' >/dev/null 2>&1", table.concat(ips, ", ")))
        end
    end
    for _, ip in ipairs(ips) do flush_dns_conntrack(ip) end
    return true, nil, #ips
end

local function nextdns_status_payload()
    local st = load_nextdns_state()
    local devices = collect_devices()
    local total, enabled, bypassed = 0, 0, 0
    for _, d in ipairs(devices) do
        local off = (st.devices[(d.mac or ""):lower()] == false)
        d.nextdns_enabled = not off
        total = total + 1
        if off then bypassed = bypassed + 1 else enabled = enabled + 1 end
    end
    return {
        success = true,
        devices = devices,
        total = total,
        enabled = enabled,
        bypassed = bypassed,
        nextdns = nextdns_info(),
        bypass_dns = get_ont_dns(),
        rules = nextdns_rule_count(),
    }
end

if action == "status" then
    if sanitize_all_dhcp_hosts() then
        uci:commit("dhcp")
        os.execute("/etc/init.d/dnsmasq restart >/dev/null 2>&1")
    end
    local status = get_tunnel_status()
    status.devices = collect_devices()
    print(json.stringify(status))
    os.exit(0)
end

if action == "toggle" then
    local mac = (arg[2] or ""):lower()
    local ip = trim(arg[3])
    local name = trim(arg[4])
    local enable_arg = trim(arg[5])

    if not mac:match("^[%x:]+$") then
        print(json.stringify({ success = false, error = "Invalid MAC address" }))
        os.exit(1)
    end

    local clients_map = load_clients()
    local enable = (enable_arg == "1" or enable_arg == "true")

    if enable then
        local ok, err = bind_static_lease_in_uci(mac, ip, name)
        if not ok then
            print(json.stringify({ success = false, error = err }))
            os.exit(1)
        end
        uci:commit("dhcp")
        os.execute("/etc/init.d/dnsmasq restart >/dev/null 2>&1")
        clients_map[mac] = {
            mac = mac,
            ip = ip,
            name = name,
            enabled = true,
            updated_at = os.time()
        }
    else
        if clients_map[mac] and ip == "" then ip = clients_map[mac].ip or "" end
        clients_map[mac] = nil
    end

    save_clients(clients_map)
    sync_nftables(clients_map, { ip })
    print(json.stringify({ success = true, mac = mac, ip = ip, enabled = enable }))
    os.exit(0)
end

if action == "enable_bulk" then
    local raw = io.read("*a")
    local req = json.parse(raw or "")
    if type(req) ~= "table" or type(req.devices) ~= "table" then
        print(json.stringify({ success = false, error = "Expected JSON devices list" }))
        os.exit(1)
    end

    local clients_map = load_clients()
    local changed_ips = {}
    local count = 0
    local uci_dirty = false

    for _, item in ipairs(req.devices) do
        local mac = tostring(item.mac or ""):lower()
        local ip = trim(item.ip)
        local name = trim(item.name)
        if mac:match("^[%x:]+$") and ip:match("^%d+%.%d+%.%d+%.%d+$") then
            local ok = bind_static_lease_in_uci(mac, ip, name)
            if ok then
                uci_dirty = true
                clients_map[mac] = {
                    mac = mac,
                    ip = ip,
                    name = name,
                    enabled = true,
                    updated_at = os.time()
                }
                table.insert(changed_ips, ip)
                count = count + 1
            end
        end
    end

    if uci_dirty then
        uci:commit("dhcp")
        os.execute("/etc/init.d/dnsmasq restart >/dev/null 2>&1")
    end

    save_clients(clients_map)
    sync_nftables(clients_map, changed_ips)
    print(json.stringify({ success = true, enabled_count = count }))
    os.exit(0)
end

if action == "disable_all" then
    local clients_map = load_clients()
    local changed_ips = {}
    for _, entry in pairs(clients_map) do
        if type(entry) == "table" and entry.ip then
            table.insert(changed_ips, entry.ip)
        end
    end
    save_clients({})
    sync_nftables({}, changed_ips)
    print(json.stringify({ success = true }))
    os.exit(0)
end

if action == "sync" then
    local clients_map = load_clients()
    sync_nftables(clients_map, nil)
    print(json.stringify({ success = true }))
    os.exit(0)
end

-- ---------------------------------------------------------- NextDNS actions
if action == "nextdns_status" then
    print(json.stringify(nextdns_status_payload()))
    os.exit(0)
end

if action == "nextdns_sync" then
    local ok, err, count = nextdns_apply()
    if not ok then
        print(json.stringify({ success = false, error = err }))
        os.exit(1)
    end
    print(json.stringify({ success = true, rules = count or 0, bypass_dns = get_ont_dns() }))
    os.exit(0)
end

if action == "nextdns_toggle" then
    local mac = (arg[2] or ""):lower()
    local enable_arg = trim(arg[3])
    if not mac:match("^[%x][%x:]*$") or #mac < 11 then
        print(json.stringify({ success = false, error = "Invalid MAC address" }))
        os.exit(1)
    end
    local st = load_nextdns_state()
    if enable_arg == "1" or enable_arg == "true" then
        st.devices[mac] = nil          -- filtered: keep the router's NextDNS path
    else
        st.devices[mac] = false        -- bypass: DNAT to the ISP/gateway DNS
    end
    save_nextdns_state(st)
    local ok, err, count = nextdns_apply()
    print(json.stringify({
        success = ok,
        error = err,
        mac = mac,
        enabled = (enable_arg == "1" or enable_arg == "true"),
        rules = count or 0,
    }))
    os.exit(ok and 0 or 1)
end

if action == "nextdns_enable_bulk" then
    local raw = io.read("*a")
    local req = json.parse(raw or "")
    if type(req) ~= "table" or type(req.devices) ~= "table" then
        print(json.stringify({ success = false, error = "Expected JSON devices list" }))
        os.exit(1)
    end
    local st = load_nextdns_state()
    local n = 0
    for _, dev in ipairs(req.devices) do
        local mac = type(dev) == "table" and (dev.mac or "") or ""
        if mac:match("^[%x][%x:]*$") and #mac >= 11 then
            st.devices[mac:lower()] = nil
            n = n + 1
        end
    end
    save_nextdns_state(st)
    local ok, err, count = nextdns_apply()
    print(json.stringify({ success = ok, error = err, devices = n, rules = count or 0 }))
    os.exit(ok and 0 or 1)
end

if action == "nextdns_disable_all" then
    local st = load_nextdns_state()
    local n = 0
    for _, d in ipairs(collect_devices()) do
        local mac = (d.mac or ""):lower()
        if mac ~= "" and not d.adguard_enabled then
            st.devices[mac] = false
            n = n + 1
        end
    end
    save_nextdns_state(st)
    local ok, err, count = nextdns_apply()
    print(json.stringify({ success = ok, error = err, devices = n, rules = count or 0 }))
    os.exit(ok and 0 or 1)
end

print(json.stringify({ success = false, error = "Unknown action" }))
os.exit(1)
