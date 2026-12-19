-- OpenHome OS: zero-RAM binary-search IEEE OUI vendor lookup.
-- Reads a sorted TSV file (PREFIX<TAB>Vendor Name) using file:seek() so large
-- vendor tables consume almost zero RAM. Falls back cleanly to nil if absent.
local M = {}

local DEFAULT_PATHS = {
    "/tmp/openhome-oui.tsv",
    "/etc/openhome/oui.tsv",
}

function M.is_randomized_mac(mac)
    local b0 = tonumber(tostring(mac or ""):match("^%s*(%x%x)"), 16)
    if not b0 then return false end
    return (math.floor(b0 / 2) % 2) == 1
end

local function norm_hex(mac)
    return (tostring(mac or ""):gsub("[^%x]", ""):upper())
end

local function find_db(custom_path)
    if custom_path then
        local f = io.open(custom_path, "r")
        if f then f:close(); return custom_path end
    end
    for _, p in ipairs(DEFAULT_PATHS) do
        local f = io.open(p, "r")
        if f then f:close(); return p end
    end
    return nil
end

local function bsearch_prefix(f, size, prefix)
    local lo, hi = 0, size - 1
    while lo <= hi do
        local mid = math.floor((lo + hi) / 2)
        f:seek("set", mid)
        if mid > 0 then f:read("*l") end
        local line = f:read("*l")
        if not line then
            hi = mid - 1
        else
            local tab = line:find("\t", 1, true)
            if not tab then
                hi = mid - 1
            else
                local k = line:sub(1, tab - 1)
                if k == prefix then
                    return line:sub(tab + 1)
                elseif k < prefix then
                    lo = mid + 1
                else
                    hi = mid - 1
                end
            end
        end
    end
    return nil
end

function M.lookup(mac, db_path)
    local hex = norm_hex(mac)
    if #hex < 6 then return nil end
    if M.is_randomized_mac(mac) then return nil end
    local path = find_db(db_path)
    if not path then return nil end
    local f = io.open(path, "r")
    if not f then return nil end
    local size = f:seek("end") or 0
    local hit = nil
    if size > 0 then
        for _, plen in ipairs({ 9, 7, 6 }) do
            if #hex >= plen then
                hit = bsearch_prefix(f, size, hex:sub(1, plen))
                if hit then break end
            end
        end
    end
    f:close()
    return hit
end

return M
