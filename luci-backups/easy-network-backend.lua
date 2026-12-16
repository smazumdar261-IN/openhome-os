#!/usr/bin/lua
local json = require "luci.jsonc"
local uci = require("uci").cursor()

local action = arg[1] or "get"

local function trim(s)
    return (tostring(s or "")):match("^%s*(.-)%s*$")
end

local function mask_to_cidr(mask)
    local map = {
        ["255.255.255.0"] = 24,
        ["255.255.0.0"] = 16,
        ["255.0.0.0"] = 8,
        ["255.255.255.128"] = 25,
        ["255.255.255.192"] = 26,
        ["255.255.255.224"] = 27,
        ["255.255.255.240"] = 28
    }
    return map[mask] or 24
end

local function split_ip_cidr(val, default_ip)
    if type(val) == "table" then val = val[1] end
    val = trim(val)
    if val == "" then return default_ip, "255.255.255.0" end
    local ip, cidr = val:match("^([%d%.]+)/(%d+)$")
    if ip then
        local c = tonumber(cidr) or 24
        local mask = (c == 16 and "255.255.0.0") or (c == 8 and "255.0.0.0") or "255.255.255.0"
        return ip, mask
    end
    return val, "255.255.255.0"
end

local function detect_base_wan_dev()
    local dev = uci:get("network", "wan", "device") or "wan"
    if type(dev) == "table" then dev = dev[1] end
    dev = tostring(dev):gsub("%.%d+$", "")
    if dev == "" then dev = "wan" end
    return dev
end

local function find_sqm_section()
    local sec = nil
    uci:foreach("sqm", "queue", function(s)
        if not sec then sec = s[".name"] end
    end)
    return sec
end

if action == "get" then
    local wan_proto = uci:get("network", "wan", "proto") or "dhcp"
    local wan_dev = uci:get("network", "wan", "device") or "wan"
    if type(wan_dev) == "table" then wan_dev = wan_dev[1] end
    local base_dev, vlan_id = tostring(wan_dev):match("^([^%.]+)%.(%d+)$")
    if not base_dev then base_dev = tostring(wan_dev); vlan_id = "" end

    local wan_ip, wan_mask = split_ip_cidr(uci:get("network", "wan", "ipaddr"), "")
    local wan_netmask = uci:get("network", "wan", "netmask") or wan_mask
    local wan_gw = uci:get("network", "wan", "gateway") or ""
    local wan_dns = uci:get("network", "wan", "dns")
    local wan_dns_str = ""
    if type(wan_dns) == "table" then wan_dns_str = table.concat(wan_dns, ", ")
    elseif type(wan_dns) == "string" then wan_dns_str = wan_dns end

    local wan_peerdns = uci:get("network", "wan", "peerdns")
    local use_isp_dns = (wan_peerdns ~= "0")
    local wan_mtu = uci:get("network", "wan", "mtu") or ""
    local wan_mac = uci:get("network", "wan", "macaddr") or ""
    if wan_mac == "" then
        uci:foreach("network", "device", function(s)
            if s.name == base_dev and s.macaddr then wan_mac = s.macaddr end
        end)
    end

    local pppoe_user = uci:get("network", "wan", "username") or ""
    local pppoe_pass = uci:get("network", "wan", "password") or ""
    local pppoe_svc  = uci:get("network", "wan", "service") or ""

    local wan6_proto = uci:get("network", "wan6", "proto") or "dhcpv6"
    local wan6_disabled = (uci:get("network", "wan6", "disabled") == "1")
    local ipv6_mode = wan6_disabled and "disabled" or ((wan6_proto == "relay") and "passthrough" or "auto")

    local lan_ip, lan_mask = split_ip_cidr(uci:get("network", "lan", "ipaddr"), "192.168.1.1")
    local lan_nm = uci:get("network", "lan", "netmask")
    if lan_nm and lan_nm ~= "" then lan_mask = lan_nm end

    local dhcp_ignore = (uci:get("dhcp", "lan", "ignore") == "1")
    local dhcp_start = tonumber(uci:get("dhcp", "lan", "start")) or 100
    local dhcp_limit = tonumber(uci:get("dhcp", "lan", "limit")) or 150
    local dhcp_lease = uci:get("dhcp", "lan", "leasetime") or "12h"

    local packet_steering = uci:get("network", "globals", "packet_steering") or "0"

    local sqm_sec = find_sqm_section()
    local sqm_enabled = sqm_sec and (uci:get("sqm", sqm_sec, "enabled") == "1") or false
    local sqm_down_mbps = sqm_sec and math.floor(((tonumber(uci:get("sqm", sqm_sec, "download")) or 92000) / 1000) + 0.5) or 92
    local sqm_up_mbps = sqm_sec and math.floor(((tonumber(uci:get("sqm", sqm_sec, "upload")) or 92000) / 1000) + 0.5) or 92

    -- Live WAN status
    local live_wan = {}
    local p = io.popen("ubus call network.interface.wan status 2>/dev/null", "r")
    if p then
        live_wan = json.parse(p:read("*a") or "") or {}
        p:close()
    end

    print(json.stringify({
        wan_proto = wan_proto,
        base_wan_dev = base_dev,
        wan_vlan = vlan_id,
        wan_ip = wan_ip,
        wan_netmask = wan_netmask,
        wan_gw = wan_gw,
        wan_dns = wan_dns_str,
        use_isp_dns = use_isp_dns,
        wan_mtu = wan_mtu,
        wan_mac = wan_mac,
        pppoe_user = pppoe_user,
        pppoe_pass = pppoe_pass,
        pppoe_svc = pppoe_svc,
        ipv6_mode = ipv6_mode,
        lan_ip = lan_ip,
        lan_netmask = lan_mask,
        dhcp_enabled = not dhcp_ignore,
        dhcp_start = dhcp_start,
        dhcp_limit = dhcp_limit,
        dhcp_lease = dhcp_lease,
        packet_steering = (packet_steering == "1" or packet_steering == "2"),
        sqm_available = (sqm_sec ~= nil),
        sqm_enabled = sqm_enabled,
        sqm_down_mbps = sqm_down_mbps,
        sqm_up_mbps = sqm_up_mbps,
        live_up = (live_wan.up == true),
        live_ip = (live_wan["ipv4-address"] and live_wan["ipv4-address"][1] and live_wan["ipv4-address"][1].address) or ""
    }))
    os.exit(0)
