-- OpenHome OS: target+board-qualified hardware profile classifier.
-- Distinguishes SoC families cleanly (e.g. MediaTek Filogic vs Qualcomm IPQ
-- routers that share similar retail names like JIDU6101 / JIDU6801 / JIDU6J11).
local M = {}

local function read_line(path)
    local f = io.open(path, "r")
    if not f then return "" end
    local s = f:read("*l") or ""
    f:close()
    return (s:gsub("^%s+", ""):gsub("%s+$", ""))
end

local function read_all(path)
    local f = io.open(path, "r")
    if not f then return "" end
    local s = f:read("*a") or ""
    f:close()
    return s
end

local function detect_mem_kb()
    local s = read_all("/proc/meminfo")
    local v = s:match("MemTotal:%s*(%d+)")
    return tonumber(v) or 0
end

local function detect_overlay_free_kb()
    local p = io.popen("df -k /overlay 2>/dev/null || df -k / 2>/dev/null")
    if not p then return 0 end
    local out = p:read("*a") or ""
    p:close()
    local line = out:match("[^\r\n]+\r?\n([^\r\n]+)")
    if not line then return 0 end
    local _, _, _, avail = line:match("(%S+)%s+(%S+)%s+(%S+)%s+(%S+)")
    return tonumber(avail) or 0
end

local function detect_cpu_cores()
    local s = read_all("/proc/cpuinfo")
    local n = 0
    for _ in s:gmatch("\nprocessor%s*:") do n = n + 1 end
    if s:match("^processor%s*:") then n = n + 1 end
    if n < 1 then n = 1 end
    return n
end

function M.classify_tier(mem_kb, overlay_kb, override)
    if override == "full" or override == "core-node" or override == "micro-node" then
        return override
    end
    if mem_kb >= 262144 and overlay_kb >= 32768 then
        return "full"
    elseif mem_kb >= 98304 and overlay_kb >= 4096 then
        return "core-node"
    else
        return "micro-node"
    end
end

function M.detect(target_override, board_override, model_override)
    local rel = read_all("/etc/openwrt_release")
    local target = target_override or rel:match("DISTRIB_TARGET='([^']+)'") or ""
    local board = board_override or read_line("/tmp/sysinfo/board_name")
    local model = model_override or read_line("/tmp/sysinfo/model")
    local tlow = target:lower()
    local blow = board:lower()

    local id, label, soc, offload, wed = "generic", "Generic OpenWrt", "unknown", "sw", false
    local hw_offload_safe = false

    if tlow:match("^mediatek/filogic") then
        soc = "MediaTek Filogic"
        wed = true
        offload = "wed"
        hw_offload_safe = true
        if blow:find("jidu6") or model:lower():find("jiorouter") then
            id, label = "jiorouter-filogic", "JioRouter AX6000 (MediaTek Filogic)"
        else
            id, label = "mediatek-filogic", "MediaTek Filogic Router"
        end
    elseif tlow:match("^qualcommbe") or tlow:match("^qualcommax") or tlow:match("^ipq") then
        soc = "Qualcomm IPQ"
        offload = "hw"
        hw_offload_safe = true
        if blow:find("jidu6") or model:lower():find("jiorouter") then
            id, label = "jiorouter-ipq", "JioRouter (Qualcomm IPQ)"
        else
            id, label = "qualcomm-ipq", "Qualcomm IPQ Router"
        end
    elseif tlow:match("^x86") then
        id, label, soc, offload = "x86", "x86 / PC Router", "x86", "sw"
    elseif tlow:match("^ramips") or tlow:match("^ath79") then
        id, label, soc, offload = "legacy-mips", "OpenWrt MIPS Router", "MIPS", "sw"
        hw_offload_safe = false
    end

    local mem_kb = detect_mem_kb()
    local overlay_kb = detect_overlay_free_kb()
    local cores = detect_cpu_cores()
    local saved_tier = read_line("/etc/openhome/profile")
    local tier = M.classify_tier(mem_kb, overlay_kb, saved_tier)

    local wed_sys = read_line("/sys/module/mt7915e/parameters/wed_enable")
    if wed_sys == "" then wed_sys = read_line("/sys/module/mt7996e/parameters/wed_enable") end
    local wed_active = (wed_sys == "Y" or wed_sys == "1")

    return {
        id = id,
        label = label,
        soc_family = soc,
        target = target,
        board_name = board,
        model = model,
        offload_kind = offload,
        hw_offload_safe = hw_offload_safe,
        wed_supported = wed,
        wed_active = wed_active,
        mem_total_kb = mem_kb,
        overlay_free_kb = overlay_kb,
        cpu_cores = cores,
        tier = tier,
        tier_override = (saved_tier ~= "" and saved_tier or nil),
    }
end

return M
