local json = require("luci.jsonc")

local method = arg[1] or ""
local raw_input = io.read("*a") or ""
local params = {}
if raw_input ~= "" then
    local ok, parsed = pcall(json.parse, raw_input)
    if ok and type(parsed) == "table" then params = parsed end
end

local STATE_DIR = "/etc/openhome"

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

local function write_file(path, data)
    local f = io.open(path, "w")
    if not f then return false end
    f:write(data)
    f:close()
    return true
end

local function cmd_out(cmd)
    local p = io.popen(cmd, "r")
    if not p then return "" end
    local out = p:read("*a") or ""
    p:close()
    return out
end

local function cmd_rc(cmd)
    local p = io.popen(cmd .. " 2>&1; echo __RC__:$?", "r")
    if not p then return 1, "" end
    local raw = p:read("*a") or ""
    p:close()
    local body, rc = raw:match("^(.*)__RC__:(%d+)%s*$")
    return tonumber(rc) or 1, body or raw
end

local function reply(tbl)
    io.write(json.stringify(tbl or {}))
end

local function ensure_state_dir()
    cmd_out("mkdir -p " .. STATE_DIR)
end

local function shq(s)
    return "'" .. tostring(s or ""):gsub("'", "'\\''") .. "'"
end

local function uci_get(key)
    return trim(cmd_out("uci -q get " .. shq(key)))
end

local function uci_set(key, val)
    return cmd_rc("uci -q set " .. shq(key .. "=" .. tostring(val)))
end

local function uci_add_list(key, val)
    return cmd_rc("uci -q add_list " .. shq(key .. "=" .. tostring(val)))
end

local function uci_delete(key)
    return cmd_rc("uci -q delete " .. shq(key))
end

local function uci_commit(cfg)
    return cmd_rc("uci -q commit " .. shq(cfg))
end

local function valid_token(s)
    return type(s) == "string" and s:match("^[A-Za-z0-9_.:-]+$") ~= nil
end

local function now()
    return os.time()
end

-- ------------------------------------------------------------------ QoS / SQM

local parse_qos_config -- forward declaration; defined with per-device QoS below

local function netdev_exists(dev)
    local rc = cmd_rc("test -d " .. shq("/sys/class/net/" .. dev))
    return rc == 0
end

local function wan_device()
    local raw = cmd_out("ubus call network.interface.wan status 2>/dev/null")
    if raw ~= "" then
        local ok, parsed = pcall(json.parse, raw)
        if ok and type(parsed) == "table" then
            local l3 = trim(parsed.l3_device or "")
            if l3 ~= "" then return l3 end
        end
    end
    local dev = trim(cmd_out("uci -q get network.wan.device"))
    if dev ~= "" then return dev end
    return "wan"
end

-- Resolve a UCI logical interface name (e.g. "wan") to its Layer-3 netdev
-- (e.g. "pppoe-wan" or a VLAN subinterface), then verify the netdev exists.
-- A name that is already a netdev (e.g. "pppoe-wan") passes through.
local function resolve_netdev(name)
    local dev = trim(name or "")
    if dev == "" then dev = wan_device() end
    if not valid_token(dev) then
        return nil, "Invalid WAN interface: " .. dev
    end
    local raw = cmd_out("ubus call network.interface." .. dev .. " status 2>/dev/null")
    if raw ~= "" then
        local ok, parsed = pcall(json.parse, raw)
        if ok and type(parsed) == "table" and trim(parsed.l3_device or "") ~= "" then
            dev = trim(parsed.l3_device)
        end
    end
    if netdev_exists(dev) then return dev end
    return nil, "WAN interface '" .. dev .. "' does not exist on this system"
end

local function sqm_section()
    local sec = trim(cmd_out("uci -q show sqm | grep '=queue$' | head -n1 | cut -d. -f2 | cut -d= -f1"))
    return sec ~= "" and sec or nil
end

local cake_avail_cache = nil

local function cake_available()
    if cake_avail_cache ~= nil then return cake_avail_cache end
    cmd_out("tc qdisc del dev lo root 2>/dev/null")
    local rc, out = cmd_rc("tc qdisc add dev lo root cake 2>&1")
    cmd_out("tc qdisc del dev lo root 2>/dev/null")
    if rc == 0 then
        cake_avail_cache = true
    else
        cake_avail_cache = not (out:match("not found") or out:match("No such file") or out:match("not supported"))
    end
    return cake_avail_cache
end

local function best_sqm_mode()
    if cake_available() then
        return "cake", "layer_cake.qos"
    end
    return "fq_codel", "simple.qos"
end

local function flowtable_offload_active()
    local out = cmd_out("nft list ruleset 2>/dev/null")
    return out:find("flags offload", 1, true) ~= nil
end

-- True only when the shaping qdisc is the root qdisc on the device
-- (the default mq/fq_codel stack on WAN after SQM stops does not count).
local function sqm_qdisc_live(iface)
    if not iface or iface == "" then return false end
    local out = cmd_out("tc qdisc show dev " .. shq(iface) .. " 2>/dev/null")
    return out:match("qdisc cake %x+: root") ~= nil
        or out:match("qdisc fq_codel %x+: root") ~= nil
end

local function sqm_status()
    local sec = sqm_section()
    local mode, script = best_sqm_mode()
    local iface_name = sec and uci_get("sqm." .. sec .. ".interface") or wan_device()
    local qlive = sqm_qdisc_live(iface_name)
    local has_state = read_file("/var/run/sqm/" .. iface_name .. ".state") ~= nil
    local ft_offload = flowtable_offload_active()
    local out = {
        installed = sec ~= nil,
        section = sec,
        interface = iface_name,
        wan_device = wan_device(),
        active = has_state and qlive,
        qdisc_live = qlive,
        flowtable_offload_active = ft_offload,
        flowtable_offload = ft_offload,
        enabled = sec and uci_get("sqm." .. sec .. ".enabled") == "1" or false,
        download = sec and tonumber(uci_get("sqm." .. sec .. ".download")) or 0,
        upload = sec and tonumber(uci_get("sqm." .. sec .. ".upload")) or 0,
        qdisc = sec and uci_get("sqm." .. sec .. ".qdisc") or "",
        script = sec and uci_get("sqm." .. sec .. ".script") or "",
        recommended_qdisc = mode,
        recommended_script = script,
        linklayer = sec and uci_get("sqm." .. sec .. ".linklayer") or "",
        overhead = sec and uci_get("sqm." .. sec .. ".overhead") or "",
        cake = cake_available(),
        flow_offloading = uci_get("firewall.@defaults[0].flow_offloading"),
        flow_offloading_hw = uci_get("firewall.@defaults[0].flow_offloading_hw"),
    }
    local cached = read_file("/tmp/openhome-speedtest.json")
    if cached then
        local ok, parsed = pcall(json.parse, cached)
        if ok and type(parsed) == "table" then out.speedtest = parsed end
    end
    reply(out)
end

-- Stop SQM shaping before a measurement. A live cake/fq_codel qdisc on wan
-- caps the test at the shaped rate, so the reading would repeat the old value.
local function sqm_pause_for_test()
    local sec = sqm_section()
    if not sec then return false end
    if uci_get("sqm." .. sec .. ".enabled") ~= "1" then return false end
    cmd_out("/etc/init.d/sqm stop 2>&1")
    cmd_out("sleep 1")
    return true
end

local function sqm_resume_after_test(paused)
    if not paused then return end
    cmd_out("/etc/init.d/sqm start 2>&1")
end

local ST = {}
ST.ST_LOCKDIR = "/tmp/openhome-speedtest.lockdir"
ST.ST_LOCK_PID = ST.ST_LOCKDIR .. "/pid"
ST.ST_STATE = "/tmp/openhome-speedtest-state.json"
ST.ST_LAST = "/tmp/openhome-speedtest.json"
ST.ST_CANCEL = "/tmp/openhome-speedtest.cancel"
ST.ST_HIST = "/tmp/openhome-speedtest-history.json"
ST.ST_PIDFILE = "/tmp/openhome-speedtest.pids"
ST.ST_SQM_SAVE = "/tmp/openhome-speedtest-sqm.state"

function ST.st_is_finite_pos(n)
    return type(n) == "number" and n == n and n > 0 and n < 1e9
end

function ST.st_is_finite_nonneg(n)
    return type(n) == "number" and n == n and n >= 0 and n < 1e9
end

function ST.st_write_json_atomic(path, tbl)
    local tmp = path .. ".tmp." .. tostring(now()) .. "." .. tostring(math.random(1000, 9999))
    if write_file(tmp, json.stringify(tbl or {})) then
        cmd_out("mv -f " .. shq(tmp) .. " " .. shq(path))
        return true
    end
    cmd_out("rm -f " .. shq(tmp))
    return false
end

function ST.st_read_json(path)
    local raw = read_file(path)
    if not raw or raw == "" then return nil end
    local ok, parsed = pcall(json.parse, raw)
    if ok and type(parsed) == "table" then return parsed end
    return nil
end

function ST.st_pid_alive(pid)
    pid = tostring(pid or ""):match("^(%d+)$")
    if not pid then return false end
    return cmd_rc("kill -0 " .. pid .. " 2>/dev/null") == 0
end

function ST.st_release_lock()
    cmd_out("rm -rf " .. shq(ST.ST_LOCKDIR))
end

function ST.st_save_and_pause_sqm()
    local sec = sqm_section()
    if not sec then return false end
    if uci_get("sqm." .. sec .. ".enabled") ~= "1" then return false end
    local iface_name = uci_get("sqm." .. sec .. ".interface") or wan_device() or ""
    local was_live = (iface_name ~= "" and (sqm_qdisc_live(iface_name) or read_file("/var/run/sqm/" .. iface_name .. ".state") ~= nil))
    if not was_live then return false end
    write_file(ST.ST_SQM_SAVE, "1\n")
    cmd_out("/etc/init.d/sqm stop >/dev/null 2>&1 || true")
    cmd_out("sleep 1")
    return true
end

function ST.st_restore_sqm_from_saved()
    local flag = trim(read_file(ST.ST_SQM_SAVE) or "")
    if flag == "1" then
        cmd_out("/etc/init.d/sqm start >/dev/null 2>&1 || true")
        cmd_out("rm -f " .. shq(ST.ST_SQM_SAVE))
        return true
    end
    cmd_out("rm -f " .. shq(ST.ST_SQM_SAVE))
    return false
end

function ST.st_lock_active()
    if cmd_rc("[ -d " .. shq(ST.ST_LOCKDIR) .. " ]") ~= 0 then
        return false, nil
    end
    local pid = trim(read_file(ST.ST_LOCK_PID) or ""):match("^(%d+)$")
    if pid and ST.st_pid_alive(pid) then
        return true, pid
    end
    -- Reclaim stale lock directory from a crashed worker, restoring SQM if needed
    local st = ST.st_read_json(ST.ST_STATE)
    local restored = ST.st_restore_sqm_from_saved()
    ST.st_release_lock()
    cmd_out("rm -f " .. shq(ST.ST_PIDFILE) .. " " .. shq(ST.ST_CANCEL))
    if st and st.running then
        st.running = false
        st.ok = false
        st.phase = "error"
        st.progress_pct = 100
        st.error = st.error or "Previous speed test stopped unexpectedly."
        st.message = st.error
        st.sqm_restored = restored
        st.finished_at = now()
        ST.st_write_json_atomic(ST.ST_STATE, st)
    end
    return false, nil
end

function ST.st_acquire_lock(pid_str)
    for _ = 1, 2 do
        if cmd_rc("mkdir " .. shq(ST.ST_LOCKDIR) .. " 2>/dev/null") == 0 then
            write_file(ST.ST_LOCK_PID, tostring(pid_str or "") .. "\n")
            return true
        end
        if ST.st_lock_active() then
            return false
        end
    end
    return false
end

function ST.st_read_net_bytes(dev)
    if not dev or dev == "" or not netdev_exists(dev) then return nil, nil end
    local rx = tonumber(trim(read_file("/sys/class/net/" .. dev .. "/statistics/rx_bytes") or ""))
    local tx = tonumber(trim(read_file("/sys/class/net/" .. dev .. "/statistics/tx_bytes") or ""))
    return rx, tx
end

function ST.st_load_history()
    local parsed = ST.st_read_json(ST.ST_HIST)
    return (type(parsed) == "table") and parsed or {}
end

function ST.st_append_history(entry)
    local hist = ST.st_load_history()
    table.insert(hist, 1, entry)
    while #hist > 20 do table.remove(hist) end
    ST.st_write_json_atomic(ST.ST_HIST, hist)
end

function ST.st_resolve_test_dev(req_iface)
    req_iface = trim(tostring(req_iface or ""))
    if req_iface ~= "" and req_iface ~= "auto" then
        if valid_token(req_iface) then
            local resolved = resolve_netdev(req_iface)
            if resolved ~= "" and netdev_exists(resolved) then return resolved end
            if netdev_exists(req_iface) then return req_iface end
        end
    end
    return wan_device() or ""
end