end

if action == "apply" then
    local raw = io.read("*a")
    local req = json.parse(raw or "")
    local cfg = (type(req) == "table" and type(req.config) == "table") and req.config or req
    if type(cfg) ~= "table" then
        print(json.stringify({ success = false, error = "Invalid configuration payload" }))
        os.exit(1)
    end

    local old_lan_ip = split_ip_cidr(uci:get("network", "lan", "ipaddr"), "192.168.1.1")
    local base_dev = detect_base_wan_dev()
    local vlan_str = trim(cfg.wan_vlan)
    local target_wan_dev = base_dev
    if vlan_str ~= "" and tonumber(vlan_str) and tonumber(vlan_str) >= 1 and tonumber(vlan_str) <= 4094 then
        target_wan_dev = base_dev .. "." .. tostring(tonumber(vlan_str))
    end

    local proto = trim(cfg.wan_proto)
    if proto ~= "dhcp" and proto ~= "pppoe" and proto ~= "static" then
        print(json.stringify({ success = false, error = "Unsupported WAN connection type" }))
        os.exit(1)
    end

    -- Clear old proto-specific fields before writing new mode
    for _, k in ipairs({ "ipaddr", "netmask", "gateway", "username", "password", "service", "dns", "macaddr", "mtu" }) do
        uci:delete("network", "wan", k)
    end

    uci:set("network", "wan", "proto", proto)
    uci:set("network", "wan", "device", target_wan_dev)

    if proto == "pppoe" then
        local user = trim(cfg.pppoe_user)
        local pass = tostring(cfg.pppoe_pass or "")
        if user == "" then
            print(json.stringify({ success = false, error = "PPPoE Username is required" }))
            os.exit(1)
        end
        uci:set("network", "wan", "username", user)
        uci:set("network", "wan", "password", pass)
        if trim(cfg.pppoe_svc) ~= "" then
            uci:set("network", "wan", "service", trim(cfg.pppoe_svc))
        end
    elseif proto == "static" then
        local wip = trim(cfg.wan_ip)
        local wmask = trim(cfg.wan_netmask)
        local wgw = trim(cfg.wan_gw)
        if not wip:match("^%d+%.%d+%.%d+%.%d+$") or not wgw:match("^%d+%.%d+%.%d+%.%d+$") then
            print(json.stringify({ success = false, error = "Valid WAN IPv4 and Gateway are required for Static IP" }))
            os.exit(1)
        end
        if wmask == "" then wmask = "255.255.255.0" end
        uci:set("network", "wan", "ipaddr", wip)
        uci:set("network", "wan", "netmask", wmask)
        uci:set("network", "wan", "gateway", wgw)
    end

    if cfg.use_isp_dns == false then
        uci:set("network", "wan", "peerdns", "0")
        local dns_list = {}
        for token in trim(cfg.wan_dns):gmatch("[^,%s]+") do
            if token:match("^%d+%.%d+%.%d+%.%d+$") then
                table.insert(dns_list, token)
            end
        end
        if #dns_list > 0 then
            uci:set("network", "wan", "dns", dns_list)
        end
    else
        uci:set("network", "wan", "peerdns", "1")
    end

    local mtu = tonumber(cfg.wan_mtu)
    if mtu and mtu >= 576 and mtu <= 9000 then
        uci:set("network", "wan", "mtu", tostring(math.floor(mtu)))
    end

    local mac = trim(cfg.wan_mac)
    if mac ~= "" then
        if not mac:match("^%x%x:%x%x:%x%x:%x%x:%x%x:%x%x$") then
            print(json.stringify({ success = false, error = "Invalid MAC address format (expected XX:XX:XX:XX:XX:XX)" }))
            os.exit(1)
        end
        uci:set("network", "wan", "macaddr", mac)
    end

    -- IPv6 mode
    local v6 = trim(cfg.ipv6_mode)
    if v6 == "disabled" then
        uci:set("network", "wan6", "disabled", "1")
    elseif v6 == "passthrough" then
        uci:set("network", "wan6", "disabled", "0")
        uci:set("network", "wan6", "proto", "dhcpv6")
        uci:set("dhcp", "lan", "ra", "relay")
        uci:set("dhcp", "lan", "dhcpv6", "relay")
        uci:set("dhcp", "lan", "ndp", "relay")
    else
        uci:set("network", "wan6", "disabled", "0")
        uci:set("network", "wan6", "proto", "dhcpv6")
        uci:set("dhcp", "lan", "ra", "disabled")
        uci:set("dhcp", "lan", "dhcpv6", "disabled")
        uci:delete("dhcp", "lan", "ndp")
    end

    -- LAN IP & DHCP
    local new_lan_ip = trim(cfg.lan_ip)
    if not new_lan_ip:match("^%d+%.%d+%.%d+%.%d+$") then
        print(json.stringify({ success = false, error = "Valid Router LAN IPv4 is required" }))
        os.exit(1)
    end
    local lan_mask = trim(cfg.lan_netmask)
    if lan_mask == "" then lan_mask = "255.255.255.0" end
    uci:set("network", "lan", "ipaddr", new_lan_ip .. "/" .. tostring(mask_to_cidr(lan_mask)))
    uci:delete("network", "lan", "netmask")

    uci:set("network", "globals", "packet_steering", cfg.packet_steering and "2" or "0")

    if cfg.dhcp_enabled == false then
        uci:set("dhcp", "lan", "ignore", "1")
    else
        uci:delete("dhcp", "lan", "ignore")
        local dstart = math.max(2, math.min(250, tonumber(cfg.dhcp_start) or 100))
        local dlimit = math.max(1, math.min(250, tonumber(cfg.dhcp_limit) or 150))
        local dlease = trim(cfg.dhcp_lease)
        if dlease == "" then dlease = "12h" end
        uci:set("dhcp", "lan", "start", tostring(dstart))
        uci:set("dhcp", "lan", "limit", tostring(dlimit))
        uci:set("dhcp", "lan", "leasetime", dlease)
        uci:delete("dhcp", "lan", "dhcp_option")
        uci:set_list("dhcp", "lan", "dhcp_option", { "6," .. new_lan_ip })
    end

    local sqm_sec = find_sqm_section()
    if sqm_sec then
        uci:set("sqm", sqm_sec, "enabled", cfg.sqm_enabled and "1" or "0")
        uci:set("sqm", sqm_sec, "interface", target_wan_dev)
        local dl = math.max(1, tonumber(cfg.sqm_down_mbps) or 92) * 1000
        local ul = math.max(1, tonumber(cfg.sqm_up_mbps) or 92) * 1000
        uci:set("sqm", sqm_sec, "download", tostring(dl))
        uci:set("sqm", sqm_sec, "upload", tostring(ul))
        uci:commit("sqm")
    end

    uci:commit("network")
    uci:commit("dhcp")

    -- Apply asynchronously after returning JSON so LuCI response is never cut off during network reload
    os.execute("(sleep 1; /etc/init.d/network reload; /etc/init.d/dnsmasq restart; " ..
        (sqm_sec and "/etc/init.d/sqm restart; " or "") ..
        "[ -x /usr/libexec/adguard-lan-backend.lua ] && /usr/bin/lua /usr/libexec/adguard-lan-backend.lua sync) >/dev/null 2>&1 &")

    print(json.stringify({
        success = true,
        lan_ip_changed = (old_lan_ip ~= new_lan_ip),
        new_lan_ip = new_lan_ip
    }))
    os.exit(0)
end

print(json.stringify({ success = false, error = "Unknown action" }))
os.exit(1)
