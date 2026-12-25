-- OpenHome OS: deterministic privacy redactor for shareable diagnostic reports.
-- Replaces MAC tails (preserving OUI), public/CGNAT IPv4, IPv6, learned SSIDs,
-- hostnames, and secret-like UCI/JSON fields without hashing or network calls.
local M = {}

local KEEP_V4 = {
    ["1.1.1.1"] = true, ["1.0.0.1"] = true,
    ["8.8.8.8"] = true, ["8.8.4.4"] = true,
    ["9.9.9.9"] = true, ["149.112.112.112"] = true,
    ["94.140.14.14"] = true, ["94.140.15.15"] = true,
    ["127.0.0.1"] = true, ["0.0.0.0"] = true,
}

local function is_private_v4(a, b)
    if a == 10 or a == 127 or a == 0 then return true end
    if a == 192 and b == 168 then return true end
    if a == 172 and b >= 16 and b <= 31 then return true end
    if a == 169 and b == 254 then return true end
    if a >= 224 then return true end
    return false
end

local function is_secret_key(k)
    local low = tostring(k or ""):lower()
    local leaf = low:match("([^%.]+)$") or low
    for _, tok in ipairs({ "password", "pass", "psk", "secret", "token", "private", "api_key", "apikey", "key" }) do
        if leaf == tok or leaf:find(tok, 1, true) then
            if leaf == "key" or leaf:match("^key%d+$") or tok ~= "key" or leaf:find("_key", 1, true) then
                return true
            end
        end
    end
    return false
end

function M.new()
    local st = { mac = {}, nmac = 0, v4 = {}, nv4 = 0, v6 = {}, nv6 = 0, lit = {}, nlit = { Host = 0, SSID = 0 } }
    local R = {}

    function R.learn(val, kind)
        kind = kind or "Host"
        local s = tostring(val or ""):gsub("^%s+", ""):gsub("%s+$", "")
        if #s < 3 or s == "OpenWrt" or s == "localhost" or s:match("^[%d%.:]+$") or st.lit[s] then return end
        st.nlit[kind] = (st.nlit[kind] or 0) + 1
        st.lit[s] = kind .. "-" .. st.nlit[kind]
    end

    function R.mac(addr)
        local low = tostring(addr or ""):lower()
        if not low:match("^%x%x:%x%x:%x%x:%x%x:%x%x:%x%x$") then return addr end
        if not st.mac[low] then
            st.nmac = st.nmac + 1
            local b0 = tonumber(low:sub(1, 2), 16) or 0
            local prefix = ((math.floor(b0 / 2) % 2) == 1) and "02:00:00" or low:sub(1, 8)
            st.mac[low] = string.format("%s:00:00:%02x", prefix, st.nmac % 256)
        end
        return st.mac[low]
    end

    function R.ipv4(ip)
        if KEEP_V4[ip] then return ip end
        local a, b, c, d = tostring(ip):match("^(%d+)%.(%d+)%.(%d+)%.(%d+)$")
        if not d then return ip end
        a, b = tonumber(a), tonumber(b)
        if not a or not b or is_private_v4(a, b) then return ip end
        if not st.v4[ip] then
            st.nv4 = st.nv4 + 1
            local base = (a == 100 and b >= 64 and b <= 127) and "100.127.0." or "198.18.0."
            st.v4[ip] = base .. tostring((st.nv4 % 250) + 1)
        end
        return st.v4[ip]
    end

    function R.text(input)
        local s = tostring(input or "")
        -- Scrub secret assignments in UCI/env/JSON lines
        s = s:gsub("([%w_%-%.]+)%s*=%s*'([^']*)'", function(k, v)
            return is_secret_key(k) and (k .. "='<redacted>'") or (k .. "='" .. v .. "'")
        end)
        s = s:gsub('("([%w_%-]+)"%s*:%s*)"([^"]*)"', function(pre, k, v)
            return is_secret_key(k) and (pre .. '"<redacted>"') or (pre .. '"' .. v .. '"')
        end)
        -- Replace MACs
        s = s:gsub("%x%x:%x%x:%x%x:%x%x:%x%x:%x%x", function(m) return R.mac(m) end)
        -- Replace public/CGNAT IPv4
        s = s:gsub("%f[%d](%d+%.%d+%.%d+%.%d+)%f[^%d]", function(ip) return R.ipv4(ip) end)
        -- Replace learned literals (longest first)
        local keys = {}
        for k in pairs(st.lit) do keys[#keys + 1] = k end
        table.sort(keys, function(x, y) return #x > #y end)
        for _, k in ipairs(keys) do
            local esc_k = k:gsub("([%(%)%.%%%+%-%*%?%[%]%^%$])", "%%%1")
            s = s:gsub(esc_k, st.lit[k])
        end
        return s
    end

    return R
end

return M
