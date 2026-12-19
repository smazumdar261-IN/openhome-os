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

function M.detect(target_override, board_override, model_override)
    local rel = read_all("/etc/openwrt_release")
    local target = target_override or rel:match("DISTRIB_TARGET='([^']+)'") or ""
    local board = board_override or read_line("/tmp/sysinfo/board_name")
    local model = model_override or read_line("/tmp/sysinfo/model")
    local tlow = target:lower()
    local blow = board:lower()

    local id, label, soc, offload, wed = "generic", "Generic OpenWrt", "unknown", "sw", false

    if tlow:match("^mediatek/filogic") then
        soc = "MediaTek Filogic"
        wed = true
        offload = "wed"
        if blow:find("jidu6") or model:lower():find("jiorouter") then
            id, label = "jiorouter-filogic", "JioRouter AX6000 (MediaTek Filogic)"
        else
            id, label = "mediatek-filogic", "MediaTek Filogic Router"
        end
    elseif tlow:match("^qualcommbe") or tlow:match("^qualcommax") or tlow:match("^ipq") then
        soc = "Qualcomm IPQ"
        offload = "hw"
        if blow:find("jidu6") or model:lower():find("jiorouter") then
            id, label = "jiorouter-ipq", "JioRouter (Qualcomm IPQ)"
        else
            id, label = "qualcomm-ipq", "Qualcomm IPQ Router"
        end
    elseif tlow:match("^x86") then
        id, label, soc, offload = "x86", "x86 / PC Router", "x86", "sw"
    elseif tlow:match("^ramips") or tlow:match("^ath79") then
        id, label, soc, offload = "legacy-mips", "OpenWrt MIPS Router", "MIPS", "sw"
    end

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
        wed_supported = wed,
        wed_active = wed_active,
    }
end

return M
