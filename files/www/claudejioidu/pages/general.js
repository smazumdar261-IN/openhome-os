// General pages: overview (+ complete LuCI-style Infrastructure/AdGuard/Wi-Fi/DDNS bento in Claude UI), aiprotect
// (Traffic & Usage was merged into Client Monitor: live speed on Devices & Protection, history on Usage History)
import { ubusCall, uciGet, uciSet, uciAdd, uciCommit, fileRead, fileExec } from '../ubus.js?v=11';
import { esc, ic, panel, row, inp, tg, tgBtn, tiles, kv, adv, seg, tbl, bd, deviceIcon, fmtBytes as fmtBytesRaw, fmtSpeed as fmtSpeedRaw, fmtDur as fmtDurRaw, toast, openModal } from '../ui.js?v=9';
// Non-breaking space between number and unit: "33 GB", "10.6 Mbps" never split across lines.
const NB = '\u00a0';
const fmtBytes = (b) => String(fmtBytesRaw(b)).replace(/ /g, NB);
const fmtSpeed = (b) => String(fmtSpeedRaw(b)).replace(/ /g, NB);
const fmtDur = (x) => String(fmtDurRaw(x)).replace(/ /g, NB);
const nw = (t) => `<span class="nw">${t}</span>`; // trusted/escaped markup only
const flagOn = (v) => v === true || v === 1 || ['1', 'on', 'true', 'enabled', 'yes'].includes(String(v).toLowerCase());
const flagOff = (v) => v === false || v === 0 || ['0', 'off', 'false', 'disabled', 'no'].includes(String(v).toLowerCase());
// panel() with a leading icon in the title (same markup otherwise)
const ipanel = (icon, title, body, right = '', cls = '') => panel(title, body, right, cls).replace('<h2>', `<h2>${ic(icon)}`);
import { safeCall, safeUci, fetchSnapshot, getMeshNodeState, nodeLockBadge, getPollingProfile } from './shared.js?v=19';
import { createLiveChart } from './livechart.js?v=4';
import { deviceIconSvg } from './icons.js?v=6';
import { rj45SocketSvg } from './rj45.js?v=2';

// Last known WAN rate, per browser tab. Kills the 0 Mbps flash on reload and on
// a route switch, while a real delta is still being measured.
const OV_RATE_KEY = 'jio-ov-rate-v1';
const OV_RATE_MS = 45000;
const MEASURING = '—';
function readOvRate() {
  try {
    const v = JSON.parse(sessionStorage.getItem(OV_RATE_KEY) || 'null');
    if (v && v.ts && Date.now() - v.ts < OV_RATE_MS) return v;
  } catch { /* ignore */ }
  return null;
}
function writeOvRate(ts, rx, tx) {
  try { sessionStorage.setItem(OV_RATE_KEY, JSON.stringify({ ts, rx, tx })); } catch { /* ignore */ }
}

function miniSparkSvg(arr, color) {
  const list = Array.isArray(arr) && arr.length > 1 ? arr.map(Number) : [0, 0];
  const w = 180, h = 34, max = Math.max(1, ...list);
  const pts = list.map((v, i) => `${((i / Math.max(1, list.length - 1)) * w).toFixed(1)},${(h - 3 - (v / max) * (h - 6)).toFixed(1)}`).join(' ');
  return `<svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true"><polyline fill="none" stroke="${color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" points="${pts}"/></svg>`;
}

const SEC_ICON = { 'Connection': 'globe', 'Wi-Fi': 'wifi', 'Network services': 'shield', 'Router health': 'heart' };
const secH = (t) => `<h2 class="sec-h">${SEC_ICON[t] ? ic(SEC_ICON[t]) : ''}${t}</h2>`;

function parseProcStatCpu(raw) {
  const line = String(raw || '').split('\n').find((l) => l.startsWith('cpu '));
  if (!line) return null;
  const n = line.trim().split(/\s+/).slice(1, 9).map(Number);
  if (n.length < 4) return null;
  const total = n.reduce((a, b) => a + (b || 0), 0);
  const idle = (n[3] || 0) + (n[4] || 0);
  return { busy: total - idle, total };
}

async function openAdguardModal(onDone) {
  const [ov, lanSt] = await Promise.all([
    safeCall('adguard-overview', 'get'),
    safeCall('luci.adguard_lan', 'getStatus'),
  ]);
  const adgOk = Boolean(ov && !ov.error && ov.protection_enabled !== undefined);
  const adgHost = String(lanSt?.adguard_host || '').trim();
  const adgConfigured = Boolean(lanSt?.adguard_configured ?? adgHost);
  const adgLabel = adgConfigured && adgHost ? adgHost : 'Not configured';
  const devs = Array.isArray(lanSt?.devices) ? lanSt.devices : [];
  const enabledDevs = devs.filter((d) => d.adguard_enabled).length;

  openModal(
    /^https?:\/\/(192\.168\.|172\.(1[6-9]|2\d|3[01])\.|10\.(?!66\.66\.))/i.test(String(ov?.admin_url || ''))
      ? 'AdGuard Home on LAN'
      : 'AdGuard Home (VPS over WireGuard)',
    `${row('Filtering engine', adgOk ? bd(ov.protection_enabled ? `Protection on · ${ov.version || 'v1.0.0'}` : 'Paused', ov.protection_enabled ? 'good' : 'warn') : bd('Unreachable', 'crit'))}
     ${row('WireGuard tunnel (wg_vps)', lanSt?.wg_up ? bd(`Up · handshake ${lanSt.handshake_age_sec ?? '—'}s ago`, 'good') : bd('Down / Check peer', 'crit'))}
     ${row(`DNS health (${adgLabel})`, lanSt?.adguard_dns_ok ? bd('Responding', 'good') : bd('Timeout', 'warn'))}
     ${row('Router DNS upstream', `<span class="mono">${esc(lanSt?.active_servers || '—')}</span>`, `Fallback ONT: ${esc(lanSt?.ont_dns || '—')}`)}
     ${row('Queries / Blocked (24h)', `<span class="mono">${Number(ov?.num_dns_queries || 0).toLocaleString()} queries · ${Number(ov?.num_blocked_filtering || 0).toLocaleString()} blocked</span>`)}
     ${row('Per-device LAN filter', `${enabledDevs} of ${devs.length} devices enabled`)}
     <div class="acts2" style="margin-top:12px">
       <a class="btn sm" href="${esc(/^https?:\/\//i.test(String(ov?.admin_url || '')) ? ov.admin_url : 'http://adguard.lan')}" target="_blank" rel="noopener">Open ${esc(/^https?:\/\//i.test(String(ov?.admin_url || '')) ? ov.admin_url : 'http://adguard.lan')}</a>
       <a class="btn sm" href="#adguard-lan">Manage LAN Devices</a>
     </div>`,
    `<button type="button" class="btn m-close">Close</button><button type="button" class="btn primary m-sync">Sync AdGuard Rules</button>`,
    (host, close) => {
      host.querySelector('.m-sync').onclick = async () => {
        await safeCall('luci.adguard_lan', 'sync');
        toast('AdGuard LAN nftables rules synced');
        close();
        onDone?.();
      };
    }
  );
}

async function openSqmModal(wanDev) {
  let sqmCfg = null;
  try {
    const r = await uciGet('sqm');
    sqmCfg = r?.values ?? r ?? {};
  } catch { sqmCfg = null; }
  const qEntry = sqmCfg ? Object.entries(sqmCfg).find(([, v]) => v?.['.type'] === 'queue') : null;
  const q = qEntry?.[1] || {};
  const en = String(q.enabled || '0') === '1';
  const dl = Math.round((Number(q.download) || 0) / 1000);
  const ul = Math.round((Number(q.upload) || 0) / 1000);
  const installed = sqmCfg !== null;

  openModal(
    'SQM QoS (Bufferbloat Control)',
    !installed
      ? `<p style="color:var(--muted)">The <code>sqm-scripts</code> package is not installed on this router. Install it from <a href="#software">Software</a> to shape WAN traffic with CAKE.</p>`
      : `${row('Enable SQM', tg(en, en ? 'Active' : 'Disabled', 'Enable SQM', 'id="m-sqm-en"'))}
         ${row('Download limit (Mbps)', inp(dl || 92, '92', 'number', 'id="m-sqm-dl" min="0"'), 'Set to 90 to 95 percent of your real ISP download speed. Measure it first with a speed test.')}
         ${row('Upload limit (Mbps)', inp(ul || 92, '92', 'number', 'id="m-sqm-ul" min="0"'), 'Set to 90 to 95 percent of your real ISP upload speed. Measure it first with a speed test.')}`,
    `<button type="button" class="btn m-close">Close</button>${installed ? `<button type="button" class="btn primary m-save">Save &amp; apply</button>` : ''}`,
    (host, close) => {
      const saveBtn = host.querySelector('.m-save');
      if (!saveBtn) return;
      saveBtn.onclick = async () => {
        const nextEn = host.querySelector('#m-sqm-en').checked;
        const nextDl = Math.max(0, Math.round((Number(host.querySelector('#m-sqm-dl').value) || 0) * 1000));
        const nextUl = Math.max(0, Math.round((Number(host.querySelector('#m-sqm-ul').value) || 0) * 1000));
        const vals = { interface: q.interface || wanDev || 'wan', enabled: nextEn ? '1' : '0', download: String(nextDl), upload: String(nextUl), qdisc: 'cake', script: q.script || 'piece_of_cake.qos', linklayer: 'none' };
        if (qEntry?.[0]) await uciSet('sqm', qEntry[0], vals);
        else await uciAdd('sqm', 'queue', undefined, vals);
        await uciCommit('sqm');
        await fileExec('/etc/init.d/sqm', [nextEn ? 'restart' : 'stop']).catch(() => null);
        toast('SQM QoS saved');
        close();
      };
    }
  );
}

async function fetchBuildCheck() {
  // No GNU timeout on many OpenWrt images; the check bounds itself with curl -m 8.
  const r = await safeCall('openwrt.services', 'term_exec', { cmd: '/usr/sbin/openhome-version-check' }).catch(() => null);
  const txt = String(r?.output || r?.stdout || '').trim();
  const m = txt.match(/\{[\s\S]*\}/);
  if (!m) return null;
  try { return JSON.parse(m[0]); } catch { return null; }
}

async function openUpdatesModal() {
  const pkgCmd = await fileExec('apk', ['version']).then((r) => (r?.code === 0 ? { pm: 'apk', out: r.stdout } : null)).catch(() => null)
    || await fileExec('opkg', ['list-upgradable']).then((r) => (r?.code === 0 ? { pm: 'opkg', out: r.stdout } : null)).catch(() => null);
  const ver = await fetchBuildCheck();
  const lines = String(pkgCmd?.out || '').trim().split('\n').filter(Boolean);
  const localShort = String(ver?.local || '').slice(0, 7);
  const remoteShort = String(ver?.remote || '').slice(0, 7);
  const buildRow = ver
    ? (localShort
        ? row('Router build', `<span class="mono">${esc(localShort)}</span> ${ver.update_available ? bd(`Upstream ${esc(remoteShort)} available`, 'warn') : bd('Up to date', 'good')}`)
        : row('Router build', `${bd('Build not recorded', 'warn')} <span class="mono" style="color:var(--muted)">upstream ${esc(remoteShort || 'unknown')}</span>`))
    : '';
  openModal(
    'Router & Package Updates',
    `${row('Web UI build', `<span class="mono">OpenHome OS (Pure ES)</span>`)}
     ${buildRow}
     ${row('Package manager', `<span class="mono">${esc(pkgCmd?.pm || 'opkg / apk')}</span>`)}
     ${row('Pending package upgrades', lines.length ? `<span class="badge warn">${lines.length} available</span>` : `<span class="badge good">Up to date</span>`)}
     ${lines.length ? `<div class="term" style="min-height:110px;max-height:200px;margin-top:8px">${esc(lines.slice(0, 30).join('\n'))}</div>` : ''}`,
    `<button type="button" class="btn m-close">Close</button><a class="btn primary" href="#software">Manage Software</a>`
  );
}