function ST.st_measure_ping(dev)
    local target = "1.1.1.1"
    local iface_arg = (dev and dev ~= "" and valid_token(dev) and netdev_exists(dev)) and ("-I " .. shq(dev) .. " ") or ""
    local out = cmd_out("ping -c 6 -W 2 " .. iface_arg .. target .. " 2>&1")
    local rtts = {}
    for ms in out:gmatch("time=([%d%.]+)%s*ms") do
        local v = tonumber(ms)
        if v and ST.st_is_finite_nonneg(v) then rtts[#rtts + 1] = v end
    end
    if #rtts == 0 then
        target = "8.8.8.8"
        out = cmd_out("ping -c 6 -W 2 " .. iface_arg .. target .. " 2>&1")
        for ms in out:gmatch("time=([%d%.]+)%s*ms") do
            local v = tonumber(ms)
            if v and ST.st_is_finite_nonneg(v) then rtts[#rtts + 1] = v end
        end
    end
    local loss_pct = tonumber(out:match("(%d+)%%%s+packet loss")) or (#rtts > 0 and 0 or 100)
    if #rtts == 0 then
        return { target = target, ping_ms = 0, min_ms = 0, max_ms = 0, jitter_ms = 0, loss_pct = loss_pct, samples = 0 }
    end
    local sum, mn, mx = 0, rtts[1], rtts[1]
    for _, v in ipairs(rtts) do
        sum = sum + v
        if v < mn then mn = v end
        if v > mx then mx = v end
    end
    local jsum, jn = 0, 0
    for i = 2, #rtts do
        jsum = jsum + math.abs(rtts[i] - rtts[i - 1])
        jn = jn + 1
    end
    local avg = sum / #rtts
    local jit = jn > 0 and (jsum / jn) or 0
    return {
        target = target,
        ping_ms = math.floor(avg * 10 + 0.5) / 10,
        min_ms = math.floor(mn * 10 + 0.5) / 10,
        max_ms = math.floor(mx * 10 + 0.5) / 10,
        jitter_ms = math.floor(jit * 10 + 0.5) / 10,
        loss_pct = loss_pct,
        samples = #rtts,
    }
end

-- Run N transfers at the same time and add their rates. One stream is limited
-- by TCP window and distance, so a fast fibre line reads low with one stream.
function ST.parallel_transfer(kind, url, streams, bytes, max_time, dev)
    local base = "/tmp/openhome-speedtest-" .. kind
    cmd_out("rm -f " .. base .. ".* " .. ST.ST_PIDFILE)
    local if_arg = (dev and dev ~= "" and valid_token(dev) and netdev_exists(dev)) and ("--interface " .. shq(dev) .. " ") or ""
    local jobs = { "pids=''" }
    for i = 1, streams do
        local out = base .. "." .. i
        if kind == "down" then
            jobs[#jobs + 1] = string.format(
                "(curl %s-s -o /dev/null --max-time %d -w '%%{speed_download}' '%s' > %s 2>/dev/null) & pids=\"$pids $!\"",
                if_arg, max_time, url, out)
        else
            jobs[#jobs + 1] = string.format(
                "(head -c %d /dev/zero | curl %s-s -o /dev/null --max-time %d -w '%%{speed_upload}' --data-binary @- '%s' > %s 2>/dev/null) & pids=\"$pids $!\"",
                bytes, if_arg, max_time, url, out)
        end
    end
    jobs[#jobs + 1] = "echo \"$pids\" > " .. ST.ST_PIDFILE
    jobs[#jobs + 1] = "wait"
    local t0 = tonumber(trim(read_file("/proc/uptime") or ""):match("^([%d%.]+)")) or os.time()
    cmd_out("sh -c " .. shq(table.concat(jobs, "; ")))
    local t1 = tonumber(trim(read_file("/proc/uptime") or ""):match("^([%d%.]+)")) or t0
    local total = 0
    for i = 1, streams do
        local v = tonumber(trim(read_file(base .. "." .. i) or "")) or 0
        if ST.st_is_finite_pos(v) then total = total + v end
    end
    cmd_out("rm -f " .. base .. ".* " .. ST.ST_PIDFILE)
    return total, math.max(0.5, t1 - t0)
end

function ST.st_is_cancelled()
    return trim(read_file(ST.ST_CANCEL) or "") == "1"
end

function ST.st_update_state(st, patch)
    for k, v in pairs(patch or {}) do st[k] = v end
    st.updated_at = now()
    ST.st_write_json_atomic(ST.ST_STATE, st)
end

function ST.st_execute_job(req_iface, req_streams, job_id)
    local test_dev = ST.st_resolve_test_dev(req_iface)
    -- Cap parallel curl streams by router RAM tier to avoid OOM on Core-Node (128MB) / Micro-Node (64MB).
    local mem_kb = tonumber((read_file("/proc/meminfo") or ""):match("MemTotal:%s+(%d+)")) or 0
    local max_streams = (mem_kb > 0 and mem_kb < 98304) and 1 or ((mem_kb > 0 and mem_kb < 262144) and 2 or 4)
    local streams = tonumber(req_streams) or max_streams
    if streams < 1 then streams = 1 elseif streams > max_streams then streams = max_streams end
    streams = math.floor(streams)
    job_id = tostring(job_id or ("st-" .. tostring(now())))

    local st = {
        ok = true,
        running = true,
        job_id = job_id,
        phase = "starting",
        progress_pct = 5,
        message = "Preparing speed test…",
        iface = test_dev ~= "" and test_dev or "auto",
        requested_iface = trim(tostring(req_iface or "auto")),
        streams = streams,
        started_at = now(),
        updated_at = now(),
        sqm_paused = false,
        sqm_restored = false,
        offload_sw = uci_get("firewall.@defaults[0].flow_offloading") == "1",
        offload_hw = uci_get("firewall.@defaults[0].flow_offloading_hw") == "1",
    }
    ST.st_write_json_atomic(ST.ST_STATE, st)

    local final_res = nil
    local paused = false

    local ok_exec, exec_err = xpcall(function()
        if trim(cmd_out("command -v curl")) == "" then
            final_res = { ok = false, running = false, phase = "error", progress_pct = 100, error = "curl is not installed on this router", message = "curl is not installed on this router", job_id = job_id, iface = st.iface, streams = streams, finished_at = now() }
            return
        end

        ST.st_update_state(st, { phase = "pausing_sqm", progress_pct = 10, message = "Temporarily pausing SQM shaping for accurate measurement…" })
        paused = ST.st_save_and_pause_sqm()
        ST.st_update_state(st, { sqm_paused = paused, phase = "ping", progress_pct = 20, message = "Measuring ping, jitter, and packet loss…" })

        local ping = ST.st_measure_ping(test_dev)
        if ST.st_is_cancelled() then
            final_res = { ok = false, running = false, cancelled = true, phase = "cancelled", progress_pct = 100, error = "Speed test cancelled.", message = "Speed test cancelled.", job_id = job_id, iface = st.iface, streams = streams, ping_ms = ping.ping_ms, jitter_ms = ping.jitter_ms, loss_pct = ping.loss_pct, finished_at = now() }
            return
        end

        ST.st_update_state(st, {
            ping_target = ping.target,
            ping_ms = ping.ping_ms,
            min_ms = ping.min_ms,
            max_ms = ping.max_ms,
            jitter_ms = ping.jitter_ms,
            loss_pct = ping.loss_pct,
            phase = "download",
            progress_pct = 40,
            message = string.format("Measuring download (%d stream%s on %s)…", streams, streams == 1 and "" or "s", st.iface),
        })

        local server = "Cloudflare"
        local rx0 = select(1, ST.st_read_net_bytes(test_dev))
        local dl_bps, dl_secs = ST.parallel_transfer("down", "https://speed.cloudflare.com/__down?bytes=25000000", streams, 0, 12, test_dev)
        local rx1 = select(1, ST.st_read_net_bytes(test_dev))
        if (not ST.st_is_finite_pos(dl_bps)) and (not ST.st_is_cancelled()) then
            server = "OVH"
            ST.st_update_state(st, { server = server, message = "Primary server unreachable; retrying via OVH…" })
            rx0 = select(1, ST.st_read_net_bytes(test_dev))
            dl_bps, dl_secs = ST.parallel_transfer("down", "https://proof.ovh.net/files/10Mb.dat", streams, 0, 12, test_dev)
            rx1 = select(1, ST.st_read_net_bytes(test_dev))
        end

        if ST.st_is_cancelled() then
            final_res = { ok = false, running = false, cancelled = true, phase = "cancelled", progress_pct = 100, error = "Speed test cancelled.", message = "Speed test cancelled.", job_id = job_id, iface = st.iface, streams = streams, ping_ms = ping.ping_ms, jitter_ms = ping.jitter_ms, loss_pct = ping.loss_pct, finished_at = now() }
            return
        end

        local dl_valid = ST.st_is_finite_pos(dl_bps)
        local down = dl_valid and (dl_bps * 8 / 1e6) or 0
        local byte_dl = (rx0 and rx1 and rx1 > rx0 and dl_secs > 0) and math.floor(((rx1 - rx0) * 8 / dl_secs / 1e6) * 10 + 0.5) / 10 or 0

        local ul_bps, ul_secs = 0, 0
        local tx0, tx1 = nil, nil
        if dl_valid and (not ST.st_is_cancelled()) then
            ST.st_update_state(st, {
                server = server,
                down_mbps = string.format("%.1f", down),
                byte_check_down_mbps = byte_dl,
                phase = "upload",
                progress_pct = 72,
                message = string.format("Download %.1f Mbps — measuring upload…", down),
            })
            tx0 = select(2, ST.st_read_net_bytes(test_dev))
            ul_bps, ul_secs = ST.parallel_transfer("up", "https://speed.cloudflare.com/__up", streams, 15000000, 12, test_dev)
            tx1 = select(2, ST.st_read_net_bytes(test_dev))
        end

        if ST.st_is_cancelled() then
            final_res = { ok = false, running = false, cancelled = true, phase = "cancelled", progress_pct = 100, error = "Speed test cancelled.", message = "Speed test cancelled.", job_id = job_id, iface = st.iface, streams = streams, ping_ms = ping.ping_ms, jitter_ms = ping.jitter_ms, loss_pct = ping.loss_pct, down_mbps = dl_valid and string.format("%.1f", down) or nil, finished_at = now() }
            return
        end

        if not dl_valid then
            final_res = {
                ok = false,
                running = false,
                phase = "error",
                progress_pct = 100,
                error = "Download test failed (servers unreachable or 0 Mbps). Check WAN and DNS.",
                message = "Download test failed (servers unreachable or 0 Mbps). Check WAN and DNS.",
                job_id = job_id,
                iface = st.iface,
                streams = streams,
                ping_target = ping.target,
                ping_ms = ping.ping_ms,
                jitter_ms = ping.jitter_ms,
                loss_pct = ping.loss_pct,
                finished_at = now(),
            }
            return
        end

        local ul_valid = ST.st_is_finite_pos(ul_bps)
        local up = ul_valid and (ul_bps * 8 / 1e6) or 0
        local rec_down = ST.st_is_finite_pos(down) and math.max(1, math.floor(down * 0.89 + 0.5)) or nil
        local rec_up = (ul_valid and ST.st_is_finite_pos(up)) and math.max(1, math.floor(up * 0.89 + 0.5)) or nil
        local byte_ul = (tx0 and tx1 and tx1 > tx0 and ul_secs > 0) and math.floor(((tx1 - tx0) * 8 / ul_secs / 1e6) * 10 + 0.5) / 10 or 0

        local sec = sqm_section()
        local saved_down = sec and math.floor((tonumber(uci_get("sqm." .. sec .. ".download")) or 0) / 1000) or 0
        local saved_up = sec and math.floor((tonumber(uci_get("sqm." .. sec .. ".upload")) or 0) / 1000) or 0
        -- More than 22% lower than the saved cap means the link is busy or the test
        -- routing was slow. Do not let a bad reading cut the home line by accident.
        local lower_down = saved_down > 0 and down < saved_down * 0.78
        local lower_up = saved_up > 0 and ul_valid and up < saved_up * 0.78

        local warning = ""
        if lower_down or lower_up then
            warning = string.format(
                "Measured %s Mbps down and %s Mbps up. This is more than 22%% below the saved limit (%d / %d Mbps). Active traffic or test routing can lower the reading. Compare the numbers before you apply them.",
                string.format("%.1f", down),
                ul_valid and string.format("%.1f", up) or "—",
                saved_down, saved_up)
        end

        local status = ul_valid and "ok" or "partial"
        final_res = {
            ok = true,
            running = false,
            job_id = job_id,
            phase = status == "ok" and "done" or "partial",
            progress_pct = 100,
            status = status,
            message = status == "ok"
                and string.format("Done: %.1f Mbps down / %.1f Mbps up · %s ms ping", down, up, tostring(ping.ping_ms))
                or string.format("Partial: %.1f Mbps down (upload returned 0 Mbps)", down),
            iface = st.iface,
            requested_iface = st.requested_iface,
            server = server,
            ping_target = ping.target,
            ping_ms = ping.ping_ms,
            min_ms = ping.min_ms,
            max_ms = ping.max_ms,
            jitter_ms = ping.jitter_ms,
            loss_pct = ping.loss_pct,
            down_mbps = string.format("%.1f", down),
            up_mbps = ul_valid and string.format("%.1f", up) or "0.0",
            byte_check_down_mbps = byte_dl,
            byte_check_up_mbps = byte_ul,
            recommended_down = rec_down,
            recommended_up = rec_up,
            saved_down = saved_down,
            saved_up = saved_up,
            lower_down = lower_down,
            lower_up = lower_up,
            warning = warning,
            sqm_paused = paused,
            offload_sw = st.offload_sw,
            offload_hw = st.offload_hw,
            streams = streams,
            at = now(),
            finished_at = now(),
        }
    end, debug.traceback)

    -- Always restore SQM shaping (only if we paused it) and release lock/temp files
    local restored = false
    if paused then
        ST.st_update_state(st, { phase = "restoring", progress_pct = 92, message = "Restoring SQM shaping…" })
    end
    restored = ST.st_restore_sqm_from_saved()
    cmd_out("rm -f " .. shq(ST.ST_PIDFILE) .. " " .. shq(ST.ST_CANCEL) .. " /tmp/openhome-speedtest-down.* /tmp/openhome-speedtest-up.*")
    ST.st_release_lock()

    if not ok_exec then
        final_res = {
            ok = false,
            running = false,
            phase = "error",
            progress_pct = 100,
            error = "Speed test worker error: " .. tostring(exec_err):sub(1, 200),
            message = "Speed test failed unexpectedly; SQM state restored.",
            job_id = job_id,
            iface = st.iface,
            streams = streams,
            sqm_paused = paused,
            sqm_restored = restored,
            finished_at = now(),
        }
    elseif not final_res then
        final_res = { ok = false, running = false, phase = "error", progress_pct = 100, error = "Speed test produced no result.", message = "Speed test produced no result.", sqm_paused = paused, sqm_restored = restored, finished_at = now() }
    else
        final_res.sqm_paused = paused
        final_res.sqm_restored = restored
    end

    ST.st_write_json_atomic(ST.ST_STATE, final_res)
    if final_res.ok and (final_res.status == "ok" or final_res.status == "partial") then
        ST.st_write_json_atomic(ST.ST_LAST, final_res)
        ST.st_append_history({
            at = final_res.at,
            iface = final_res.iface,
            server = final_res.server,
            status = final_res.status,
            down_mbps = final_res.down_mbps,
            up_mbps = final_res.up_mbps,
            ping_ms = final_res.ping_ms,
            jitter_ms = final_res.jitter_ms,
            loss_pct = final_res.loss_pct,
            streams = final_res.streams,
        })
    end
    return final_res
end

function ST.speedtest_start()
    local locked = ST.st_lock_active()
    if locked then
        reply({ ok = true, attached = true, running = true, job = ST.st_read_json(ST.ST_STATE) or { running = true, phase = "running" } })
        return
    end
    if trim(cmd_out("command -v curl")) == "" then
        reply({ ok = false, error = "curl is not installed on this router" })
        return
    end
    local req_iface = trim(tostring(params.iface or "auto"))
    if req_iface ~= "" and req_iface ~= "auto" and not valid_token(req_iface) then
        req_iface = "auto"
    end
    local streams = tonumber(params.streams) or 4
    if streams < 1 then streams = 1 elseif streams > 4 then streams = 4 end
    streams = math.floor(streams)
    local job_id = "st-" .. tostring(now()) .. "-" .. tostring(math.random(1000, 9999))
    local resolved = ST.st_resolve_test_dev(req_iface)

    -- Acquire placeholder lock immediately so rapid concurrent clicks attach instead of racing
    local my_placeholder = trim(cmd_out("echo $PPID"))
    if not ST.st_acquire_lock(my_placeholder) then
        reply({ ok = true, attached = true, running = true, job = ST.st_read_json(ST.ST_STATE) or { running = true, phase = "running" } })
        return
    end
    local init_state = {
        ok = true,
        running = true,
        job_id = job_id,
        phase = "starting",
        progress_pct = 5,
        message = "Launching background speed test…",
        iface = resolved ~= "" and resolved or "auto",
        requested_iface = req_iface,
        streams = streams,
        started_at = now(),
        updated_at = now(),
    }
    ST.st_write_json_atomic(ST.ST_STATE, init_state)
    local spawn = string.format(
        "/usr/bin/lua /usr/libexec/openhome-backend.lua _speedtest_worker %s %s %s </dev/null >/dev/null 2>&1 & echo $!",
        shq(req_iface ~= "" and req_iface or "auto"),
        shq(tostring(streams)),
        shq(job_id)
    )
    local wpid = trim(cmd_out(spawn)):match("(%d+)")
    if wpid then
        write_file(ST.ST_LOCK_PID, wpid .. "\n")
    else
        ST.st_release_lock()
        init_state.ok = false
        init_state.running = false
        init_state.phase = "error"
        init_state.error = "Failed to spawn speed test worker."
        init_state.message = init_state.error
        ST.st_write_json_atomic(ST.ST_STATE, init_state)
        reply(init_state)
        return
    end
    reply({ ok = true, attached = false, running = true, job = init_state })
end

function ST.speedtest_status()
    local locked = ST.st_lock_active()
    local st = ST.st_read_json(ST.ST_STATE)
    local last = ST.st_read_json(ST.ST_LAST)
    local hist = ST.st_load_history()
    reply({
        ok = true,
        running = locked,
        job = st,
        last = last,
        history_count = #hist,
    })
end

function ST.speedtest_cancel()
    write_file(ST.ST_CANCEL, "1\n")
    local pids = trim(read_file(ST.ST_PIDFILE) or "")
    if pids ~= "" then
        cmd_out("kill " .. pids .. " 2>/dev/null || true")
    end
    cmd_out("pkill -f 'speed.cloudflare.com/__' 2>/dev/null || pkill -f 'proof.ovh.net/files' 2>/dev/null || true")
    local locked, lpid = ST.st_lock_active()
    if locked and lpid then
        cmd_out("kill " .. lpid .. " 2>/dev/null || true")
    end
    cmd_out("rm -f " .. shq(ST.ST_PIDFILE) .. " /tmp/openhome-speedtest-down.* /tmp/openhome-speedtest-up.*")
    local restored = ST.st_restore_sqm_from_saved()
    ST.st_release_lock()
    cmd_out("rm -f " .. shq(ST.ST_CANCEL))
    local st = ST.st_read_json(ST.ST_STATE) or {}
    st.ok = false
    st.running = false
    st.cancelled = true
    st.phase = "cancelled"
    st.progress_pct = 100
    st.error = "Speed test cancelled."
    st.message = restored and "Speed test cancelled. SQM shaping restored." or "Speed test cancelled."
    st.sqm_restored = restored
    st.finished_at = now()
    ST.st_write_json_atomic(ST.ST_STATE, st)
    reply({ ok = true, cancelled = true, sqm_restored = restored, job = st })
end

function ST.speedtest_history()
    local locked, pid = ST.st_lock_active()
    reply({
        ok = true,
        running = locked,
        pid = pid or "",
        job = ST.st_read_json(ST.ST_STATE),
        last = ST.st_read_json(ST.ST_LAST),
        history = ST.st_load_history(),
    })
end

function ST.speedtest_clear_history()
    cmd_out("rm -f " .. shq(ST.ST_HIST))
    reply({ ok = true, history = {} })
end

function ST.speedtest()
    if ST.st_lock_active() then
        reply({ ok = true, attached = true, busy = true, running = true, job = ST.st_read_json(ST.ST_STATE) })
        return
    end
    local mypid = trim(cmd_out("echo $PPID"))
    if not ST.st_acquire_lock(mypid) then
        reply({ ok = true, attached = true, busy = true, running = true, job = ST.st_read_json(ST.ST_STATE) })
        return
    end
    cmd_out("rm -f " .. shq(ST.ST_CANCEL))
    local res = ST.st_execute_job(params.iface or "auto", params.streams or 4, "st-sync-" .. tostring(now()))
    reply(res)
end

function ST.speedtest_worker()
    local req_iface = arg[2] or "auto"
    local req_streams = tonumber(arg[3]) or 4
    local job_id = arg[4] or ("st-" .. tostring(now()))
    local mypid = trim(cmd_out("echo $PPID"))
    -- Worker claims or updates lock PID to itself
    local existing_pid = trim(read_file(ST.ST_LOCK_PID) or "")
    if existing_pid == "" or not ST.st_pid_alive(existing_pid) then
        ST.st_acquire_lock(mypid)
    else
        write_file(ST.ST_LOCK_PID, mypid .. "\n")
    end
    cmd_out("rm -f " .. shq(ST.ST_CANCEL))
    ST.st_execute_job(req_iface, req_streams, job_id)
end

-- Shaping is active when SQM is enabled or any per-device rule constrains
-- traffic (a rate cap, or a non-default priority). While shaping is active,
-- both software and hardware flow offloading must be off or the flowtable
-- (PPE hardware on this platform) bypasses the tc queues entirely.
local function shaping_needed()
    local sec = sqm_section()
    if sec and uci_get("sqm." .. sec .. ".enabled") == "1" then return true end
    for _, d in ipairs(parse_qos_config()) do
        if (tonumber(d.down) or 0) > 0 or (tonumber(d.up) or 0) > 0
            or tostring(d.prio or "medium"):lower() ~= "medium" then
            return true
        end
    end
    return false
end

local function qos_apply_internal()
    local rc, out = cmd_rc("/usr/sbin/openhome-qos-apply 2>&1")
    return rc, trim(out)
end

local OFFLOAD_PREV = "/etc/openhome/offload.prev"

local function load_offload_prev()
    local sw, hw = nil, nil
    local content = read_file(OFFLOAD_PREV)
    if content then
        sw = content:match("flow_offloading=(%d)")
        hw = content:match("flow_offloading_hw=(%d)")
    end
    return sw, hw
end

local function save_offload_prev_once()
    if read_file(OFFLOAD_PREV) ~= nil then return end
    ensure_state_dir()
    local sw = uci_get("firewall.@defaults[0].flow_offloading")
    local hw = uci_get("firewall.@defaults[0].flow_offloading_hw")
    write_file(OFFLOAD_PREV,
        "flow_offloading=" .. sw .. "\nflow_offloading_hw=" .. hw .. "\n")
end

local function apply_offloading(needed)
    local sec = "@defaults[0]"
    save_offload_prev_once()
    if needed then
        uci_set("firewall." .. sec .. ".flow_offloading", "0")
        uci_set("firewall." .. sec .. ".flow_offloading_hw", "0")
        uci_commit("firewall")
        local rc = cmd_rc("/etc/init.d/firewall reload 2>&1")
        if rc ~= 0 then
            return false, "Failed to reload firewall to disable flow offloading."
        end
        if flowtable_offload_active() then
            return false, "Hardware flow offloading is still active in the nft flowtable while shaping is enabled."
        end
        return true, "Flow offloading off (hardware and software) while shaping is active."
    end
    local sw, hw = load_offload_prev()
    if sw == nil then
        uci_delete("firewall." .. sec .. ".flow_offloading")
    else
        uci_set("firewall." .. sec .. ".flow_offloading", sw)
    end
    if hw == nil then
        uci_delete("firewall." .. sec .. ".flow_offloading_hw")
    else
        uci_set("firewall." .. sec .. ".flow_offloading_hw", hw)
    end
    uci_commit("firewall")
    local rc = cmd_rc("/etc/init.d/firewall reload 2>&1")
    if rc ~= 0 then
        return false, "Failed to reload firewall to restore flow offloading."
    end
    return true, string.format("Flow offloading restored (flow_offloading=%s, flow_offloading_hw=%s).",
        sw or "unset", hw or "unset")
end

local function sqm_apply()
    local sec = sqm_section()
    if not sec then
        reply({ ok = false, error = "SQM is not installed. Install sqm-scripts first." })
        return
    end
    local enabled = params.enabled == true or params.enabled == "1" or params.enabled == 1
    local down_in = params.down_mbps
    if down_in == nil then down_in = params.download_mbps end
    local up_in = params.up_mbps
    if up_in == nil then up_in = params.upload_mbps end
    local down = math.floor(tonumber(down_in) or 0)
    local up = math.floor(tonumber(up_in) or 0)
    if down < 0 or up < 0 then
        reply({ ok = false, error = "Speed limits must be zero or more" })
        return
    end
    if enabled and (down <= 0 or up <= 0) then
        reply({ ok = false, error = "Download and upload speeds must be greater than 0 Mbps when SQM is enabled" })
        return
    end
    local iface, iface_err = resolve_netdev(trim(params.iface or ""))
    if not iface then
        reply({ ok = false, error = iface_err or "Invalid WAN interface" })
        return
    end
    local mode, script = best_sqm_mode()
    local qdisc = trim(params.qdisc or "")
    local want_script = trim(params.script or "")
    if qdisc == "" then qdisc = mode end
    if want_script == "" then want_script = script end
    if qdisc == "cake" and want_script == "simple.qos" then want_script = "layer_cake.qos" end

    uci_set("sqm." .. sec .. ".enabled", enabled and "1" or "0")
    uci_set("sqm." .. sec .. ".interface", iface)
    uci_set("sqm." .. sec .. ".download", tostring(down * 1000))
    uci_set("sqm." .. sec .. ".upload", tostring(up * 1000))
    uci_set("sqm." .. sec .. ".qdisc", qdisc)
    uci_set("sqm." .. sec .. ".script", want_script)
    uci_set("sqm." .. sec .. ".linklayer", "ethernet")
    uci_set("sqm." .. sec .. ".overhead", "44")
    uci_set("sqm." .. sec .. ".qdisc_advanced", "1")
    if uci_get("sqm." .. sec .. ".ingress_ecn") == "" then
        uci_set("sqm." .. sec .. ".ingress_ecn", "ECN")
    end
    if uci_get("sqm." .. sec .. ".egress_ecn") == "" then
        uci_set("sqm." .. sec .. ".egress_ecn", "ECN")
    end
    uci_commit("sqm")
    local ok, note = apply_offloading(shaping_needed())
    if not ok then
        reply({ ok = false, error = note, offload = note })
        return
    end
    if enabled then
        cmd_out("/etc/init.d/sqm enable 2>&1")
        local rc, out = cmd_rc("/etc/init.d/sqm restart 2>&1")
        if rc ~= 0 then
            reply({ ok = false, error = "Failed to restart SQM: " .. trim(out), offload = note })
            return
        end
        local has_state = read_file("/var/run/sqm/" .. iface .. ".state") ~= nil
        local qlive = sqm_qdisc_live(iface)
        if not has_state or not qlive then
            reply({
                ok = false,
                error = "SQM did not become active on " .. iface
                    .. " (state file " .. (has_state and "present" or "missing")
                    .. ", tc qdisc " .. (qlive and "live" or "not live") .. ")",
                offload = note,
            })
            return
        end
    else
        cmd_out("/etc/init.d/sqm stop 2>&1")
    end
    local qrc = qos_apply_internal()
    if qrc ~= 0 then
        note = note .. " Per-device QoS apply failed (rc=" .. qrc .. ")."
    end
    reply({
        ok = true,
        qdisc = qdisc,
        script = want_script,
        linklayer = "ethernet",
        overhead = 44,
        offload = note,
        qos_apply_rc = qrc,
    })
end

local function offload_status()
    reply({
        software = uci_get("firewall.@defaults[0].flow_offloading"),
        hardware = uci_get("firewall.@defaults[0].flow_offloading_hw"),
        sqm_enabled = uci_get("sqm." .. (sqm_section() or "") .. ".enabled") == "1",
    })
end

-- ------------------------------------------------------------ DNS presets

local PRESETS = {
    isp = { label = "ISP Default", doh = nil },
    nextdns = { label = "NextDNS", doh = nil },
    ["adguard-home"] = { label = "AdGuard Home", doh = nil },
    cloudflare = {
        label = "Cloudflare Fast",
        doh = "https://cloudflare-dns.com/dns-query",
        booleans = { "https://dns.google/dns-query" },
    },
    quad9 = {
        label = "Quad9 Security",
        doh = "https://dns.quad9.net/dns-query",
    },
    adguard = {
        label = "AdGuard Ad-Blocking",
        doh = "https://dns.adguard-dns.com/dns-query",
        adblock = true,
    },
}

local ADGUARD_CFG = "/etc/openhome_adguard.json"
local ADGUARD_WG_IFACE = "wg_vps"

local function adguard_read_cfg()
    local raw = read_file(ADGUARD_CFG)
    if not raw or raw == "" then return nil end
    local ok, parsed = pcall(json.parse, raw)
    if ok and type(parsed) == "table" then return parsed end
    return nil
end

local function adguard_lan_ip()
    local v = trim(cmd_out("uci -q get network.lan.ipaddr 2>/dev/null"))
    return v:match("^([%d%.]+)") or "192.168.1.1"
end

-- Fresh installs substitute <YOUR_WG_IP> in the AdGuard LAN helper, so reuse
-- that value as the default VPS DNS host instead of hardcoding an address.
local function valid_host_token(s)
    s = trim(s or "")
    if s == "" or s:find("<", 1, true) or s:find(">", 1, true) then return "" end
    if not s:match("^[%w%.%-:]+$") then return "" end
    return s
end

local function valid_wg_key(s)
    s = trim(s or "")
    return #s == 44 and s:match("^[A-Za-z0-9+/]+=*$") ~= nil
end

local function adguard_default_vps_host()
    local lan = adguard_lan_ip()
    local raw = read_file("/usr/libexec/adguard-lan-backend.lua") or ""
    local ip = valid_host_token(raw:match('ADGUARD_IP%s*=%s*"([%d%.]+)"'))
    if ip ~= "" and not ip:match("^127%.") and ip ~= lan then return ip end
    if cmd_rc("ip link show " .. shq(ADGUARD_WG_IFACE) .. " >/dev/null 2>&1") == 0 then
        local nft = read_file("/etc/nftables.d/25-adguard-lan.nft") or ""
        local nh = valid_host_token(nft:match("dnat%s+ip%s+to%s+([%d%.]+):"))
        if nh ~= "" and not nh:match("^127%.") and nh ~= lan then return nh end
        local srvs = read_file("/tmp/dnsmasq.servers") or ""
        for line in srvs:gmatch("[^\r\n]+") do
            local sh = valid_host_token(trim(line):match("^server=([%d%.]+)$"))
            if sh ~= "" and not sh:match("^127%.") and sh ~= lan then return sh end
        end
    end
    return ""
end

local function adguard_write_cfg(cfg)
    local tmp = ADGUARD_CFG .. ".tmp"
    if not write_file(tmp, json.stringify(cfg)) then return false end
    cmd_out("chmod 644 " .. shq(tmp) .. " 2>/dev/null; mv -f " .. shq(tmp) .. " " .. shq(ADGUARD_CFG) .. " 2>/dev/null")
    return true
end

local function adguard_is_lan_ip(ip)
    ip = trim(tostring(ip or ""))
    if ip == "" or ip == "127.0.0.1" then return false end
    if ip:match("^192%.168%.") or ip:match("^172%.1[6-9]%.") or ip:match("^172%.2[0-9]%.") or ip:match("^172%.3[0-1]%.") then
        return true
    end
    if ip:match("^10%.") and not ip:match("^10%.66%.66%.") then
        return true
    end
    return false
end

local function adguard_home_config()
    local cfg = adguard_read_cfg() or {}
    local mode = trim(tostring(cfg.mode or ""))
    local raw_host = valid_host_token(cfg.dns_ip)
    local port = tonumber(cfg.port) or 0
    local admin = trim(tostring(cfg.admin_url or ""))
    -- UCI mirrors the same values so a fresh save survives a JSON reset.
    if mode ~= "local" and mode ~= "vps" then mode = trim(uci_get("openhome_dns.settings.adguard_mode") or "") end
    if raw_host == "" then raw_host = valid_host_token(uci_get("openhome_dns.settings.adguard_host")) end
    if port <= 0 then port = tonumber(uci_get("openhome_dns.settings.adguard_port") or "") or 0 end
    if admin == "" then admin = trim(uci_get("openhome_dns.settings.adguard_admin") or "") end
    if admin:find("<", 1, true) then admin = "" end
    local vps_host = (mode == "local" and adguard_is_lan_ip(raw_host)) and "" or raw_host
    local local_host = (mode == "local" and adguard_is_lan_ip(raw_host)) and raw_host or "127.0.0.1"
    if mode ~= "local" and mode ~= "vps" then
        local wg = trim(uci_get("network." .. ADGUARD_WG_IFACE .. ".proto") or "")
        if adguard_is_lan_ip(raw_host) then
            mode = "local"
            local_host = raw_host
            vps_host = ""
        elseif cfg.enabled == true or vps_host ~= "" or wg ~= "" then
            mode = "vps"
        else
            mode = "local"
        end
    end
    if vps_host == "" and mode == "vps" then vps_host = adguard_default_vps_host() end
    if port <= 0 or port > 65535 then
        port = (mode == "vps" or (mode == "local" and local_host ~= "127.0.0.1")) and 53 or 5335
    end
    if admin == "" then admin = "http://" .. (local_host ~= "127.0.0.1" and local_host or adguard_lan_ip()) .. ":3000" end
    local host = (mode == "vps") and vps_host or local_host
    return { mode = mode, host = host, local_host = local_host, vps_host = vps_host, port = port, admin_url = admin }
end

local function adguard_local_installed()
    if trim(cmd_out("command -v AdGuardHome 2>/dev/null")) ~= "" then return true end
    if cmd_rc("test -x /opt/AdGuardHome/AdGuardHome") == 0 then return true end
    if trim(uci_get("adguardhome.@adguardhome[0].enabled") or "") ~= "" then return true end
    return trim(cmd_out("pgrep -f '[/](opt/AdGuardHome/)?AdGuardHome' 2>/dev/null")) ~= ""
end

local function adguard_local_running()
    return trim(cmd_out("pgrep -f '[/](opt/AdGuardHome/)?AdGuardHome' 2>/dev/null")) ~= ""
end

local function adguard_active()
    local preset = trim(uci_get("openhome_dns.settings.preset") or "")
    -- Never report AdGuard active or lock presets when the user explicitly selected another preset.
    if preset ~= "" and preset ~= "adguard-home" then return false end
    local c = adguard_home_config()
    local servers = read_file("/tmp/dnsmasq.servers") or ""
    -- Match the exact upstream dnsmasq was given. A bare 127.0.0.1 test would
    -- also match the NextDNS DoH proxy, which must not count as AdGuard.
    local target = c.host
    if (c.mode == "local" and c.host == "127.0.0.1") or (c.port and c.port > 0 and c.port ~= 53) then
        target = c.host .. "#" .. tostring(c.port)
    end
    if target ~= "" and target ~= "#" .. tostring(c.port) then
        for line in servers:gmatch("[^\r\n]+") do
            local srv = trim(line):match("^server=([^/%s]+)$")
            if srv == target then return true end
        end
    end
    -- If dnsmasq.servers already lists another active upstream (e.g. failover), AdGuard is not active.
    if servers:match("%S") and target ~= "" then return false end
    if preset == "adguard-home" then
        if c.mode == "local" and (adguard_is_lan_ip(c.local_host) or adguard_local_installed()) then return true end
        if c.mode == "vps" and c.vps_host ~= "" then return true end
        return false
    end
    -- Legacy preset == "": only treat as active when watchdog is live with a configured mode/host.
    local wd = trim(cmd_out("pgrep -f '[/]usr/sbin/wg-watchdog.sh' 2>/dev/null"))
    if wd ~= "" and (c.mode == "vps" and c.vps_host ~= "" or c.mode == "local" and (adguard_is_lan_ip(c.local_host) or adguard_local_installed())) then
        return true
    end
    return false
end

local function adguard_home_status()
    local c = adguard_home_config()
    local is_lan_node = (c.mode == "local" and adguard_is_lan_ip(c.local_host))
    local installed = is_lan_node or adguard_local_installed()
    local preset = trim(uci_get("openhome_dns.settings.preset") or "")
    local selected = (preset == "adguard-home")
    local reachable = false
    if c.mode == "vps" and c.vps_host ~= "" then
        local probe = "(command -v timeout >/dev/null 2>&1 && timeout 2 nslookup google.com " .. shq(c.vps_host)
            .. " >/dev/null 2>&1) || nslookup google.com " .. shq(c.vps_host) .. " >/dev/null 2>&1"
        reachable = cmd_rc(probe) == 0
    elseif is_lan_node then
        local probe = "(command -v timeout >/dev/null 2>&1 && timeout 2 nslookup google.com " .. shq(c.local_host)
            .. " >/dev/null 2>&1) || nslookup google.com " .. shq(c.local_host) .. " >/dev/null 2>&1"
        reachable = cmd_rc(probe) == 0
    elseif c.mode == "local" then
        reachable = installed and adguard_local_running()
    end
    local vps_configured = c.vps_host ~= ""
    local nft_active = cmd_rc("nft list chain inet fw4 adguard_lan_dstnat >/dev/null 2>&1") == 0
    local wg_up = false
    local hs_out = cmd_out("wg show " .. shq(ADGUARD_WG_IFACE) .. " latest-handshakes 2>/dev/null")
    local ts = tonumber(hs_out:match("%s+(%d+)"))
    if ts and ts > 0 and (os.time() - ts) < 180 then wg_up = true end
    return {
        mode = c.mode,
        selected = selected,
        host = c.host,
        local_host = c.local_host,
        local_lan = is_lan_node,
        vps_host = c.vps_host,
        port = c.port,
        admin_url = c.admin_url,
        local_installed = installed,
        local_running = is_lan_node and reachable or (installed and adguard_local_running()),
        reachable = reachable,
        active = adguard_active(),
        configured = (c.mode == "vps" and vps_configured) or (c.mode == "local" and installed),
        vps_configured = vps_configured,
        nft_rules_active = nft_active,
        wg_up = wg_up,
        wg_iface = ADGUARD_WG_IFACE,
    }
end

local function adguard_home_save()
    local mode = trim(tostring(params.mode or ""))
    if mode ~= "local" and mode ~= "vps" then
        reply({ ok = false, error = "Choose Local on router or VPS / WireGuard." })
        return
    end
    local prev = adguard_home_config()
    local host_raw = trim(tostring(params.host or ""))
    local local_raw = trim(tostring(params.local_host or ""))
    local vps_host = valid_host_token(host_raw)
    local local_host = valid_host_token(local_raw)
    if host_raw ~= "" and vps_host == "" then
        reply({ ok = false, error = "Enter a valid AdGuard Home DNS IP or hostname." })
        return
    end
    if local_raw ~= "" and local_host == "" then
        reply({ ok = false, error = "Enter a valid Local AdGuard LAN IP (e.g. 192.168.1.2 or 127.0.0.1)." })
        return
    end
    if mode == "local" then
        if local_host == "" then local_host = adguard_is_lan_ip(prev.local_host) and prev.local_host or "127.0.0.1" end
    elseif vps_host == "" then
        reply({ ok = false, error = "Enter the AdGuard Home DNS IP or hostname." })
        return
    end
    local port = tonumber(params.port) or 0
    local admin = trim(tostring(params.admin_url or ""))
    if port < 1 or port > 65535 then
        port = (mode == "vps" or (mode == "local" and local_host ~= "127.0.0.1")) and 53 or 5335
    end
    if admin ~= "" and not admin:match("^https?://[%w%.%-:/%?#&=%_]+$") then
        reply({ ok = false, error = "The admin address must start with http:// or https://." })
        return
    end
    local save_host = (mode == "local") and local_host or vps_host
    -- The JSON file is the source of truth (the DNS watchdog reads it too).
    -- UCI mirrors the same fields for scripts that only read UCI.
    local saved = adguard_write_cfg({
        mode = mode,
        enabled = true,
        dns_ip = save_host,
        port = port,
        admin_url = admin,
        wg_iface = (mode == "vps") and ADGUARD_WG_IFACE or "",
    })
    if not saved then
        reply({ ok = false, error = "Could not write /etc/openhome_adguard.json" })
        return
    end
    uci_set("openhome_dns.settings.adguard_mode", mode)
    uci_set("openhome_dns.settings.adguard_host", save_host)
    uci_set("openhome_dns.settings.adguard_port", tostring(port))
    uci_set("openhome_dns.settings.adguard_admin", admin)
    local rc, out = uci_commit("openhome_dns")
    if rc ~= 0 then
        reply({ ok = false, error = out ~= "" and out or "Could not save DNS settings" })
        return
    end
    if adguard_active() then
        dns_enable_failover()
    end
    reply({ ok = true, adguard = adguard_home_status() })
end

local PRESET_IDS = {}
for k in pairs(PRESETS) do PRESET_IDS[k] = true end

-- The id of the provider that is currently active. Used for exclusive
-- switching: activating one provider stops the current one first.
local function dns_current_preset()
    if adguard_active() then return "adguard-home" end
    local preset = trim(uci_get("openhome_dns.settings.preset") or "")
    -- Detect an actually-running NextDNS instance even when the stored
    -- preset drifted to "isp", so exclusive switching stops it first.
    if preset ~= "nextdns" then
        local proxy = uci_get("https-dns-proxy.@https-dns-proxy[0].resolver_url")
        if proxy == "" then proxy = uci_get("https-dns-proxy.@https-dns-proxy[0].url") end
        local proxy_id = trim(proxy or ""):match("^https://dns%.nextdns%.io/([%w][%w%-]*)")
        local proxy_running = trim(cmd_out("pgrep -f '[/]usr/sbin/https-dns-proxy' 2>/dev/null")) ~= ""
        if proxy_id and proxy_id ~= "" and proxy_running then
            return "nextdns"
        end
    end
    if PRESET_IDS[preset] then return preset end
    return "isp"
end

local function package_present(name)
    local apk = trim(cmd_out("command -v apk >/dev/null 2>&1 && apk info -e " .. shq(name) .. " 2>/dev/null"))
    if apk ~= "" then return true end
    local opkg = trim(cmd_out("command -v opkg >/dev/null 2>&1 && opkg status " .. shq(name)
        .. " 2>/dev/null | grep -q 'Status:.*installed' && echo yes"))
    return opkg == "yes"
end

local function detect_overlay_free_kb()
    local out = cmd_out("df -k /overlay 2>/dev/null || df -k / 2>/dev/null")
    local line = out:match("[^\r\n]+\r?\n([^\r\n]+)")
    if not line then return 0 end
    local _, _, _, avail = line:match("(%S+)%s+(%S+)%s+(%S+)%s+(%S+)")
    return tonumber(avail) or 0
end

local function detect_hw_tier()
    local mem_s = read_file("/proc/meminfo") or ""
    local mem_kb = tonumber(mem_s:match("MemTotal:%s*(%d+)")) or 0
    local free_kb = detect_overlay_free_kb()
    local saved = trim(read_file("/etc/openhome/profile") or "")
    local tier = saved
    if tier ~= "full" and tier ~= "core-node" and tier ~= "micro-node" then
        if mem_kb >= 262144 and free_kb >= 32768 then
            tier = "full"
        elseif mem_kb >= 98304 and free_kb >= 4096 then
            tier = "core-node"
        else
            tier = "micro-node"
        end
    end
    return { tier = tier, mem_total_kb = mem_kb, overlay_free_kb = free_kb }
end

local function pkg_manager()
    if trim(cmd_out("command -v apk 2>/dev/null")) ~= "" then return "apk" end
    if trim(cmd_out("command -v opkg 2>/dev/null")) ~= "" then return "opkg" end
    return nil
end

-- Unified package installer: detects apk vs opkg, enforces free /overlay floors,
-- and blocks heavy local packages (e.g. adguardhome) on low-flash hardware.
local function pkg_install(pkgs, min_free_kb)
    local mgr = pkg_manager()
    if not mgr then
        return false, "No supported package manager (apk or opkg) found."
    end
    local hw = detect_hw_tier()
    local req_kb = tonumber(min_free_kb) or ((hw.tier == "micro-node") and 2048 or 4096)
    local plist = (type(pkgs) == "table") and pkgs or { tostring(pkgs) }
    local joined = {}
    for _, p in ipairs(plist) do
        local name = trim(tostring(p or ""))
        if name ~= "" then
            if name == "adguardhome" and (hw.tier ~= "full" or hw.overlay_free_kb < 32768) then
                return false, "Local AdGuard Home is blocked on low-flash hardware (" .. hw.tier .. ", " .. tostring(hw.overlay_free_kb) .. " KB free). Use external/VPS AdGuard Home or DoH forwarding instead."
            end
            if (name == "adblock-fast" or name == "luci-app-adblock-fast") and hw.tier == "micro-node" then
                return false, "adblock-fast is excluded on micro-node hardware to prevent OOM. Use upstream/VPS DNS filtering instead."
            end
            joined[#joined + 1] = shq(name)
        end
    end
    if #joined == 0 then return false, "No package specified." end
    if hw.overlay_free_kb > 0 and hw.overlay_free_kb < req_kb then
        return false, "Not enough free flash on /overlay (" .. tostring(hw.overlay_free_kb) .. " KB free; need >= " .. tostring(req_kb) .. " KB)."
    end
    local args = table.concat(joined, " ")
    local rc, out
    if mgr == "apk" then
        rc, out = cmd_rc("apk add -q " .. args .. " 2>&1")
    else
        rc, out = cmd_rc("(opkg update >/dev/null 2>&1; opkg install " .. args .. ") 2>&1")
    end
    if rc ~= 0 then
        return false, "Could not install " .. table.concat(plist, " ") .. " via " .. mgr .. ". Check internet access and free flash."
    end
    return true, out
end

local function hw_capabilities()
    local hw = detect_hw_tier()
    local tier = hw.tier
    local has_sqm = package_present("sqm-scripts")
    local has_nlbw = package_present("nlbwmon")
    local has_wg = package_present("wireguard-tools")
    local has_mwan = package_present("mwan3")
    local has_ttyd = package_present("ttyd")
    local has_usb = package_present("ksmbd-server") or package_present("minidlna")
    return {
        tier = tier,
        mem_total_kb = hw.mem_total_kb,
        overlay_free_kb = hw.overlay_free_kb,
        capabilities = {
            qos = (tier ~= "micro-node") and has_sqm,
            usage = (tier ~= "micro-node") and has_nlbw,
            vpn = (tier ~= "micro-node") and has_wg,
            dualwan = (tier == "full") and has_mwan,
            terminal = (tier == "full") and has_ttyd,
            usb = (tier == "full") and has_usb,
            adguard_local = (tier == "full") and (hw.overlay_free_kb >= 32768 or adguard_local_installed()),
        },
    }
end

-- Defined with the NextDNS account store below; declared here so dns_status
-- can report the saved slots without a second copy of the credential reader.
local nextdns_summary
local nextdns_apply

local function nextdns_router_state()
    local preset = uci_get("openhome_dns.settings.preset")
    local uci_id = trim(uci_get("openhome_dns.settings.nextdns_id"))
    local proxy = uci_get("https-dns-proxy.@https-dns-proxy[0].resolver_url")
    if proxy == "" then proxy = uci_get("https-dns-proxy.@https-dns-proxy[0].url") end
    local proxy_id = trim(proxy):match("^https://dns%.nextdns%.io/([%w][%w%-]*)") or ""
    local proxy_running = trim(cmd_out("pgrep -f '[/]usr/sbin/https-dns-proxy' 2>/dev/null")) ~= ""
    local active = (not adguard_active()) and ((preset == "nextdns") or (proxy_id ~= "" and proxy_running))
    return {
        preset = preset ~= "" and preset or "isp",
        nextdns_id = uci_id ~= "" and uci_id or proxy_id,
        doh_url = trim(proxy),
        doh_running = proxy_running,
        active = active,
    }
end

local function dns_status()
    local rs = nextdns_router_state()
    local summary = nextdns_summary and nextdns_summary() or { slots = {}, active_slot = 1 }
    local effective_preset = rs.preset
    if adguard_active() then
        effective_preset = "adguard-home"
    elseif rs.active then
        effective_preset = "nextdns"
    end
    reply({
        nextdns_id = rs.nextdns_id,
        nextdns_url = rs.nextdns_id ~= "" and ("https://dns.nextdns.io/" .. rs.nextdns_id) or "",
        nextdns_active = rs.active,
        nextdns = summary,
        preset = effective_preset,
        adguard_active = adguard_active(),
        doh_url = rs.doh_url,
        doh_running = rs.doh_running,
        doh_installed = package_present("https-dns-proxy"),
        adblock_installed = package_present("adblock-fast") or package_present("adblock"),
        adguard = adguard_home_status(),
        upstream = trim(cmd_out("grep -h '^nameserver' /tmp/resolv.conf.d/resolv.conf.auto 2>/dev/null | head -n3")),
        noresolv = uci_get("dhcp.@dnsmasq[0].noresolv"),
        serversfile = uci_get("dhcp.@dnsmasq[0].serversfile"),
        wg_watchdog = trim(cmd_out("[ -x /etc/init.d/wg-watchdog ] && /etc/init.d/wg-watchdog enabled && echo enabled")) == "enabled",
    })
end

local function backup_dns_once()
    ensure_state_dir()
    if read_file(STATE_DIR .. "/dns-backup.json") then return end
    local nr = uci_get("dhcp.@dnsmasq[0].noresolv")
    local sf = uci_get("dhcp.@dnsmasq[0].serversfile")
    local srv = trim(uci_get("dhcp.@dnsmasq[0].server") or "")
    -- If stock https-dns-proxy already rewrote dnsmasq to 127.0.0.1#5053/5054
    -- before OpenHome ran, store clean ISP defaults so disabling DoH never
    -- points dnsmasq at a stopped loopback proxy.
    if srv:match("127%.0%.0%.1#505[34]") then
        nr = "0"
        sf = ""
        srv = ""
    end
    local backup = {
        noresolv = nr ~= "" and nr or "0",
        serversfile = sf,
        server = srv,
    }
    write_file(STATE_DIR .. "/dns-backup.json", json.stringify(backup))
end

local function dns_pause_adguard()
    -- Stops the AdGuard DNS failover services only. No AdGuard file or UCI
    -- option is changed, and Resume starts the same services again.
    ensure_state_dir()
    local was = {
        wg_dns_init = trim(cmd_out("[ -x /etc/init.d/wg-dns-init ] && /etc/init.d/wg-dns-init enabled && echo 1")) == "1",
        wg_watchdog = trim(cmd_out("[ -x /etc/init.d/wg-watchdog ] && /etc/init.d/wg-watchdog enabled && echo 1")) == "1",
    }
    write_file(STATE_DIR .. "/adguard-pause.json", json.stringify(was))
    cmd_out("[ -x /etc/init.d/wg-watchdog ] && /etc/init.d/wg-watchdog stop 2>&1")
    cmd_out("[ -x /etc/init.d/wg-dns-init ] && /etc/init.d/wg-dns-init stop 2>&1")
    reply({ ok = true, paused = true })
end

local function dns_resume_adguard()
    local raw = read_file(STATE_DIR .. "/adguard-pause.json")
    local was = { wg_dns_init = true, wg_watchdog = true }
    if raw then
        local ok, parsed = pcall(json.parse, raw)
        if ok and type(parsed) == "table" then was = parsed end
    end
    if was.wg_dns_init ~= false then
        cmd_out("[ -x /etc/init.d/wg-dns-init ] && /etc/init.d/wg-dns-init start 2>&1")
    end
    if was.wg_watchdog ~= false then
        cmd_out("[ -x /etc/init.d/wg-watchdog ] && /etc/init.d/wg-watchdog start 2>&1")
    end
    cmd_out("rm -f " .. STATE_DIR .. "/adguard-pause.json")
    reply({ ok = true, paused = false })
end

-- Exclusive provider switching helpers.
-- Stopping one provider first, then the new one, so only one DNS
-- provider runs at a time with no conflicting upstreams.

-- Standard dnsmasq cache defaults (used when NextDNS is not the active
-- DNS provider).
local function dns_cache_standard()
    uci_set("dhcp.@dnsmasq[0].cachesize", "1000")
    uci_delete("dhcp.@dnsmasq[0].min_cache_ttl")
    uci_delete("dhcp.@dnsmasq[0].max_cache_ttl")
end

-- Quota-saver cache used only while NextDNS is the active DNS provider.
local function dns_cache_nextdns()
    uci_set("dhcp.@dnsmasq[0].cachesize", "10000")
    uci_set("dhcp.@dnsmasq[0].min_cache_ttl", "600")
    uci_set("dhcp.@dnsmasq[0].max_cache_ttl", "86400")
end

local DNS_SERVERS_FILE = "/tmp/dnsmasq.servers"

local function dns_write_servers_file(upstream)
    if not upstream or upstream == "" then return end
    write_file(DNS_SERVERS_FILE, "server=" .. upstream .. "\n")
    cmd_out("chmod 644 " .. shq(DNS_SERVERS_FILE) .. " 2>/dev/null")
end

local function dns_enable_failover()
    cmd_out("[ -x /etc/init.d/wg-dns-init ] && /etc/init.d/wg-dns-init enable >/dev/null 2>&1")
    cmd_out("[ -x /etc/init.d/wg-watchdog ] && /etc/init.d/wg-watchdog enable >/dev/null 2>&1 && /etc/init.d/wg-watchdog restart >/dev/null 2>&1")
end

local function dns_disable_failover()
    cmd_out("[ -x /etc/init.d/wg-watchdog ] && /etc/init.d/wg-watchdog stop >/dev/null 2>&1 && /etc/init.d/wg-watchdog disable >/dev/null 2>&1")
    cmd_out("[ -x /etc/init.d/wg-dns-init ] && /etc/init.d/wg-dns-init stop >/dev/null 2>&1 && /etc/init.d/wg-dns-init disable >/dev/null 2>&1")
    cmd_out("rm -f " .. shq(DNS_SERVERS_FILE) .. " 2>/dev/null")
end

-- Prevent https-dns-proxy from overwriting dhcp.@dnsmasq[0].server directly,
-- so dnsmasq routes via /tmp/dnsmasq.servers and wg-watchdog can fail over cleanly.
local function doh_disable_dnsmasq_rewrite()
    if uci_get("https-dns-proxy.config") ~= "" then
        uci_set("https-dns-proxy.config.dnsmasq_config_update", "-")
        uci_commit("https-dns-proxy")
    end
end

-- Point dnsmasq at the local DoH proxy (127.0.0.1:5053) via /tmp/dnsmasq.servers
-- so wg-watchdog can fail over to ISP DNS and recover automatically.
local function dns_set_upstream_proxy()
    doh_disable_dnsmasq_rewrite()
    uci_set("dhcp.@dnsmasq[0].noresolv", "1")
    uci_set("dhcp.@dnsmasq[0].serversfile", DNS_SERVERS_FILE)
    uci_delete("dhcp.@dnsmasq[0].server")
    dns_write_servers_file("127.0.0.1#5053")
end

-- Point dnsmasq at a local or VPS AdGuard Home via /tmp/dnsmasq.servers
-- so wg-watchdog can fail over to ISP DNS and recover automatically.
local function dns_set_adguard_upstream(host, port)
    uci_set("dhcp.@dnsmasq[0].noresolv", "1")
    uci_set("dhcp.@dnsmasq[0].serversfile", DNS_SERVERS_FILE)
    uci_delete("dhcp.@dnsmasq[0].server")
    local target = host
    if port and port > 0 and port ~= 53 then target = host .. "#" .. tostring(port) end
    dns_write_servers_file(target)
end

-- Restore the dnsmasq upstream saved in the backup and reset the cache
-- to the standard defaults.
local function dns_restore_upstream()
    backup_dns_once()
    local raw = read_file(STATE_DIR .. "/dns-backup.json")
    local b = { noresolv = "0", server = "", serversfile = "" }
    if raw then
        local ok, parsed = pcall(json.parse, raw)
        if ok and type(parsed) == "table" then b = parsed end
    end
    uci_set("dhcp.@dnsmasq[0].noresolv", b.noresolv or "0")
    if b.serversfile and b.serversfile ~= "" then
        uci_set("dhcp.@dnsmasq[0].serversfile", b.serversfile)
    else
        uci_delete("dhcp.@dnsmasq[0].serversfile")
    end
    uci_delete("dhcp.@dnsmasq[0].server")
    if b.server and b.server ~= "" then
        for v in tostring(b.server):gmatch("[^%s]+") do
            uci_add_list("dhcp.@dnsmasq[0].server", v)
        end
    end
    dns_cache_standard()
    uci_commit("dhcp")
end

-- Stop the given provider: stop its proxy/tunnel routing and restore
-- the standard dnsmasq setup.
local function dns_stop_provider(preset)
    if preset == "adguard-home" then
        -- Same pause as dns_pause_adguard, plus clearing the AdGuard
        -- upstream from /tmp/dnsmasq.servers.
        ensure_state_dir()
        local was = {
            wg_dns_init = trim(cmd_out("[ -x /etc/init.d/wg-dns-init ] && /etc/init.d/wg-dns-init enabled && echo 1")) == "1",
            wg_watchdog = trim(cmd_out("[ -x /etc/init.d/wg-watchdog ] && /etc/init.d/wg-watchdog enabled && echo 1")) == "1",
        }
        write_file(STATE_DIR .. "/adguard-pause.json", json.stringify(was))
        cmd_out("[ -x /etc/init.d/wg-watchdog ] && /etc/init.d/wg-watchdog stop 2>&1")
        cmd_out("[ -x /etc/init.d/wg-dns-init ] && /etc/init.d/wg-dns-init stop 2>&1")
        local cur = read_file("/tmp/dnsmasq.servers") or ""
        local out = {}
        for line in cur:gmatch("[^\n]+") do
            if not line:match("^server=") then
                out[#out + 1] = line
            end
        end
        if #out > 0 then
            write_file("/tmp/dnsmasq.servers", table.concat(out, "\n") .. "\n")
        else
            cmd_out("rm -f /tmp/dnsmasq.servers")
        end
        dns_restore_upstream()
    elseif preset == "nextdns" or preset == "cloudflare" or preset == "quad9" then
        -- Stop the failover watchdog and local DoH proxy, then restore dnsmasq.
        dns_disable_failover()
        cmd_out("/etc/init.d/https-dns-proxy stop 2>&1")
        cmd_out("/etc/init.d/https-dns-proxy disable 2>&1")
        dns_restore_upstream()
    elseif preset == "adguard" then
        uci_set("adblock-fast.config.enabled", "0")
        cmd_out("uci -q commit adblock-fast 2>&1")
        cmd_out("/etc/init.d/adblock-fast stop 2>&1")
        dns_restore_upstream()
    end
end

-- Disable the active DNS provider and revert to ISP Default.
local function dns_disable()
    local current = dns_current_preset()
    if current ~= "isp" then
        dns_stop_provider(current)
    end
    dns_disable_failover()
    backup_dns_once()
    ensure_state_dir()
    uci_set("openhome_dns", "openhome_dns")
    uci_set("openhome_dns.settings", "openhome_dns")
    uci_set("openhome_dns.settings.preset", "isp")
    uci_commit("openhome_dns")
    local cfg = adguard_read_cfg()
    if cfg and cfg.enabled == true then
        cfg.enabled = false
        adguard_write_cfg(cfg)
    end
    dns_restore_upstream()
    cmd_out("/etc/init.d/dnsmasq restart 2>&1")
    reply({ ok = true, preset = "isp", label = "ISP Default", active = false })
end

local function dns_apply()
    local name = trim(params.preset or "")
    if not PRESET_IDS[name] then
        reply({ ok = false, error = "Unknown DNS preset" })
        return
    end
    -- Exclusive switching: stop the current provider first so only one
    -- DNS provider runs at a time. Users can switch directly between any
    -- configured DNS providers without manually pausing first.
    local current = dns_current_preset()
    if current ~= name then
        dns_stop_provider(current)
    end
    if name == "adguard-home" then
        local c = adguard_home_config()
        local is_lan_node = (c.mode == "local" and adguard_is_lan_ip(c.local_host))
        if c.mode == "local" and not is_lan_node and not adguard_local_installed() then
            local ok_i, err_i = pkg_install("adguardhome", 32768)
            if not ok_i then
                reply({ ok = false, error = err_i })
                return
            end
        end
        if c.mode == "local" and not is_lan_node and not adguard_local_installed() then
            reply({
                ok = false,
                error = "AdGuard Home package is not installed on this router (enter a LAN node IP like 192.168.1.2 or use VPS mode).",
            })
            return
        end
        if c.mode == "vps" and c.host == "" then
            reply({ ok = false, error = "Set the AdGuard Home DNS IP or hostname first." })
            return
        end
        dns_set_adguard_upstream(c.host, c.port)
        dns_cache_nextdns()
        uci_commit("dhcp")
        uci_set("openhome_dns.settings", "openhome_dns")
        uci_set("openhome_dns.settings.preset", "adguard-home")
        uci_commit("openhome_dns")
        adguard_write_cfg({
            mode = c.mode,
            enabled = true,
            dns_ip = (c.mode == "vps") and c.vps_host or c.local_host,
            port = c.port,
            admin_url = c.admin_url,
            wg_iface = (c.mode == "vps") and ADGUARD_WG_IFACE or "",
        })
        cmd_out("/etc/init.d/dnsmasq restart 2>&1")
        dns_enable_failover()
        reply({ ok = true, preset = name, label = "AdGuard Home", mode = c.mode, host = c.host, port = c.port })
        return
    end
    if name == "nextdns" then
        -- The NextDNS path needs a saved account slot, so it runs through the
        -- account-aware applier.
        nextdns_apply()
        return
    end
    local p = PRESETS[name]
    if not p then
        reply({ ok = false, error = "Unknown DNS preset" })
        return
    end
    backup_dns_once()
    ensure_state_dir()
    uci_set("openhome_dns.settings", "openhome_dns")
    uci_set("openhome_dns.settings.preset", name)
    uci_commit("openhome_dns")

    if p.doh then
        if not package_present("https-dns-proxy") then
            local ok_i, err_i = pkg_install("https-dns-proxy", 4096)
            if not ok_i then
                reply({ ok = false, error = err_i or "Could not install https-dns-proxy. Check internet access." })
                return
            end
        end
        uci_set("https-dns-proxy.@https-dns-proxy[0]", "https-dns-proxy")
        uci_set("https-dns-proxy.@https-dns-proxy[0].resolver_url", p.doh)
        uci_set("https-dns-proxy.@https-dns-proxy[0].bootstrap_dns", "1.1.1.1,1.0.0.1")
        uci_set("https-dns-proxy.@https-dns-proxy[0].listen_addr", "127.0.0.1")
        uci_set("https-dns-proxy.@https-dns-proxy[0].listen_port", "5053")
        if uci_get("https-dns-proxy.@https-dns-proxy[1]") ~= "" then
            uci_delete("https-dns-proxy.@https-dns-proxy[1]")
        end
        uci_commit("https-dns-proxy")
        dns_set_upstream_proxy()
        dns_cache_nextdns()
        uci_commit("dhcp")
        cmd_out("/etc/init.d/https-dns-proxy enable 2>&1; /etc/init.d/https-dns-proxy restart 2>&1")
        cmd_out("/etc/init.d/dnsmasq restart 2>&1")
        dns_enable_failover()
    else
        dns_disable_failover()
        cmd_out("/etc/init.d/https-dns-proxy stop 2>&1; /etc/init.d/https-dns-proxy disable 2>&1")
        dns_restore_upstream()
        cmd_out("/etc/init.d/dnsmasq restart 2>&1")
    end

    if p.adblock then
        if not package_present("adblock-fast") then
            pkg_install({ "adblock-fast", "luci-app-adblock-fast" }, 4096)
        end
        if package_present("adblock-fast") then
            if uci_get("adblock-fast.config") == "" then
                uci_set("adblock-fast.config", "adblock-fast")
            end
            uci_set("adblock-fast.config.enabled", "1")
            uci_commit("adblock-fast")
            cmd_out("/etc/init.d/adblock-fast enable 2>&1; /etc/init.d/adblock-fast restart 2>&1")
        end
    end

    reply({ ok = true, preset = name, label = p.label })
end

-- ------------------------------------------------ NextDNS (no VPS needed)
-- Up to five free-tier NextDNS accounts live in /etc/nextdns-overview.cred
-- (root only, 0600). The browser never receives an API key: it gets a
-- has_key flag and a masked hint only. Nothing here runs while
-- adguard_active() is true.
local NEXTDNS_CRED = "/etc/nextdns-overview.cred"
local NEXTDNS_SLOTS = 5
local NEXTDNS_QUOTA = 300000
local NEXTDNS_WARN = 270000

-- Template placeholders like <YOUR_NEXTDNS_PROFILE> are documentation only.
-- Treat them as empty so the UI never shows raw angle-bracket text.
local function nextdns_clean(value)
    local s = trim(value or "")
    if s ~= "" and s:match("^<[^>]*>$") then return "" end
    return s
end

local function nextdns_load()
    local data = { active = 1, accounts = {} }
    local raw = read_file(NEXTDNS_CRED)
    if raw then
        local ok, parsed = pcall(json.parse, raw)
        if ok and type(parsed) == "table" then
            if type(parsed.accounts) == "table" then
                for i = 1, NEXTDNS_SLOTS do
                    local a = parsed.accounts[i]
                    if type(a) == "table" then
                        data.accounts[i] = {
                            label = nextdns_clean(a.label),
                            profile = nextdns_clean(a.profile),
                            api_key = nextdns_clean(a.api_key),
                        }
                    end
                end
            end
            data.active = tonumber(parsed.active) or 1
        end
    end
    return data
end

local function nextdns_store(data)
    local out = { active = tonumber(data.active) or 1, accounts = {} }
    for i = 1, NEXTDNS_SLOTS do
        local a = data.accounts and data.accounts[i] or nil
        out.accounts[i] = {
            label = a and nextdns_clean(a.label) or "",
            profile = a and nextdns_clean(a.profile) or "",
            api_key = a and nextdns_clean(a.api_key) or "",
        }
    end
    write_file(NEXTDNS_CRED, json.stringify(out))
    cmd_out("chmod 600 " .. shq(NEXTDNS_CRED) .. " 2>/dev/null")
    return out
end

local function nextdns_valid_id(id)
    return type(id) == "string" and id:match("^[%w][%w%-]*$") ~= nil
end

local function nextdns_valid_key(key)
    return type(key) == "string" and key:match("^[%w%-_]+$") ~= nil
end

local function nextdns_slot_profile(data, slot)
    local a = data.accounts and data.accounts[slot]
    if not a then return "" end
    return trim(a.profile or "")
end

-- Keep the active pointer on a configured slot whenever possible.
local function nextdns_fix_active(data)
    local active = tonumber(data.active) or 1
    if active < 1 or active > NEXTDNS_SLOTS then active = 1 end
    if nextdns_slot_profile(data, active) ~= "" then
        data.active = active
        return active
    end
    for i = 1, NEXTDNS_SLOTS do
        if nextdns_slot_profile(data, i) ~= "" then
            data.active = i
            return i
        end
    end
    -- No slot configured yet: show slot 1 as the plain default.
    data.active = 1
    return 1
end

local function nextdns_public(data)
    local active = nextdns_fix_active(data)
    local slots = {}
    for i = 1, NEXTDNS_SLOTS do
        local a = data.accounts and data.accounts[i] or {}
        local key = nextdns_clean(a.api_key)
        local prof = nextdns_clean(a.profile)
        slots[i] = {
            slot = i,
            label = nextdns_clean(a.label),
            profile = prof,
            configured = prof ~= "",
            has_key = key ~= "",
            key_hint = key ~= "" and ("****" .. key:sub(-4)) or "",
        }
    end
    local act = slots[active] or {}
    return {
        slots = slots,
        active_slot = active,
        active_profile = act.profile or "",
        active_label = (act.label ~= nil and act.label ~= "") and act.label or ("Account " .. tostring(active)),
        max_slots = NEXTDNS_SLOTS,
        quota_limit = NEXTDNS_QUOTA,
        configured = (act.profile or "") ~= "",
        has_key = act.has_key == true,
        preset = uci_get("openhome_dns.settings.preset"),
        adguard_active = adguard_active(),
    }
end

nextdns_summary = function()
    return nextdns_public(nextdns_load())
end

local function nextdns_reply(data, extra)
    local out = nextdns_public(data)
    out.ok = true
    for k, v in pairs(extra or {}) do out[k] = v end
    reply(out)
end

local function nextdns_accounts()
    nextdns_reply(nextdns_load())
end

local function nextdns_save_account()
    local slot = tonumber(params.slot) or 0
    if slot < 1 or slot > NEXTDNS_SLOTS then
        reply({ ok = false, error = "Choose an account slot between 1 and 5." })
        return
    end
    local data = nextdns_load()
    data.accounts = data.accounts or {}
    local cur = data.accounts[slot] or {}
    local label = trim(params.label or "")
    if label == "" then label = trim(cur.label or "") end
    local profile = (trim(params.profile or ""):gsub("%s+", ""))
    if profile == "" then
        reply({ ok = false, error = "Enter the 6-character NextDNS Profile ID." })
        return
    end
    if not nextdns_valid_id(profile) then
        reply({ ok = false, error = "Profile ID may only use letters, numbers and dashes." })
        return
    end
    local api_key = trim(params.api_key or "")
    if api_key == "" then api_key = trim(cur.api_key or "") end
    if api_key ~= "" and not nextdns_valid_key(api_key) then
        reply({ ok = false, error = "API key may only use letters, numbers, dashes and underscores." })
        return
    end
    if #label > 40 then label = label:sub(1, 40) end
    data.accounts[slot] = { label = label, profile = profile, api_key = api_key }
    -- A newly saved first account becomes active, so Apply works right away.
    if nextdns_slot_profile(data, tonumber(data.active) or 1) == "" then data.active = slot end
    local saved = nextdns_store(data)
    nextdns_reply(saved, { saved_slot = slot })
end

local function nextdns_delete_account()
    local slot = tonumber(params.slot) or 0
    if slot < 1 or slot > NEXTDNS_SLOTS then
        reply({ ok = false, error = "Choose an account slot between 1 and 5." })
        return
    end
    local data = nextdns_load()
    data.accounts = data.accounts or {}
    data.accounts[slot] = { label = "", profile = "", api_key = "" }
    nextdns_fix_active(data)
    cmd_out("rm -f /tmp/nextdns-analytics-" .. slot .. ".json 2>/dev/null")
    nextdns_reply(nextdns_store(data), { cleared_slot = slot })
end

local function nextdns_set_active()
    local slot = tonumber(params.slot) or 0
    if slot < 1 or slot > NEXTDNS_SLOTS then
        reply({ ok = false, error = "Choose an account slot between 1 and 5." })
        return
    end
    local data = nextdns_load()
    if nextdns_slot_profile(data, slot) == "" then
        reply({ ok = false, error = "That account slot is empty. Save a Profile ID first." })
        return
    end
    data.active = slot
    nextdns_reply(nextdns_store(data), { active_slot = slot })
end

-- Set the NextDNS quota-saver dnsmasq cache (cachesize=10000,
-- min_cache_ttl=600, max_cache_ttl=86400). This runs ONLY from
-- nextdns_apply_profile (the active NextDNS turn-on). Saving accounts,
-- choosing a slot and analytics never call it.
local function nextdns_apply_cache()
    local cache = uci_get("dhcp.@dnsmasq[0].cachesize")
    local min_ttl = uci_get("dhcp.@dnsmasq[0].min_cache_ttl")
    local max_ttl = uci_get("dhcp.@dnsmasq[0].max_cache_ttl")
    if cache == "10000" and min_ttl == "600" and max_ttl == "86400" then
        return false
    end
    dns_cache_nextdns()
    return true
end

local function nextdns_apply_profile(id)
    backup_dns_once()
    ensure_state_dir()
    uci_set("openhome_dns.settings", "openhome_dns")
    uci_set("openhome_dns.settings.preset", "nextdns")
    uci_set("openhome_dns.settings.nextdns_id", id)
    uci_commit("openhome_dns")

    local url = "https://dns.nextdns.io/" .. id
    local installed = package_present("https-dns-proxy")
    if not installed then
        pkg_install("https-dns-proxy", 4096)
        installed = package_present("https-dns-proxy")
    end
    if not installed then
        return {
            ok = false,
            fallback = true,
            profile = id,
            url = url,
            error = "Profile saved, but https-dns-proxy is not installed. DoH was not applied; your current DNS is unchanged.",
        }
    end

    uci_set("https-dns-proxy.@https-dns-proxy[0]", "https-dns-proxy")
    uci_set("https-dns-proxy.@https-dns-proxy[0].resolver_url", url)
    uci_set("https-dns-proxy.@https-dns-proxy[0].bootstrap_dns", "1.1.1.1,1.0.0.1")
    uci_set("https-dns-proxy.@https-dns-proxy[0].listen_addr", "127.0.0.1")
    uci_set("https-dns-proxy.@https-dns-proxy[0].listen_port", "5053")
    -- Remove any stock secondary DoH instance (e.g., 5054) so NextDNS is exclusive
    if uci_get("https-dns-proxy.@https-dns-proxy[1]") ~= "" then
        uci_delete("https-dns-proxy.@https-dns-proxy[1]")
    end
    uci_commit("https-dns-proxy")
    dns_set_upstream_proxy()
    local cache_changed = nextdns_apply_cache()
    uci_commit("dhcp")
    cmd_out("/etc/init.d/https-dns-proxy enable 2>&1; /etc/init.d/https-dns-proxy restart 2>&1")
    cmd_out("/etc/init.d/dnsmasq restart 2>&1")
    dns_enable_failover()
    return {
        ok = true,
        profile = id,
        url = url,
        fallback = false,
        cachesize = uci_get("dhcp.@dnsmasq[0].cachesize"),
        cache_changed = cache_changed,
    }
end

nextdns_apply = function()
    if adguard_active() then
        dns_stop_provider("adguard-home")
    end
    local data = nextdns_load()
    local slot = tonumber(params.slot)
    local active
    if slot then
        if slot < 1 or slot > NEXTDNS_SLOTS or nextdns_slot_profile(data, slot) == "" then
            reply({ ok = false, error = "That account slot is empty. Save a Profile ID first." })
            return
        end
        data.active = slot
        active = slot
    else
        active = nextdns_fix_active(data)
    end
    local profile = nextdns_slot_profile(data, active)
    if profile == "" then
        reply({ ok = false, error = "Add a NextDNS account in a slot first." })
        return
    end
    local saved = nextdns_store(data)
    local result = nextdns_apply_profile(profile)
    if not result.ok then
        reply(result)
        return
    end
    nextdns_reply(saved, {
        applied = true,
        profile = result.profile,
        url = result.url,
        fallback = result.fallback,
        cachesize = result.cachesize,
        cache_changed = result.cache_changed,
    })
end

-- Legacy single-profile call, kept so an old bookmark cannot break.
local function dns_nextdns()
    local id = (trim(params.profile or ""):gsub("%s+", ""))
    if id == "" then
        reply({ ok = false, error = "Enter your NextDNS Profile ID." })
        return
    end
    if not nextdns_valid_id(id) then
        reply({ ok = false, error = "Profile ID may only use letters, numbers and dashes." })
        return
    end
    if adguard_active() then
        dns_stop_provider("adguard-home")
    end
    reply(nextdns_apply_profile(id))
end

-- 1st of the current month, 00:00 UTC, as the API `from` value.
local function nextdns_month_start()
    local now = os.time()
    local ut = os.date("!*t", now)
    local utc_midnight = os.time({ year = ut.year, month = ut.month, day = 1, hour = 0, min = 0, sec = 0 })
    local offset = now - os.time(ut)
    return utc_midnight + offset
end

local function nextdns_http_json(url, api_key)
    local body = cmd_out("curl -fsS --max-time 8 -H " .. shq("X-Api-Key: " .. api_key)
        .. " -H 'Accept: application/json' " .. shq(url) .. " 2>/dev/null")
    if trim(body) == "" then return nil, "No answer from api.nextdns.io" end
    local ok, parsed = pcall(json.parse, body)
    if not ok or type(parsed) ~= "table" then return nil, "Unexpected answer from api.nextdns.io" end
    if parsed.errors then return nil, "API key rejected or profile not found" end
    return parsed
end

local function nextdns_analytics()
    local data = nextdns_load()
    local rs = nextdns_router_state()
    local req_slot = tonumber(params.slot)
    local slot = req_slot or nextdns_fix_active(data)
    if slot < 1 or slot > NEXTDNS_SLOTS then slot = 1 end
    local a = data.accounts and data.accounts[slot] or {}
    local profile = trim(a.profile or "")
    if profile == "" and not req_slot and rs.nextdns_id ~= "" then
        profile = rs.nextdns_id
    end
    local api_key = trim(a.api_key or "")
    local label = trim(a.label or "")
    if label == "" then label = "Account " .. slot end
    local adg_on = adguard_active()
    local base = {
        ok = true,
        slot = slot,
        label = label,
        profile = profile,
        max_slots = NEXTDNS_SLOTS,
        quota_limit = NEXTDNS_QUOTA,
        quota_warn = NEXTDNS_WARN,
        active_slot = nextdns_fix_active(data),
        adguard_active = adg_on,
        dns_active = rs.active,
        dns_preset = rs.preset,
        doh_url = rs.doh_url,
        doh_running = rs.doh_running,
        slots = nextdns_public(data).slots,
    }
    if profile == "" then
        base.configured = false
        base.has_key = false
        base.quota_status = "unknown"
        reply(base)
        return
    end
    base.configured = true
    if adg_on and not req_slot then
        base.has_key = api_key ~= ""
        base.skipped = true
        base.quota_status = "unknown"
        reply(base)
        return
    end
    if api_key == "" then
        base.has_key = false
        base.quota_status = "unknown"
        base.needs_key = true
        reply(base)
        return
    end
    base.has_key = true

    local month_from = nextdns_month_start()
    local from = os.date("!%Y-%m-%d", month_from)
    local month = os.date("!%Y-%m", month_from)
    base.from = from
    base.month = month

    local cache_path = "/tmp/nextdns-analytics-" .. slot .. ".json"
    local cached = read_file(cache_path)
    if cached then
        local ok, c = pcall(json.parse, cached)
        if ok and type(c) == "table" and c.v == 2 and tonumber(c.ts) and (os.time() - tonumber(c.ts)) < 60
            and c.profile == profile and c.month == month and type(c.payload) == "table" then
            local out = c.payload
            out.cached = true
            out.active_slot = base.active_slot
            out.adguard_active = base.adguard_active
            out.dns_active = base.dns_active
            out.dns_preset = base.dns_preset
            out.doh_url = base.doh_url
            out.doh_running = base.doh_running
            out.slots = base.slots
            reply(out)
            return
        end
    end

    local st, err = nextdns_http_json(
        "https://api.nextdns.io/profiles/" .. profile .. "/analytics/status?from=" .. from, api_key)
    if not st then
        base.error = err
        base.quota_status = "unknown"
        reply(base)
        return
    end
    local total, blocked = 0, 0
    local rows = st.data
    if type(rows) == "table" then
        for k, r in pairs(rows) do
            if type(r) == "table" then
                local q = tonumber(r.queries) or 0
                total = total + q
                if r.status == "blocked" or k == "blocked" then blocked = blocked + q end
            end
        end
    end

    local dm = nextdns_http_json(
        "https://api.nextdns.io/profiles/" .. profile .. "/analytics/domains?status=blocked&limit=8&from=" .. from, api_key)
    local top = {}
    if dm and type(dm.data) == "table" then
        for _, r in ipairs(dm.data) do
            if type(r) == "table" and r.domain then
                top[#top + 1] = { domain = tostring(r.domain), queries = tonumber(r.queries) or 0 }
            end
        end
    end

    local dv = nextdns_http_json(
        "https://api.nextdns.io/profiles/" .. profile .. "/analytics/devices?limit=5&from=" .. from, api_key)
    local clients = {}
    if dv and type(dv.data) == "table" then
        for _, r in ipairs(dv.data) do
            if type(r) == "table" then
                local cname = trim(r.name or "")
                local cid = trim(r.id or "")
                if cname == "" or cid == "__UNIDENTIFIED__" then
                    cname = cid == "__UNIDENTIFIED__" and "Router / Unidentified" or cid
                end
                if cname ~= "" then
                    clients[#clients + 1] = { name = cname, id = cid, queries = tonumber(r.queries) or 0 }
                end
            end
        end
    end

    local quota_status = "ok"
    if total >= NEXTDNS_QUOTA then
        quota_status = "exhausted"
    elseif total >= NEXTDNS_WARN then
        quota_status = "warning"
    end
    local pct = total > 0 and (math.floor((blocked / total) * 10000) / 100) or 0
    base.total_queries = total
    base.blocked_queries = blocked
    base.allowed_queries = math.max(0, total - blocked)
    base.blocked_percent = pct
    base.top_blocked = top
    base.top_clients = clients
    base.quota_status = quota_status
    base.quota_remaining = math.max(0, NEXTDNS_QUOTA - total)
    base.updated = os.time()
    base.cached = false

    write_file(cache_path, json.stringify({ v = 2, ts = os.time(), profile = profile, month = month, payload = base }))
    reply(base)
end

-- --------------------------------------------------------- WireGuard import

local function wg_ifaces()
    local names = {}
    local seen = {}
    local out = cmd_out("uci -q show network | grep \"\\.proto='wireguard'\"")
    for line in out:gmatch("[^\r\n]+") do
        local name = line:match("^network%.([%w_%-]+)%.proto=")
        if name and not seen[name] then
            seen[name] = true
            names[#names + 1] = name
        end
    end
    -- Surface the managed AdGuard tunnel (wg_vps) first, alongside imported tunnels.
    local ordered = {}
    for _, name in ipairs(names) do
        if name == "wg_vps" then ordered[#ordered + 1] = name end
    end
    for _, name in ipairs(names) do
        if name ~= "wg_vps" then ordered[#ordered + 1] = name end
    end
    return ordered
end

local function wg_peer_sections(name)
    local secs = {}
    local out = cmd_out("uci -q show network | grep " .. shq("=wireguard_" .. name .. "$") .. " 2>/dev/null")
    for line in out:gmatch("[^\r\n]+") do
        local sec = line:match("^network%.([%w_%-]+)=")
        if sec then secs[#secs + 1] = sec end
    end
    return secs
end

local function wg_dump_stats(name)
    -- Parse `wg show <name> dump` (tab-separated). Key material columns are
    -- deliberately never read into the reply: only endpoint/handshake/transfer.
    local stats = { peers = 0 }
    local out = cmd_out("wg show " .. shq(name) .. " dump 2>/dev/null")
    if out == "" then return stats end
    local now = os.time()
    local first = true
    for line in out:gmatch("[^\r\n]+") do
        local f = {}
        for field in (line .. "\t"):gmatch("(.-)\t") do f[#f + 1] = field end
        if first then
            first = false
        elseif #f >= 7 then
            stats.peers = stats.peers + 1
            local ep = trim(f[3])
            if (not stats.endpoint or stats.endpoint == "") and ep ~= "" and ep ~= "(none)" then
                stats.endpoint = ep
            end
            local hs = tonumber(f[5]) or 0
            if hs > 0 then
                local age = now - hs
                if age >= 0 and (not stats.handshake_age_sec or age < stats.handshake_age_sec) then
                    stats.handshake_age_sec = age
                end
            end
            stats.rx_bytes = (stats.rx_bytes or 0) + (tonumber(f[6]) or 0)
            stats.tx_bytes = (stats.tx_bytes or 0) + (tonumber(f[7]) or 0)
        end
    end
    return stats
end

local function wg_list()
    local list = {}
    for _, name in ipairs(wg_ifaces()) do
        local psecs = wg_peer_sections(name)
        local stats = wg_dump_stats(name)
        local peers = #psecs
        if stats.peers > peers then peers = stats.peers end
        local up = false
        local st = cmd_out("ubus call " .. shq("network.interface." .. name) .. " status 2>/dev/null")
        if st:match('"up"%s*:%s*true') then up = true end
        local endpoint = stats.endpoint
        if (not endpoint or endpoint == "") and psecs[1] then
            local eh = uci_get("network." .. psecs[1] .. ".endpoint_host")
            local ep = uci_get("network." .. psecs[1] .. ".endpoint_port")
            if eh ~= "" then endpoint = (ep ~= "") and (eh .. ":" .. ep) or eh end
        end
        local managed = (name == "wg_vps")
        list[#list + 1] = {
            name = name,
            up = up,
            enabled = uci_get("network." .. name .. ".auto") ~= "0",
            addresses = uci_get("network." .. name .. ".addresses"),
            peers = peers,
            endpoint = endpoint,
            handshake_age_sec = stats.handshake_age_sec,
            rx_bytes = stats.rx_bytes,
            tx_bytes = stats.tx_bytes,
            managed = managed,
            readonly = false,
            configurable = managed,
        }
    end
    reply({ tunnels = list })
end

local function parse_wg_conf(text)
    local iface = { addresses = {}, peers = {} }
    local section = nil
    local peer = nil
    for line in tostring(text):gmatch("[^\r\n]+") do
        line = trim(line)
        if line ~= "" and not line:match("^#") and not line:match("^;") then
            local header = line:match("^%[([%a%s_%-]+)%]$")
            local key, val
            if header then
                local h = trim(header):lower()
                if h == "interface" then
                    section = "i"
                    peer = nil
                elseif h == "peer" then
                    section = "p"
                    peer = { allowed_ips = {} }
                    iface.peers[#iface.peers + 1] = peer
                end
            else
                key, val = line:match("^([%w_]+)%s*=%s*(.-)%s*$")
            end
            if key then
                local k = key:lower()
                if section == "i" then
                    if k == "privatekey" then iface.private_key = val
                    elseif k == "address" then
                        for a in val:gmatch("[^,]+") do iface.addresses[#iface.addresses + 1] = trim(a) end
                    elseif k == "listenport" then iface.listen_port = val
                    elseif k == "mtu" then iface.mtu = val
                    elseif k == "dns" then iface.dns = val
                    end
                elseif section == "p" and peer then
                    if k == "publickey" then peer.public_key = val
                    elseif k == "presharedkey" then peer.preshared_key = val
                    elseif k == "endpoint" then
                        peer.endpoint_host, peer.endpoint_port = val:match("^(.-):(%d+)$")
                        if not peer.endpoint_host then peer.endpoint_host = val end
                    elseif k == "allowedips" then
                        for a in val:gmatch("[^,]+") do peer.allowed_ips[#peer.allowed_ips + 1] = trim(a) end
                    elseif k == "persistentkeepalive" then peer.keepalive = val
                    end
                end
            end
        end
    end
    return iface
end

local function wg_import()
    local path = trim(params.path or "")
    if not path:match("^/tmp/[%w%._%-/]+$") then
        reply({ ok = false, error = "Upload the file to /tmp first" })
        return
    end
    local text = read_file(path)
    cmd_out("rm -f " .. shq(path))
    if not text then
        reply({ ok = false, error = "Uploaded file was not found" })
        return
    end
    local conf = parse_wg_conf(text)
    if not conf.private_key or conf.private_key == "" then
        reply({ ok = false, error = "The file has no PrivateKey in [Interface]" })
        return
    end
    if #conf.peers == 0 or not conf.peers[1].public_key then
        reply({ ok = false, error = "The file has no [Peer] PublicKey" })
        return
    end
    local base = trim(params.name or "")
    if base == "" then
        base = "wgimp"
    end
    base = base:gsub("[^%w_]", ""):sub(1, 12)
    if base == "" or base == "wg_vps" then base = "wgimp" end
    local name = base
    local n = 1
    while uci_get("network." .. name .. ".proto") ~= "" do
        n = n + 1
        name = base .. tostring(n)
    end

    uci_delete("network." .. name)
    uci_set("network." .. name, "interface")
    uci_set("network." .. name .. ".proto", "wireguard")
    uci_set("network." .. name .. ".private_key", conf.private_key)
    uci_set("network." .. name .. ".auto", "1")
    if conf.listen_port and conf.listen_port ~= "" then
        uci_set("network." .. name .. ".listen_port", conf.listen_port)
    end
    if conf.mtu and conf.mtu ~= "" then
        uci_set("network." .. name .. ".mtu", conf.mtu)
    end
    for _, a in ipairs(conf.addresses) do
        uci_add_list("network." .. name .. ".addresses", a)
    end

    local psec = name .. "_peer"
    uci_delete("network." .. psec)
    uci_set("network." .. psec, "wireguard_" .. name)
    uci_set("network." .. psec .. ".public_key", conf.peers[1].public_key)
    if conf.peers[1].preshared_key then
        uci_set("network." .. psec .. ".preshared_key", conf.peers[1].preshared_key)
    end
    if conf.peers[1].endpoint_host then
        uci_set("network." .. psec .. ".endpoint_host", conf.peers[1].endpoint_host)
    end
    if conf.peers[1].endpoint_port then
        uci_set("network." .. psec .. ".endpoint_port", conf.peers[1].endpoint_port)
    end
    for _, a in ipairs(conf.peers[1].allowed_ips) do
        uci_add_list("network." .. psec .. ".allowed_ips", a)
    end
    if conf.peers[1].keepalive then
        uci_set("network." .. psec .. ".persistent_keepalive", conf.peers[1].keepalive)
    end

    local rc, out = uci_commit("network")
    if rc ~= 0 then
        reply({ ok = false, error = out ~= "" and out or "Could not commit network config" })
        return
    end
    cmd_out("ifup " .. shq(name) .. " 2>&1")
    reply({ ok = true, name = name, peers = #conf.peers })
end

local function wg_toggle()
    local name = trim(params.name or "")
    if not valid_token(name) then
        reply({ ok = false, error = "Invalid tunnel name" })
        return
    end
    if uci_get("network." .. name .. ".proto") ~= "wireguard" then
        reply({ ok = false, error = "Tunnel not found" })
        return
    end
    local on = params.on == true or params.on == "1" or params.on == 1
    uci_set("network." .. name .. ".auto", on and "1" or "0")
    uci_commit("network")
    cmd_out((on and "ifup " or "ifdown ") .. shq(name) .. " 2>&1")
    reply({ ok = true, name = name, on = on })
end

-- ----------------------------------------- managed AdGuard VPS tunnel (wg_vps)

local WG_VPS_NAME = "wg_vps"

local function split_tokens(v)
    local list = {}
    local function add(s)
        for x in tostring(s or ""):gmatch("[^%s,]+") do list[#list + 1] = x end
    end
    if type(v) == "table" then
        for _, x in ipairs(v) do add(x) end
    else
        add(v)
    end
    return list
end

local function valid_cidr(a)
    local ip, pfx = tostring(a or ""):match("^([%w%.:]+)/(%d+)$")
    if not ip then return false end
    pfx = tonumber(pfx)
    if ip:find(":", 1, true) then
        return pfx >= 0 and pfx <= 128
    end
    if not ip:match("^%d+%.%d+%.%d+%.%d+$") then return false end
    for o in ip:gmatch("%d+") do
        if tonumber(o) > 255 then return false end
    end
    return pfx >= 0 and pfx <= 32
end

local function wg_vps_parse_uci(cfg)
    local out = cmd_out("uci -q show " .. shq(cfg) .. " 2>/dev/null")
    local secs, order = {}, {}
    local function unquote_val(raw)
        local v = trim(raw or "")
        local parts = {}
        for q in v:gmatch("'([^']*)'") do parts[#parts + 1] = q end
        if #parts > 0 then return table.concat(parts, " ") end
        for q in v:gmatch('"([^"]*)"') do parts[#parts + 1] = q end
        if #parts > 0 then return table.concat(parts, " ") end
        return v
    end
    for line in out:gmatch("[^\r\n]+") do
        local sid, opt, val = line:match("^" .. cfg .. "%.([^%.=]+)%.([%w_%-]+)=(.*)$")
        if sid then
            if not secs[sid] then secs[sid] = {}; order[#order + 1] = sid end
            local v = unquote_val(val)
            if secs[sid][opt] then
                secs[sid][opt] = secs[sid][opt] .. " " .. v
            else
                secs[sid][opt] = v
            end
        else
            local s, typ = line:match("^" .. cfg .. "%.([^=]+)=([%w_%-]+)$")
            if s and typ then
                if not secs[s] then secs[s] = {}; order[#order + 1] = s end
                secs[s][".type"] = typ
            end
        end
    end
    return secs, order
end

local function wg_vps_peer_section()
    local secs, order = wg_vps_parse_uci("network")
    local typ = "wireguard_" .. WG_VPS_NAME
    for _, sid in ipairs(order) do
        if secs[sid] and secs[sid][".type"] == typ then return sid end
    end
    for _, sid in ipairs(order) do
        if tostring(sid):match("^" .. WG_VPS_NAME .. "_peer") and secs[sid] and secs[sid][".type"] == typ then
            return sid
        end
    end
    return WG_VPS_NAME .. "_peer"
end

local function wg_vps_firewall_state()
    local fw = wg_vps_parse_uci("firewall")
    local zone_sec, zone_name
    for sid, s in pairs(fw) do
        if s[".type"] == "zone" then
            for tok in tostring(s.network or ""):gmatch("%S+") do
                if tok == WG_VPS_NAME then
                    zone_sec = sid
                    zone_name = s.name or "vpn"
                    break
                end
            end
        end
    end
    local fwd = false
    if zone_name then
        for _, s in pairs(fw) do
            if s[".type"] == "forwarding" and s.src == "lan" and s.dest == zone_name then
                fwd = true
                break
            end
        end
    end
    return zone_name, fwd, zone_sec
end

local function wg_vps_apply_firewall()
    local fw = wg_vps_parse_uci("firewall")
    local zone_sec, zone_name
    for sid, s in pairs(fw) do
        if s[".type"] == "zone" then
            for tok in tostring(s.network or ""):gmatch("%S+") do
                if tok == WG_VPS_NAME then
                    zone_sec = sid
                    zone_name = s.name or "vpn"
                    break
                end
            end
        end
    end
    local changed = false
    if not zone_sec then
        for sid, s in pairs(fw) do
            if s[".type"] == "zone" and s.name == "vpn" then
                zone_sec = sid
                zone_name = "vpn"
                break
            end
        end
        if zone_sec then
            uci_add_list("firewall." .. zone_sec .. ".network", WG_VPS_NAME)
        else
            local rc, out = cmd_rc("uci -q add firewall zone")
            zone_sec = trim(out)
            if rc ~= 0 or zone_sec == "" then
                return false, "Could not add firewall zone"
            end
            zone_name = "vpn"
            uci_set("firewall." .. zone_sec .. ".name", zone_name)
            uci_set("firewall." .. zone_sec .. ".input", "REJECT")
            uci_set("firewall." .. zone_sec .. ".output", "ACCEPT")
            uci_set("firewall." .. zone_sec .. ".forward", "REJECT")
            uci_set("firewall." .. zone_sec .. ".masq", "1")
            uci_set("firewall." .. zone_sec .. ".mtu_fix", "1")
            uci_add_list("firewall." .. zone_sec .. ".network", WG_VPS_NAME)
        end
        changed = true
    end
    local has_fwd = false
    for _, s in pairs(fw) do
        if s[".type"] == "forwarding" and s.src == "lan" and s.dest == zone_name then
            has_fwd = true
            break
        end
    end
    if not has_fwd then
        local rc, out = cmd_rc("uci -q add firewall forwarding")
        local fsec = trim(out)
        if rc ~= 0 or fsec == "" then
            return false, "Could not add LAN to VPN forwarding"
        end
        uci_set("firewall." .. fsec .. ".src", "lan")
        uci_set("firewall." .. fsec .. ".dest", zone_name)
        changed = true
    end
    if changed then
        local rc, out = uci_commit("firewall")
        if rc ~= 0 then
            return false, out ~= "" and out or "Could not save firewall config"
        end
        cmd_out("/etc/init.d/firewall reload 2>&1")
    end
    return true
end

local function wg_vps_status_payload()
    local name = WG_VPS_NAME
    local proto = uci_get("network." .. name .. ".proto")
    local configured = (proto == "wireguard")
    local psec = wg_vps_peer_section()
    local addresses = uci_get("network." .. name .. ".addresses")
    local listen_port = tonumber(uci_get("network." .. name .. ".listen_port")) or 0
    local mtu = tonumber(uci_get("network." .. name .. ".mtu")) or 0
    local priv_set = uci_get("network." .. name .. ".private_key") ~= ""
    local peer_pub = uci_get("network." .. psec .. ".public_key")
    local psk_set = uci_get("network." .. psec .. ".preshared_key") ~= ""
    local ep_host = uci_get("network." .. psec .. ".endpoint_host")
    local ep_port = tonumber(uci_get("network." .. psec .. ".endpoint_port")) or 0
    local allowed = uci_get("network." .. psec .. ".allowed_ips")
    local keepalive = tonumber(uci_get("network." .. psec .. ".persistent_keepalive")) or 0
    local stats = configured and wg_dump_stats(name) or { peers = 0 }
    local up = false
    if configured then
        local st = cmd_out("ubus call " .. shq("network.interface." .. name) .. " status 2>/dev/null")
        if st:match('"up"%s*:%s*true') then up = true end
    end
    local zone_name, fwd = wg_vps_firewall_state()
    local endpoint = ""
    if ep_host ~= "" then
        endpoint = (ep_port > 0) and (ep_host .. ":" .. tostring(ep_port)) or ep_host
    end
    return {
        ok = true,
        name = name,
        configured = configured and priv_set and peer_pub ~= "",
        proto_present = configured,
        up = up,
        enabled = configured and uci_get("network." .. name .. ".auto") ~= "0",
        addresses = addresses,
        listen_port = listen_port,
        mtu = mtu,
        private_key_set = priv_set,
        peer_public_key = peer_pub,
        preshared_key_set = psk_set,
        endpoint_host = ep_host,
        endpoint_port = ep_port,
        endpoint = endpoint,
        allowed_ips = allowed,
        route_allowed_ips = (uci_get("network." .. psec .. ".route_allowed_ips") == "1"),
        persistent_keepalive = keepalive,
        handshake_age_sec = stats.handshake_age_sec,
        rx_bytes = stats.rx_bytes,
        tx_bytes = stats.tx_bytes,
        peers = stats.peers,
        firewall_configured = (zone_name ~= nil and fwd == true),
        firewall_zone = zone_name or "",
        firewall_forward = fwd == true,
    }
end

local function wg_vps_write(cfg)
    local name = WG_VPS_NAME
    local secs, order = wg_vps_parse_uci("network")
    local typ = "wireguard_" .. name
    for _, sid in ipairs(order) do
        if secs[sid] and secs[sid][".type"] == typ then
            uci_delete("network." .. sid)
        end
    end
    uci_delete("network." .. name)
    uci_set("network." .. name, "interface")
    uci_set("network." .. name .. ".proto", "wireguard")
    uci_set("network." .. name .. ".private_key", cfg.private_key)
    uci_set("network." .. name .. ".auto", "1")
    if cfg.listen_port and cfg.listen_port > 0 then
        uci_set("network." .. name .. ".listen_port", tostring(cfg.listen_port))
    end
    if cfg.mtu and cfg.mtu > 0 then
        uci_set("network." .. name .. ".mtu", tostring(cfg.mtu))
    end
    for _, a in ipairs(cfg.addresses) do
        uci_add_list("network." .. name .. ".addresses", a)
    end
    local psec = name .. "_peer"
    uci_set("network." .. psec, "wireguard_" .. name)
    uci_set("network." .. psec .. ".public_key", cfg.peer_public_key)
    if cfg.preshared_key and cfg.preshared_key ~= "" then
        uci_set("network." .. psec .. ".preshared_key", cfg.preshared_key)
    end
    if cfg.endpoint_host and cfg.endpoint_host ~= "" then
        uci_set("network." .. psec .. ".endpoint_host", cfg.endpoint_host)
    end
    if cfg.endpoint_port and cfg.endpoint_port > 0 then
        uci_set("network." .. psec .. ".endpoint_port", tostring(cfg.endpoint_port))
    end
    for _, a in ipairs(cfg.allowed_ips) do
        uci_add_list("network." .. psec .. ".allowed_ips", a)
    end
    if cfg.persistent_keepalive and cfg.persistent_keepalive > 0 then
        uci_set("network." .. psec .. ".persistent_keepalive", tostring(cfg.persistent_keepalive))
    end
    uci_set("network." .. psec .. ".route_allowed_ips", (cfg.route_allowed_ips == false) and "0" or "1")
    local rc, out = uci_commit("network")
    if rc ~= 0 then
        return false, out ~= "" and out or "Could not commit network config"
    end
    return true
end

local function wg_vps_validate_and_save(cfg, setup_fw)
    local ok, err = wg_vps_write(cfg)
    if not ok then return false, err end
    if setup_fw then
        local fok, ferr = wg_vps_apply_firewall()
        if not fok then
            return false, "Network saved, but firewall setup failed: " .. tostring(ferr)
        end
    end
    cmd_out("ifup " .. shq(WG_VPS_NAME) .. " 2>&1")
    return true
end

local function wg_vps_validate_common(conf, opts)
    local private_key = trim(opts.private_key or "")
    if not valid_wg_key(private_key) then
        return nil, "Enter a valid WireGuard private key for the VPS tunnel."
    end
    local addresses = split_tokens(opts.addresses)
    if #addresses == 0 then
        return nil, "Enter the tunnel interface IP address in CIDR form (for example 10.8.0.2/32)."
    end
    for _, a in ipairs(addresses) do
        if not valid_cidr(a) then return nil, "Invalid interface address: " .. a end
    end
    local peer_pub = trim(opts.peer_public_key or "")
    if not valid_wg_key(peer_pub) then
        return nil, "Enter the VPS WireGuard peer public key."
    end
    local psk = trim(opts.preshared_key or "")
    if psk ~= "" and not valid_wg_key(psk) then
        return nil, "The preshared key is not a valid WireGuard key."
    end
    local ep_host = trim(opts.endpoint_host or "")
    ep_host = ep_host:gsub("^%[(.*)%]$", "%1")
    if ep_host == "" or ep_host:find("[^%w%.%-:]") then
        return nil, "Enter the VPS WireGuard endpoint IP or hostname."
    end
    local ep_port = tonumber(opts.endpoint_port) or 0
    if ep_port == 0 then ep_port = 51820 end
    if ep_port < 1 or ep_port > 65535 then
        return nil, "Enter a valid endpoint port (1-65535)."
    end
    local allowed = split_tokens(opts.allowed_ips)
    if #allowed == 0 then
        return nil, "Enter AllowedIPs (for example the VPS subnet or the AdGuard IP /32)."
    end
    for _, a in ipairs(allowed) do
        if not valid_cidr(a) then return nil, "Invalid AllowedIPs entry: " .. a end
    end
    local keepalive = tonumber(opts.persistent_keepalive)
    if keepalive == nil then keepalive = 25 end
    if keepalive < 0 or keepalive > 65535 then
        return nil, "PersistentKeepalive must be between 0 and 65535."
    end
    local listen_port = tonumber(opts.listen_port) or 0
    if listen_port < 0 or listen_port > 65535 then
        return nil, "Listen port must be between 0 and 65535."
    end
    local mtu = tonumber(opts.mtu) or 0
    if mtu < 0 or mtu > 65535 then
        return nil, "MTU must be between 0 and 65535."
    end
    return {
        private_key = private_key,
        addresses = addresses,
        peer_public_key = peer_pub,
        preshared_key = psk,
        endpoint_host = ep_host,
        endpoint_port = ep_port,
        allowed_ips = allowed,
        persistent_keepalive = keepalive,
        listen_port = listen_port,
        mtu = mtu,
    }
end

local function wg_vps_status()
    reply(wg_vps_status_payload())
end

local function wg_vps_save()
    local old_priv = uci_get("network." .. WG_VPS_NAME .. ".private_key")
    local old_psec = wg_vps_peer_section()
    local old_psk = uci_get("network." .. old_psec .. ".preshared_key")
    local private_key = trim(tostring(params.private_key or ""))
    if private_key == "" then private_key = old_priv end
    local psk = trim(tostring(params.preshared_key or ""))
    if psk == "" then psk = old_psk end
    local cfg, err = wg_vps_validate_common(nil, {
        private_key = private_key,
        addresses = params.addresses or params.address,
        peer_public_key = params.peer_public_key or params.public_key,
        preshared_key = psk,
        endpoint_host = params.endpoint_host,
        endpoint_port = params.endpoint_port,
        allowed_ips = params.allowed_ips,
        persistent_keepalive = params.persistent_keepalive,
        listen_port = params.listen_port,
        mtu = params.mtu,
    })
    if not cfg then
        reply({ ok = false, error = err })
        return
    end
    local setup_fw = params.setup_firewall
    local do_fw = not (setup_fw == false or setup_fw == 0 or setup_fw == "0" or setup_fw == "false")
    local ok, serr = wg_vps_validate_and_save(cfg, do_fw)
    if not ok then
        reply({ ok = false, error = serr, wg_vps = wg_vps_status_payload() })
        return
    end
    reply({ ok = true, wg_vps = wg_vps_status_payload() })
end

local function wg_vps_import()
    local path = trim(params.path or "")
    if not path:match("^/tmp/[%w%._%-/]+$") then
        reply({ ok = false, error = "Upload the file to /tmp first" })
        return
    end
    local text = read_file(path)
    cmd_out("rm -f " .. shq(path))
    if not text then
        reply({ ok = false, error = "Uploaded file was not found" })
        return
    end
    local conf = parse_wg_conf(text)
    if #conf.peers == 0 then
        reply({ ok = false, error = "The file has no [Peer] section" })
        return
    end
    if #conf.peers > 1 then
        reply({ ok = false, error = "The wg_vps tunnel supports one [Peer] section" })
        return
    end
    local peer = conf.peers[1]
    if not peer.endpoint_host or trim(peer.endpoint_host) == "" then
        reply({ ok = false, error = "The file has no Endpoint in [Peer]" })
        return
    end
    local ep_host = trim(peer.endpoint_host):gsub("^%[(.*)%]$", "%1")
    local cfg, err = wg_vps_validate_common(nil, {
        private_key = conf.private_key,
        addresses = conf.addresses,
        peer_public_key = peer.public_key,
        preshared_key = peer.preshared_key or "",
        endpoint_host = ep_host,
        endpoint_port = peer.endpoint_port,
        allowed_ips = peer.allowed_ips,
        persistent_keepalive = peer.keepalive or 25,
        listen_port = conf.listen_port,
        mtu = conf.mtu,
    })
    if not cfg then
        reply({ ok = false, error = err })
        return
    end
    local setup_fw = params.setup_firewall
    local do_fw = not (setup_fw == false or setup_fw == 0 or setup_fw == "0" or setup_fw == "false")
    local ok, serr = wg_vps_validate_and_save(cfg, do_fw)
    if not ok then
        reply({ ok = false, error = serr, wg_vps = wg_vps_status_payload() })
        return
    end
    reply({ ok = true, wg_vps = wg_vps_status_payload() })
end

-- ------------------------------------------------------ performance defaults

local function perf_defaults()
    local changed = {}
    if uci_get("network.globals.packet_steering") ~= "2" then
        uci_set("network.globals.packet_steering", "2")
        changed[#changed + 1] = "packet_steering=2"
    end
    if uci_get("network.globals.steering_flows") ~= "128" then
        uci_set("network.globals.steering_flows", "128")
        changed[#changed + 1] = "steering_flows=128"
    end
    if #changed > 0 then uci_commit("network") end
    local irq = trim(cmd_out("uci -q show irqbalance | grep \"=irqbalance$\" | head -n1 | cut -d. -f2 | cut -d= -f1"))
    if irq ~= "" and uci_get("irqbalance." .. irq .. ".enabled") ~= "1" then
        uci_set("irqbalance." .. irq .. ".enabled", "1")
        uci_commit("irqbalance")
        changed[#changed + 1] = "irqbalance=1"
    end
    if trim(cmd_out("[ -x /etc/init.d/irqbalance ] && /etc/init.d/irqbalance enabled && echo 1")) ~= "1" then
        cmd_out("/etc/init.d/irqbalance enable 2>&1")
        cmd_out("/etc/init.d/irqbalance restart 2>&1")
        changed[#changed + 1] = "irqbalance enabled"
    end
    reply({ ok = true, changed = changed })
end

-- ------------------------------------------- CPU load / hardware watchdog

local MONITOR_STATE = "/tmp/openhome-monitor.state"

local function irq_section()
    local sec = trim(cmd_out("uci -q show irqbalance | grep '=irqbalance$' | head -n1 | cut -d. -f2 | cut -d= -f1"))
    return sec ~= "" and sec or nil
end

local function cpu_count()
    local n = tonumber(trim(cmd_out("grep -c '^processor' /proc/cpuinfo"))) or 0
    return n > 0 and n or 1
end

local function max_temp()
    local best, zone = 0, ""
    local list = cmd_out("for z in /sys/class/thermal/thermal_zone*; do echo \"$z $(cat $z/type 2>/dev/null) $(cat $z/temp 2>/dev/null)\n\"; done")
    for line in tostring(list):gmatch("[^\n]+") do
        local _, typ, val = line:match("^(%S+)%s+(%S+)%s+(%-?%d+)$")
        if val then
            local c = tonumber(val) / 1000
            if c > best then best = c; zone = typ or "" end
        end
    end
    return best, zone
end

local function temp_state(c)
    if c >= 80 then return "Critical", "crit" end
    if c >= 70 then return "Warm", "warn" end
    return "Normal", "good"
end

local function mon_get(opt, def)
    local v = uci_get("openhome.monitor." .. opt)
    if v == "" then return def end
    return v
end

local function state_get(key)
    local txt = read_file(MONITOR_STATE) or ""
    for line in txt:gmatch("[^\n]+") do
        local k, v = line:match("^([%w_]+)=(.*)$")
        if k == key then return trim(v) end
    end
    return ""
end

local function uci_list(key)
    local out = cmd_out("uci -q get " .. shq(key) .. " 2>/dev/null")
    local items = {}
    for v in tostring(out):gmatch("%S+") do items[#items + 1] = v end
    return items
end

local function hw_status()
    local isec = irq_section()
    local function irq_get(opt, def)
        if not isec then return def end
        local v = uci_get("irqbalance." .. isec .. "." .. opt)
        if v == "" then return def end
        return v
    end
    local enabled = isec ~= nil and uci_get("irqbalance." .. isec .. ".enabled") == "1"
    local c, zone = max_temp()
    local state, sev = temp_state(c)
    local ps = uci_get("network.globals.packet_steering")
    local wd = cmd_out("ubus call system watchdog 2>/dev/null")
    local wd_status = wd:match('"status"%s*:%s*"([^"]+)"') or "unknown"
    local wd_timeout = tonumber(wd:match('"timeout"%s*:%s*(%d+)') or "") or 0
    local mon_enabled = trim(cmd_out("[ -x /etc/init.d/openhome-monitor ] && /etc/init.d/openhome-monitor enabled && echo 1")) == "1"
    local caps = hw_capabilities()
    reply({
        irqbalance_enabled = enabled,
        irqbalance_running = trim(cmd_out("pidof irqbalance")) ~= "",
        cores = cpu_count(),
        tier = caps.tier,
        mem_total_kb = caps.mem_total_kb,
        overlay_free_kb = caps.overlay_free_kb,
        capabilities = caps.capabilities,
        packet_steering = ps ~= "" and ps or "0",
        steering_mode = (ps == "1" or ps == "2") and ps or "2",
        watchdog_status = wd_status,
        watchdog_timeout = wd_timeout,
        watchdog_ok = wd_status == "running",
        temp_c = string.format("%.1f", c),
        temp_zone = zone,
        temp_state = state,
        temp_severity = sev,
        monitor_enabled = mon_enabled,
        monitor_running = trim(cmd_out("pgrep -f openhome-monitor.sh")) ~= "",
        last_alert = state_get("last_alert"),
        last_alert_at = tonumber(state_get("last_alert_at")) or 0,
        temp_warn = mon_get("temp_warn", "75"),
        temp_critical = mon_get("temp_critical", "85"),
        cpu_high = mon_get("cpu_high", "95"),
        cpu_high_secs = mon_get("cpu_high_secs", "120"),
        interval = irq_get("interval", "10"),
        deepest_cache = irq_get("deepestcache", "2"),
        banned_cpulist = irq_get("banned_cpulist", ""),
        banirq = isec and table.concat(uci_list("irqbalance." .. isec .. ".banirq"), ",") or "",
        debug = irq_get("debug", "0") == "1",
    })
end

local function hw_set_irqbalance()
    local isec = irq_section()
    if not isec then
        reply({ ok = false, error = "irqbalance is not configured on this router" })
        return
    end
    local on = params.on == true or params.on == "1" or params.on == 1
    uci_set("irqbalance." .. isec .. ".enabled", on and "1" or "0")
    local rc, out = uci_commit("irqbalance")
    if rc ~= 0 then
        reply({ ok = false, error = out ~= "" and out or "Could not save irqbalance settings" })
        return
    end
    if on then
        cmd_out("/etc/init.d/irqbalance enable 2>&1")
        cmd_out("/etc/init.d/irqbalance restart 2>&1")
    else
        cmd_out("/etc/init.d/irqbalance stop 2>&1")
        cmd_out("/etc/init.d/irqbalance disable 2>&1")
    end
    reply({ ok = true, on = on, running = trim(cmd_out("pidof irqbalance")) ~= "" })
end

local function hw_set_steering()
    local on = params.on == true or params.on == "1" or params.on == 1
    local mode = tonumber(params.mode) or 2
    if mode ~= 1 and mode ~= 2 then mode = 2 end
    if not on then mode = 0 end
    uci_set("network.globals.packet_steering", tostring(mode))
    local rc, out = uci_commit("network")
    if rc ~= 0 then
        reply({ ok = false, error = out ~= "" and out or "Could not save packet steering" })
        return
    end
    cmd_out("/etc/init.d/packet_steering reload 2>&1")
    reply({ ok = true, on = on, mode = mode, packet_steering = tostring(mode) })
end

local function digits_only(s)
    return type(s) == "string" and s:match("^%d+$") ~= nil
end

local function hw_apply_advanced()
    local isec = irq_section()
    if not isec then
        reply({ ok = false, error = "irqbalance is not configured on this router" })
        return
    end
    local interval = math.floor(tonumber(params.interval) or 10)
    if interval < 1 then interval = 1 end
    if interval > 600 then interval = 600 end
    local deepest = math.floor(tonumber(params.deepest_cache) or 2)
    if deepest < 1 then deepest = 1 end
    if deepest > 10 then deepest = 10 end

    local cpus = trim(params.banned_cpulist or "")
    cpus = cpus:gsub("%s", "")
    if cpus ~= "" and not cpus:match("^[0-9,%-,]+$") then
        reply({ ok = false, error = "Exclude CPUs must be numbers like 0,1" })
        return
    end

    local irqs = {}
    if type(params.banirq) == "table" then
        for _, v in ipairs(params.banirq) do irqs[#irqs + 1] = trim(v) end
    else
        for v in tostring(params.banirq or ""):gmatch("[^,%s]+") do irqs[#irqs + 1] = trim(v) end
    end
    for _, v in ipairs(irqs) do
        if not digits_only(v) then
            reply({ ok = false, error = "Exclude IRQs must be numbers like 45,46" })
            return
        end
    end

    local warn = math.floor(tonumber(params.temp_warn) or 75)
    local crit = math.floor(tonumber(params.temp_critical) or 85)
    if warn < 60 or warn > 90 then
        reply({ ok = false, error = "Warm alert temperature must be between 60 and 90 C" })
        return
    end
    if crit < 70 or crit > 100 then
        reply({ ok = false, error = "Critical temperature must be between 70 and 100 C" })
        return
    end
    if crit <= warn then
        reply({ ok = false, error = "Critical temperature must be higher than the warm alert" })
        return
    end
    local cpu_high = math.floor(tonumber(params.cpu_high) or 95)
    local cpu_secs = math.floor(tonumber(params.cpu_high_secs) or 120)
    if cpu_high < 50 or cpu_high > 100 then cpu_high = 95 end
    if cpu_secs < 30 or cpu_secs > 900 then cpu_secs = 120 end

    local debug_on = params.debug == true or params.debug == "1" or params.debug == 1
    uci_set("irqbalance." .. isec .. ".interval", tostring(interval))
    uci_set("irqbalance." .. isec .. ".deepestcache", tostring(deepest))
    if cpus == "" then
        uci_delete("irqbalance." .. isec .. ".banned_cpulist")
    else
        uci_set("irqbalance." .. isec .. ".banned_cpulist", cpus)
    end
    uci_set("irqbalance." .. isec .. ".debug", debug_on and "1" or "0")
    uci_delete("irqbalance." .. isec .. ".banirq")
    for _, v in ipairs(irqs) do uci_add_list("irqbalance." .. isec .. ".banirq", v) end
    local rc, out = uci_commit("irqbalance")
    if rc ~= 0 then
        reply({ ok = false, error = out ~= "" and out or "Could not save irqbalance settings" })
        return
    end

    if uci_get("openhome.monitor") == "" then uci_set("openhome.monitor", "monitor") end
    uci_set("openhome.monitor.temp_warn", tostring(warn))
    uci_set("openhome.monitor.temp_critical", tostring(crit))
    uci_set("openhome.monitor.cpu_high", tostring(cpu_high))
    uci_set("openhome.monitor.cpu_high_secs", tostring(cpu_secs))
    uci_commit("openhome")

    if uci_get("irqbalance." .. isec .. ".enabled") == "1" then
        cmd_out("/etc/init.d/irqbalance restart 2>&1")
    end
    if trim(cmd_out("[ -x /etc/init.d/openhome-monitor ] && /etc/init.d/openhome-monitor enabled && echo 1")) == "1" then
        cmd_out("/etc/init.d/openhome-monitor restart 2>&1")
    end
    reply({ ok = true, interval = interval, deepest_cache = deepest, temp_warn = warn, temp_critical = crit })
end

-- ------------------------------------- real internet reachability

local NET_STATE = "/tmp/openhome-net.state"
local NET_MAX_AGE = 8
local NET_SCRIPT = "/usr/sbin/openhome-netcheck"

local function net_state()
    local out = {}
    local txt = read_file(NET_STATE) or ""
    for line in txt:gmatch("[^\r\n]+") do
        local k, v = line:match("^([%w_]+)=(.*)$")
        if k then out[k] = trim(v) end
    end
    return out
end

local function wan_link_info()
    local raw = cmd_out("ubus call network.interface.wan status 2>/dev/null")
    local ip = raw:match('"ipv4%-address"%s*:%s*%[%s*{%s*"address"%s*:%s*"([%d%.]+)"')
        or raw:match('"address"%s*:%s*"([%d%.]+)"') or ""
    return {
        up = raw:match('"up"%s*:%s*true') ~= nil,
        device = raw:match('"l3_device"%s*:%s*"([^"]+)"')
            or raw:match('"device"%s*:%s*"([^"]+)"') or "",
        proto = raw:match('"proto"%s*:%s*"([^"]+)"') or "",
        ipv4 = ip,
        gateway = raw:match('"nexthop"%s*:%s*"([%d%.]+)"') or "",
        uptime = tonumber(raw:match('"uptime"%s*:%s*(%d+)')) or 0,
    }
end

-- Run the probe out of the request path so a slow network cannot block a page.
local function net_probe_async()
    cmd_out("( " .. NET_SCRIPT .. " >/dev/null 2>&1 & )")
end

-- OpenWrt images often omit the GNU timeout applet. Fall back to a direct run;
-- openhome-netcheck bounds its own curl calls with -m 3.
local function net_probe_sync()
    local t = trim(cmd_out("command -v timeout 2>/dev/null"))
    if t ~= "" then
        cmd_out(shq(t) .. " 6 " .. NET_SCRIPT .. " >/dev/null 2>&1")
    else
        cmd_out(NET_SCRIPT .. " >/dev/null 2>&1")
    end
end

local function net_status()
    local st = net_state()
    local checked = tonumber(st.checked_at) or 0
    if checked == 0 and trim(cmd_out("[ -x " .. NET_SCRIPT .. " ] && echo yes")) == "yes" then
        -- First view only: wait for one probe so the page has a real answer.
        net_probe_sync()
        st = net_state()
        checked = tonumber(st.checked_at) or 0
    end
    local age = checked > 0 and (now() - checked) or -1
    local stale = age < 0 or age > NET_MAX_AGE
    if stale then net_probe_async() end
    local known = checked > 0
    local reachable = known and st.reachable == "1"
    -- DNS is a separate signal. An old state file has no dns_* keys, so treat it
    -- as healthy rather than raise a false alarm.
    local dns_present = st.dns_ok ~= nil
    local dns_ok = (not dns_present) or st.dns_ok == "1"
    local dns_degraded = dns_present and reachable and st.dns_degraded == "1"
    reply({
        known = known,
        reachable = reachable,
        state = not known and "unknown" or (reachable and "online" or "offline"),
        wan = wan_link_info(),
        last_probe_ok = st.ok == "1",
        probe = st.probe or "",
        latency_ms = tonumber(st.latency_ms) or 0,
        dns_ok = dns_ok,
        dns_degraded = dns_degraded and true or false,
        dns_tier = st.dns_tier or "",
        dns_provider = st.dns_provider or "",
        dns_server = st.dns_server or "",
        dns_ms = tonumber(st.dns_ms) or 0,
        consecutive_failures = tonumber(st.fails) or 0,
        fail_threshold = 2,
        checked_at = checked,
        age_s = age,
        stale = stale,
    })
end

-- ------------------------------------------------------------------ QoS per-device (openhome_qos)

parse_qos_config = function()
    local devices = {}
    local f = io.open("/etc/config/openhome_qos", "r")
    if not f then return devices end
    local content = f:read("*a")
    f:close()
    local cur = nil
    for line in content:gmatch("[^\r\n]+") do
        if line:match("^config qos ") then
            if cur then table.insert(devices, cur) end
            cur = { mac = nil, down = 0, up = 0, prio = "medium" }
        elseif cur then
            local k, v = line:match("^%s*option ([%w_]+) '(.*)'$")
            if k then cur[k] = v end
        end
    end
    if cur then table.insert(devices, cur) end
    for _, d in ipairs(devices) do
        d.down = tonumber(d.down) or 0
        d.up = tonumber(d.up) or 0
    end
    return devices
end

local function write_qos_config(devices)
    local lines = {}
    for _, d in ipairs(devices) do
        table.insert(lines, "config qos 'device'")
        table.insert(lines, "\toption mac '" .. tostring(d.mac) .. "'")
        table.insert(lines, "\toption down '" .. tostring(d.down) .. "'")
        table.insert(lines, "\toption up '" .. tostring(d.up) .. "'")
        table.insert(lines, "\toption prio '" .. tostring(d.prio) .. "'")
        table.insert(lines, "")
    end
    local f = io.open("/etc/config/openhome_qos", "w")
    if f then
        f:write(table.concat(lines, "\n"))
        f:close()
    end
end

-- Per-MAC live rx/tx from /tmp/clientmonitor_live.json (speeds/wifi tables)
local function read_live_speeds()
    local speeds = {}
    local f = io.open("/tmp/clientmonitor_live.json", "r")
    if not f then return speeds end
    local content = f:read("*a")
    f:close()
    if not content or content == "" then return speeds end
    local ok, parsed = pcall(json.parse, content)
    if not ok or type(parsed) ~= "table" then return speeds end
    local src = parsed.speeds or parsed.wifi or parsed
    if type(src) ~= "table" then return speeds end
    for mac, s in pairs(src) do
        if type(s) == "table" then
            speeds[mac] = { rx = tonumber(s.rx) or 0, tx = tonumber(s.tx) or 0 }
        end
    end
    return speeds
end

local function neigh_entries()
    local entries = {}
    local p = io.popen("ip neigh show 2>/dev/null")
    if not p then return entries end
    for line in p:lines() do
        local ip, iface, mac, state = line:match("^(%S+)%s+dev%s+(%S+)%s+lladdr%s+([0-9a-fA-F:]+)%s*(%S*)")
        if ip and mac and iface == "br-lan" and not ip:find(":", 1, true) then
            mac = mac:lower()
            -- Only REACHABLE/DELAY/PROBE count as live at the neighbor
            -- layer (same as Client Monitor). STALE does not.
            local active = state == "REACHABLE" or state == "DELAY" or state == "PROBE"
            table.insert(entries, { ip = ip, mac = mac, state = state, active = active })
        end
    end
    p:close()
    return entries
end

local function load_blocked_set()
    local set = {}
    local content = read_file("/etc/clientmonitor_blocked.json")
    if content and content ~= "" then
        local ok, parsed = pcall(json.parse, content)
        if ok and type(parsed) == "table" then
            for mac in pairs(parsed) do set[tostring(mac):lower()] = true end
        end
    end
    return set
end

-- Live signals for online determination, collected exactly as Client
-- Monitor's getClients does (the Network Map's source of truth):
-- iw station dump + hostapd get_clients, bridge FDB via brctl, and the
-- kernel neighbor table on br-lan.
local function online_signals()
    local sig = {
        wifi_sta = {},
        wifi_online = {},
        br_sta = {},
        neigh_online = {},
        neigh_failed = {},
    }
    local p_iw = io.popen("for dev in $(iw dev 2>/dev/null | awk '/Interface/{i=$2} /type AP/{print i}'); do iw dev \"$dev\" station dump 2>/dev/null; done", "r")
    if p_iw then
        local cur_mac = nil
        for line in p_iw:lines() do
            local m = line:match("^Station%s+([%x:]+)")
            if m then
                cur_mac = m:lower()
                sig.wifi_sta[cur_mac] = { inactive_ms = 999999 }
                sig.wifi_online[cur_mac] = true
            elseif cur_mac then
                local inact = line:match("inactive time:%s+(%d+)%s+ms")
                if inact then
                    sig.wifi_sta[cur_mac].inactive_ms = tonumber(inact) or 0
                    cur_mac = nil
                end
            end
        end
        p_iw:close()
    end
    local p_wifi = io.popen("for ap in $(ubus list 'hostapd.*'); do ubus call $ap get_clients 2>/dev/null; done", "r")
    if p_wifi then
        local wifi_str = p_wifi:read("*a") or ""
        p_wifi:close()
        if wifi_str ~= "" then
            for block in wifi_str:gmatch("%b{}") do
                local ok, res = pcall(json.parse, block)
                if ok and type(res) == "table" and type(res.clients) == "table" then
                    for wmac in pairs(res.clients) do
                        local lwmac = tostring(wmac):lower()
                        sig.wifi_online[lwmac] = true
                        if not sig.wifi_sta[lwmac] then
                            sig.wifi_sta[lwmac] = { inactive_ms = 0 }
                        end
                    end
                end
            end
        end
    end
    local p_br = io.popen("brctl showmacs br-lan 2>/dev/null", "r")
    if p_br then
        for line in p_br:lines() do
            local port, bmac, is_loc, age = line:match("^%s*(%d+)%s+([%x:]+)%s+(%a+)%s+([%d%.]+)")
            if bmac and is_loc == "no" then
                local p_num = tonumber(port) or 0
                sig.br_sta[bmac:lower()] = {
                    is_wired = (p_num >= 1 and p_num <= 4),
                    age = tonumber(age) or 999,
                }
            end
        end
        p_br:close()
    end
    local p_neigh = io.popen("ip -4 neigh show dev br-lan 2>/dev/null", "r")
    if p_neigh then
        for line in p_neigh:lines() do
            local nip = line:match("^(%d+%.%d+%.%d+%.%d+)")
            local state = line:match("(%u+)%s*$")
            if nip and state then
                if state == "REACHABLE" or state == "DELAY" or state == "PROBE" then
                    sig.neigh_online[nip] = true
                elseif state == "FAILED" or state == "INCOMPLETE" then
                    sig.neigh_failed[nip] = true
                end
            end
        end
        p_neigh:close()
    end
    return sig
end

-- Client Monitor's definitive online rules (getClients), applied per MAC:
-- blocked or FAILED neighbor -> offline; recent Wi-Fi activity -> online;
-- recent wired bridge frame -> online; REACHABLE/DELAY/PROBE neighbor
-- (unless Wi-Fi/bridge shows long inactivity) -> online; associated
-- Wi-Fi station with a very recent bridge frame -> online. Everything
-- else -- including STALE neighbors and unexpired-but-idle DHCP leases --
-- is offline.
local function is_client_online(mac, ip, sig, blocked)
    if blocked[mac] then return false end
    if ip ~= "" and sig.neigh_failed[ip] then return false end
    if sig.wifi_sta[mac] and sig.wifi_sta[mac].inactive_ms < 30000 then return true end
    if sig.br_sta[mac] and sig.br_sta[mac].is_wired and sig.br_sta[mac].age < 30 then return true end
    if ip ~= "" and sig.neigh_online[ip] then
        if sig.wifi_sta[mac] and sig.wifi_sta[mac].inactive_ms >= 35000 then
            return false
        elseif sig.br_sta[mac] and sig.br_sta[mac].is_wired and sig.br_sta[mac].age >= 45 then
            return false
        end
        return true
    end
    if sig.wifi_online[mac] and sig.br_sta[mac] and sig.br_sta[mac].age < 15 then return true end
    return false
end

-- Discover MAC -> {ip, name, active}. DHCP leases and /proc/net/arp only
-- enrich ip/name; `active` comes solely from is_client_online() above,
-- so idle devices with unexpired leases are correctly inactive.
local function discover_devices()
    local found = {}
    local f = io.open("/tmp/dhcp.leases", "r")
    if f then
        for line in f:lines() do
            local _, mac, ip, name = line:match("^%s*(%S+)%s+([0-9a-fA-F:]+)%s+(%S+)%s+(%S+)")
            if mac then
                mac = mac:lower()
                if not found[mac] then
                    found[mac] = { ip = ip, name = name, active = false }
                elseif ip and not found[mac].ip then
                    found[mac].ip = ip
                end
            end
        end
        f:close()
    end
    local f_arp = io.open("/proc/net/arp", "r")
    if f_arp then
        for line in f_arp:lines() do
            local a_ip, _, a_mac, a_dev = line:match("(%d+%.%d+%.%d+%.%d+)%s+%w+%s+(%w+)%s+([%x:]+)%s+[%*%s]+%s+(%S+)")
            if a_ip and a_mac and a_dev == "br-lan" then
                local mac = a_mac:lower()
                if mac ~= "00:00:00:00:00:00" then
                    if not found[mac] then
                        found[mac] = { ip = a_ip, name = nil, active = false }
                    elseif not found[mac].ip then
                        found[mac].ip = a_ip
                    end
                end
            end
        end
        f_arp:close()
    end
    for _, e in ipairs(neigh_entries()) do
        if not found[e.mac] then
            found[e.mac] = { ip = e.ip, name = nil, active = false }
        elseif e.ip and not found[e.mac].ip then
            found[e.mac].ip = e.ip
        end
    end
    local sig = online_signals()
    for mac in pairs(sig.wifi_online) do
        if not found[mac] then found[mac] = { ip = nil, name = nil, active = false } end
    end
    for mac in pairs(sig.br_sta) do
        if not found[mac] then found[mac] = { ip = nil, name = nil, active = false } end
    end
    local blocked = load_blocked_set()
    for mac, d in pairs(found) do
        d.active = is_client_online(mac, d.ip or "", sig, blocked)
    end
    return found
end

local function lookup_ip(mac)
    for _, e in ipairs(neigh_entries()) do
        if e.mac == mac then return e.ip end
    end
    return ""
end

local function clean_device_name(n)
    if not n then return nil end
    local s = trim(tostring(n)):gsub("%.lan$", "")
    if s == "" or s == "*" then return nil end
    return s
end

-- Name sources for display labels, mirroring how Network Map / Client
-- Monitor resolve devices: user-assigned Client Monitor names
-- (/etc/clientmonitor_names.json, keyed by MAC), static DHCP hosts from
-- UCI (/etc/config/dhcp @host sections), /tmp/dhcp.leases, dnsmasq host
-- entries (/etc/hosts and /tmp/hosts/*), and luci-rpc HostHints.
-- Lookup order in resolve_device_name(): custom name by MAC, then by IP
-- (static lease -> DHCP lease -> hosts file -> HostHints), then by MAC
-- (static lease -> DHCP lease -> HostHints), then the IP, then the MAC.
local function load_name_sources()
    local src = { by_ip = {}, by_mac = {}, custom = {} }
    local function set_absent(t, k, v)
        if k and k ~= "" and v and not t[k] then t[k] = v end
    end
    local names_content = read_file("/etc/clientmonitor_names.json")
    if names_content and names_content ~= "" then
        local ok, parsed = pcall(json.parse, names_content)
        if ok and type(parsed) == "table" then
            for mac, v in pairs(parsed) do
                if type(v) == "string" then
                    local n = clean_device_name(v)
                    if n then src.custom[tostring(mac):lower()] = n end
                end
            end
        end
    end
    local sections = {}
    for line in cmd_out("uci -q show dhcp 2>/dev/null"):gmatch("[^\r\n]+") do
        local sec, k, v = line:match("^dhcp%.([^%.]+)%.([%w_]+)='(.*)'$")
        if sec and k and v then
            sections[sec] = sections[sec] or {}
            sections[sec][k] = v
        end
    end
    for _, s in pairs(sections) do
        local n = clean_device_name(s.name)
        if n then
            set_absent(src.by_ip, s.ip, n)
            if s.mac then set_absent(src.by_mac, s.mac:lower(), n) end
        end
    end
    local f = io.open("/tmp/dhcp.leases", "r")
    if f then
        for line in f:lines() do
            local _, mac, ip, name = line:match("^%s*(%S+)%s+([0-9a-fA-F:]+)%s+(%S+)%s+(%S+)")
            local n = clean_device_name(name)
            if n and mac then
                set_absent(src.by_ip, ip, n)
                set_absent(src.by_mac, mac:lower(), n)
            end
        end
        f:close()
    end
    for line in cmd_out("cat /etc/hosts /tmp/hosts/* 2>/dev/null"):gmatch("[^\r\n]+") do
        local ip, rest = line:match("^(%d+%.%d+%.%d+%.%d+)%s+(.+)$")
        if ip then
            local chosen = nil
            for alias in rest:gmatch("%S+") do
                if not alias:match("%.lan$") then
                    chosen = clean_device_name(alias)
                    break
                elseif not chosen then
                    chosen = clean_device_name(alias)
                end
            end
            set_absent(src.by_ip, ip, chosen)
        end
    end
    local hints_raw = cmd_out("ubus call luci-rpc getHostHints 2>/dev/null")
    if hints_raw ~= "" then
        local ok, hints = pcall(json.parse, hints_raw)
        if ok and type(hints) == "table" then
            for mac, hint in pairs(hints) do
                if type(hint) == "table" then
                    local n = clean_device_name(hint.name or hint.host)
                    if n then
                        set_absent(src.by_mac, tostring(mac):lower(), n)
                        set_absent(src.by_ip, hint.ipv4, n)
                        set_absent(src.by_ip, hint.ipaddr, n)
                        if type(hint.ipaddrs) == "table" then
                            for _, hip in ipairs(hint.ipaddrs) do
                                set_absent(src.by_ip, hip, n)
                            end
                        end
                    end
                end
            end
        end
    end
    return src
end

local function resolve_device_name(mac, ip, src)
    local n = src.custom[mac]
    if n then return n end
    if ip ~= "" then
        n = src.by_ip[ip]
        if n then return n end
    end
    n = src.by_mac[mac]
    if n then return n end
    if ip ~= "" then return ip end
    return mac
end

local function qos_devices()
    local cfg = parse_qos_config()
    local bymac = {}
    local configured = {}
    local order = {}
    for _, d in ipairs(cfg) do
        if d.mac then
            local key = tostring(d.mac):lower()
            if key ~= "" and not bymac[key] then
                bymac[key] = d
                configured[key] = true
                table.insert(order, key)
            end
        end
    end
    local disc = discover_devices()
    -- Add currently active/connected devices that are not yet configured.
    -- Configured rules above are kept in the list even when the device is
    -- offline, so persistent MAC-keyed rules stay visible and editable.
    local extra = {}
    for mac, info in pairs(disc) do
        if info.active then table.insert(extra, mac) end
    end
    table.sort(extra)
    for _, mac in ipairs(extra) do
        if not bymac[mac] then
            bymac[mac] = { mac = mac, down = 0, up = 0, prio = "medium" }
            table.insert(order, mac)
        end
    end
    local speeds = read_live_speeds()
    local name_sources = load_name_sources()
    local out = {}
    for _, mac in ipairs(order) do
        local d = bymac[mac]
        local ip = (disc[mac] and disc[mac].ip) or lookup_ip(mac) or ""
        local hostname = clean_device_name((disc[mac] and disc[mac].name) or nil)
        local display_name = resolve_device_name(mac, ip, name_sources)
        local rx, tx = 0, 0
        local s = speeds[mac] or speeds[mac:upper()] or speeds[mac:lower()]
        if s then rx = s.rx; tx = s.tx end
        table.insert(out, {
            mac = mac,
            ip = ip,
            name = display_name,
            label = display_name,
            hostname = hostname,
            rx = rx,
            tx = tx,
            down = tonumber(d.down) or 0,
            up = tonumber(d.up) or 0,
            prio = d.prio or "medium",
            active = (disc[mac] and disc[mac].active) or false,
            configured = configured[mac] or false,
        })
    end
    reply({ devices = out })
end

local function qos_get()
    reply({ devices = parse_qos_config() })
end

local function qos_apply()
    local rc, out = qos_apply_internal()
    if rc ~= 0 then
        reply({ ok = false, error = "Per-device QoS apply failed (rc=" .. rc .. ")", output = out })
        return
    end
    reply({ ok = true, note = "applied" })
end

local function valid_nonneg_int(v)
    local n = tonumber(v)
    return n ~= nil and n >= 0 and n == math.floor(n)
end

local function qos_set_device()
    if not params.mac then
        reply({ ok = false, error = "mac required" })
        return
    end
    local mac = tostring(params.mac):lower()
    if not mac:match("^%x%x:%x%x:%x%x:%x%x:%x%x:%x%x$") then
        reply({ ok = false, error = "Invalid MAC address" })
        return
    end
    if params.prio ~= nil then
        local p = tostring(params.prio):lower()
        if p ~= "high" and p ~= "medium" and p ~= "low" then
            reply({ ok = false, error = "Invalid priority (expected high, medium or low)" })
            return
        end
    end
    if params.down ~= nil and not valid_nonneg_int(params.down) then
        reply({ ok = false, error = "down must be a non-negative integer (Mbps)" })
        return
    end
    if params.up ~= nil and not valid_nonneg_int(params.up) then
        reply({ ok = false, error = "up must be a non-negative integer (Mbps)" })
        return
    end
    local devices = parse_qos_config()
    local found = false
    for _, d in ipairs(devices) do
        if d.mac and tostring(d.mac):lower() == mac then
            d.mac = mac
            if params.down ~= nil then d.down = math.floor(tonumber(params.down)) end
            if params.up ~= nil then d.up = math.floor(tonumber(params.up)) end
            if params.prio ~= nil then d.prio = tostring(params.prio):lower() end
            found = true
            break
        end
    end
    if not found then
        table.insert(devices, {
            mac = mac,
            down = params.down ~= nil and math.floor(tonumber(params.down)) or 0,
            up = params.up ~= nil and math.floor(tonumber(params.up)) or 0,
            prio = tostring(params.prio or "medium"):lower(),
        })
    end
    write_qos_config(devices)
    local ok, note = apply_offloading(shaping_needed())
    if not ok then
        reply({ ok = false, error = note, offload = note })
        return
    end
    local rc, out = qos_apply_internal()
    if rc ~= 0 then
        reply({ ok = false, error = "Per-device QoS apply failed (rc=" .. rc .. ")", output = out, offload = note })
        return
    end
    reply({ ok = true, offload = note })
end

local function qos_remove_device()
    if not params.mac then
        reply({ ok = false, error = "mac required" })
        return
    end
    local mac = tostring(params.mac):lower()
    local devices = parse_qos_config()
    local out = {}
    for _, d in ipairs(devices) do
        if not d.mac or tostring(d.mac):lower() ~= mac then table.insert(out, d) end
    end
    write_qos_config(out)
    local ok, note = apply_offloading(shaping_needed())
    if not ok then
        reply({ ok = false, error = note, offload = note })
        return
    end
    local rc, out2 = qos_apply_internal()
    if rc ~= 0 then
        reply({ ok = false, error = "Per-device QoS apply failed (rc=" .. rc .. ")", output = out2, offload = note })
        return
    end
    reply({ ok = true, removed = mac, offload = note })
end

-- ------------------------------------------- extra feature packages
-- Seven installed feature packages (conntrack is excluded on purpose because
-- Client Monitor uses it in the background).
local EXTRA_PKGS = {
    { id = "https-dns-proxy", pkg = "https-dns-proxy", init = "https-dns-proxy",
      patterns = { "[/]usr/sbin/https-dns-proxy" } },
    { id = "adblock-fast", pkg = "adblock-fast", init = "adblock-fast",
      patterns = { "[/]usr/sbin/adblock-fast" }, oneshot = true,
      uci = { cfg = "adblock-fast", sec = "config", opt = "enabled", stype = "adblock-fast" } },
    { id = "luci-app-adblock-fast", pkg = "luci-app-adblock-fast", ui_only = true },
    { id = "mwan3", pkg = "mwan3", init = "mwan3",
      patterns = { "[/]usr/sbin/mwan3track", "[/]usr/sbin/mwan3rtmon" } },
    { id = "banip", pkg = "banip", init = "banip",
      patterns = { "[/]usr/bin/banip-service.sh" },
      uci = { cfg = "banip", sec = "global", opt = "ban_enabled", stype = "banip" } },
    { id = "miniupnpd-nftables", pkg = "miniupnpd-nftables", init = "miniupnpd",
      patterns = { "[/]usr/sbin/miniupnpd" },
      uci = { cfg = "upnpd", sec = "config", opt = "enabled", stype = "upnpd" } },
    { id = "minidlna", pkg = "minidlna", init = "minidlna",
      patterns = { "[/]usr/sbin/minidlna" },
      uci = { cfg = "minidlna", sec = "config", opt = "enabled", stype = "minidlna" } },
}

local function extra_uci_section(spec)
    if not spec.uci then return nil end
    local cfg, sec = spec.uci.cfg, spec.uci.sec
    if uci_get(cfg .. "." .. sec) ~= "" then return sec end
    local found = trim(cmd_out("uci -q show " .. shq(cfg)
        .. " | grep " .. shq("=" .. spec.uci.stype .. "$")
        .. " | head -n1 | cut -d. -f2 | cut -d= -f1"))
    if found ~= "" then return found end
    return sec
end

local function extra_pkgs_status()
    local list = {}
    for _, spec in ipairs(EXTRA_PKGS) do
        local installed = package_present(spec.pkg)
        local enabled, running = false, false
        local state = "missing"
        if installed then
            if spec.ui_only then
                state = "installed"
            else
                local init = "/etc/init.d/" .. spec.init
                local init_enabled = trim(cmd_out("[ -x " .. init .. " ] && " .. init
                    .. " enabled >/dev/null 2>&1 && echo 1")) == "1"
                if spec.uci then
                    local sec = extra_uci_section(spec)
                    enabled = init_enabled and uci_get(spec.uci.cfg .. "." .. sec .. "." .. spec.uci.opt) == "1"
                else
                    enabled = init_enabled
                end
                for _, pat in ipairs(spec.patterns or {}) do
                    if trim(cmd_out("pgrep -f " .. shq(pat) .. " 2>/dev/null")) ~= "" then
                        running = true
                        break
                    end
                end
                if not enabled then
                    state = "disabled"
                elseif spec.oneshot then
                    state = "enabled"
                elseif running then
                    state = "running"
                else
                    state = "enabled"
                end
            end
        end
        list[#list + 1] = {
            id = spec.id,
            package = spec.pkg,
            installed = installed,
            enabled = enabled,
            running = running,
            ui_only = spec.ui_only == true,
            state = state,
        }
    end
    reply({ packages = list })
end

local function extra_pkgs_toggle()
    local id = trim(params.id or "")
    local spec
    for _, s in ipairs(EXTRA_PKGS) do
        if s.id == id then spec = s; break end
    end
    if not spec then
        reply({ ok = false, error = "Unknown package" })
        return
    end
    if spec.ui_only then
        reply({ ok = false, error = "This package is a LuCI web page and has no service to toggle." })
        return
    end
    if not package_present(spec.pkg) then
        reply({ ok = false, error = "Package is not installed" })
        return
    end
    local on = params.on == true or params.on == "1" or params.on == 1
    local init = "/etc/init.d/" .. spec.init
    if trim(cmd_out("[ -x " .. init .. " ] && echo 1")) ~= "1" then
        reply({ ok = false, error = "Init script is missing: " .. init })
        return
    end
    if spec.uci then
        local sec = extra_uci_section(spec)
        uci_set(spec.uci.cfg .. "." .. sec .. "." .. spec.uci.opt, on and "1" or "0")
        local rc, out = uci_commit(spec.uci.cfg)
        if rc ~= 0 then
            reply({ ok = false, error = out ~= "" and out or "Could not save package config" })
            return
        end
    end
    if on then
        cmd_out(init .. " enable >/dev/null 2>&1")
        local rc, out = cmd_rc(init .. " restart 2>&1")
        if rc ~= 0 then
            reply({ ok = false, error = "Service restart failed: " .. trim(out) })
            return
        end
    else
        cmd_out(init .. " stop >/dev/null 2>&1")
        cmd_out(init .. " disable >/dev/null 2>&1")
    end
    reply({ ok = true, id = id, on = on })
end

-- ------------------------------------------------------------------ GitHub OTA Auto-Updater

local OTA_CONF = "/etc/openhome_update.conf"
local OTA_STATE = "/tmp/openhome_ota_state"
local OTA_LOCK = "/var/lock/openhome-ota.lock"
local OTA_CRON_BIN = "/usr/local/sbin/openhome-daily-update.sh"

local function parse_kv(path)
    local t = {}
    local c = read_file(path)
    if not c then return t end
    for line in c:gmatch("[^\r\n]+") do
        local k, v = line:match("^([%w_]+)=(.*)$")
        if k then t[k] = trim(v) end
    end
    return t
end

local function ota_cron_schedule()
    local c = read_file("/etc/crontabs/root") or ""
    for line in c:gmatch("[^\r\n]+") do
        if line:find("openhome-daily-update.sh", 1, true) or line:find("openhome-daily-update.sh", 1, true) then
            if line:match("^0%s+%*/6%s+") then return "6h", line end
            if line:match("^0%s+%*/12%s+") then return "12h", line end
            return "daily", line
        end
    end
    return "6h", ""
end

local function build_ota_status()
    local cfg = parse_kv(OTA_CONF)
    local st = parse_kv(OTA_STATE)
    local local_sha = trim(read_file("/etc/openhome_version") or "")
    if local_sha == "" then local_sha = "local" end
    local ver_date = trim(read_file("/usr/local/share/openhome/version") or "")
    local sched, cron_line = ota_cron_schedule()
    local remote_sha = trim(st.remote_sha or "")
    local running = trim(cmd_out("[ -d " .. OTA_LOCK .. " ] && echo 1")) == "1"
    local update_avail = (st.update_available == "1") and (remote_sha ~= "" and remote_sha ~= local_sha) and (st.legacy_layout ~= "1")
    local state = running and (st.state or "applying") or (st.state or "idle")
    if not running and (state == "downloading" or state == "applying") then state = "idle" end
    local has_rollback = trim(cmd_out("[ -f /etc/openhome/previous.tar.gz ] && echo 1")) == "1"
    local auto_on = (cfg.auto_update == nil or cfg.auto_update == "" or cfg.auto_update == "1" or cfg.auto_update == "true" or cfg.auto_update == "on")
    return {
        ok = true,
        auto_update = auto_on,
        repo = (cfg.repo and cfg.repo ~= "") and cfg.repo or "smazumdar261-IN/openhome-os",
        branch = (cfg.branch and cfg.branch ~= "") and cfg.branch or "main",
        schedule = sched,
        cron_line = cron_line,
        local_sha = local_sha,
        remote_sha = remote_sha,
        installed_version = ver_date ~= "" and ver_date or "unknown",
        update_available = update_avail,
        legacy_layout = st.legacy_layout == "1",
        has_rollback = has_rollback,
        running = running,
        state = state,
        last_status = st.last_status or "",
        last_check = tonumber(st.last_check) or 0,
        message = st.message or "",
    }
end

local function ota_status()
    reply(build_ota_status())
end

local function ota_check()
    if trim(cmd_out("[ -x " .. OTA_CRON_BIN .. " ] && echo 1")) ~= "1" then
        reply({ ok = false, error = "Auto-updater script not installed" })
        return
    end
    cmd_out("sh " .. OTA_CRON_BIN .. " --check-only >/tmp/openhome_ota.log 2>&1")
    reply(build_ota_status())
end

local function ota_apply()
    if trim(cmd_out("[ -x " .. OTA_CRON_BIN .. " ] && echo 1")) ~= "1" then
        reply({ ok = false, error = "Auto-updater script not installed" })
        return
    end
    cmd_out("( sh " .. OTA_CRON_BIN .. " --force >/tmp/openhome_ota.log 2>&1 & )")
    reply({ ok = true, started = true })
end

local function ota_rollback()
    if trim(cmd_out("[ -f /etc/openhome/previous.tar.gz ] && [ -x /usr/local/sbin/openhome-restore-previous.sh ] && echo 1")) ~= "1" then
        reply({ ok = false, error = "No previous snapshot available to restore" })
        return
    end
    cmd_out("( sh /usr/local/sbin/openhome-restore-previous.sh >/tmp/openhome_ota.log 2>&1 & )")
    reply({ ok = true, started = true })
end

local function ota_config()
    local cfg = parse_kv(OTA_CONF)
    if params.auto_update ~= nil then
        local on = (params.auto_update == true or params.auto_update == "1" or params.auto_update == 1)
        cfg.auto_update = on and "1" or "0"
    elseif not cfg.auto_update then
        cfg.auto_update = "1"
    end
    cfg.repo = (cfg.repo and cfg.repo ~= "") and cfg.repo or "smazumdar261-IN/openhome-os"
    if params.branch and trim(params.branch) ~= "" then
        local br = trim(params.branch)
        if not br:match("^[A-Za-z0-9._/%-]+$") then
            reply({ ok = false, error = "Invalid branch name" })
            return
        end
        cfg.branch = br
    elseif not cfg.branch or cfg.branch == "" then
        cfg.branch = "main"
    end
    local ok = write_file(OTA_CONF, string.format("auto_update=%s\nrepo=%s\nbranch=%s\n", cfg.auto_update, cfg.repo, cfg.branch))
    if not ok then
        reply({ ok = false, error = "Failed to write " .. OTA_CONF })
        return
    end
    local sched = trim(params.schedule or "")
    if sched == "6h" or sched == "12h" or sched == "daily" then
        local expr = (sched == "6h") and "0 */6 * * *" or ((sched == "12h") and "0 */12 * * *" or "0 4 * * *")
        local new_line = expr .. " " .. OTA_CRON_BIN .. " >/dev/null 2>&1"
        local cur = read_file("/etc/crontabs/root") or ""
        local out = {}
        for line in cur:gmatch("[^\r\n]+") do
            if not line:find("openhome-daily-update.sh", 1, true) and not line:find("openhome-daily-update.sh", 1, true) then
                table.insert(out, line)
            end
        end
        table.insert(out, new_line)
        write_file("/etc/crontabs/root", table.concat(out, "\n") .. "\n")
        cmd_out("/etc/init.d/cron restart >/dev/null 2>&1 || true")
    end
    reply(build_ota_status())
end

local function net_history()
    local samples = {}
    local raw = read_file("/tmp/openhome-net-history.log") or ""
    for line in raw:gmatch("[^\r\n]+") do
        local ts, ok, reach, lat, dok, dms, probe = line:match("^(%d+)\t(%d+)\t(%d+)\t([%d%-]+)\t(%d+)\t([%d%-]+)\t?(.*)$")
        if ts then
            samples[#samples + 1] = {
                ts = tonumber(ts) or 0,
                ok = ok == "1",
                reachable = reach == "1",
                latency_ms = tonumber(lat) or 0,
                dns_ok = dok == "1",
                dns_ms = tonumber(dms) or 0,
                probe = probe or "",
            }
        end
    end
    local outages = {}
    local oraw = read_file("/tmp/openhome-outages.log") or ""
    for line in oraw:gmatch("[^\r\n]+") do
        local ts, kind, msg = line:match("^(%d+)\t([%w_]+)|(.*)$")
        if ts then
            outages[#outages + 1] = { ts = tonumber(ts) or 0, kind = kind, message = msg or "" }
        end
    end
    -- Newest outages first
    local rev = {}
    for i = #outages, 1, -1 do rev[#rev + 1] = outages[i] end
    reply({ ok = true, samples = samples, outages = rev })
end

local function latency_probes()
    local cache_path = "/tmp/openhome-latency.json"
    local now = os.time()
    local raw_c = read_file(cache_path)
    if raw_c and raw_c ~= "" then
        local cached = parse_json and parse_json(raw_c) or nil
        if not cached then
            local okj, cj = pcall(require, "luci.jsonc")
            if okj and cj then cached = cj.parse(raw_c) end
        end
        if cached and type(cached.at) == "number" and (now - cached.at) < 25 and type(cached.probes) == "table" then
            reply({ ok = true, at = cached.at, cached = true, probes = cached.probes })
            return
        end
    end
    local gw = trim(cmd_out("ip -4 route show default 2>/dev/null | awk '{for(i=1;i<=NF;i++) if($i==\"via\"){print $(i+1); exit}}'") or "")
    local targets, seen = {}, {}
    local function add_t(id, label, host)
        if #targets >= 5 or not id or not host or host == "" or seen[id] then return end
        seen[id] = true
        targets[#targets + 1] = { id = id, label = label, host = host }
    end
    local function map_dns_ip(ip)
        if ip == "1.1.1.1" or ip == "1.0.0.1" then return "cloudflare", "Cloudflare", ip end
        if ip == "8.8.8.8" or ip == "8.8.4.4" then return "google", "Google", ip end
        if ip == "9.9.9.9" or ip == "149.112.112.112" then return "quad9", "Quad9", ip end
        if ip == "94.140.14.14" or ip == "94.140.15.15" then return "adguard", "AdGuard", ip end
        if ip:match("^192%.168%.") or ip:match("^10%.") or ip:match("^172%.1[6-9]%.") or ip:match("^172%.2%d%.") or ip:match("^172%.3[01]%.") then
            return "adguard", "AdGuard", ip
        end
        return nil
    end
    local function map_flow_ip(ip)
        if ip:match("^57%.144%.") or ip:match("^157%.240%.") or ip:match("^31%.13%.") or ip:match("^129%.134%.") then return "meta", "Meta", ip end
        if ip:match("^149%.154%.") or ip:match("^91%.108%.") then return "telegram", "Telegram", ip end
        if ip:match("^142%.250%.") or ip:match("^142%.251%.") or ip:match("^172%.217%.") or ip:match("^216%.58%.") then return "google", "Google", ip end
        if ip:match("^104%.1[6-9]%.") or ip:match("^104%.2%d%.") or ip:match("^104%.3[01]%.") or ip:match("^172%.6[4-9]%.") then return "cloudflare", "Cloudflare", ip end
        if ip:match("^140%.82%.") or ip:match("^192%.30%.25[2-5]%.") then return "github", "GitHub", ip end
        if ip:match("^17%.") then return "apple", "Apple", ip end
        if ip:match("^13%.107%.") or ip:match("^20%.") or ip:match("^40%.") then return "microsoft", "Microsoft", ip end
        return nil
    end
    -- 1. ISP Gateway
    add_t("gw", "Gateway", (gw ~= "" and gw or "192.168.1.1"))
    -- 2. User's active/configured DNS servers (dnsmasq + resolv.conf.auto)
    local dns_list = trim(cmd_out("uci -q get dhcp.@dnsmasq[0].server; grep -h '^nameserver ' /tmp/resolv.conf.d/resolv.conf.auto /tmp/resolv.conf.auto 2>/dev/null | awk '{print $2}'") or "")
    for line in dns_list:gmatch("[^\r\n%s]+") do
        local ip = line:match("(%d+%.%d+%.%d+%.%d+)")
        if ip and ip ~= "127.0.0.1" then
            local id, lbl, host = map_dns_ip(ip)
            if id then add_t(id, lbl, host) end
        end
    end
    if (cmd_out("uci -q get openhome_dns.main.preset 2>/dev/null") or ""):match("nextdns") then
        add_t("nextdns", "NextDNS", "dns.nextdns.io")
    end
    -- 3. Top external providers actually reached by user's devices (from live conntrack)
    local ct_counts, ct_sample = {}, {}
    local ct_raw = read_file("/proc/net/nf_conntrack") or ""
    for line in ct_raw:gmatch("[^\r\n]+") do
        local dst = line:match("dst=(%d+%.%d+%.%d+%.%d+)")
        if dst then
            local id, lbl, host = map_flow_ip(dst)
            if id and not seen[id] then
                ct_counts[id] = (ct_counts[id] or 0) + 1
                if not ct_sample[id] then ct_sample[id] = { lbl = lbl, host = host } end
            end
        end
    end
    local sorted_ids = {}
    for id in pairs(ct_counts) do sorted_ids[#sorted_ids + 1] = id end
    table.sort(sorted_ids, function(a, b) return ct_counts[a] > ct_counts[b] end)
    for _, id in ipairs(sorted_ids) do
        add_t(id, ct_sample[id].lbl, ct_sample[id].host)
    end
    -- 4. Neutral DNS fallbacks only if fewer than 5 targets found
    add_t("cloudflare", "Cloudflare", "1.1.1.1")
    add_t("google", "Google", "8.8.8.8")
    add_t("quad9", "Quad9", "9.9.9.9")
    add_t("adguard", "AdGuard", "94.140.14.14")
    -- Run all 5 single-packet probes in parallel via sh background jobs (max ~1.2s total)
    local tmpd = "/tmp/openhome-lp.$$"
    cmd_out("mkdir -p " .. shq(tmpd))
    for _, t in ipairs(targets) do
        local outf = tmpd .. "/" .. t.id
        cmd_out("(ping -c 1 -W 1 " .. shq(t.host) .. " 2>/dev/null | sed -n 's/.*time=\\([0-9.]*\\).*/\\1/p' | head -n 1 > " .. shq(outf) .. ") &")
    end
    cmd_out("wait")
    local probes = {}
    for _, t in ipairs(targets) do
        local v = trim(read_file(tmpd .. "/" .. t.id) or "")
        local ms = tonumber(v)
        probes[#probes + 1] = {
            id = t.id,
            label = t.label,
            host = t.host,
            latency_ms = ms,
            lost = (ms == nil),
        }
    end
    cmd_out("rm -rf " .. shq(tmpd))
    local res = { ok = true, at = now, probes = probes }
    local okj, cj = pcall(require, "luci.jsonc")
    if okj and cj then write_file(cache_path, cj.stringify(res)) end
    reply(res)
end

local function net_diag()
    local tc = cmd_out("tc -s qdisc show 2>/dev/null") or ""
    local br = cmd_out("brctl showmacs br-lan 2>/dev/null") or ""
    local fdb = ""
    if trim(br) == "" then fdb = cmd_out("bridge fdb show br br-lan 2>/dev/null") or "" end
    local r4 = cmd_out("ip -4 route show 2>/dev/null") or ""
    local r6 = cmd_out("ip -6 route show 2>/dev/null") or ""
    local rules = cmd_out("ip rule show 2>/dev/null") or ""
    local therm = cmd_out("for z in /sys/class/thermal/thermal_zone*; do [ -r \"$z/temp\" ] && echo \"$(cat \"$z/type\" 2>/dev/null || basename \"$z\")=$(cat \"$z/temp\")\"; done") or ""
    local ct_cur = tonumber(trim(cmd_out("wc -l < /proc/net/nf_conntrack 2>/dev/null") or "")) or 0
    local ct_max = tonumber(trim(read_file("/proc/sys/net/netfilter/nf_conntrack_max") or "")) or 16384
    local has_docker = trim(cmd_out("command -v docker 2>/dev/null || true") or "") ~= ""
    reply({
        ok = true,
        tc = tc,
        brctl = br,
        fdb = fdb,
        route4 = r4,
        route6 = r6,
        rules = rules,
        thermal = therm,
        conntrack = { count = ct_cur, max = ct_max },
        caps = {
            docker = has_docker,
            pkg_mgr = trim(cmd_out("command -v apk >/dev/null 2>&1 && echo apk || (command -v opkg >/dev/null 2>&1 && echo opkg || echo none)") or ""),
            fw = trim(cmd_out("command -v fw4 >/dev/null 2>&1 && echo fw4 || (command -v fw3 >/dev/null 2>&1 && echo fw3 || echo none)") or ""),
        },
    })
end

local dispatch = {
    net_status = net_status,
    net_history = net_history,
    latency_probes = latency_probes,
    net_diag = net_diag,
    hw_status = hw_status,
    hw_set_irqbalance = hw_set_irqbalance,
    hw_set_steering = hw_set_steering,
    hw_apply_advanced = hw_apply_advanced,
    sqm_status = sqm_status,
    sqm_apply = sqm_apply,
    offload_status = offload_status,
    speedtest = ST.speedtest,
    speedtest_start = ST.speedtest_start,
    speedtest_status = ST.speedtest_status,
    speedtest_cancel = ST.speedtest_cancel,
    speedtest_history = ST.speedtest_history,
    speedtest_clear_history = ST.speedtest_clear_history,
    _speedtest_worker = ST.speedtest_worker,
    dns_status = dns_status,
    adguard_home_status = function() reply(adguard_home_status()) end,
    adguard_home_save = adguard_home_save,
    dns_apply = dns_apply,
    dns_disable = dns_disable,
    dns_pause_adguard = dns_pause_adguard,
    dns_resume_adguard = dns_resume_adguard,
    dns_nextdns = dns_nextdns,
    nextdns_accounts = nextdns_accounts,
    nextdns_save_account = nextdns_save_account,
    nextdns_delete_account = nextdns_delete_account,
    nextdns_set_active = nextdns_set_active,
    nextdns_apply = nextdns_apply,
    nextdns_analytics = nextdns_analytics,
    wg_list = wg_list,
    wg_import = wg_import,
    wg_toggle = wg_toggle,
    wg_vps_status = wg_vps_status,
    wg_vps_save = wg_vps_save,
    wg_vps_import = wg_vps_import,
    perf_defaults = perf_defaults,
    qos_devices = qos_devices,
    qos_get = qos_get,
    qos_apply = qos_apply,
    qos_set_device = qos_set_device,
    qos_remove_device = qos_remove_device,
    extra_pkgs_status = extra_pkgs_status,
    extra_pkgs_toggle = extra_pkgs_toggle,
    ota_status = ota_status,
    ota_check = ota_check,
    ota_apply = ota_apply,
    ota_config = ota_config,
    ota_rollback = ota_rollback,
}

if dispatch[method] then
    dispatch[method]()
else
    reply({ error = "Unknown method: " .. tostring(method) })
end