export function registerGeneralPages(register) {
  register('overview', async (el, ctx) => {
    const cachedRate = readOvRate();
    // 60 s real-time chart: time-based X axis, only real counter deltas are plotted
    const chart = createLiveChart({ windowMs: 60000, minMax: 8 * 1024, storeKey: 'jio-ov-chart-v2', label: 'Live internet throughput, last 60 seconds' });
    ctx.onCleanup(() => chart.destroy());
    let prevCpu = null;
    let wanDevName = null;
    let covBand = 'all';
    // Cache slow/external RPCs (AdGuard VPS, DDNS, net_status) on an adaptive cadence
    // (auto-tuned by hardware tier / Administration → Polling Profile).
    let lastSlowTs = 0;
    let slowCache = { adgOv: null, adgLan: null, ddnsSt: null, ddnsCfg: null, netRes: null, ndOv: null, netHist: null, probes: null, tsSt: null, meshSt: null };
    let mounted = false;
    let peakRx = 0, peakTx = 0;
    // one shared WAN-rate state updated strictly by rateTick()
    const rate = {
      rx: Number(cachedRate?.rx) || 0,
      tx: Number(cachedRate?.tx) || 0,
      ready: Boolean(cachedRate),
      prev: null,
      prevTs: 0,
    };
    // Rate from byte counters. `ts` is the request midpoint (not the arrival time), and a
    // sample is only taken once >= 1 s has passed since the previous accepted one, so uneven
    // request latency can no longer turn into a fake spike. Counter resets are skipped.
    const sampleRate = (curNet, ts) => {
      if (!curNet) return false;
      if (!rate.prev) { rate.prev = curNet; rate.prevTs = ts; return false; }
      const dt = (ts - rate.prevTs) / 1000;
      if (dt < 1) return false;
      if (curNet.rx < rate.prev.rx || curNet.tx < rate.prev.tx) { rate.prev = curNet; rate.prevTs = ts; return false; }
      rate.rx = (curNet.rx - rate.prev.rx) / dt;
      rate.tx = (curNet.tx - rate.prev.tx) / dt;
      if (rate.rx > peakRx) peakRx = rate.rx;
      if (rate.tx > peakTx) peakTx = rate.tx;
      rate.prev = curNet;
      rate.prevTs = ts;
      rate.ready = true;
      chart.push(ts, rate.rx, rate.tx);
      writeOvRate(ts, rate.rx, rate.tx);
      return true;
    };

    const bar = (label, right, pct, color = 'var(--accent)') => `
      <div class="ov-bar-row">
        <div class="ov-bar-top"><span>${esc(label)}</span><span>${right}</span></div>
        <div class="ov-track"><div class="ov-fill" style="width:${Math.max(1, Math.min(100, Number(pct) || 0))}%;background:${color}"></div></div>
      </div>`;

    const renderView = async () => {
      const nowMs = Date.now();
      const pollCfg = getPollingProfile();
      const refreshSlow = lastSlowTs === 0 || (nowMs - lastSlowTs >= pollCfg.slowMs);
      const [snap, ov, statRes, leasesRes, adgOv, adgLan, ddnsSt, ddnsCfg, netRes, ndOv, netHist, probesRes, tsSt, meshSt] = await Promise.all([
        fetchSnapshot({ period: 'current' }),
        safeCall('openwrt.services', 'sys_overview'),
        fileRead('/proc/stat').catch(() => null),
        safeCall('luci-rpc', 'getDHCPLeases'),
        refreshSlow ? safeCall('adguard-overview', 'get') : Promise.resolve(slowCache.adgOv),
        refreshSlow ? safeCall('luci.adguard_lan', 'getStatus') : Promise.resolve(slowCache.adgLan),
        refreshSlow ? safeCall('luci.ddns', 'get_services_status') : Promise.resolve(slowCache.ddnsSt),
        refreshSlow ? safeUci('ddns') : Promise.resolve(slowCache.ddnsCfg),
        refreshSlow ? safeCall('openhome', 'net_status') : Promise.resolve(slowCache.netRes),
        refreshSlow ? safeCall('openhome', 'nextdns_analytics') : Promise.resolve(slowCache.ndOv),
        refreshSlow ? safeCall('openhome', 'net_history') : Promise.resolve(slowCache.netHist),
        refreshSlow ? safeCall('openhome', 'latency_probes') : Promise.resolve(slowCache.probes),
        refreshSlow ? safeCall('openwrt.services', 'tailscale_status') : Promise.resolve(slowCache.tsSt),
        refreshSlow ? safeCall('openwrt.services', 'mesh_status') : Promise.resolve(slowCache.meshSt),
      ]);
      if (refreshSlow) {
        lastSlowTs = Date.now();
        slowCache = { adgOv, adgLan, ddnsSt, ddnsCfg, netRes, ndOv, netHist, probes: probesRes, tsSt, meshSt };
      }
      const devStatus = snap.devStatus;
      if (!ctx.alive()) return;

      const wanDev = snap.wanDev;
      wanDevName = wanDev;
      const rxBps = rate.rx, txBps = rate.tx;
      const speedTxt = rate.ready ? fmtSpeed(rxBps + txBps) : MEASURING;
      const ioText = rate.ready ? `↓ ${fmtSpeed(rxBps)} · ↑ ${fmtSpeed(txBps)}` : '↓ — · ↑ —';

      const curCpu = parseProcStatCpu(statRes?.data);
      const l1 = Number(ov?.loadavg?.[0] || 0);
      const l5 = Number(ov?.loadavg?.[1] || 0);
      const l15 = Number(ov?.loadavg?.[2] || 0);
      const cores = Number(ov?.cpu?.cores || 4);
      let cpuPct = Math.min(100, Math.round((l1 / Math.max(1, cores)) * 100));
      if (curCpu && prevCpu && curCpu.total > prevCpu.total) {
        cpuPct = Math.round(((curCpu.busy - prevCpu.busy) / (curCpu.total - prevCpu.total)) * 100);
      }
      if (curCpu) prevCpu = curCpu;

      const mem = snap.sysinfo?.memory || {};
      const memTotal = Number(mem.total) || 1;
      const memAvail = Number(mem.available ?? mem.free) || 0;
      const memUsed = Math.max(0, memTotal - memAvail);
      const memBuf = (Number(mem.buffered) || 0) + (Number(mem.cached) || 0);
      const memFree = Number(mem.free) || 0;
      const memPct = Math.round((memUsed / memTotal) * 100);
      const availPct = Math.round((memAvail / memTotal) * 100);
      const bufPct = Math.round((memBuf / memTotal) * 100);
      const freePct = Math.round((memFree / memTotal) * 100);
      const swap = snap.sysinfo?.swap || {};
      const swapTotal = Number(swap.total) || 0;
      const swapUsed = Math.max(0, swapTotal - (Number(swap.free) || 0));

      const natCount = Number(ov?.nat?.count || 0);
      const natMax = Number(ov?.nat?.max || 32768);
      const natPct = Math.min(100, Math.round((natCount / Math.max(1, natMax)) * 100));

      // Dynamically exclude mesh nodes (c.meshNode + live mesh_status.nodes[]) so Overview matches Client Monitor
      const ovMeshMacs = new Set();
      const ovMeshIps = new Set();
      for (const n of Array.isArray(meshSt?.nodes) ? meshSt.nodes : []) {
        if (!n || typeof n !== 'object') continue;
        const mm = String(n.mac || '').trim().toUpperCase();
        const mip = String(n.ip || '').trim();
        if (mm) ovMeshMacs.add(mm);
        if (mip) ovMeshIps.add(mip);
      }
      const realClients = snap.clients.filter((c) => {
        if (!c || c.meshNode) return false;
        const mm = String(c.mac || '').trim().toUpperCase();
        const mip = String(c.ip || '').trim();
        return !((mm && ovMeshMacs.has(mm)) || (mip && ovMeshIps.has(mip)));
      });
      const onlineClients = realClients.filter((c) => c.online);
      const blockedCnt = realClients.filter((c) => c.blocked).length;
      const totMeasured = realClients.reduce((a, c) => a + c.totalBytes, 0);

      const wanIpObj = snap.wan?.['ipv4-address']?.[0];
      const wanIp = wanIpObj?.address ? `${wanIpObj.address}/${wanIpObj.mask ?? 24}` : '—';
      const wanUp = Boolean(snap.wan?.up);

      // "Connected" needs a real outbound check, not only a WAN link and an IP.
      // The backend keeps a cached probe result, so this call stays fast.
      const netKnown = Boolean(netRes?.known);
      const netReach = Boolean(netRes?.reachable);
      const netMs = Number(netRes?.latency_ms || 0);
      const netFails = Number(netRes?.consecutive_failures || 0);
      // Internet reachability and DNS health are separate: a working connection with
      // bad DNS stays Connected and only shows a DNS notice.
      const netDnsOk = netRes?.dns_ok !== false;
      const netDnsIssue = Boolean(wanUp && netKnown && netReach && (netRes?.dns_degraded === true || netRes?.dns_ok === false));
      const dnsTierLabel = { adguard: 'AdGuard Home', nextdns: 'NextDNS', wan: 'ISP DNS', public: 'Public DNS', gateway: 'Gateway DNS', custom: 'Custom DNS', doh: 'Encrypted DNS' }[String(netRes?.dns_tier || '')] || '';
      const dnsProvider = String(netRes?.dns_provider || dnsTierLabel || '');
      const netText = !wanUp ? 'Disconnected' : (!netKnown ? 'Checking' : (netReach ? 'Connected' : 'Disconnected'));
      const netSev = netText === 'Connected' ? 'good' : netText === 'Checking' ? 'warn' : 'crit';
      const netNote = !wanUp
        ? 'WAN link is down'
        : (!netKnown ? 'Testing internet reachability…'
          : (netDnsIssue ? 'DNS issue — connection is okay'
            : (netReach ? `Internet reachable${netMs > 0 ? ` in ${netMs} ms` : ''}`
              : 'No internet reachability. The router cannot open a TCP or HTTPS connection.')));
      const wanMac = devStatus?.[wanDev]?.macaddr || (ov?.ports || []).find((p) => p.role === 'wan')?.mac || '—';
      const wanGw = snap.wan?.route?.find((r) => r.target === '0.0.0.0')?.nexthop || '—';
      const wanDns = (snap.wan?.['dns-server'] || []).join(', ') || 'Auto';
      const activeSsids = snap.ssids.filter((s) => !s.disabled && s.ssid);

      // Mesh Node hero-tile state (strictly derived from live meshState; Main Router sees zero mesh pills/rims)
      const { isNode: isNodeRole, mainIp: meshMainIp, mainUrl: meshMainUrl, ms } = getMeshNodeState();
      const isMeshNode = Boolean(isNodeRole && (ms?.wanAsLan || ms?.wirelessMesh));
      const lockTip = `Managed by main router (${meshMainIp})`;
      const nodeBadgeHtml = isNodeRole ? nodeLockBadge(meshMainIp, meshMainUrl) : '';
      const nodeDnsNotice = isNodeRole
        ? `<div class="oh-node-note">${ic('lock')}<span>DNS settings are managed by the main router (<a href="${esc(meshMainUrl)}" target="_blank" rel="noopener">${esc(meshMainUrl)}</a>).</span></div>`
        : '';
      const lanIfObj = (snap.ifdump || []).find((i) => i.interface === 'lan');
      const nodeIp = ms?.lanIp || lanIfObj?.['ipv4-address']?.[0]?.address || location.hostname || '—';
      const nodeProto = String(ms?.lanProto || lanIfObj?.proto || 'static').toUpperCase();
      const meshKind = ms?.wanAsLan ? 'lan' : 'wireless';
      const meshPillTxt = meshKind === 'lan' ? 'LAN Mesh' : 'Wireless Mesh';
      const meshNetRim = !isMeshNode ? '' : (meshKind === 'lan' ? ' ov-tile-lan-mesh' : ' ov-tile-wifi-mesh');
      const meshUpstreamNote = `Upstream ${meshMainIp} · ${nodeProto}`;

      // Derive Wi-Fi Radios sync badge honestly from meshState.sync (never fake Synced)
      const msSync = ms?.sync || null;
      const syncTs = Number(msSync?.last_sync_at || 0);
      const syncBad = Boolean(msSync && (msSync.error || msSync.in_sync === false || msSync.status === 'mismatch' || (msSync.last_from && msSync.last_from !== meshMainIp)));
      const syncOk = Boolean(isMeshNode && msSync && syncTs > 0 && !syncBad);
      const syncLabel = syncOk ? 'Synced' : (syncBad ? 'Out of Sync' : 'Not Synced');
      const syncTip = syncOk
        ? `Wi-Fi settings synced from ${msSync.last_from || meshMainIp}`
        : (syncBad
          ? (msSync.error ? `Sync issue: ${msSync.error}` : `Sync mismatch (last from ${msSync.last_from || 'unknown'}, expected ${meshMainIp})`)
          : `No Wi-Fi sync recorded from ${meshMainIp} yet`);
      const meshWifiRim = !isMeshNode ? '' : (syncOk ? ' ov-tile-sync-ok' : ' ov-tile-sync-warn');

      // 1. Top 4 Hero Strip (named tiles allow in-place updates without replacing the live speed tile)
      const tileNet = isMeshNode
        ? `<div class="k ov-k-mesh"><span class="ov-k-l">${ic('globe')}Internet</span><span class="ov-mesh-pill ${meshKind === 'lan' ? 'lan' : 'wifi'}" title="${esc(meshPillTxt)} backhaul">${esc(meshPillTxt)}</span></div><div class="v"><span id="ov-net-state">${bd('Connected', 'good')}</span> <span class="mono ov-node-ip">${esc(nodeIp)}</span></div><div class="m ov-note-1l" id="ov-net-note" title="${esc(meshUpstreamNote)}">${esc(meshUpstreamNote)}</div>`
        : `<div class="k">${ic('globe')}Internet</div><div class="v"><span id="ov-net-state">${bd(netText, netSev)}</span> <span class="mono" style="font-size:15px">${esc(wanIpObj?.address || '—')}</span></div><div class="m" id="ov-net-note">${esc(netNote)}</div>`;
      const tileSys = `<div class="k">${ic('chip')}${esc(snap.board.modelClean)}</div><div class="v">${esc(snap.board.osClean.split(' ')[0] || 'OpenHome')} ${ov?.cpu?.temp_c != null ? bd(`${Number(ov.cpu.temp_c).toFixed(1)}${NB}°C`, Number(ov.cpu.temp_c) > 75 ? 'warn' : 'good') : ''}</div><div class="m">Up ${fmtDur(snap.sysinfo?.uptime)}</div>`;
      const wifiSub = isMeshNode
        ? (syncOk
          ? `<div class="m ov-note-1l" title="${esc(syncTip)}">In sync with ${esc(meshMainIp)}</div>`
          : `<div class="m ov-note-1l" title="${esc(syncTip)}"><a class="ov-sync-link" href="#mesh">${esc(syncLabel)} · Open Mesh</a></div>`)
        : `<div class="m">${onlineClients.filter((c) => c.conn === 'wifi').length} wireless · ${onlineClients.filter((c) => c.conn === 'wired').length} wired</div>`;
      const wifiK = isMeshNode
        ? `<div class="k ov-k-mesh"><span class="ov-k-l">${ic('wifi')}Wi-Fi Radios</span>${syncOk ? `<span class="badge good ov-mesh-pill" title="${esc(syncTip)}">Synced</span>` : `<a href="#mesh" class="badge warn ov-mesh-pill" title="${esc(syncTip)}">${esc(syncLabel)}</a>`}</div>`
        : `<div class="k">${ic('wifi')}Wi-Fi Radios</div>`;
      const tileWifi = `${wifiK}<div class="v">${activeSsids.some((s) => s.band === '2.4 GHz') && activeSsids.some((s) => s.band === '5 GHz') ? '2.4G &amp; 5G On' : `${activeSsids.length} active`}</div>${wifiSub}`;
      const top4 = `<div class="ov-top4">
        <div class="ov-tile${meshNetRim}" id="ov-tile-net">${tileNet}</div>
        <div class="ov-tile" id="ov-tile-sys">${tileSys}</div>
        <div class="ov-tile${meshWifiRim}" id="ov-tile-wifi">${tileWifi}</div>
        <div class="ov-tile"><div class="k">${ic('pulse')}Internet speed</div><div class="v" id="ov-speed-total">${speedTxt}</div><div class="m" id="ov-speed-io">${ioText}</div></div>
      </div>`;

      // 2. Internet Details + Ethernet Ports (with Sent & Rcvd!)
      const wanPanelBody = `
        <div class="kv2">
          <div>${kv([
            ['Connection type', esc(snap.wan?.proto === 'dhcp' ? 'Automatic IP (DHCP)' : String(snap.wan?.proto || '—').toUpperCase())],
            ['Default gateway', `<span class="mono">${esc(wanGw)}</span>`],
            ['MAC address', `<span class="mono">${esc(wanMac)}</span>`],
            ['Online time', fmtDur(snap.wan?.uptime)],
          ])}</div>
          <div>${kv([
            ['IP address', `<span class="mono">${esc(wanIp)}</span>`],
            ['DNS server', `<span class="mono">${esc(wanDns)}</span>`],
            ['Lease expires in', snap.wan?.data?.leasetime ? fmtDur(snap.wan.data.leasetime) : '—'],
            ['Interface', `<span class="mono">${esc(snap.wan?.interface || 'wan')} (${esc(wanDev)})</span>`],
          ])}</div>
        </div>
        <div class="kv2 ov-checks">
          <div>${kv([
            ['Internet check', !netKnown
              ? bd('Checking', 'warn')
              : `${bd(netReach ? 'Reachable' : 'Failed', netReach ? 'good' : 'crit')} <span class="mono">${esc(netRes?.probe || 'no probe')}</span>${netFails > 0 ? ` <span class="sub">${netFails} failed</span>` : ''}`],
          ])}</div>
          <div>${kv([
            ['DNS check', !netKnown
              ? bd('Checking', 'warn')
              : (isNodeRole
                ? `<span id="ov-dns-check">${bd('Synced from main', 'good')} <span class="mono">${esc(meshMainIp)}</span></span>`
                : `<span id="ov-dns-check">${bd(netDnsOk ? 'Working' : 'Issue', netDnsOk ? 'good' : 'warn')}${dnsProvider ? ` <b>${esc(dnsProvider)}</b>` : ''}${netRes?.dns_server && netRes.dns_server !== dnsProvider ? ` <span class="mono">${esc(netRes.dns_server)}</span>` : ''}</span>`)],
          ])}</div>
        </div>
        ${isNodeRole ? `<div class="oh-node-note">${ic('lock')}<span>Read-only Internet status synced from main router (<a href="${esc(meshMainUrl)}" target="_blank" rel="noopener">${esc(meshMainIp)}</a>).</span></div>` : ''}
        <div style="margin-top:14px">${bar('Active connections (NAT)', `<span class="mono nw">${natCount.toLocaleString()} / ${natMax.toLocaleString()}</span>`, natPct)}</div>`;

      const ovPorts = Array.isArray(ov?.ports) ? ov.ports : [];
      const portCards = ovPorts.map((p) => {
        const up = Boolean(p.up || (Number(p.speed) > 0));
        const isWan = p.role === 'wan';
        const spdNum = Number(p.speed) || 0;
        const is100 = up && spdNum > 0 && spdNum < 1000;
        const spd = spdNum >= 1000 ? `${(spdNum / 1000).toFixed(spdNum % 1000 === 0 ? 0 : 1)}${NB}Gbps` : spdNum > 0 ? `${spdNum}${NB}Mbps` : 'Up';
        const tip = !up ? 'Disconnected' : is100 ? `${spd} — green & orange blinking` : `${spd} — green blinking`;
        return `<div class="ov-port oh-ov-rj ${up ? (isWan ? 'wan-up' : 'lan-up') : ''}${is100 ? ' s100' : ''}" title="${esc(tip)}">
          <div class="oh-ov-rj-l">${rj45SocketSvg({ up, speed: spdNum, cls: 'oh-rj45-ov' })}<div class="oh-ov-rj-t"><div class="ov-port-n">${esc(p.name || 'PORT')}</div><div class="ov-port-s">${up ? esc(spd) : 'No link'}</div></div></div>
          <div class="ov-port-io mono"><span class="nw">↑ ${fmtBytes(p.tx_bytes || 0)}</span><span class="nw">↓ ${fmtBytes(p.rx_bytes || 0)}</span></div>
        </div>`;
      }).join('');

      // LAN & IPv6 summary (fills the Ethernet Ports card)
      const ifd = Array.isArray(snap.ifdump) ? snap.ifdump : [];
      const lanIf = ifd.find((i) => i.interface === 'lan');
      const lanV4 = lanIf?.['ipv4-address']?.[0];
      const lanDev = lanIf?.l3_device || lanIf?.device || 'br-lan';
      const lanPortCnt = ovPorts.filter((p) => p.role !== 'wan').length;
      const wan6If = ifd.find((i) => i.interface === 'wan6' || i.proto === 'dhcpv6');
      const v6Pfx = wan6If?.['ipv6-prefix']?.[0] || lanIf?.['ipv6-prefix-assignment']?.[0];
      const v6Html = !wan6If ? bd('Disabled')
        : (wan6If.up ? (v6Pfx ? `${bd('Delegated', 'good')} <span class="mono nw">${esc(v6Pfx.address)}/${esc(v6Pfx.mask)}</span>` : bd('Up · no prefix', 'warn')) : bd('Disabled'));
      const portRx = ovPorts.reduce((a, p) => a + Number(p.rx_bytes || 0), 0);
      const portTx = ovPorts.reduce((a, p) => a + Number(p.tx_bytes || 0), 0);
      const lan6Body = kv([
        [`LAN Bridge (${lanDev})`, lanV4 ? `<span class="mono nw">${esc(lanV4.address)}/${esc(lanV4.mask)}</span>${lanPortCnt ? ` <span class="sub nw">· ${lanPortCnt} LAN ports</span>` : ''}` : '—'],
        ['Active DHCP Leases', `<span class="nw">${(leasesRes?.dhcp_leases || []).length}</span>`],
        ['IPv6 Status', v6Html],
        ['Combined Port Traffic', `<span class="nw">${fmtBytes(portRx + portTx)}</span> <span class="sub"><span class="nw">↓ ${fmtBytes(portRx)}</span> · <span class="nw">↑ ${fmtBytes(portTx)}</span></span>`],
      ]);

      // 3. Live Traffic Sparkline + Quick Controls
      const sparkBody = `<div class="legend">
          <small><i style="background:var(--accent)"></i>Download <b id="ov-le-dl">${rate.ready ? fmtSpeed(rxBps) : '—'}</b></small>
          <small><i style="background:var(--muted)"></i>Upload <b id="ov-le-ul">${rate.ready ? fmtSpeed(txBps) : '—'}</b></small>
        </div>
        <div id="ov-spark" class="lc-host"></div>`;

      // WireGuard: "Active" only when a tunnel is configured, enabled and up, and its peer is
      // proven alive by a recent handshake (or by the router's own wg_up flag). A tunnel that
      // is configured but down stays neutral, with no transfer figure.
      const wg0 = Array.isArray(ov?.wireguard) ? ov.wireguard[0] : null;
      const wgPeer = wg0?.peers?.[0];
      const wgHs = Number(wgPeer?.latest_handshake ?? wgPeer?.last_handshake ?? 0);
      const wgNow = Number(ov?.now || Math.floor(Date.now() / 1000));
      const wgAge = wgHs > 0 ? Math.max(0, wgNow - wgHs) : null;
      const wgFresh = wgAge !== null && wgAge <= 180;
      const wgCfg = Boolean(wg0 && wgPeer) && !flagOff(wg0.enabled) && !flagOn(wg0.disabled) && !flagOff(wg0.up);
      const wgUp = wgCfg && adgLan?.wg_up !== false && (wgFresh || adgLan?.wg_up === true);
      const wgIface = wg0?.iface || 'wg_vps';
      const wgWhy = !wg0 ? 'No WireGuard tunnel configured'
        : !wgCfg ? 'Tunnel configured but not running'
          : (adgLan?.wg_up === false ? 'Tunnel down - peer not reachable' : 'No recent handshake from the peer');
      // AdGuard Home can run on the router, on the VPS over WireGuard, or not at all.
      // Only a live VPS answer carries query telemetry; a router-local or off state must not
      // draw empty charts or empty top lists.
      const adgNow = adgOv || {};
      const adgReach = Boolean(adgNow && !adgNow.error && adgNow.protection_enabled !== undefined);
      const adgLive = adgReach && !flagOff(adgNow.running) && !flagOff(adgNow.enabled) && adgNow.installed !== false;
      const adgServers = String(adgLan?.active_servers || '').toLowerCase();
      const adgLocalDns = flagOn(adgLan?.router_using_adguard) || flagOn(adgLan?.adguard_dns_ok)
        || /(?:^|[=,;\s])(127\.0\.0\.1|::1|localhost|192\.168\.\d+\.1)(?:$|[,;\s])/.test(adgServers);
      const adgVpsDns = adgLan?.wg_route === true || /10\.66\.66\.\d+/.test(adgServers);
      const nd = ndOv && typeof ndOv === 'object' ? ndOv : {};
      const ndOk = ndOv?.ok === true && nd.configured === true;
      const ndDnsActive = nd.dns_active === true || nd.dns_preset === 'nextdns' || /dns\.nextdns\.io\//i.test(String(nd.doh_url || ''));
      const adgActive = !ndDnsActive && (adgLive || Boolean(nd.adguard_active) || flagOn(adgLan?.router_using_adguard) || flagOn(adgLan?.adguard_dns_ok) || adgLocalDns);
      const ndActive = ndDnsActive || (!adgActive && ndOk);
      const adgLanHost = /^https?:\/\/(192\.168\.|172\.(1[6-9]|2\d|3[01])\.|10\.(?!66\.66\.))/i.test(String(adgNow.admin_url || ''))
        || /(?:^|[=,;\s])192\.168\.\d+\.(?!1\b)\d+/.test(adgServers);
      const adgWhere = adgLanHost ? 'LAN' : (adgVpsDns || wgUp ? 'VPS' : 'Router');
      const adgLabel = adgLive ? `AdGuard ${adgWhere}` : adgActive ? 'AdGuard Router' : 'DNS Off';
      const providerChip = isNodeRole
        ? `<button type="button" class="btn sm pill is-node-locked" disabled aria-disabled="true" title="${esc(lockTip)}">${ic('shield')} ${adgLabel}</button>`
        : (ndActive
          ? `<a class="btn sm pill" href="#dns">${ic('shield')} ${ndDnsActive ? 'NextDNS Active' : 'NextDNS Saved'}</a>`
          : `<button type="button" class="btn sm pill" id="ov-adg">${ic('shield')} ${adgLabel}</button>`);
      const quickStrip = `<div class="chips">
          ${providerChip}
          <button type="button" class="btn sm pill${isNodeRole ? ' is-node-locked' : ''}" id="ov-sqm"${isNodeRole ? ` disabled aria-disabled="true" title="${esc(lockTip)}"` : ''}>${ic('sliders')} SQM QoS</button>
          <button type="button" class="btn sm pill${isNodeRole ? ' is-node-locked' : ''}" id="ov-upd"${isNodeRole ? ` disabled aria-disabled="true" title="${esc(lockTip)}"` : ''}>${ic('refresh')} Updates</button>
          ${isNodeRole
            ? `<button type="button" class="btn sm pill is-node-locked" disabled aria-disabled="true" title="${esc(lockTip)}">${ic('lock')} ${wgUp ? `WireGuard (${esc(wgIface)})` : 'Configure VPN'}</button>`
            : `<a class="btn sm pill" href="#vpn">${ic('lock')} ${wgUp ? `WireGuard (${esc(wgIface)})` : 'Configure VPN'}</a>`}
        </div>
        ${isNodeRole ? `<div class="oh-node-note">${ic('lock')}<span>Quick controls &amp; VPN are read-only on this node. Manage them on <a href="${esc(meshMainUrl)}" target="_blank" rel="noopener">${esc(meshMainIp)}</a>.</span></div>` : ''}
        ${kv([
          ['VPN tunnel', wgUp ? `${bd('Active', 'good')} <span class="mono">${esc(wgIface)} · ${esc(wgPeer?.endpoint || '')}</span>` : bd('Disabled')],
          ['VPN transfer', wgUp ? `<span class="nw">↓ ${fmtBytes(wgPeer.rx_bytes || 0)}</span> · <span class="nw">↑ ${fmtBytes(wgPeer.tx_bytes || 0)}</span>` : '—'],
          ...(wgUp && wgAge !== null ? [['Last handshake', `<span class="nw">${wgAge}${NB}s ago</span>`]] : []),
          ...(wgUp ? [] : [['VPN status', wgWhy]]),
        ])}`;

      // 4. 3-Column Bento: Router Info + CPU | Memory + Storage | AdGuard Home
      const routerInfoPanel = ipanel('chip', 'Router Information', kv([
        ['Device name', esc(snap.board.hostname || 'OpenWrt')],
        ['Model', esc(snap.board.modelClean)],
        ['Processor', esc(snap.board.system || `${cores} cores`)],
        ['Platform', `<span class="mono">${esc(snap.board.release?.target || '—')}</span>`],
        ['Firmware version', `<span class="mono">${esc(snap.board.osClean)}</span>`],
        ['Kernel', `<span class="mono">${esc(snap.board.kernel || '—')}</span>`],
        ['System time', snap.sysinfo?.localtime ? new Date(snap.sysinfo.localtime * 1000).toLocaleString() : '—'],
      ]), '', 'ov-info');

      const cpuPanel = ipanel('pulse', 'CPU Usage', `
        ${bar('Load, last 1 min', l1.toFixed(2), Math.min(100, Math.round((l1 / Math.max(1, cores)) * 100)), 'var(--warn)')}
        ${bar('Load, last 5 min', l5.toFixed(2), Math.min(100, Math.round((l5 / Math.max(1, cores)) * 100)), 'var(--warn)')}
        ${bar('Load, last 15 min', l15.toFixed(2), Math.min(100, Math.round((l15 / Math.max(1, cores)) * 100)), 'var(--warn)')}
        ${kv([['Cores & Clock', nw(`${cores}${NB}threads${ov?.cpu?.freq_mhz ? `${NB}@${NB}${ov.cpu.freq_mhz}${NB}MHz` : ''}`)]])}
      `, bd(`${cpuPct}% load`, cpuPct > 80 ? 'warn' : 'good'), 'ov-health');

      const memPanel = ipanel('list', 'Memory Usage', `
        ${bar('Available', `${fmtBytes(memAvail)} / ${fmtBytes(memTotal)} (${availPct}%)`, availPct, 'var(--good)')}
        ${bar('In use', `${fmtBytes(memUsed)} (${memPct}%)`, memPct, 'var(--warn)')}
        ${bar('Buffers / cache', `${fmtBytes(memBuf)} (${bufPct}%)`, bufPct, 'var(--accent)')}
        ${bar('Free', `${fmtBytes(memFree)} (${freePct}%)`, freePct, 'var(--good)')}
        ${swapTotal > 0 ? bar('Swap / ZRAM', `${fmtBytes(swapUsed)} / ${fmtBytes(swapTotal)} (${Math.round((swapUsed / swapTotal) * 100)}%)`, Math.round((swapUsed / swapTotal) * 100), 'var(--muted)') : ''}
      `, bd(`${memPct}% used`, memPct > 85 ? 'warn' : 'good'), 'ov-health');

      const storList = Array.isArray(ov?.storage) ? ov.storage : [];
      const overlayEntry = storList.find((s) => s.mount === '/overlay') || storList[0];
      const isUsb = (s) => /^\/(mnt\/|tmp\/mountd\/|tmp\/run\/mountd\/|media\/)/.test(String(s.mount || '')) || /^\/dev\/sd/.test(String(s.device || ''));
      const usbList = storList.filter(isUsb);
      const usbHtml = usbList.length
        ? `<div class="ov-usb"><div class="ov-subh">${ic('file')}USB External Storage ${bd(`${usbList.length} mounted`, 'good')}</div>${usbList.map((u) => `${bar(
          `${u.device ? `${String(u.device).replace('/dev/', '')} ` : ''}(${u.mount})`,
          `<span class="nw">${fmtBytes((u.used_kb || 0) * 1024)} / ${fmtBytes((u.total_kb || 0) * 1024)} (${u.pct}%)</span>`,
          u.pct, 'var(--accent)'
        )}${kv([['USB free space', `<span class="nw">${fmtBytes((u.avail_kb || 0) * 1024)}</span>`]])}`).join('')}</div>`
        : kv([['USB Storage', 'No external drive connected']]);
      const storagePanel = ipanel('file', 'Storage', `
        ${storList.filter((s) => s.mount !== '/' && !isUsb(s)).map((s) => bar(
          s.mount === '/overlay' ? 'Flash / overlay' : s.mount === '/tmp' ? 'Temporary (/tmp)' : `${s.device || ''} (${s.mount})`,
          `${fmtBytes((s.used_kb || 0) * 1024)} / ${fmtBytes((s.total_kb || 0) * 1024)} (${s.pct}%)`,
          s.pct, 'var(--warn)'
        )).join('')}
        ${usbHtml}
        ${overlayEntry ? kv([['Free on overlay', fmtBytes((overlayEntry.avail_kb || 0) * 1024)]]) : ''}
      `, overlayEntry ? bd(`${overlayEntry.pct}% used`) : '', 'ov-health');

      // AdGuard Home Card with dual mini sparklines + Top Blocked Domains + Top Clients + Upstreams
      const adg = adgOv || {};
      const adgOk = Boolean(adg && !adg.error && adg.protection_enabled !== undefined);
      const adgQ = Number(adg.num_dns_queries || 0);
      const adgB = Number(adg.num_blocked_filtering || 0);
      const adgPct = adgQ > 0 ? ((adgB / adgQ) * 100).toFixed(2) : '0.00';
      const topBlk = (Array.isArray(adg.top_blocked_domains) ? adg.top_blocked_domains : []).slice(0, 2).map((o) => { const [k, v] = Object.entries(o)[0] || ['', 0]; return [k, Number(v || 0)]; });
      const topCli = (Array.isArray(adg.top_clients) ? adg.top_clients : []).slice(0, 2).map((o) => { const [k, v] = Object.entries(o)[0] || ['', 0]; return [k, Number(v || 0)]; });
      const cliTotal = topCli.reduce((a, x) => a + x[1], 0) || 1;
      const topUp = (Array.isArray(adg.top_upstreams_responses) ? adg.top_upstreams_responses : []).map((o) => Object.entries(o)[0] || ['', 0]);
      const upSum = topUp.reduce((a, x) => a + Number(x[1] || 0), 0) || 1;
      const fastUp = (Array.isArray(adg.top_upstreams_avg_time) ? adg.top_upstreams_avg_time : [])
        .map((o) => Object.entries(o)[0] || ['', 99])
        .sort((a, b) => Number(a[1]) - Number(b[1]))[0];

      // Draw the mini trend lines only when the API returns real numbers, so a fresh or
      // empty AdGuard never shows flat zero sparklines.
      const adgQs = (Array.isArray(adg.dns_queries) ? adg.dns_queries : []).map(Number);
      const adgBs = (Array.isArray(adg.blocked_filtering) ? adg.blocked_filtering : []).map(Number);
      const adgTrendQ = adgQs.some((v) => v > 0);
      const adgTrendB = adgBs.some((v) => v > 0);
      const adgAdminUrl = /^https?:\/\//i.test(String(adg.admin_url || ''))
        ? (String(adg.admin_url).includes('127.0.0.1') ? `http://${location.hostname}:3000` : String(adg.admin_url))
        : (adgWhere === 'Router' ? `http://${location.hostname}:3000` : 'http://adguard.lan');
      const adgPanel = ipanel('shield', 'AdGuard Home', `
        <div class="hint" style="margin:0 0 6px">Last 24h · <a href="${esc(adgAdminUrl)}" target="_blank" rel="noopener">${esc(adgAdminUrl)}</a></div>
        <div class="hint" style="margin:0 0 6px">Filtering applies only to devices enabled in Device DNS Filters.</div>
        <div class="adg-kpis">
          <div class="adg-kpi"><div class="k">DNS Queries</div><div class="v" style="color:var(--accent-ink)">${adgQ.toLocaleString()}</div>${adgTrendQ ? miniSparkSvg(adgQs, 'var(--accent)') : ''}</div>
          <div class="adg-kpi"><div class="k">Blocked · ${adgPct}%</div><div class="v" style="color:var(--crit-ink)">${adgB.toLocaleString()}</div>${adgTrendB ? miniSparkSvg(adgBs, 'var(--crit)') : ''}</div>
        </div>
        <div class="ov-dns-kv">
          <div class="kv"><span class="l">Malware / Adult</span><span class="r">${esc(String(adg.num_replaced_safebrowsing ?? 0))} / ${esc(String(adg.num_replaced_parental ?? 0))}</span></div>
          <div class="kv"><span class="l">Avg. latency</span><span class="r">${adg.avg_processing_time ? `${Math.max(1, Math.round(Number(adg.avg_processing_time) * 1000))}${NB}ms` : '—'}</span></div>
          ${topUp[0] ? `<div class="kv"><span class="l">Top upstream</span><span class="r mono">${esc(String(topUp[0][0]).replace(':53', ''))} · ${Math.round((Number(topUp[0][1]) / upSum) * 100)}%</span></div>` : ''}
          ${fastUp ? `<div class="kv"><span class="l">Fastest upstream</span><span class="r mono">${esc(String(fastUp[0]).replace(':53', ''))} · ${Math.round(Number(fastUp[1]) * 1000)}${NB}ms</span></div>` : ''}
        </div>
        ${(topBlk.length || topCli.length) ? `<div class="ov-dns-cols">
          ${topBlk.length ? `<div><div class="ov-subh">Top blocked</div>${topBlk.map(([d, c]) => bar(d, `${c.toLocaleString()} (${((c / Math.max(1, adgB)) * 100).toFixed(1)}%)`, adgB ? (c / adgB) * 100 : 0, 'var(--crit)')).join('')}</div>` : ''}
          ${topCli.length ? `<div><div class="ov-subh">Top clients</div>${topCli.map(([ip, c]) => bar(ip, `${c.toLocaleString()} (${((c / cliTotal) * 100).toFixed(1)}%)`, (c / cliTotal) * 100, '#6366f1')).join('')}</div>` : ''}
        </div>` : ''}
        ${nodeDnsNotice}
        <div class="acts2" style="margin-top:10px"><a class="btn sm pill" href="${esc(adgAdminUrl)}" target="_blank" rel="noopener">${ic('globe')} Open AdGuard</a>${isNodeRole
          ? `<button type="button" class="btn sm pill is-node-locked" disabled aria-disabled="true" title="${esc(lockTip)}">${ic('pause')} Disable / Stop</button>`
          : `<button type="button" class="btn sm pill" data-ov-disable="1">${ic('pause')} Disable / Stop</button>`}</div>
      `, bd(adgOk ? (adg.protection_enabled ? 'Protection on' : 'Paused') : 'Offline', adgOk && adg.protection_enabled ? 'good' : 'warn'), 'ov-dns-compact');

      // NextDNS Card: cloud DNS filtering with the free-tier quota bar.
      // Shown instead of the AdGuard Home card whenever NextDNS is active/used.
      // The RPC reply never carries an API key, only a has_key flag, so this
      // card is safe to draw on every browser.
      const ndKey = nd.has_key === true;
      const ndTotal = Number(nd.total_queries || 0);
      const ndBlocked = Number(nd.blocked_queries || 0);
      const ndPct = Number(nd.blocked_percent || 0);
      const ndQuota = Number(nd.quota_limit || 300000);
      const ndUsedPct = ndQuota > 0 ? Math.min(100, (ndTotal / ndQuota) * 100) : 0;
      const ndStatus = String(nd.quota_status || 'unknown');
      const ndTop = (Array.isArray(nd.top_blocked) ? nd.top_blocked : []).slice(0, 2);
      const ndClients = (Array.isArray(nd.top_clients) ? nd.top_clients : []).slice(0, 2);
      const ndCliSum = ndClients.reduce((a, c) => a + Number(c.queries || 0), 0) || 1;
      const ndSlots = Array.isArray(nd.slots) ? nd.slots : [];
      const ndActiveSlot = Number(nd.active_slot || nd.slot || 1);
      const ndNext = ndSlots.find((s) => Number(s.slot) !== ndActiveSlot && s.configured);
      const ndNextName = ndNext ? `${ndNext.label || `Account ${ndNext.slot}`} (slot ${ndNext.slot})` : 'the next empty account slot';
      const ndName = nd.label || (nd.slot ? `Account ${nd.slot}` : 'NextDNS');
      const ndBadge = !ndOk
        ? (ndDnsActive ? bd('Active (No API key)', 'warn') : bd('Not set'))
        : ndStatus === 'exhausted'
          ? bd('Quota full', 'crit')
          : ndStatus === 'warning'
            ? bd('Near quota', 'warn')
            : (ndKey && !nd.error) ? bd(ndDnsActive ? 'Active' : 'Ready', 'good') : bd('No API key', 'warn');
      const ndWarn = (ndStatus === 'warning' || ndStatus === 'exhausted')
        ? `<div class="nd-warn">${ic('block')}<div><b>${ndStatus === 'exhausted' ? 'Monthly free quota reached' : 'Monthly free quota almost full'}</b><div>${ndTotal.toLocaleString()} of ${ndQuota.toLocaleString()} queries used. Open <a href="#dns">DNS &amp; Ad Blocking</a> and make <b>${esc(ndNextName)}</b> the active slot, then click <b>Apply NextDNS</b>.</div></div></div>`
        : '';
      const ndBody = !ndOk
        ? `<div class="hint" style="margin:0 0 8px">Cloud DNS filtering · current month${nd.profile ? ` · <span class="mono">${esc(nd.profile)}</span>` : ''}</div>
          <div class="nd-empty">
            <b>${ndDnsActive ? 'NextDNS DoH is active on the router' : 'No NextDNS account saved'}</b>
            <p>${ndDnsActive ? 'Save your NextDNS profile and API key in DNS &amp; Ad Blocking to show queries, blocked domains and the monthly quota bar here.' : 'NextDNS filters ads and trackers in the cloud, so no VPS is needed. Save a free-tier account in Security → DNS &amp; Ad Blocking.'}</p>
            ${nodeDnsNotice}
            ${isNodeRole
              ? `<button type="button" class="btn sm pill primary is-node-locked" disabled aria-disabled="true" title="${esc(lockTip)}">${ic('shield')} ${ndDnsActive ? 'Add API key' : 'Set up NextDNS'}</button>`
              : `<a class="btn sm pill primary" href="#dns">${ic('shield')} ${ndDnsActive ? 'Add API key' : 'Set up NextDNS'}</a>`}
          </div>`
        : (!ndKey || nd.error)
          ? `<div class="hint" style="margin:0 0 8px">Cloud DNS filtering · current month · ${esc(ndName)} · <span class="mono">${esc(nd.profile || '')}</span></div>
          <div class="nd-empty">
            <b>${nd.error ? 'Analytics not available' : 'Account saved, no API key yet'}</b>
            <p>${nd.error ? esc(String(nd.error)) : 'Add the NextDNS API key for this account to show queries, blocks and the free-quota bar here.'}</p>
            ${kv([['Router DNS', ndDnsActive ? bd('NextDNS DoH active', 'good') : bd('Not applied on router', 'warn')]])}
            ${nodeDnsNotice}
            <div class="acts2" style="margin-top:10px">${isNodeRole
              ? `<button type="button" class="btn sm pill is-node-locked" disabled aria-disabled="true" title="${esc(lockTip)}">${ic('shield')} ${nd.error ? 'Check NextDNS accounts' : 'Add API key'}</button>`
              : `<a class="btn sm pill" href="#dns">${ic('shield')} ${nd.error ? 'Check NextDNS accounts' : 'Add API key'}</a>`}</div>
          </div>`
          : `<div class="hint" style="margin:0 0 6px">Current month · ${esc(ndName)} · <span class="mono">${esc(nd.profile || '')}</span></div>
          <div class="adg-kpis">
            <div class="adg-kpi"><div class="k">DNS Queries</div><div class="v" style="color:var(--accent-ink)">${ndTotal.toLocaleString()}</div></div>
            <div class="adg-kpi"><div class="k">Blocked · ${ndPct.toFixed(2)}%</div><div class="v" style="color:var(--crit-ink)">${ndBlocked.toLocaleString()}</div></div>
          </div>
          ${bar('Monthly free quota', `${ndTotal.toLocaleString()} / ${ndQuota.toLocaleString()}`, ndUsedPct, ndStatus === 'exhausted' ? 'var(--crit)' : ndStatus === 'warning' ? 'var(--warn)' : 'var(--accent)')}
          <div class="ov-dns-kv">
            <div class="kv"><span class="l">Router DNS</span><span class="r">${ndDnsActive ? bd('Active', 'good') : bd('Saved', 'warn')}</span></div>
            <div class="kv"><span class="l">Quota left</span><span class="r">${Math.max(0, ndQuota - ndTotal).toLocaleString()}</span></div>
          </div>
          ${(ndTop.length || ndClients.length) ? `<div class="ov-dns-cols">
            ${ndTop.length ? `<div><div class="ov-subh">Top blocked</div>${ndTop.map((d) => bar(d.domain, `${Number(d.queries || 0).toLocaleString()} (${ndBlocked ? (((Number(d.queries) || 0) / ndBlocked) * 100).toFixed(1) : '0.0'}%)`, ndBlocked ? ((Number(d.queries) || 0) / ndBlocked) * 100 : 0, 'var(--crit)')).join('')}</div>` : ''}
            ${ndClients.length ? `<div><div class="ov-subh">Top clients</div>${ndClients.map((c) => bar(c.name || c.id || 'Device', `${Number(c.queries || 0).toLocaleString()} (${((Number(c.queries || 0) / ndCliSum) * 100).toFixed(1)}%)`, (Number(c.queries || 0) / ndCliSum) * 100, '#6366f1')).join('')}</div>` : ''}
          </div>` : ''}
          <div class="hint" style="margin:6px 0 0">Filtering applies only to devices enabled in Device DNS Filters.</div>
          ${ndWarn}
          ${nodeDnsNotice}
          <div class="acts2" style="margin-top:10px">${isNodeRole
            ? `<button type="button" class="btn sm pill is-node-locked" disabled aria-disabled="true" title="${esc(lockTip)}">${ic('sliders')} Manage NextDNS</button>${ndActive ? `<button type="button" class="btn sm pill is-node-locked" disabled aria-disabled="true" title="${esc(lockTip)}">${ic('pause')} Disable / Stop</button>` : ''}`
            : `<a class="btn sm pill" href="#dns">${ic('sliders')} Manage NextDNS</a>${ndActive ? `<button type="button" class="btn sm pill" data-ov-disable="1">${ic('pause')} Disable / Stop</button>` : ''}`}</div>`;
      const ndPanel = ipanel('shield', 'NextDNS', ndBody, ndBadge, 'ov-nd-card ov-dns-compact');

      // 5. Side-by-Side 2.4 GHz Wi-Fi & 5 GHz Wi-Fi Panels (matching 11-23-38 + interactive switches)
      const sysWifi = Array.isArray(ov?.wifi) ? ov.wifi : [];
      // Smart Connect: flag from router, or the same non-guest SSID on both bands
      const normalSsids = snap.ssids.filter((s) => s.mode !== 'sta' && !s.disabled && s.ssid && s.network !== 'guest');
      const n24 = normalSsids.filter((s) => s.band === '2.4 GHz');
      const n5 = normalSsids.filter((s) => s.band === '5 GHz');
      const truthy = (v) => v === true || v === 1 || ['1', 'on', 'true', 'enabled'].includes(String(v).toLowerCase());
      const scFlag = [ov?.wifi_smart_connect, ov?.smart_connect, ...normalSsids.map((x) => x.smart_connect ?? x.band_steering)].some(truthy);
      const scPairs = [];
      const used5 = new Set();
      n24.forEach((a) => { const b = n5.find((x) => x.ssid === a.ssid && !used5.has(x.id)); if (b) { used5.add(b.id); scPairs.push({ a, b }); } });
      if (!scPairs.length && scFlag) { for (let i = 0; i < Math.min(n24.length, n5.length); i += 1) scPairs.push({ a: n24[i], b: n5[i] }); }
      const smartOn = scPairs.length > 0;
      const mergedIds = new Set(scPairs.flatMap(({ a, b }) => [a.id, b.id]));
      const bandCode = (k) => (k === '2.4 GHz' ? '2g' : '5g');
      const lwFor = (x) => sysWifi.find((w) => w.dev === x.ifname || (w.essid === x.ssid && w.band === bandCode(x.band)));
      const clientsFor = (x) => Math.max(Number(x.clients || 0), Number(lwFor(x)?.clients || 0));
      const scBlock = smartOn ? ipanel('mesh', 'Smart Connect (Dual-Band Steering)', `
        <div class="ov-sc-list">${scPairs.map(({ a, b }) => {
          const c24 = clientsFor(a); const c5 = clientsFor(b); const tot = c24 + c5;
          const on = !a.disabled && !b.disabled;
          const sec = lwFor(a)?.encryption || a.encryption || lwFor(b)?.encryption || b.encryption || '—';
          return `<div class="ssid ov-sc-row">
            <div class="nm">
              <div><b>${esc(a.ssid)}</b>${bd('Main')}${tot ? bd(`${tot} device${tot === 1 ? '' : 's'}`, 'good') : '<span class="sub">0 devices</span>'}</div>
              <div class="ov-sc-split"><span class="nw">2.4 GHz · ${c24}</span><span class="nw">5 GHz · ${c5}</span></div>
              <div class="hint">Security: ${esc(sec)}</div>
            </div>
            <div class="r">${tgBtn(on, `Toggle ${a.ssid} on 2.4 GHz and 5 GHz`, `data-sc="${esc(a.id)},${esc(b.id)}"`)}<span class="bssid">2.4: ${esc(lwFor(a)?.bssid || '—')}<br>5: ${esc(lwFor(b)?.bssid || '—')}</span></div>
          </div>`;
        }).join('')}</div>`, bd('Smart Connect Active', 'good'), 'ov-sc') : '';
      const renderBandCard = (bandTitle, bandKey) => {
        const bCode = bandCode(bandKey);
        const allBand = snap.ssids.filter((s) => s.band === bandKey && s.mode !== 'sta');
        const radioCfg = (snap.radios || []).find((r) => r.band === bandKey) || {};
        // Enabled, named SSIDs on this band (aligned to SSID 1 / SSID 2 / SSID 3 slots)
        const enabledBand = allBand.filter((s) => !s.disabled && Boolean(s.ssid));
        const scOnBand = enabledBand.filter((s) => mergedIds.has(s.id));
        const extraSsids = enabledBand.filter((s) => !mergedIds.has(s.id));
        const ifnSet = new Set(allBand.map((s) => s.ifname).filter(Boolean));
        const bandLive = sysWifi.filter((w) => (w.dev && ifnSet.has(w.dev)) || w.band === bCode);
        const w0 = bandLive[0] || {};
        const anyUp = enabledBand.some((s) => s.up) || Boolean(radioCfg.up && enabledBand.length);
        const slotLabels = enabledBand.map((s, idx) => `SSID ${s.slot > 0 ? s.slot : idx + 1}`);
        const slotBadge = slotLabels.length
          ? `<span class="badge nw">${esc(slotLabels.join(' · '))}</span>`
          : '<span class="badge nw">Off</span>';
        const chVal = w0.channel > 0
          ? (w0.freq ? `${w0.channel} (${w0.freq})` : String(w0.channel))
          : (radioCfg.channel || allBand[0]?.channel || 'Auto');
        const chShort = w0.channel > 0 ? `Ch ${w0.channel}` : (radioCfg.channel && radioCfg.channel !== 'auto' ? `Ch ${radioCfg.channel}` : 'Auto');
        return ipanel('wifi', bandTitle, `
          <div class="kv2">
            <div>${kv([
              ['Standard', esc(w0.hwmode || (bandKey === '2.4 GHz' ? '802.11ax/n' : '802.11ax/ac'))],
              ['Max rate', esc(w0.bitrate || 'Auto')],
              ['Noise floor', w0.noise != null ? `${w0.noise}${NB}dBm` : '—'],
            ])}</div>
            <div>${kv([
              ['Channel', esc(chVal)],
              ['Width', esc(w0.htmode || radioCfg.htmode || '—')],
              ['Transmit power', w0.txpower ? `${w0.txpower}${NB}dBm` : (radioCfg.txpower ? `${radioCfg.txpower}${NB}dBm` : '—')],
            ])}</div>
          </div>
          ${extraSsids.map((s, idx) => {
            const lw = sysWifi.find((w) => w.dev === s.ifname || (w.essid === s.ssid && w.band === bCode));
            const devCnt = Math.max(s.clients, Number(lw?.clients || 0));
            const slotTxt = `SSID ${s.slot > 0 ? s.slot : idx + 1}`;
            return `<div class="ssid">
              <div class="nm">
                <div><b>${esc(s.ssid)}</b>${bd(slotTxt)}${bd(s.network === 'guest' ? 'Guest' : 'Main')}${devCnt ? bd(`${devCnt} device${devCnt === 1 ? '' : 's'}`, 'good') : '<span class="sub">0 devices</span>'}</div>
                <div class="hint">Security: ${esc(lw?.encryption || s.encryption || '—')}</div>
              </div>
              <div class="r">${tgBtn(!s.disabled, `Toggle ${s.ssid}`, `data-sid="${esc(s.id)}"`)}<span class="bssid">BSSID: ${esc(lw?.bssid || '—')}</span></div>
            </div>`;
          }).join('') || (scOnBand.length
            ? `<div class="ov-sc-empty">${ic('mesh')}<span>Smart Connect (${esc(scOnBand.map((s) => s.ssid).join(', '))}) active on this band · ${esc(chShort)}.</span></div>`
            : `<div class="ov-sc-empty">${ic('wifi')}<span>No extra SSIDs enabled on this band.</span></div>`)}
        `, `${bd(anyUp ? 'On' : 'Off', anyUp ? 'good' : '')} ${slotBadge}`);
      };

      const dnsFallbackPanel = ipanel('shield', 'DNS Filtering', `
        <div class="ov-off">
          <div class="ov-off-ic">${ic('shield')}</div>
          <div class="ov-off-t"><b>${(nd.dns_preset === 'adguard' || nd.dns_preset === 'nextdns') ? 'DNS Filter Preset Active' : 'No DNS Filter Configured'}</b>
            <p>${(nd.dns_preset === 'adguard' || nd.dns_preset === 'nextdns')
              ? 'Router DNS uses AdGuard public DoH with local block lists. Set up AdGuard Home or NextDNS for query telemetry.'
              : 'Neither AdGuard Home nor NextDNS is configured yet, so network-wide DNS filtering telemetry is unavailable.'}</p></div>
          <div class="sx-btns">
            ${isNodeRole
              ? `<button type="button" class="btn sm pill primary is-node-locked" disabled aria-disabled="true" title="${esc(lockTip)}">${ic('shield')} Set up AdGuard</button>
                 <button type="button" class="btn sm pill is-node-locked" disabled aria-disabled="true" title="${esc(lockTip)}">${ic('sliders')} Set up NextDNS</button>
                 <button type="button" class="btn sm pill is-node-locked" disabled aria-disabled="true" title="${esc(lockTip)}">${ic('pause')} Disable / Stop</button>`
              : `<a class="btn sm pill primary" href="#adguard-lan">${ic('shield')} Set up AdGuard</a>
                 <a class="btn sm pill" href="#dns">${ic('sliders')} Set up NextDNS</a>
                 ${nd.dns_preset && nd.dns_preset !== 'isp' ? `<button type="button" class="btn sm pill" data-ov-disable="1">${ic('pause')} Disable / Stop</button>` : ''}`}
          </div>
        </div>
        ${nodeDnsNotice}`, bd((nd.dns_preset === 'adguard' || nd.dns_preset === 'nextdns') ? 'Active' : 'Off', (nd.dns_preset === 'adguard' || nd.dns_preset === 'nextdns') ? 'good' : ''), 'ov-adg-off');

      // AdGuard runs on the router only: show the router-side facts, no VPS telemetry.
      const adgRouterPanel = ipanel('shield', 'AdGuard Home (on this router)', `
        <div class="hint" style="margin:0 0 10px">DNS filtering runs on this router. Query charts and top-domain lists need the VPS AdGuard API, so they are hidden.</div>
        ${kv([
          ['Router DNS', flagOn(adgLan?.router_using_adguard) ? bd('Using AdGuard', 'good') : bd('Not in use', 'warn')],
          ['Active DNS servers', `<span class="mono">${esc(adgLan?.active_servers || '—')}</span>`],
          ['DNS health', adgLan?.adguard_dns_ok ? bd('Responding', 'good') : bd('Timeout', 'warn')],
          ['WireGuard tunnel', adgLan?.wg_up ? bd('Up', 'good') : bd('Disabled')],
        ])}
        ${nodeDnsNotice}
        <div class="acts2" style="margin-top:12px">
          ${isNodeRole
            ? `<button type="button" class="btn sm pill is-node-locked" disabled aria-disabled="true" title="${esc(lockTip)}">${ic('sliders')} Manage LAN filter</button>
               <button type="button" class="btn sm pill is-node-locked" disabled aria-disabled="true" title="${esc(lockTip)}">${ic('pause')} Disable / Stop</button>`
            : `<a class="btn sm pill" href="#adguard-lan">${ic('sliders')} Manage LAN filter</a>
               <button type="button" class="btn sm pill" data-ov-disable="1">${ic('pause')} Disable / Stop</button>`}
        </div>`, bd('Router-local', 'good'), 'ov-adg-min');

      // 6. Overview header actions (Client Monitor bar removed)

      const ddnsEntries = Object.entries(ddnsCfg || {}).filter(([, v]) => v?.['.type'] === 'service');
      const ddnsBody = ddnsEntries.length ? `<div class="ov-ddns-grid${ddnsEntries.length === 1 ? ' one' : ''}">${ddnsEntries.map(([id, cfg]) => {
        const st = ddnsSt?.[id] || {};
        const en = String(cfg.enabled || '0') === '1';
        return `<div class="wifi-sub" style="margin:0">
          <div class="wifi-sub-h">
            <b>${esc(id)}</b>
            <div>${bd(cfg.ip_network || 'wan')} ${bd(st.pid ? 'Running' : en ? 'Enabled' : 'Disabled', st.pid ? 'good' : en ? 'warn' : '')}</div>
          </div>
          ${kv([
            ['Domain', `<span class="mono">${esc(cfg.lookup_host || cfg.domain || '—')}</span>`],
            ['IP · Next', `<span class="mono">${esc(st.ip || 'No data')}</span> · ${esc(st.next_update || (en ? 'Pending' : 'Off'))}`],
          ])}
        </div>`;
      }).join('')}</div>` : `<div class="empty" style="padding:14px">No DDNS services configured. ${isNodeRole ? `Configure on <a href="${esc(meshMainUrl)}" target="_blank" rel="noopener">${esc(meshMainIp)}</a>.` : '<a href="#ddns">Add Dynamic DNS →</a>'}</div>`;
      const ddnsNote = isNodeRole
        ? `<div class="oh-node-note">${ic('lock')}<span>Dynamic DNS is managed by the main router (<a href="${esc(meshMainUrl)}" target="_blank" rel="noopener">${esc(meshMainIp)}</a>).</span></div>`
        : '';
      const ddnsPanel = ipanel(
        'refresh',
        'Dynamic DNS',
        `${ddnsBody}${ddnsNote}`,
        isNodeRole
          ? `<button type="button" class="btn sm pill is-node-locked" disabled aria-disabled="true" title="${esc(lockTip)}">${ic('lock')} Configure</button>`
          : `<a class="btn sm pill" href="#ddns">Configure</a>`,
        'ov-ddns-card'
      );

      // System Optimizer (openhome-sysopt) live daemon telemetry from sys_overview.sysopt
      const so = ov?.sysopt || {};
      const soRunning = so.running === true;
      const soRaw = String(so.state || '').toLowerCase();
      const soState = !soRunning ? 'stopped' : (['cool', 'warm', 'hot'].includes(soRaw) ? soRaw : 'cool');
      const soLabel = { cool: 'Cool', warm: 'Warm', hot: 'Hot', stopped: 'Stopped' }[soState];
      const soTone = { cool: 'good', warm: 'warn', hot: 'crit', stopped: '' }[soState];
      const soGovRaw = so.cpu_governor != null ? String(so.cpu_governor).trim() : '';
      const soGov = soGovRaw && soGovRaw.toUpperCase() !== 'N/A' ? soGovRaw : 'fixed';
      const soPressure = Number(so.mem_pressure) === 1 ? 'High' : 'Normal';
      const sysoptPanel = ipanel('pulse', 'System Optimizer', `
        <div class="ov-dns-kv">
          <div class="kv"><span class="l">Thermal</span><span class="r">${bd(soLabel, soTone)}</span></div>
          <div class="kv"><span class="l">Governor</span><span class="r mono">${esc(soGov)}</span></div>
          <div class="kv"><span class="l">Pressure</span><span class="r">${bd(soPressure, Number(so.mem_pressure) === 1 ? 'warn' : 'good')}</span></div>
        </div>
        <div class="acts2" style="margin-top:10px">
          <a class="btn sm pill" href="#processes">${ic('chip')} Processes</a>
          <a class="btn sm pill" href="#hardware">${ic('chip')} Hardware</a>
        </div>
      `, bd(soRunning ? `Running - ${soLabel}` : 'Stopped', soRunning ? soTone : 'warn'), 'ov-sysopt');

      const bindQuickEvents = (root = el) => {
        if (isNodeRole) return;
        root.querySelector('#ov-adg')?.addEventListener('click', () => openAdguardModal(renderView));
        root.querySelector('#ov-sqm')?.addEventListener('click', () => openSqmModal(wanDev));
        root.querySelector('#ov-upd')?.addEventListener('click', openUpdatesModal);
        el.querySelectorAll('[data-ov-disable]').forEach((b) => {
          if (b.dataset.bound) return;
          b.dataset.bound = '1';
          b.onclick = async () => {
            if (b.disabled) return;
            b.disabled = true;
            const label = b.innerHTML;
            b.textContent = 'Disabling…';
            try {
              const r = await ubusCall('openhome', 'dns_disable', {});
              if (!r?.ok) throw new Error(r?.error || 'Disable failed');
              toast('DNS disabled; ISP Default is active');
              await renderView();
            } catch (err) {
              b.disabled = false;
              b.innerHTML = label;
              toast(`Failed: ${err.message}`);
            }
          };
        });
      };
      const bindWifiEvents = (root = el) => {
        if (isNodeRole) {
          root.querySelectorAll('[data-sc], [data-sid]').forEach((b) => {
            b.disabled = true;
            b.setAttribute('aria-disabled', 'true');
            b.title = lockTip;
          });
          return;
        }
        root.querySelectorAll('[data-sc]').forEach((b) => {
          b.onclick = async () => {
            const ids = String(b.dataset.sc).split(',').filter(Boolean);
            const nextOn = !b.classList.contains('on');
            b.disabled = true;
            try {
              for (const id of ids) await uciSet('wireless', id, { disabled: nextOn ? '0' : '1' });
              await uciCommit('wireless');
              await safeCall('openwrt.services', 'wifi_apply');
              toast(`Smart Connect ${nextOn ? 'enabled' : 'disabled'} on 2.4 GHz + 5 GHz`);
              renderView();
            } catch (err) {
              toast(`Error: ${err.message}`);
              b.disabled = false;
            }
          };
        });
        root.querySelectorAll('[data-sid]').forEach((b) => {
          b.onclick = async () => {
            const id = b.dataset.sid;
            const nextOn = !b.classList.contains('on');
            b.disabled = true;
            try {
              await uciSet('wireless', id, { disabled: nextOn ? '0' : '1' });
              await uciCommit('wireless');
              await safeCall('openwrt.services', 'wifi_apply');
              toast(`Wi-Fi ${nextOn ? 'enabled' : 'disabled'}`);
              renderView();
            } catch (err) {
              toast(`Error: ${err.message}`);
              b.disabled = false;
            }
          };
        });
      };

      const quickHtml = ipanel(
        'sliders',
        'Quick controls & VPN',
        quickStrip,
        isNodeRole
          ? `${nodeBadgeHtml} <button type="button" class="btn sm pill is-node-locked" disabled aria-disabled="true" title="${esc(lockTip)}">${ic('lock')} Wi-Fi settings</button>`
          : `<a class="btn sm pill" href="#wifi-24">Wi-Fi settings</a>`
      );
      const portsHtml = ipanel('repeat', 'Ethernet Ports', `<div class="ov-ports">${portCards || '<div class="empty">No physical ports reported.</div>'}</div><div class="ov-lan6">${lan6Body}</div>`, '', 'ov-balance');
      // Line health bar + 5-target latency probes (embedded directly inside the existing Internet card — zero duplicate cards!)
      const histAll = Array.isArray(netHist?.samples) ? netHist.samples : [];
      const histOutAll = Array.isArray(netHist?.outages) ? netHist.outages : [];
      const okSamples = histAll.filter((s) => s.reachable && s.ok).length;
      const healthPct = histAll.length ? `${((okSamples / histAll.length) * 100).toFixed(2)}%` : (wanUp && netReach ? '100.00%' : '—');
      const healthSlices36 = (histAll.length ? histAll.slice(-36) : []).map((s) => {
        const cls = (!s.reachable || !s.ok) ? 'down' : (!s.dns_ok ? 'dns' : (s.latency_ms <= 40 ? 'ok' : (s.latency_ms <= 100 ? 'mid' : 'warn')));
        return `<i class="${cls}" title="${esc(s.latency_ms ? `${s.latency_ms} ms` : 'timeout')}"></i>`;
      }).join('') || `<i class="${wanUp ? (netReach ? 'ok' : 'warn') : 'down'}"></i>`;
      const probeList = Array.isArray(probesRes?.probes) && probesRes.probes.length
        ? probesRes.probes
        : [
            { id: 'gw', label: 'Gateway', latency_ms: null },
            { id: 'adguard', label: 'AdGuard', latency_ms: null },
            { id: 'cloudflare', label: 'Cloudflare', latency_ms: null },
            { id: 'google', label: 'Google', latency_ms: null },
            { id: 'quad9', label: 'Quad9', latency_ms: null },
          ];
      const probeIcon = (pid) => {
        if (pid === 'gw') return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="13" width="18" height="7" rx="2"/><path d="M7 16.5h.01M11 16.5h.01M8 13V8M16 13V8M6.5 5.5a7.5 7.5 0 0 1 11 0"/></svg>`;
        if (pid === 'adguard') return `<svg viewBox="0 0 24 24"><path fill="#68bc71" d="M12 2.5 4.5 5.8v5.5c0 4.8 3.2 9.1 7.5 10.2 4.3-1.1 7.5-5.4 7.5-10.2V5.8L12 2.5Z"/><path fill="#fff" d="m10.7 15.8-3.2-3.2 1.2-1.2 2 2 4.6-4.6 1.2 1.2-5.8 5.8Z"/></svg>`;
        if (pid === 'nextdns') return `<svg viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="5" fill="#007aff"/><path fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" d="M8.5 15.5v-7l7 7v-7"/></svg>`;
        if (pid === 'cloudflare') return `<svg viewBox="0 0 24 24" fill="#f38020"><path d="M16.6 18H7.2a4.2 4.2 0 0 1-.8-8.3A5.5 5.5 0 0 1 17 10.6a3.7 3.7 0 0 1-.4 7.4Z"/></svg>`;
        if (pid === 'google') return `<svg viewBox="0 0 24 24"><path fill="#4285F4" d="M21.8 12.2c0-.7-.1-1.4-.2-2H12v3.9h5.5a4.7 4.7 0 0 1-2 3.1v2.6h3.3c1.9-1.8 3-4.4 3-7.6Z"/><path fill="#34A853" d="M12 22c2.7 0 5-.9 6.7-2.4l-3.3-2.6c-.9.6-2 1-3.4 1-2.6 0-4.9-1.8-5.7-4.2H2.9v2.7A10 10 0 0 0 12 22Z"/><path fill="#FBBC05" d="M6.3 13.8a6 6 0 0 1 0-3.6V7.5H2.9a10 10 0 0 0 0 9l3.4-2.7Z"/><path fill="#EA4335" d="M12 6c1.5 0 2.8.5 3.9 1.5l2.9-2.9A10 10 0 0 0 2.9 7.5l3.4 2.7C7.1 7.8 9.4 6 12 6Z"/></svg>`;
        if (pid === 'quad9') return `<svg viewBox="0 0 24 24"><path fill="#1e88e5" d="M12 2.5 4.5 5.8v5.7c0 4.6 3.2 8.9 7.5 10 4.3-1.1 7.5-5.4 7.5-10V5.8L12 2.5Z"/><text x="12" y="15.8" text-anchor="middle" font-size="9.5" font-weight="800" fill="#fff">9</text></svg>`;
        if (pid === 'meta') return `<svg viewBox="0 0 24 24" fill="none" stroke="#0668e1" stroke-width="2.1"><path d="M4 15c0-4 2.5-7 5-7 2 0 3.2 2 5 5 1.8 3 3 3 4 3 1.5 0 2-1.5 2-3s-1-4-3-4c-2 0-3.2 2-5 5s-3 3-4.5 3C5 17 4 16 4 15Z"/></svg>`;
        if (pid === 'telegram') return `<svg viewBox="0 0 24 24" fill="#26a5e4"><path d="M21 4 3.6 10.8c-1.2.5-1.2 1.2-.2 1.5l4.4 1.4 10.2-6.4c.5-.3.9-.1.5.2l-8.3 7.5-.3 4.6c.4 0 .6-.2.9-.4l2.2-2.1 4.5 3.3c.8.5 1.4.2 1.6-.8L22 5.4c.3-1.2-.4-1.7-1-1.4Z"/></svg>`;
        if (pid === 'apple') return `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M16.7 12.8c0-2.1 1.7-3.1 1.8-3.2-1-1.5-2.5-1.7-3.1-1.7-1.3-.1-2.5.8-3.2.8s-1.7-.8-2.8-.8c-1.4 0-2.7.8-3.5 2.1-1.5 2.6-.4 6.5 1.1 8.6.7 1 1.6 2.2 2.7 2.1 1.1 0 1.5-.7 2.8-.7s1.7.7 2.8.7c1.2 0 1.9-1 2.6-2.1.8-1.2 1.2-2.4 1.2-2.5 0 0-2.4-.9-2.4-3.2ZM14.6 6.4c.6-.7 1-1.7.9-2.7-.9 0-2 .6-2.6 1.3-.6.6-1.1 1.7-.9 2.6 1 .1 2-.5 2.6-1.2Z"/></svg>`;
        if (pid === 'microsoft') return `<svg viewBox="0 0 24 24"><rect x="3" y="3" width="8.5" height="8.5" fill="#f25022"/><rect x="12.5" y="3" width="8.5" height="8.5" fill="#7fba00"/><rect x="3" y="12.5" width="8.5" height="8.5" fill="#00a4ef"/><rect x="12.5" y="12.5" width="8.5" height="8.5" fill="#ffb900"/></svg>`;
        return `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2a10 10 0 0 0-3.2 19.5c.5.1.7-.2.7-.5v-1.7c-2.8.6-3.4-1.3-3.4-1.3-.5-1.1-1.1-1.4-1.1-1.4-.9-.6.1-.6.1-.6 1 .1 1.5 1 1.5 1 .9 1.5 2.3 1.1 2.9.8.1-.6.3-1.1.6-1.3-2.2-.3-4.6-1.1-4.6-4.9 0-1.1.4-2 1-2.7-.1-.2-.4-1.3.1-2.6 0 0 .8-.3 2.7 1a9.4 9.4 0 0 1 5 0c1.9-1.3 2.7-1 2.7-1 .5 1.3.2 2.4.1 2.6.6.7 1 1.6 1 2.7 0 3.8-2.4 4.6-4.6 4.9.4.3.7.9.7 1.8v2.7c0 .3.2.6.7.5A10 10 0 0 0 12 2Z"/></svg>`;
      };
      const probesHtml = `<div class="oh-probe-row">${probeList.map((p) => {
        const ms = typeof p.latency_ms === 'number' && Number.isFinite(p.latency_ms) ? p.latency_ms : null;
        const tone = p.lost ? 'bad' : ms == null ? '' : ms < 120 ? 'ok' : ms < 300 ? 'warn' : 'bad';
        const txt = p.lost ? 'Timeout' : ms != null ? `${ms < 10 ? ms.toFixed(1) : Math.round(ms)}ms` : '—';
        return `<div class="oh-probe-item ${tone}" title="${esc(`${p.label}${p.host ? ` (${p.host})` : ''}`)}"><span class="oh-probe-ic">${probeIcon(p.id)}</span><span class="lbl">${esc(p.label)}</span><b class="${tone}">${esc(txt)}</b></div>`;
      }).join('')}</div>`;
      const tierNow = String(netRes?.dns_tier || '').toLowerCase();
      const dnsHopState = !netKnown ? '' : (netDnsOk ? (tierNow === 'adguard' || adgActive || tierNow === 'nextdns' || ndActive ? 'acc' : 'on') : 'warn');
      const dnsHopLabel = tierNow === 'adguard' ? 'AdGuard' : tierNow === 'nextdns' ? 'NextDNS' : tierNow === 'wan' ? 'ISP DNS' : (adgActive ? 'AdGuard' : ndActive ? 'NextDNS' : 'ISP DNS');
      const inetHopState = !wanUp ? 'bad' : (!netKnown ? '' : (netReach ? 'on' : 'bad'));
      const pathHops = [
        { lbl: `${onlineClients.length} Devices`, icon: 'users', cls: onlineClients.length ? 'on' : '' },
        { lbl: 'Router', icon: 'chip', cls: 'on' },
        { lbl: dnsHopLabel, icon: 'shield', cls: dnsHopState },
        { lbl: wanUp && netReach ? 'ISP' : 'Offline', icon: 'globe', cls: inetHopState },
      ];
      const reqPathHtml = `<div class="oh-path" role="list" aria-label="Live DNS and internet path" title="DNS failover order: AdGuard Home → NextDNS → ISP DNS (auto-returns to AdGuard when online)">${pathHops.map((h, i) => {
        const prev = i > 0 ? pathHops[i - 1] : null;
        const linkCls = !prev ? '' : (h.cls === 'bad' || prev.cls === 'bad' ? 'bad' : (h.cls === 'acc' ? 'acc' : (h.cls === 'on' && prev.cls ? 'on' : '')));
        return `${i > 0 ? `<div class="oh-path-link ${linkCls}" aria-hidden="true"></div>` : ''}<div class="oh-path-node ${h.cls}" role="listitem"><span class="oh-path-ic">${ic(h.icon)}</span><span>${esc(h.lbl)}</span></div>`;
      }).join('')}</div>`;
      const lineHealthInline = `<div class="oh-isp-inline" style="margin-top:14px;padding-top:12px;border-top:1px solid var(--line-soft)">
        <div class="oh-isp-bar-h" style="margin-top:0"><span>Line health <b style="color:${histOutAll.length ? 'var(--warn-ink)' : 'var(--good-ink)'}">${esc(healthPct)}</b></span><a href="#timeline" class="sub" style="text-decoration:none">${histOutAll.length} event${histOutAll.length === 1 ? '' : 's'} · Timeline →</a></div>
        <div class="oh-health-strip" title="${histAll.length} samples">${healthSlices36}</div>
        ${reqPathHtml}
        ${probesHtml}
      </div>`;
      const wanHtml = ipanel(
        'globe',
        'Internet',
        `${wanPanelBody}${lineHealthInline}`,
        isNodeRole
          ? `<button type="button" class="btn sm pill is-node-locked" disabled aria-disabled="true" title="${esc(lockTip)}">${ic('lock')} Edit</button>`
          : `<a class="btn sm pill" href="#speedtest">${ic('pulse')} Speed test</a> <a class="btn sm pill" href="#wan">Edit</a>`,
        'ov-balance'
      );

      const activeList = [...onlineClients]
        .sort((a, b) => {
          const sa = (Number(a.rxBps) || 0) + (Number(a.txBps) || 0);
          const sb = (Number(b.rxBps) || 0) + (Number(b.txBps) || 0);
          return (sb - sa) || ((b.totalBytes || 0) - (a.totalBytes || 0));
        })
        .slice(0, 8);
      const activePanel = activeList.length
        ? ipanel('users', 'Active Clients', `<div class="oh-active-wrap"><div class="oh-active-strip" data-count="${activeList.length}">${activeList.map((c) => {
            const nm = c.name || c.hostname || c.ip || c.mac || 'Device';
            const liveBps = (Number(c.rxBps) || 0) + (Number(c.txBps) || 0);
            const vol = liveBps >= 2048
              ? `↓ ${fmtSpeed(Number(c.rxBps) || liveBps)}`
              : c.totalBytes > 0
                ? fmtBytes(c.totalBytes)
                : (c.signal != null && Number(c.signal) < 0 ? `${c.signal}${NB}dBm` : (c.conn === 'wired' ? 'Wired' : 'Online'));
            const iconKey = c.icon || deviceIcon(nm);
            return `<a class="oh-active-tile is-live" href="#client-monitor" title="${esc(`${nm}${c.ip ? ` · ${c.ip}` : ''}`)}"><div class="oh-active-ic">${deviceIconSvg(iconKey)}</div><div class="oh-active-nm">${esc(nm)}</div><div class="oh-active-vol">${esc(vol)}</div></a>`;
          }).join('')}</div></div>`, `<a class="btn sm pill" href="#client-monitor">All ${onlineClients.length}</a>`)
        : '';

      const wifiMeasured = onlineClients.filter((c) => {
        if (c.conn !== 'wifi') return false;
        const s = Number(c.signal);
        if (!Number.isFinite(s) || s >= 0 || s < -110) return false;
        const bStr = String(c.band || '');
        if (covBand === '5') return /5/.test(bStr);
        if (covBand === '24') return /2\.?4|2g/i.test(bStr);
        return true;
      });
      const sigGood = wifiMeasured.filter((c) => Number(c.signal) >= -65).length;
      const sigFair = wifiMeasured.filter((c) => Number(c.signal) < -65 && Number(c.signal) >= -72).length;
      const sigPoor = wifiMeasured.filter((c) => Number(c.signal) < -72).length;
      const rulerDots = wifiMeasured.slice(0, 18).map((c, idx, arr) => {
        const dbm = Math.max(-90, Math.min(-30, Number(c.signal)));
        const x = ((dbm + 90) / 60) * 100;
        let overlap = 0;
        for (let j = 0; j < idx; j++) {
          const prevX = ((Math.max(-90, Math.min(-30, Number(arr[j].signal))) + 90) / 60) * 100;
          if (Math.abs(prevX - x) < 2.6) overlap++;
        }
        const oy = overlap === 0 ? 0 : (overlap % 2 === 1 ? -4 : 4);
        const cls = dbm < -72 ? 'bad' : (dbm < -65 ? 'warn' : '');
        return `<a class="oh-sig-dot ${cls}" href="#client-monitor" style="left:${x.toFixed(1)}%;margin-top:${oy}px" title="${esc(`${c.name || c.hostname || c.ip}: ${dbm} dBm`)}"></a>`;
      }).join('');
      const covPanel = ipanel('wifi', 'Wireless Signal Coverage', `
        <div class="oh-sig-stats">
          <span>Good <b class="ok">${sigGood}</b></span>
          <span>Fair <b class="warn">${sigFair}</b></span>
          <span>Poor <b class="bad">${sigPoor}</b></span>
          <span style="margin-left:auto">${wifiMeasured.length ? `${wifiMeasured.length} sampled` : 'No Wi-Fi RSSI reported'}</span>
        </div>
        <div class="oh-sig-track">
          <div class="oh-sig-zones"><span class="bad"></span><span class="warn"></span><span class="ok"></span></div>
          ${rulerDots}
        </div>
        <div class="oh-sig-ticks"><span>-90 dBm</span><span>-80</span><span>-70</span><span>-60</span><span>-50</span><span>-40</span><span>-30 dBm</span></div>
      `, `<div class="oh-lc-toggle" role="group" aria-label="Coverage band"><button type="button" data-cband="all" class="${covBand === 'all' ? 'on' : ''}">All</button><button type="button" data-cband="5" class="${covBand === '5' ? 'on' : ''}">5G</button><button type="button" data-cband="24" class="${covBand === '24' ? 'on' : ''}">2.4G</button></div>`);

      const chartModeNow = chart.getMode();
      const chartHeadRight = `<div class="oh-lc-head-r"><div class="oh-lc-toggle" role="group" aria-label="Chart style"><button type="button" data-cmode="line" class="${chartModeNow === 'line' ? 'on' : ''}">Line</button><button type="button" data-cmode="bars" class="${chartModeNow === 'bars' ? 'on' : ''}">Bars</button></div><span class="badge good" id="ov-wan-dev-badge"><span class="dot"></span>${esc(wanDev)} · Live</span></div>`;

      const bindBlendControls = () => {
        el.querySelectorAll('[data-cmode]').forEach((btn) => {
          btn.onclick = () => {
            chart.setMode(btn.dataset.cmode);
            el.querySelectorAll('[data-cmode]').forEach((b) => b.classList.toggle('on', b.dataset.cmode === chart.getMode()));
          };
        });
        el.querySelectorAll('[data-cband]').forEach((btn) => {
          btn.onclick = () => { covBand = btn.dataset.cband; renderView(); };
        });
      };

      const wifiHtml = `${scBlock ? `<div class="ov-sc-wrap">${scBlock}</div>` : ''}
        <div class="grid12 eq ov-wifi">
          <div class="s6">${renderBandCard('2.4 GHz Wi-Fi', '2.4 GHz')}</div>
          <div class="s6">${renderBandCard('5 GHz Wi-Fi', '5 GHz')}</div>
        </div>
        ${covPanel}`;
      const svcSide = `<div class="ov-svc-stack">${sysoptPanel}${ddnsPanel}</div>`;
      const svcFull = `<div class="ov-svc-grid"><div class="ov-svc-dns">${adgLive ? adgPanel : adgActive ? adgRouterPanel : ndActive ? ndPanel : dnsFallbackPanel}</div>${svcSide}</div>`;
      const trioHtml = `${cpuPanel}${memPanel}${storagePanel}`;
      const headActions = `<a class="btn" href="#timeline">${ic('clock')} Timeline</a> ${ndActive ? `<a class="btn" href="#dns">${ic('shield')} NextDNS</a>` : `<a class="btn" href="#device-dns">${ic('shield')} Device DNS Filter</a>`} <a class="btn" href="#map">${ic('map')} Network Map</a>`;
      const ovHead = `<div class="page-head ov-head">
        <div class="ov-head-title"><div class="breadcrumb">General</div><h1>Overview</h1><p>Live router status, hardware health, DNS filtering telemetry, and Wi-Fi controls.</p></div>
        <div class="ov-head-actions">
          <div class="ph-act">${headActions}</div>
        </div>
      </div>`;

      if (mounted && el.querySelector('#ov-spark')) {
        const patch = (id, html) => { const n = el.querySelector(`#${id}`); if (n) n.innerHTML = html; };
        patch('ov-tile-net', tileNet);
        const netEl = el.querySelector('#ov-tile-net');
        if (netEl) netEl.className = `ov-tile${meshNetRim}`;
        patch('ov-tile-sys', tileSys);
        patch('ov-tile-wifi', tileWifi);
        const wifiEl = el.querySelector('#ov-tile-wifi');
        if (wifiEl) wifiEl.className = `ov-tile${meshWifiRim}`;
        const wanBadge = el.querySelector('#ov-wan-dev-badge');
        if (wanBadge) wanBadge.innerHTML = `<span class="dot"></span>${esc(wanDev)} · Live`;
        patch('ov-quick-slot', quickHtml);
        patch('ov-wan-slot', wanHtml);
        patch('ov-ports-slot', portsHtml);
        patch('ov-active-slot', activePanel);
        patch('ov-wifi-slot', wifiHtml);
        patch('ov-svc-slot', svcFull);
        patch('ov-info-slot', routerInfoPanel);
        patch('ov-trio-slot', trioHtml);
        bindQuickEvents(el.querySelector('#ov-quick-slot') || el);
        bindWifiEvents(el.querySelector('#ov-wifi-slot') || el);
        bindBlendControls();
      } else {
        el.innerHTML = `<div class="ov-wrap ov2">
          ${ovHead}
          ${top4}
          ${secH('Connection')}
          <div class="grid12 eq">
            <div class="s8">${ipanel('pulse', 'Internet throughput', sparkBody, chartHeadRight)}</div>
            <div class="s4" id="ov-quick-slot">${quickHtml}</div>
            <div class="s7" id="ov-wan-slot">${wanHtml}</div>
            <div class="s5" id="ov-ports-slot">${portsHtml}</div>
          </div>
          <div id="ov-active-slot" style="margin-top:14px">${activePanel}</div>
          ${secH('Wi-Fi')}
          <div id="ov-wifi-slot">${wifiHtml}</div>
          ${secH('Network services')}
          <div id="ov-svc-slot">${svcFull}</div>
          ${secH('Router health')}
          <div class="ov-info-row" id="ov-info-slot">${routerInfoPanel}</div>
          <div class="ov-trio" id="ov-trio-slot">${trioHtml}</div>
        </div>`;
        mounted = true;
        bindQuickEvents(el);
        bindWifiEvents(el);
        bindBlendControls();
        chart.attach(el.querySelector('#ov-spark'));
      }

      // Patch the badge in place when the first fresh probe arrives, so the
      // page never waits for the network to open.
      const applyNet = (r) => {
        const badge = el.querySelector('#ov-net-state');
        const note = el.querySelector('#ov-net-note');
        if (!badge || !r?.known) return;
        const curMs = (typeof window !== 'undefined' && window.__openhomeMeshState) || null;
        const curNodeActive = Boolean(curMs && curMs.role === 'node' && (curMs.wanAsLan || curMs.wirelessMesh));
        if (!curNodeActive) {
          const wUp = r.wan ? Boolean(r.wan.up) : wanUp;
          const reach = Boolean(r.reachable);
          const dnsBad = wUp && reach && (r.dns_degraded === true || r.dns_ok === false);
          const txt = !wUp ? 'Disconnected' : (reach ? 'Connected' : 'Disconnected');
          badge.innerHTML = bd(txt, reach && wUp ? 'good' : 'crit');
          if (note) {
            note.textContent = !wUp
              ? 'WAN link is down'
              : (dnsBad ? 'DNS issue — connection is okay'
                : (reach ? `Internet reachable${Number(r.latency_ms) > 0 ? ` in ${r.latency_ms} ms` : ''}`
                  : 'No internet reachability. The router cannot open a TCP or HTTPS connection.'));
          }
        }
        const dnsRow = el.querySelector('#ov-dns-check');
        if (dnsRow && r.dns_tier !== undefined && !isNodeRole) {
          const ok = r.dns_ok !== false;
          const lbl = String(r.dns_provider || { adguard: 'AdGuard Home', nextdns: 'NextDNS', wan: 'ISP DNS', public: 'Public DNS', gateway: 'Gateway DNS', custom: 'Custom DNS', doh: 'Encrypted DNS' }[String(r.dns_tier || '')] || '');
          dnsRow.innerHTML = `${bd(ok ? 'Working' : 'Issue', ok ? 'good' : 'warn')}${lbl ? ` <b>${esc(lbl)}</b>` : ''}${r.dns_server && r.dns_server !== lbl ? ` <span class="mono">${esc(r.dns_server)}</span>` : ''}`;
        }
      };
      if (netRes?.stale) {
        setTimeout(async () => {
          const fresh = await safeCall('openhome', 'net_status');
          if (fresh) slowCache.netRes = fresh;
          if (ctx.alive()) applyNet(fresh);
        }, 2500);
      }
      el.querySelector('#ov-hm-strip')?.remove();
    };

    await renderView();
    let timer = null;
    let rateTimer = null;
    // Light WAN-rate patcher: text, bar labels and sparkline only. No full re-render.
    const paintRate = () => {
      const set = (id, txt) => { const n = el.querySelector(`#${id}`); if (n) n.textContent = txt; };
      set('ov-speed-total', rate.ready ? fmtSpeed(rate.rx + rate.tx) : MEASURING);
      set('ov-speed-io', rate.ready ? `↓ ${fmtSpeed(rate.rx)} · ↑ ${fmtSpeed(rate.tx)}` : '↓ — · ↑ —');
      set('ov-le-dl', rate.ready ? fmtSpeed(rate.rx) : '—');
      set('ov-le-ul', rate.ready ? fmtSpeed(rate.tx) : '—');
      set('ov-cm-dl', rate.ready ? fmtSpeed(rate.rx) : MEASURING);
      set('ov-cm-ul', rate.ready ? fmtSpeed(rate.tx) : MEASURING);
    };
    const rateTick = async () => {
      if (rateTimer) { clearTimeout(rateTimer); rateTimer = null; }
      if (!ctx.alive()) return;
      const pCfg = getPollingProfile();
      if (document.hidden || !wanDevName) { rateTimer = setTimeout(rateTick, pCfg.overviewMs); return; }
      let gotFresh = false;
      try {
        const t0 = Date.now();
        const st = await safeCall('network.device', 'status');
        const tMid = (t0 + Date.now()) / 2;
        const cur = st?.[wanDevName]?.statistics;
        if (cur) {
          gotFresh = sampleRate({ rx: Number(cur.rx_bytes || 0), tx: Number(cur.tx_bytes || 0) }, tMid);
          if (gotFresh) paintRate();
        }
      } catch { /* keep the slow full refresh */ }
      if (ctx.alive()) rateTimer = setTimeout(rateTick, rate.ready ? pCfg.rateMs : 800);
    };
    rateTick();
    const onVisible = () => { if (!document.hidden) rateTick(); };
    document.addEventListener('visibilitychange', onVisible);
    const poll = () => {
      if (!ctx.alive()) return;
      timer = setTimeout(async () => { try { await renderView(); } finally { poll(); } }, getPollingProfile().overviewMs);
    };
    poll();
    ctx.onCleanup(() => {
      clearTimeout(timer);
      clearTimeout(rateTimer);
      document.removeEventListener('visibilitychange', onVisible);
    });
  });
}
