// Client Monitor (v15): Devices & Protection, Fixed IP & Wake, Usage History, Blocked Days & Hours.
// Backend/ubus contracts are unchanged (luci.clientmonitor, openwrt.services wol_wake, uci dhcp/firewall).
import { ubusCall, uciGet, uciSet, uciAdd, uciDelete, uciCommit, fileExec } from '../ubus.js?v=11';
import { esc, ic, head, panel, row, inp, sel, tg, seg, tbl, bd, sigHtml, deviceIcon, fmtBytes, toast, openModal } from '../ui.js?v=9';
import { safeCall, safeUci, fetchSnapshot, confirmModal, promptModal, getMeshNodeState, meshNodeLockCard, getPollingProfile } from './shared.js?v=19';
import { createLiveChart } from './livechart.js?v=4';
import { ico, iconBtn, statusDot, deviceIconSvg, DEVICE_ICONS, DEVICE_ICON_LABELS } from './icons.js?v=6';

const PARENTAL_PREFIX = 'JIO_PC_';
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

// ---------------------------------------------------------------------------------------------
// Persistent UI state. Lives at module level + sessionStorage so filter / search / sort / period
// survive route changes (#client-monitor -> #usage -> elsewhere -> back) and reloads of the tab.
// ---------------------------------------------------------------------------------------------
const STATE_KEY = 'jio-cm-state-v2';
const FILTERS = [
  ['online', 'Online', 'Devices connected now'],
  ['5g', '5G', 'Online on 5 GHz Wi-Fi'],
  ['24g', '2.4G', 'Online on 2.4 GHz Wi-Fi'],
  ['wired', 'Wired', 'Online devices on Ethernet'],
  ['quarantine', 'Quarantine', 'New devices waiting for approval (auto-quarantine)'],
  ['blocked', 'Blocked', 'Devices you blocked'],
  ['all', 'All', 'Every known device'],
];
const PERIODS = [['current', 'Live session'], ['7d', '7 Days'], ['15d', '15 Days'], ['1m', '1 Month'], ['6m', '6 Months']];
const DEFAULT_STATE = { filter: 'all', search: '', sortBy: 'status', period: 'current', usageSort: 'online', usageOnline: false };
function loadState() {
  const st = { ...DEFAULT_STATE };
  try {
    const v = JSON.parse(sessionStorage.getItem(STATE_KEY) || 'null');
    if (v && typeof v === 'object') {
      if (FILTERS.some((f) => f[0] === v.filter)) st.filter = v.filter;
      if (typeof v.search === 'string') st.search = v.search.slice(0, 80);
      if (['status', 'speed', 'name', 'traffic'].includes(v.sortBy)) st.sortBy = v.sortBy;
      if (PERIODS.some((p) => p[0] === v.period)) st.period = v.period;
      if (['online', 'usage'].includes(v.usageSort)) st.usageSort = v.usageSort;
      st.usageOnline = v.usageOnline === true;
    }
  } catch { /* ignore */ }
  return st;
}
const persistState = (st) => { try { sessionStorage.setItem(STATE_KEY, JSON.stringify(st)); } catch { /* ignore */ } };

const LIVE_POLL_MS = 1500;
const LIVE_RETRY_MS = 600;
const FULL_POLL_MS = 8000;
const RATE_CACHE_KEY = 'jio-cm-live-v2';
const RATE_CACHE_MS = 45000;
const MEASURING = '—';
const USAGE_ROWS = 50;
const SPARK_MAX = 20;
const sparkHist = new Map(); // mac -> [{rx, tx}]

function pushSpark(mac, rx, tx) {
  let arr = sparkHist.get(mac);
  if (!arr) { arr = []; sparkHist.set(mac, arr); }
  arr.push({ rx: Math.max(0, Number(rx) || 0), tx: Math.max(0, Number(tx) || 0) });
  if (arr.length > SPARK_MAX) arr.shift();
}

function miniClientSpark(mac) {
  const arr = sparkHist.get(mac) || [];
  const w = 52, h = 22, mid = 11, pitch = 2.5;
  const maxV = Math.max(1024, ...arr.map((p) => Math.max(p.rx, p.tx)));
  const startX = w - 2 - (Math.max(1, arr.length) - 1) * pitch;
  let upD = '', dnD = '';
  for (let i = 0; i < arr.length; i++) {
    const x = Math.round(startX + i * pitch);
    const uh = arr[i].tx > 0 ? Math.max(2, Math.sqrt(arr[i].tx / maxV) * (mid - 2)) : 0;
    const dh = arr[i].rx > 0 ? Math.max(2, Math.sqrt(arr[i].rx / maxV) * (mid - 2)) : 0;
    if (uh > 0) upD += `M${x} ${mid - 1}v${(-uh).toFixed(1)}`;
    if (dh > 0) dnD += `M${x} ${mid + 1}v${dh.toFixed(1)}`;
  }
  return `<svg class="oh-cm-spark" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" aria-hidden="true"><line x1="0" x2="${w}" y1="${mid}" y2="${mid}" stroke="var(--line-soft)" stroke-width="1"/>${upD ? `<path d="${upD}" stroke="var(--good)" stroke-width="2" shape-rendering="crispEdges"/>` : ''}${dnD ? `<path d="${dnD}" stroke="var(--accent)" stroke-width="2" shape-rendering="crispEdges"/>` : ''}</svg>`;
}

function loadRateCache() {
  try {
    const v = JSON.parse(sessionStorage.getItem(RATE_CACHE_KEY) || 'null');
    if (!v || !v.ts || Date.now() - v.ts > RATE_CACHE_MS || !v.live) return null;
    return v;
  } catch { return null; }
}
function saveRateCache(live) {
  try { sessionStorage.setItem(RATE_CACHE_KEY, JSON.stringify({ ts: Date.now(), live })); } catch { /* ignore */ }
}
const nw = (t) => `<span class="nw">${esc(String(t))}</span>`;

// bytes/second -> "57.9 Kbps"
function fmtRate(bytesPerSec) {
  const bits = (Number(bytesPerSec) || 0) * 8;
  if (bits < 1) return '0 bps';
  if (bits < 1e3) return `${Math.round(bits)} bps`;
  if (bits < 1e6) return `${(bits / 1e3).toFixed(bits < 1e5 ? 1 : 0)} Kbps`;
  if (bits < 1e9) return `${(bits / 1e6).toFixed(bits < 1e7 ? 2 : 1)} Mbps`;
  return `${(bits / 1e9).toFixed(2)} Gbps`;
}

function shortDevLabel(c) {
  const n = String(c.name || '').trim();
  const m = /^Client\s*\(([^)]+)\)$/i.exec(n);
  if (m) {
    const parts = m[1].split('.');
    return parts.length === 4 ? `.${parts[3]}` : m[1].slice(0, 10);
  }
  return n.length > 12 ? `${n.slice(0, 11)}…` : n;
}

function usageBarsSvg(list) {
  const top = [...list].sort((a, b) => b.totalBytes - a.totalBytes).slice(0, 8);
  const maxB = Math.max(1024, ...top.map((c) => c.totalBytes));
  if (!top.length) return '<div class="empty">No usage recorded yet.</div>';
  return `<div class="oh-us-legend"><span><i class="dl"></i>Download</span><span><i class="ul"></i>Upload</span></div>
    <div class="oh-us-chart" role="img" aria-label="Top bandwidth consumers">
      ${top.map((c, i) => {
        const totPct = Math.max(6, Math.round((c.totalBytes / maxB) * 100));
        const txPct = c.totalBytes > 0 ? Math.round((c.txBytes / c.totalBytes) * 100) : 0;
        const rxPct = Math.max(0, 100 - txPct);
        const title = `${c.name}: ↓ ${fmtBytes(c.rxBytes)} · ↑ ${fmtBytes(c.txBytes)} (${fmtBytes(c.totalBytes)})`;
        return `<div class="oh-us-col" title="${esc(title)}" style="--i:${i}">
          <span class="oh-us-val">${esc(fmtBytes(c.totalBytes).replace(/\s+/g, ' '))}</span>
          <div class="oh-us-rail">
            <div class="oh-us-bar" style="height:${totPct}%">
              <i class="ul" style="height:${txPct}%"></i>
              <i class="dl" style="height:${rxPct}%"></i>
            </div>
          </div>
          <span class="oh-us-lbl">${esc(shortDevLabel(c))}</span>
        </div>`;
      }).join('')}
    </div>`;
}

function isRuleActiveNow(r) {
  if (!r.enabled) return false;
  const now = new Date();
  const dayName = DAYS[(now.getDay() + 6) % 7]; // JS Sun=0 -> DAYS Mon=0
  if (!r.days.includes(dayName)) return false;
  const cur = now.getHours() * 60 + now.getMinutes();
  const s = toMin(r.start), e = toMin(r.stop);
  if (s === e) return true;
  return s < e ? (cur >= s && cur < e) : (cur >= s || cur < e);
}

function connCell(c) {
  if (!c.online) return `<div class="cm-conn">${statusDot('off', 'Not connected')}</div>`;
  if (c.conn === 'wifi') {
    const bandTxt = c.band && c.band !== 'Wi-Fi' ? c.band : 'Wireless';
    const sigTxt = c.signal != null && Number(c.signal) < 0 ? ` · ${c.signal} dBm` : '';
    const viaTxt = c.apIp
      ? (c.apName ? `${c.apName} · ${c.apIp}` : c.apIp)
      : (c.apName || '');
    const title = `${c.ssid || 'Wi-Fi'} · ${bandTxt}${sigTxt}${viaTxt ? ` on ${viaTxt}` : ''}`;
    return `<div class="cm-conn" title="${esc(title)}">${sigHtml(c.bars)}<div class="cm-conn-t"><b>${esc(c.ssid || 'Wi-Fi')}</b><span>${esc(bandTxt + sigTxt)}</span>${viaTxt ? `<span class="cm-via">${ic('mesh')}${esc(viaTxt)}</span>` : ''}</div></div>`;
  }
  return `<div class="cm-conn">${ico('list')}<div class="cm-conn-t"><b>Wired</b><span>Ethernet</span></div></div>`;
}

// Device category icon. Clicking it opens the icon picker (manual override per device).
// c.icon is the effective category: manual choice first, then auto-detected, then generic.
function devIconBtn(c) {
  const label = `Change icon for ${c.name}`;
  return `<button type="button" class="devicon devicon-btn" data-act="icon" data-mac="${esc(c.mac)}" title="${esc(label)}" aria-label="${esc(label)}">${deviceIconSvg(c.icon)}</button>`;
}

// ---- small helpers -----------------------------------------------------------------------------
const MAC_RE = /^([0-9A-F]{2}:){5}[0-9A-F]{2}$/;
const isIPv4 = (ip) => /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.test(ip) && ip.split('.').every((o) => Number(o) <= 255);
const ip2int = (ip) => ip.split('.').reduce((a, o) => ((a << 8) | Number(o)) >>> 0, 0);
const hhmm = (v, dflt) => { const m = String(v || '').match(/^(\d{1,2}):(\d{2})/); return m ? `${m[1].padStart(2, '0')}:${m[2]}` : dflt; };
const toMin = (t) => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
function parseDays(str) {
  const out = new Set();
  for (const tok of String(str || '').split(/[\s,]+/).filter(Boolean)) {
    const d = DAYS.find((x) => x.toLowerCase() === tok.slice(0, 3).toLowerCase());
    if (d) out.add(d);
  }
  return out.size ? DAYS.filter((d) => out.has(d)) : [...DAYS]; // no weekdays option in fw4 = every day
}
async function runInit(init, action) {
  try { const r = await fileExec(init, [action]); return !r || r.code === undefined || r.code === 0; } catch { return false; }
}
function durationText(start, stop) {
  let mins = toMin(stop) - toMin(start);
  if (mins <= 0) mins += 1440;
  const h = Math.floor(mins / 60), m = mins % 60;
  return `${h}h${m ? ` ${m}m` : ''}`;
}
function trackHtml(start, stop) {
  const s = toMin(start), e = toMin(stop);
  const now = new Date();
  const nowPct = ((now.getHours() * 60 + now.getMinutes()) / 14.4).toFixed(2);
  const seg = (a, b) => `<i style="left:${(a / 14.4).toFixed(2)}%;width:${(Math.max(0, b - a) / 14.4).toFixed(2)}%"></i>`;
  let bars;
  if (s === e) bars = seg(0, 1440);
  else if (s < e) bars = seg(s, e);
  else bars = seg(s, 1440) + seg(0, e); // overnight window wraps past midnight
  return `<div class="sch-track oh-sch-track" role="img" aria-label="Internet paused ${start} to ${stop}">${bars}<em class="oh-sch-now" style="left:${nowPct}%" title="Current time"></em></div>
    <div class="sch-ticks" aria-hidden="true"><span>00</span><span>06</span><span>12</span><span>18</span><span>24</span></div>`;
}

export function registerClientPages(register) {
  const mountClientMonitor = (defaultTab = 'list') => async (el, ctx) => {
    const initialNode = getMeshNodeState();
    if (initialNode.isNode) {
      el.innerHTML = meshNodeLockCard(
        initialNode.mainIp,
        initialNode.mainUrl,
        'Client Monitor, device blocking, schedules, and DHCP reservations are managed by your Main Router to prevent DHCP conflicts and keep roaming unified.'
      );
      return;
    }
    let tab = defaultTab;
    const st = loadState();
    let usageLimit = USAGE_ROWS;
    let snap = null;
    const meshMacs = new Set();
    const meshIps = new Set();
    const updateMeshNodes = (ms) => {
      if (!ms || typeof ms !== 'object' || !Array.isArray(ms.nodes)) return;
      meshMacs.clear();
      meshIps.clear();
      for (const n of ms.nodes) {
        if (!n || typeof n !== 'object') continue;
        const m = String(n.mac || '').trim().toUpperCase();
        const ip = String(n.ip || '').trim();
        if (m) meshMacs.add(m);
        if (ip) meshIps.add(ip);
      }
    };
    const isMeshNodeClient = (c) => {
      if (!c) return false;
      if (c.meshNode) return true;
      const m = String(c.mac || '').trim().toUpperCase();
      const ip = String(c.ip || '').trim();
      return Boolean((m && meshMacs.has(m)) || (ip && meshIps.has(ip)));
    };
    const visibleClients = () => (snap?.clients || []).filter((c) => !isMeshNodeClient(c));
    const cachedRate = loadRateCache();
    let live = cachedRate?.live && typeof cachedRate.live === 'object' ? cachedRate.live : {};
    let liveOk = false;
    let liveSeen = Boolean(cachedRate);

    // real-time chart (time-based X axis, only real samples)
    const chart = createLiveChart({ windowMs: 60000, minMax: 8 * 1024, storeKey: 'jio-cm-chart-v2', label: 'Live download and upload speed, last 60 seconds' });
    ctx.onCleanup(() => chart.destroy());

    const liveTotals = () => {
      let rx = 0, tx = 0;
      for (const c of visibleClients()) {
        if (!c.online) continue;
        const v = live[c.mac];
        if (v) { rx += v.rx; tx += v.tx; }
      }
      return { rx, tx };
    };
    const pushSample = (ts = Date.now()) => { const t = liveTotals(); chart.push(ts, t.rx, t.tx); };
    const ingestSnapshotSpeeds = () => {
      if (liveOk) return; // getLive is fresher than the speeds riding along with getClients
      const next = {};
      let any = false;
      for (const c of visibleClients()) {
        const rx = Number(c.rxBps) || 0;
        const tx = Number(c.txBps) || 0;
        next[c.mac] = { rx, tx };
        if (rx > 0 || tx > 0) any = true;
      }
      if (!any && liveSeen) return; // all-zero list = cold baseline, not real traffic
      live = next;
      if (any) { liveSeen = true; pushSample(); saveRateCache(live); }
    };

    const paintLive = () => {
      if (tab !== 'list' || !snap) return;
      const t = liveTotals();
      const set = (s, txt) => { const n = el.querySelector(s); if (n) n.textContent = txt; };
      set('#cm-live-dl', liveSeen ? fmtRate(t.rx) : MEASURING);
      set('#cm-live-ul', liveSeen ? fmtRate(t.tx) : MEASURING);
      el.querySelectorAll('.js-dl').forEach((n) => { n.textContent = liveSeen ? fmtRate(live[n.dataset.mac]?.rx) : MEASURING; });
      el.querySelectorAll('.js-ul').forEach((n) => { n.textContent = liveSeen ? fmtRate(live[n.dataset.mac]?.tx) : MEASURING; });
      el.querySelectorAll('.js-spark').forEach((n) => { n.innerHTML = miniClientSpark(n.dataset.mac); });
    };

    let liveBusy = false;
    let retryTimer = null;
    const pollLive = async () => {
      if (liveBusy) return;
      liveBusy = true;
      let res = null;
      const t0 = Date.now();
      try { res = await safeCall('luci.clientmonitor', 'getLive'); } catch { /* keep last */ } finally { liveBusy = false; }
      const tMid = (t0 + Date.now()) / 2;
      if (!ctx.alive() || tab !== 'list') return;
      if (res && res.measured === false) {
        clearTimeout(retryTimer);
        retryTimer = setTimeout(() => { retryTimer = null; if (ctx.alive() && tab === 'list' && !document.hidden) pollLive(); }, LIVE_RETRY_MS);
        return;
      }
      if (res && res.speeds && typeof res.speeds === 'object') {
        liveOk = true;
        liveSeen = true;
        live = {};
        for (const [mac, v] of Object.entries(res.speeds)) {
          const m = mac.toUpperCase();
          const rx = Number(v?.rx) || 0, tx = Number(v?.tx) || 0;
          live[m] = { rx, tx };
          pushSpark(m, rx, tx);
        }
        pushSample(tMid);
        saveRateCache(live);
        paintLive();
      }
    };

    const load = async (doPoll = false) => {
      const [nextSnap, meshSt, dhcpCfg, fwCfg] = await Promise.all([
        fetchSnapshot({ period: st.period, includePeriod: tab === 'usage' }),
        safeCall('openwrt.services', 'mesh_status'),
        tab === 'dhcp' ? safeUci('dhcp') : Promise.resolve(null),
        tab === 'schedule' ? safeUci('firewall') : Promise.resolve(null),
      ]);
      if (!ctx.alive()) return;
      snap = nextSnap;
      updateMeshNodes(meshSt);
      ingestSnapshotSpeeds();
      render({ dhcpCfg, fwCfg, preserveLive: doPoll });
    };

    const lanInfo = () => {
      const lan = (snap?.ifdump || []).find((i) => i.interface === 'lan');
      const v4 = lan?.['ipv4-address']?.[0];
      return { dev: lan?.l3_device || lan?.device || 'br-lan', addr: v4?.address || '', mask: Number(v4?.mask) || 24 };
    };

    // Auto-quarantine: with "Approve new devices" on, the backend blocks every device that joins
    // after it was enabled (blocked + quarantined) until it is approved. Those are NOT user blocks.
    const autoQOn = () => Boolean(snap?.cmRaw?.auto_quarantine);
    const isNewDev = (c) => c.quarantined || (autoQOn() && !c.approved && !c.blocked);
    const matchFilter = (c, f) => {
      if (f === 'all') return true;
      if (f === 'online') return c.online;
      if (f === '5g') return c.online && c.conn === 'wifi' && /5/.test(String(c.band || ''));
      if (f === '24g') return c.online && c.conn === 'wifi' && /2\.?4|2g/i.test(String(c.band || ''));
      if (f === 'wifi') return c.conn === 'wifi';
      if (f === 'wired') return c.online && c.conn === 'wired';
      if (f === 'quarantine') return isNewDev(c);
      if (f === 'blocked') return c.blocked && !c.quarantined;
      return true;
    };

    // Keeps the filter buttons, counts, search box and sort select in sync with state.
    // (The old code skipped this when it patched the device list in place, so the highlighted
    // tab stayed on "All" while the list was already filtered.)
    const syncToolbar = () => {
      if (!snap) return;
      el.querySelectorAll('[data-f]').forEach((b) => {
        const on = b.dataset.f === st.filter;
        b.setAttribute('aria-pressed', String(on));
        const n = b.querySelector('.n');
        const cnt = visibleClients().filter((c) => matchFilter(c, b.dataset.f)).length;
        if (n) n.textContent = String(cnt);
        if (b.dataset.f === 'quarantine') b.hidden = !autoQOn() && cnt === 0; // only relevant when the feature is in use
      });
      const q = el.querySelector('#cm-q');
      if (q && document.activeElement !== q && q.value !== st.search) q.value = st.search;
      const so = el.querySelector('#cm-sort');
      if (so && so.value !== st.sortBy) so.value = st.sortBy;
    };

    const statusOf = (c, autoQ) => (c.quarantined ? statusDot('warn', 'Quarantined') : c.blocked ? statusDot('crit', 'Blocked') : autoQ && !c.approved ? statusDot('warn', 'New') : c.dhcpOnly ? bd('DHCP lease', 'warn') : c.online ? statusDot('on', 'Online') : statusDot('off', 'Offline'));

    const render = ({ dhcpCfg, fwCfg, preserveLive = false } = {}) => {
      if (!snap || !ctx.alive()) return;
      const clients = visibleClients();
      const online = clients.filter((c) => c.online);
      const autoQ = Boolean(snap.cmRaw?.auto_quarantine);
      const unapproved = clients.filter(isNewDev); // quarantined (blocked by the router) + not-yet-quarantined new devices
      const blocked = clients.filter((c) => c.blocked && !c.quarantined);
      if (st.filter === 'quarantine' && !autoQ && !unapproved.length) { st.filter = 'all'; persistState(st); }

      const { isNode, mainIp, mainUrl } = getMeshNodeState();
      if (isNode) {
        el.innerHTML = meshNodeLockCard(
          mainIp,
          mainUrl,
          'Client Monitor, device blocking, schedules, and DHCP reservations are managed by your Main Router to prevent DHCP conflicts and keep roaming unified.'
        );
        return;
      }
      const nodeBanner = '';
      const cmTabs = `<div class="seg oh-itab" role="tablist" aria-label="Client Monitor views">${[
        ['list', 'shield', 'Devices & Protection'],
        ['dhcp', 'gear', 'Fixed IP'],
        ['usage', 'pulse', 'Usage History'],
        ['schedule', 'clock', 'Time Limits'],
      ].map(([id, icon, lbl]) => `<button type="button" role="tab" data-tab="${id}" aria-selected="${tab === id}" aria-pressed="${tab === id}" aria-label="${esc(lbl)}" title="${esc(lbl)}">${ic(icon)}<span>${esc(lbl)}</span></button>`).join('')}</div>`;
      const header = head(
        'Client Monitor',
        'Inspect connected devices, set fixed LAN IPs, track bandwidth usage, and pause internet access.',
        'General',
        cmTabs
      ).replace('class="page-head"', 'class="page-head cm-head"');

      let body = '';
      if (tab === 'list') {
        const q = st.search.trim().toLowerCase();
        const list = clients
          .filter((c) => matchFilter(c, st.filter))
          .filter((c) => !q || c.name.toLowerCase().includes(q) || c.ip.toLowerCase().includes(q) || c.mac.toLowerCase().includes(q) || (c.ouiVendor || '').toLowerCase().includes(q) || (c.apIp || '').toLowerCase().includes(q) || (c.apName || '').toLowerCase().includes(q) || (c.band || '').toLowerCase().includes(q))
          .sort((a, b) => {
            if (st.sortBy === 'name') return a.name.localeCompare(b.name);
            if (st.sortBy === 'traffic') return b.totalBytes - a.totalBytes;
            if (st.sortBy === 'speed') {
              const sa = (live[a.mac]?.rx || 0) + (live[a.mac]?.tx || 0);
              const sb = (live[b.mac]?.rx || 0) + (live[b.mac]?.tx || 0);
              return (sb - sa) || (Number(b.online) - Number(a.online)) || (b.totalBytes - a.totalBytes);
            }
            return (Number(b.online) - Number(a.online)) || (b.totalBytes - a.totalBytes);
          });

        const tot = liveTotals();

        const queueBadge = (autoQ || unapproved.length)
          ? `<button type="button" class="cm-q-badge${unapproved.length ? ' has-wait' : ''}" id="cm-q-btn" aria-label="Open approval queue (${unapproved.length} waiting)">${ic('lock')}<span>${unapproved.length} waiting</span></button>`
          : '';
        const ctlHtml = `
          <div class="cm-guard">
            <span class="cm-guard-ic">${ic('shield')}</span>
            <div class="cm-guard-t"><b>Approve new devices</b><span>${autoQ ? 'Auto-quarantine is on: devices that join from now on are blocked until you approve them.' : 'Off: every device that joins the network can use the internet. No approval needed.'}</span></div>
            <div class="cm-guard-r">
              ${queueBadge}
              ${tg(autoQ, autoQ ? 'On' : 'Off', 'Approve new devices (auto-quarantine)', 'id="cm-autoq"')}
            </div>
          </div>`;

        const devsInnerHtml = `
            <div class="cm-dev head"><span>${ic('users')}Device</span><span>${ic('wifi')}Connection</span><span>${ic('pulse')}Live speed</span><span>${ic('list')}Data used</span><span>${ic('shield')}Status</span><span></span></div>
            ${list.length ? list.map((c) => {
    const sp = live[c.mac] || { rx: 0, tx: 0 };
    return `<div class="cm-dev ${c.quarantined ? 'quarantined' : c.blocked ? 'blocked' : ''}" data-mac="${esc(c.mac)}">
              <div class="d-name"><div class="cname">${devIconBtn(c)}<div class="cn-t"><b>${esc(c.name)}${c.meshNode ? ` ${bd('Mesh Node', 'good')}` : ''}</b><span class="mono">${esc(c.ip || '—')}</span><span class="hint mono">${esc(c.mac)}</span>${c.ouiVendor ? `<span class="hint">${esc(c.ouiVendor)}</span>` : ''}</div></div></div>
              <div class="d-conn"><div class="cm-cap">Connection</div>${connCell(c)}</div>
              <div class="d-live"><div class="cm-cap">Live speed</div>${c.online
    ? `<div class="oh-cm-spark-wrap"><span class="js-spark" data-mac="${esc(c.mac)}">${miniClientSpark(c.mac)}</span><div class="oh-cm-rates"><div class="cm-spd dl"><i>↓</i><b class="js-dl" data-mac="${esc(c.mac)}">${liveSeen ? fmtRate(sp.rx) : MEASURING}</b></div><div class="cm-spd ul"><i>↑</i><b class="js-ul" data-mac="${esc(c.mac)}">${liveSeen ? fmtRate(sp.tx) : MEASURING}</b></div></div></div>`
    : '<div class="hint">—</div>'}</div>
              <div class="d-used"><div class="cm-cap">Data used</div><div class="cm-spd dl"><i>↓</i><span>${fmtBytes(c.rxBytes)}</span></div><div class="cm-spd ul"><i>↑</i><span>${fmtBytes(c.txBytes)}</span></div></div>
              <div class="d-status">${statusOf(c, autoQ)}</div>
              <div class="d-act cm-actions">
                ${iconBtn('edit', `Rename ${esc(c.name)}`, `data-act="ren" data-mac="${esc(c.mac)}"`)}
                ${iconBtn('reset', `Reset usage of ${esc(c.name)}`, `data-act="rst" data-mac="${esc(c.mac)}"`)}
                ${isNewDev(c)
    ? iconBtn('check', `Approve ${esc(c.name)}`, `data-appr="${esc(c.mac)}"`, 'ok')
    : iconBtn(c.blocked ? 'unlock' : 'block', `${c.blocked ? 'Unblock' : 'Block'} ${esc(c.name)}`, `data-act="blk" data-mac="${esc(c.mac)}"`, c.blocked ? '' : 'danger')}
                ${iconBtn('wake', `Wake ${esc(c.name)} (Wake-on-LAN)`, `data-act="wol" data-mac="${esc(c.mac)}"`)}
              </div>
            </div>`;
  }).join('') : '<div class="empty">No matching devices.</div>'}`;

        const existingChart = preserveLive && el.querySelector('#cm-live-chart');
        const ctlHost = existingChart && el.querySelector('.cm-ctl');
        const devsHost = existingChart && el.querySelector('.cm-devs');
        if (ctlHost && devsHost) {
          ctlHost.innerHTML = ctlHtml;
          devsHost.innerHTML = devsInnerHtml;
          bindControlEvents(ctlHost);
          bindDeviceEvents(devsHost);
          lockClientControls(ctlHost);
          lockClientControls(devsHost);
          syncToolbar();
          return;
        }

        body = `
          <section class="panel cm-live">
            <div class="panel-h"><h2>Live traffic</h2><div class="oh-lc-head-r">${snap.cmFallback ? `${bd('Fallback · DHCP', 'warn')} ` : ''}<div class="oh-lc-toggle" role="group" aria-label="Chart style"><button type="button" data-cmode="line" class="${chart.getMode() === 'line' ? 'on' : ''}">Line</button><button type="button" data-cmode="bars" class="${chart.getMode() === 'bars' ? 'on' : ''}">Bars</button></div><span class="badge good"><i class="dot"></i>Live</span></div></div>
            <div class="panel-b">
              <div class="cm-live-head">
                <div><div class="cm-live-k"><i class="lg dl"></i>${ic('down')}Download</div><div class="cm-live-v dl" id="cm-live-dl">${liveSeen ? fmtRate(tot.rx) : MEASURING}</div></div>
                <div><div class="cm-live-k"><i class="lg ul"></i><span class="up-ic">${ic('down')}</span>Upload</div><div class="cm-live-v ul" id="cm-live-ul">${liveSeen ? fmtRate(tot.tx) : MEASURING}</div></div>
                <div class="cm-live-note">All online devices combined</div>
              </div>
              <div class="cm-live-chart lc-host" id="cm-live-chart"></div>
            </div>
          </section>
          <div class="cm-ctl">${ctlHtml}</div>
          <div class="cm-bar">
            <div class="cm-grp">
              <div class="seg cm-filters oh-cm-filters" role="group" aria-label="Filter devices">${FILTERS.map(([id, label, tip]) => {
                const ethSvg = '<svg class="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="14" rx="2"/><path d="M8 18v3M12 18v3M16 18v3M7 9v2M10.5 9v2M14 9v2M17 9v2"/></svg>';
                const iconMap = {
                  online: '<i class="oh-led up" style="margin:0" aria-hidden="true"></i>',
                  '5g': `<span class="oh-fi-desk">${ic('wifi')}</span><span class="oh-mbadge oh-fi-mob">5G</span>`,
                  '24g': `<span class="oh-fi-desk">${ic('wifi')}</span><span class="oh-mbadge oh-fi-mob">2.4G</span>`,
                  wired: ethSvg,
                  quarantine: ic('lock'),
                  blocked: ic('block'),
                  all: ic('grid'),
                };
                const hideQ = id === 'quarantine' && !autoQ && !unapproved.length;
                return `<button type="button" data-f="${id}" title="${esc(tip)}" aria-label="${esc(label)}" aria-pressed="${st.filter === id}"${hideQ ? ' hidden' : ''}>${iconMap[id] || ''}<span class="lbl">${label}</span><span class="n">${clients.filter((c) => matchFilter(c, id)).length}</span></button>`;
              }).join('')}</div>
            </div>
            <div class="cm-grp cm-grp-find">
              <input type="search" class="cm-search" id="cm-q" placeholder="Filter name, IP, MAC…" aria-label="Filter devices by name, IP or MAC" value="${esc(st.search)}">
              <select class="cm-sort" id="cm-sort" aria-label="Sort devices">${[['status', 'Sort: Status'], ['speed', 'Sort: Live speed'], ['name', 'Sort: Name'], ['traffic', 'Sort: Usage']].map(([v, l]) => `<option value="${v}"${st.sortBy === v ? ' selected' : ''}>${l}</option>`).join('')}</select>
            </div>
          </div>
          <section class="panel cm-devs">${devsInnerHtml}</section>`;
      } else if (tab === 'dhcp') {
        const hosts = Object.entries(dhcpCfg || {}).filter(([, v]) => v?.['.type'] === 'host').map(([id, v]) => ({ id, name: v.name || '', mac: String(v.mac || '').toUpperCase(), ip: v.ip || '' }));
        body = `${panel('Static DHCP Reservations & Wake-on-LAN', `<div class="tab-intro">
            <span class="hint">Assign permanent LAN IPv4 addresses by MAC address and wake sleeping devices.</span>
            <button type="button" class="btn sm primary" id="dhcp-add">${ic('plus')} Add reservation</button>
          </div>
          ${tbl(
    [['Device', 'minmax(160px,1.5fr)'], ['MAC address', '160px'], ['Fixed IP', '130px'], ['State', '110px'], ['', '96px']],
    hosts.map((h) => {
      const lv = clients.find((c) => c.mac === h.mac);
      return [
        `<b>${esc(h.name || lv?.name || 'Unnamed')}</b>`,
        `<span class="mono">${esc(h.mac)}</span>`,
        `<span class="mono">${esc(h.ip)}</span>`,
        lv?.online ? statusDot('on', 'Online') : statusDot('off', 'Offline'),
        `<div class="row-acts">${iconBtn('wake', `Wake ${esc(h.name || h.mac)} (Wake-on-LAN)`, `data-wol="${esc(h.mac)}" data-wname="${esc(h.name || lv?.name || h.mac)}"`)}${iconBtn('trash', `Delete reservation for ${esc(h.name || h.mac)}`, `data-del-dhcp="${esc(h.id)}"`, 'danger')}</div>`,
      ];
    }),
    'No static DHCP leases configured yet.'
  )}`)}`;
      } else if (tab === 'usage') {
        const shown = clients.filter((c) => !st.usageOnline || c.online);
        const sorted = [...shown].sort((a, b) => (st.usageSort === 'usage'
          ? (b.totalBytes - a.totalBytes)
          : ((Number(b.online) - Number(a.online)) || (b.totalBytes - a.totalBytes))));
        const periodLabel = st.period === 'current' ? 'Live session · since last reset' : (snap.cmRaw?.period_label || 'Usage');
        const visibleRows = sorted.slice(0, usageLimit);
        const maxRowBytes = Math.max(1024, ...sorted.map((c) => c.totalBytes));
        body = `<div class="oh-us-wrap">
          <div class="us-bar">
            <div class="seg us-periods oh-us-periods" role="group" aria-label="Time window">${PERIODS.map(([id, label]) => {
              const pMeta = {
                current: [ic('pulse'), 'Live'],
                '7d': [ic('clock'), '7D'],
                '15d': [ic('clock'), '15D'],
                '1m': [ic('clock'), '1M'],
                '6m': [ic('clock'), '6M'],
              }[id] || [ic('clock'), label];
              return `<button type="button" data-per="${id}" title="${esc(label)}" aria-label="${esc(label)}" aria-pressed="${st.period === id}">${pMeta[0]}<span class="lbl-desk">${label}</span><span class="lbl-mob">${pMeta[1]}</span></button>`;
            }).join('')}</div>
            <div class="us-opts">
              ${tg(st.usageOnline, 'Online only', 'Show online devices only', 'id="us-online"')}
              ${tg(st.usageSort === 'usage', 'Most usage', 'Sort by highest data usage (off: online devices first)', 'id="us-usage"')}
              ${iconBtn('reset', 'Reset usage of all devices', 'id="cm-reset"', 'danger bordered')}
            </div>
          </div>
          ${panel('Top bandwidth consumers', usageBarsSvg(sorted), `<span class="badge">${esc(periodLabel)} · ${sorted.length} host${sorted.length === 1 ? '' : 's'}</span>`)}
          <div class="oh-us-desk">${tbl(
    [['Device', 'minmax(150px,2fr)'], ['Connection', 'minmax(100px,1.1fr)'], ['Download', '96px'], ['Upload', '90px'], ['Total', 'minmax(110px,130px)'], ['', '52px']],
    visibleRows.map((c) => {
      const pct = Math.min(100, Math.max(c.totalBytes > 0 ? 3 : 0, Math.round((c.totalBytes / maxRowBytes) * 100)));
      return [
        `<div class="cname"><div class="devicon">${deviceIconSvg(c.icon)}</div><div class="cn-t"><b>${esc(c.name)}${c.meshNode ? ` ${bd('Mesh Node', 'good')}` : ''}</b><span class="mono">${c.ip ? `${esc(c.ip)} · ` : ''}${esc(c.mac)}</span>${c.ouiVendor ? `<span class="hint">${esc(c.ouiVendor)}</span>` : ''}</div></div>`,
        c.online ? (c.conn === 'wifi' ? `${esc(c.ssid || 'Wi-Fi')} · ${esc(c.band && c.band !== 'Wi-Fi' ? c.band : 'Wireless')}` : 'Wired') : statusDot('off', 'Offline'),
        `<span class="mono">${fmtBytes(c.rxBytes)}</span>`,
        `<span class="mono">${fmtBytes(c.txBytes)}</span>`,
        `<div class="oh-us-tot"><b>${fmtBytes(c.totalBytes)}</b><div class="oh-us-mini"><i style="width:${pct}%"></i></div></div>`,
        iconBtn('reset', `Reset usage of ${esc(c.name)}`, `data-act="rst" data-mac="${esc(c.mac)}"`),
      ];
    }),
    'No recorded usage in this period.'
  )}</div>
          <div class="oh-us-mob">${visibleRows.length ? visibleRows.map((c) => {
      const pct = Math.min(100, Math.max(c.totalBytes > 0 ? 3 : 0, Math.round((c.totalBytes / maxRowBytes) * 100)));
      const connTxt = c.online ? (c.conn === 'wifi' ? (c.band && c.band !== 'Wi-Fi' ? c.band : 'Wi-Fi') : 'Wired') : 'Offline';
      return `<div class="oh-us-mcard">
        <div class="oh-us-mh">
          <div class="devicon">${deviceIconSvg(c.icon)}</div>
          <div class="oh-us-mt"><b>${esc(c.name)}</b><span class="mono">${c.ip ? `${esc(c.ip)} · ` : ''}${esc(c.mac)}</span></div>
          ${iconBtn('reset', `Reset usage of ${esc(c.name)}`, `data-act="rst" data-mac="${esc(c.mac)}"`)}
        </div>
        <div class="oh-us-mstats">
          <div><span class="k">${c.online ? (c.conn === 'wifi' ? ic('wifi') : ic('router')) : '<i class="oh-led off"></i>'} ${esc(connTxt)}</span></div>
          <div><span class="k dl">↓</span><b>${fmtBytes(c.rxBytes)}</b></div>
          <div><span class="k ul">↑</span><b>${fmtBytes(c.txBytes)}</b></div>
          <div><span class="k">Total</span><b>${fmtBytes(c.totalBytes)}</b></div>
        </div>
        <div class="oh-us-mini"><i style="width:${pct}%"></i></div>
      </div>`;
    }).join('') : '<div class="empty">No recorded usage in this period.</div>'}</div>
          ${sorted.length > usageLimit ? `<div class="us-more"><button type="button" class="btn sm" id="us-more">Show all ${sorted.length} devices</button><span class="hint">Showing ${usageLimit} of ${sorted.length}</span></div>` : ''}
        </div>`;
      } else {
        const rules = Object.entries(fwCfg || {})
          .filter(([, v]) => v?.['.type'] === 'rule' && String(v.name || '').startsWith(PARENTAL_PREFIX))
          .map(([id, v]) => ({
            id,
            label: String(v.name).slice(PARENTAL_PREFIX.length),
            mac: String(v.src_mac || '').toUpperCase(),
            start: hhmm(v.start_time, '22:00'),
            stop: hhmm(v.stop_time, '07:00'),
            days: parseDays(v.weekdays),
            enabled: String(v.enabled ?? '1') !== '0',
          }));
        const card = (r) => {
          const dev = clients.find((c) => c.mac === r.mac);
          const nm = dev?.name || 'Unknown device';
          const activeNow = isRuleActiveNow(r);
          const stateHtml = !r.enabled
            ? bd('Off')
            : activeNow
              ? `<span class="badge crit"><i class="oh-led crit" style="margin-right:4px"></i>Paused now</span>`
              : `<span class="badge good"><i class="oh-led up" style="margin-right:4px"></i>Scheduled</span>`;
          return `<article class="sch-card oh-sch-card ${r.enabled ? '' : 'off'}${activeNow ? ' is-paused' : ''}" data-rule="${esc(r.id)}">
            <header>
              <div class="devicon">${deviceIconSvg(dev?.icon || deviceIcon(nm))}</div>
              <div class="sch-t"><b>${esc(nm)}</b><span class="mono">${esc(r.mac)}</span></div>
              ${tg(r.enabled, '', `Schedule ${r.label} ${r.enabled ? 'on' : 'off'}`, `data-pc-tg="${esc(r.id)}"`)}
            </header>
            <div class="sch-when"><div><b>${esc(r.label)}</b> ${stateHtml}</div><span>${r.start} – ${r.stop} · ${durationText(r.start, r.stop)}</span></div>
            ${trackHtml(r.start, r.stop)}
            <div class="day-row" role="list" aria-label="Active days">${DAYS.map((d) => `<span role="listitem" class="day ${r.days.includes(d) ? 'on' : ''}" ${r.days.includes(d) ? '' : 'aria-label="' + d + ' not blocked"'}>${d}</span>`).join('')}</div>
            <footer>${iconBtn('edit', `Edit schedule ${esc(r.label)}`, `data-pc-edit="${esc(r.id)}"`)}${iconBtn('trash', `Delete schedule ${esc(r.label)}`, `data-pc-del="${esc(r.id)}"`, 'danger')}</footer>
          </article>`;
        };
        body = `${panel('Time Limits', `<div class="tab-intro">
            <span class="hint">Pause internet access for a device during chosen hours and days (firewall rules). A permanent block is set from Devices &amp; Protection.</span>
            <button type="button" class="btn sm primary" id="pc-add">${ic('plus')} Add schedule</button>
          </div>
          ${rules.length ? `<div class="sch-grid">${rules.map(card).join('')}</div>` : `<div class="empty sch-empty">${ico('calendar')}<b>No schedules yet</b><span>Add one to pause a device overnight or during study hours.</span></div>`}`)}`;
      }

      const ae = document.activeElement;
      const keepSearch = ae && ae.id === 'cm-q' && el.contains(ae);
      const caret = keepSearch ? ae.selectionStart : null;
      const scrollY = el.closest('.main')?.scrollTop;
      el.innerHTML = `${header}${nodeBanner}${body}`;
      bindEvents();
      lockClientControls(el);
      if (tab === 'list') {
        chart.attach(el.querySelector('#cm-live-chart'));
        el.querySelectorAll('[data-cmode]').forEach((btn) => {
          btn.onclick = () => {
            chart.setMode(btn.dataset.cmode);
            el.querySelectorAll('[data-cmode]').forEach((b) => b.classList.toggle('on', b.dataset.cmode === chart.getMode()));
          };
        });
        syncToolbar();
      }
      if (keepSearch) {
        const qEl = el.querySelector('#cm-q');
        if (qEl) { qEl.focus(); try { qEl.setSelectionRange(caret, caret); } catch { /* ignore */ } }
      }
      const mainEl = el.closest('.main');
      if (mainEl && scrollY != null) mainEl.scrollTop = scrollY;
    };

    const lockClientControls = (rootEl) => {
      const { isNode, mainIp } = getMeshNodeState();
      if (!isNode || !rootEl) return;
      const tip = `Managed by main router (${mainIp})`;
      rootEl.querySelectorAll(
        '[data-appr], #cm-app-all, #cm-dec-all, #cm-autoq, [data-act], #dhcp-add, [data-del-dhcp], [data-wol], #cm-reset, #pc-add, [data-pc-edit], [data-pc-tg], [data-pc-del]'
      ).forEach((n) => {
        n.disabled = true;
        n.setAttribute('aria-disabled', 'true');
        n.title = tip;
        if (n.classList?.contains('btn')) n.classList.add('is-node-locked');
      });
    };

    const approve = async (list) => {
      if (getMeshNodeState().isNode) return;
      let failed = 0;
      for (const c of list) {
        try { await ubusCall('luci.clientmonitor', 'approveClient', { mac: c.mac, name: c.name, ip: c.ip }); } catch { failed++; }
      }
      toast(failed ? `${list.length - failed} approved, ${failed} failed` : (list.length > 1 ? `${list.length} devices approved` : `${list[0].name} approved`));
      load();
    };
    const bindApprove = (root) => {
      root.querySelectorAll('[data-appr]').forEach((b) => {
        b.onclick = () => { const c = snap.clients.find((x) => x.mac === b.dataset.appr); if (c) { b.disabled = true; approve([c]); } };
      });
    };

    const decline = async (list) => {
      if (getMeshNodeState().isNode) return;
      let failed = 0;
      for (const c of list) {
        try { await ubusCall('luci.clientmonitor', 'toggleBlock', { mac: c.mac, block: 1 }); } catch { failed++; }
      }
      toast(failed ? `${list.length - failed} declined, ${failed} failed` : (list.length > 1 ? `${list.length} devices declined (blocked)` : `${list[0].name} declined (blocked)`));
      load();
    };
    const openApprovalQueue = () => {
      const queue = visibleClients().filter(isNewDev);
      const isNode = getMeshNodeState().isNode;
      const body = queue.length
        ? `<div class="hint" style="margin-bottom:10px">${queue.length} device${queue.length === 1 ? '' : 's'} waiting for approval. Quarantined devices stay offline until approved.</div>
           <div class="qd-modal-list">${queue.map((c) => `<div class="qd-row" data-mac="${esc(c.mac)}">
             <div class="devicon">${deviceIconSvg(c.icon)}</div>
             <div class="qd-t"><b>${esc(c.name)}</b><span class="mono">${esc(c.ip || '—')} · ${esc(c.mac)}</span></div>
             <div class="qd-acts">
               <button type="button" class="btn sm danger" data-decl="${esc(c.mac)}"${isNode ? ' disabled' : ''}>Decline</button>
               <button type="button" class="btn sm primary" data-appr="${esc(c.mac)}"${isNode ? ' disabled' : ''}>${ic('check')} Approve</button>
             </div>
           </div>`).join('')}</div>`
        : `<div class="hint" style="padding:18px 4px;text-align:center">No devices waiting for approval right now.</div>`;
      const footer = queue.length && !isNode
        ? `<button type="button" class="btn danger m-dec-all">Decline all</button><button type="button" class="btn primary m-app-all">Approve all</button><button type="button" class="btn m-cancel">Close</button>`
        : `<button type="button" class="btn m-cancel">Close</button>`;
      openModal(
        `Approval queue (${queue.length})`,
        body,
        footer,
        (host, close) => {
          host.querySelector('.m-cancel')?.addEventListener('click', close);
          host.querySelector('.m-app-all')?.addEventListener('click', async () => { close(); await approve(queue); });
          host.querySelector('.m-dec-all')?.addEventListener('click', () => {
            confirmModal(`Decline all ${queue.length} devices?`, 'All queued devices will remain blocked from the internet and move to your Blocked list.', 'Decline all', true, async () => { close(); await decline(queue); });
          });
          host.querySelectorAll('[data-appr]').forEach((b) => {
            b.addEventListener('click', async () => {
              const c = queue.find((x) => x.mac === b.dataset.appr);
              if (!c) return;
              b.disabled = true;
              await approve([c]);
              close();
            });
          });
          host.querySelectorAll('[data-decl]').forEach((b) => {
            b.addEventListener('click', async () => {
              const c = queue.find((x) => x.mac === b.dataset.decl);
              if (!c) return;
              b.disabled = true;
              await decline([c]);
              close();
            });
          });
        }
      );
    };

    const bindControlEvents = (root = el) => {
      root.querySelector('#cm-q-btn')?.addEventListener('click', openApprovalQueue);
      if (getMeshNodeState().isNode) return;
      bindApprove(root);
      root.querySelector('#cm-app-all')?.addEventListener('click', () => {
        const list = visibleClients().filter(isNewDev);
        if (list.length) approve(list);
      });
      root.querySelector('#cm-autoq')?.addEventListener('change', (e) => {
        const box = e.target;
        const on = box.checked;
        box.checked = !on; // only flip after the person confirms (the real state is re-read from the router)
        const apply = async (val) => {
          box.disabled = true;
          try {
            await safeCall('luci.clientmonitor', 'setSetting', { key: 'auto_quarantine', val });
            toast(val === '1' ? 'New devices must now be approved' : 'All devices may connect without approval');
          } catch { toast('Could not change the approval setting'); }
          load();
        };
        if (on) {
          const n = visibleClients().filter((c) => c.online).length;
          confirmModal('Approve new devices?', `Turning this on keeps the ${n} device${n === 1 ? '' : 's'} connected right now approved. Only devices that join afterwards are quarantined (blocked) until you approve them here.`, 'Turn on', false, () => apply('1'));
        } else {
          const q = visibleClients().filter((c) => c.quarantined);
          if (q.length) {
            confirmModal('Turn off approval?', `${q.length} quarantined device${q.length === 1 ? ' is' : 's are'} still blocked. They will be approved and allowed online as approval is turned off.`, 'Approve & turn off', false, async () => {
              for (const c of q) { try { await ubusCall('luci.clientmonitor', 'approveClient', { mac: c.mac, name: c.name, ip: c.ip }); } catch { /* keep going */ } }
              apply('0');
            });
          } else apply('0');
        }
      });
    };

    const wake = async (mac, name) => {
      const r = await safeCall('openwrt.services', 'wol_wake', { mac, iface: lanInfo().dev });
      if (r && r.ok !== false) toast(`Wake-on-LAN sent to ${name || mac}`);
      else toast(`Wake-on-LAN failed: ${r?.error || 'no response from router'}`);
    };

    // Icon picker: 14 device categories. A choice is stored per normalized MAC and beats
    // auto-detection; "Use automatic icon" clears the override again.
    const openIconPicker = (c) => {
      const current = c.icon || 'generic';
      const auto = c.iconAuto || 'generic';
      const cells = DEVICE_ICONS.map((k) => `<button type="button" class="icon-pick-b" data-ic="${k}" aria-pressed="${k === current}"><span class="icon-pick-i">${deviceIconSvg(k)}</span><span>${DEVICE_ICON_LABELS[k] || k}</span></button>`).join('');
      openModal(
        `Device icon: ${c.name}`,
        `<div class="hint" style="margin-bottom:12px">${c.iconManual ? `Chosen by you.` : `Detected automatically (${DEVICE_ICON_LABELS[auto] || auto}).`} A manual choice is kept when the router restarts.</div>
         <div class="icon-pick" role="group" aria-label="Device icon">${cells}</div>`,
        `<button type="button" class="btn m-autobtn">Use automatic icon</button><button type="button" class="btn m-cancel">Cancel</button>`,
        (host, close) => {
          const applyIcon = async (icon, msg) => {
            try {
              await ubusCall('luci.clientmonitor', 'setIcon', { mac: c.mac, icon });
              toast(msg);
              close();
              load();
            } catch { toast('Could not save the device icon'); }
          };
          host.querySelectorAll('.icon-pick-b').forEach((b) => {
            b.onclick = () => applyIcon(b.dataset.ic, `Icon set to ${DEVICE_ICON_LABELS[b.dataset.ic] || b.dataset.ic}`);
          });
          host.querySelector('.m-autobtn').onclick = () => applyIcon('', 'Using the automatic icon again');
          host.querySelector('.m-cancel').onclick = close;
        }
      );
    };

    const bindDeviceEvents = (root = el) => {
      if (getMeshNodeState().isNode) return;
      bindApprove(root); // row-level Approve buttons
      root.querySelectorAll('[data-act]').forEach((b) => {
        b.onclick = async () => {
          const mac = b.dataset.mac;
          const act = b.dataset.act;
          const c = snap.clients.find((x) => x.mac === mac);
          if (!c) return;
          if (act === 'icon') {
            openIconPicker(c);
          } else if (act === 'ren') {
            promptModal('Rename device', 'Display name', c.name, async (name) => {
              if (!name) return;
              await ubusCall('luci.clientmonitor', 'setName', { mac, name });
              toast(`Renamed to ${name}`);
              load();
            });
          } else if (act === 'rst') {
            confirmModal(
              `Reset usage: ${c.name}`,
              `Clear the recorded download and upload counters for ${c.name} (${c.mac}), including its 7-day to 6-month history. Other devices are not affected.`,
              'Reset this device', true,
              async () => { await ubusCall('luci.clientmonitor', 'resetData', { mac }); toast(`Usage reset for ${c.name}`); load(); }
            );
          } else if (act === 'blk') {
            try {
              await ubusCall('luci.clientmonitor', 'toggleBlock', { mac, name: c.name, ip: c.ip, state: c.blocked ? 'unblock' : 'block' });
              toast(c.blocked ? 'Device unblocked' : 'Device blocked');
            } catch (e) { toast(`Could not change block state: ${e.message}`); }
            load();
          } else if (act === 'wol') {
            wake(mac, c.name);
          }
        };
      });
    };

    // ---- Add / edit schedule modal -----------------------------------------------------------
    const openSchedModal = (rule, existing) => {
      const clients = visibleClients();
      const opts = clients.map((c) => [c.mac, `${c.name} (${c.mac})`]);
      const days = new Set(rule ? rule.days : DAYS);
      openModal(
        rule ? 'Edit blocked days & hours' : 'Add blocked days & hours',
        `${row('Device', sel([['', '— Select a device —'], ...opts], rule?.mac || '', 'id="pc-pick"'))}
         ${row('MAC address', inp(rule?.mac || '', 'AA:BB:CC:DD:EE:FF', 'text', 'id="pc-mac" autocapitalize="characters" spellcheck="false"'))}
         ${row('Label', inp(rule?.label || 'Bedtime', 'Bedtime', 'text', 'id="pc-lbl" maxlength="32"'))}
         ${row('Blocked from / until', `<div class="time-pair"><input class="ctl" type="time" id="pc-st" value="${rule?.start || '22:00'}" aria-label="Start time"><span>to</span><input class="ctl" type="time" id="pc-sp" value="${rule?.stop || '07:00'}" aria-label="End time"></div>`, 'If the end is earlier than the start, the block runs overnight.')}
         ${row('Days', `<div class="day-chips" role="group" aria-label="Days">${DAYS.map((d) => `<button type="button" class="day-chip ${days.has(d) ? 'on' : ''}" data-day="${d}" aria-pressed="${days.has(d)}">${d}</button>`).join('')}</div>
            <div class="chip-presets"><button type="button" class="btn sm" data-preset="all">Every day</button><button type="button" class="btn sm" data-preset="wk">Weekdays</button><button type="button" class="btn sm" data-preset="we">Weekends</button></div>`)}
         <div class="login-err hide" id="pc-err" role="alert"></div>`,
        `<button type="button" class="btn m-close">Cancel</button><button type="button" class="btn primary m-save">${rule ? 'Save changes' : 'Save schedule'}</button>`,
        (host, close) => {
          const err = (m) => { const e = host.querySelector('#pc-err'); e.textContent = m; e.classList.toggle('hide', !m); };
          const paint = () => host.querySelectorAll('[data-day]').forEach((b) => { const on = days.has(b.dataset.day); b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); });
          host.querySelectorAll('[data-day]').forEach((b) => { b.onclick = () => { if (days.has(b.dataset.day)) days.delete(b.dataset.day); else days.add(b.dataset.day); paint(); }; });
          const presets = { all: DAYS, wk: DAYS.slice(0, 5), we: DAYS.slice(5) };
          host.querySelectorAll('[data-preset]').forEach((b) => { b.onclick = () => { days.clear(); presets[b.dataset.preset].forEach((d) => days.add(d)); paint(); }; });
          host.querySelector('#pc-pick').onchange = (e) => { if (e.target.value) host.querySelector('#pc-mac').value = e.target.value; };
          host.querySelector('.m-save').onclick = async () => {
            const mac = host.querySelector('#pc-mac').value.trim().toUpperCase();
            const lbl = host.querySelector('#pc-lbl').value.trim().replace(/[^\w .-]/g, '') || 'Pause';
            const start_time = host.querySelector('#pc-st').value;
            const stop_time = host.querySelector('#pc-sp').value;
            const weekdays = DAYS.filter((d) => days.has(d));
            if (!MAC_RE.test(mac)) return err('Enter a valid MAC address (AA:BB:CC:DD:EE:FF).');
            if (!/^\d{2}:\d{2}$/.test(start_time) || !/^\d{2}:\d{2}$/.test(stop_time)) return err('Choose a start and end time.');
            if (start_time === stop_time) return err('Start and end time must be different.');
            if (!weekdays.length) return err('Select at least one day.');
            if (existing.some((r) => r.id !== rule?.id && r.mac === mac && r.start === start_time && r.stop === stop_time && r.days.join() === weekdays.join())) return err('This device already has an identical schedule.');
            const btnSave = host.querySelector('.m-save');
            btnSave.disabled = true;
            try {
              const vals = { name: `${PARENTAL_PREFIX}${lbl}`, src: 'lan', dest: 'wan', src_mac: mac, proto: 'all', target: 'REJECT', start_time, stop_time, weekdays: weekdays.join(' '), enabled: rule ? (rule.enabled ? '1' : '0') : '1' };
              if (rule) await uciSet('firewall', rule.id, vals); else await uciAdd('firewall', 'rule', undefined, vals);
              await uciCommit('firewall');
              const ok = await runInit('/etc/init.d/firewall', 'reload');
              toast(ok ? (rule ? 'Schedule updated' : 'Schedule added') : 'Saved, but the firewall reload failed. Rules apply after the next reload.');
              close();
              load();
            } catch (e) { btnSave.disabled = false; err(`Could not save: ${e.message}`); }
          };
        }
      );
    };

    const readRules = (fwCfg) => Object.entries(fwCfg || {}).filter(([, v]) => v?.['.type'] === 'rule' && String(v.name || '').startsWith(PARENTAL_PREFIX))
      .map(([id, v]) => ({ id, label: String(v.name).slice(PARENTAL_PREFIX.length), mac: String(v.src_mac || '').toUpperCase(), start: hhmm(v.start_time, '22:00'), stop: hhmm(v.stop_time, '07:00'), days: parseDays(v.weekdays), enabled: String(v.enabled ?? '1') !== '0' }));

    const bindEvents = () => {
      el.querySelectorAll('[data-tab]').forEach((b) => { b.onclick = () => { tab = b.dataset.tab; load(); }; });

      el.querySelectorAll('[data-f]').forEach((b) => {
        b.onclick = () => { st.filter = b.dataset.f; persistState(st); render({ preserveLive: true }); };
      });
      el.querySelector('#cm-q')?.addEventListener('input', (e) => { st.search = e.target.value; persistState(st); render({ preserveLive: true }); });
      el.querySelector('#cm-sort')?.addEventListener('change', (e) => { st.sortBy = e.target.value; persistState(st); render({ preserveLive: true }); });

      el.querySelectorAll('[data-per]').forEach((b) => { b.onclick = () => { st.period = b.dataset.per; usageLimit = USAGE_ROWS; persistState(st); load(); }; });
      el.querySelector('#us-online')?.addEventListener('change', (e) => { st.usageOnline = e.target.checked; persistState(st); render(); });
      el.querySelector('#us-usage')?.addEventListener('change', (e) => { st.usageSort = e.target.checked ? 'usage' : 'online'; persistState(st); render(); });
      el.querySelector('#us-more')?.addEventListener('click', () => { usageLimit = Infinity; render(); });

      bindControlEvents(el);
      bindDeviceEvents(el);
      if (getMeshNodeState().isNode) return;

      el.querySelector('#dhcp-add')?.addEventListener('click', async () => {
        const lan = lanInfo();
        const prefix = lan.addr ? `${lan.addr.split('.').slice(0, 3).join('.')}.` : '192.168.1.';
        const opts = visibleClients().map((c) => [c.mac, `${c.name} (${c.mac})`]);
        const existing = Object.values(await safeUci('dhcp')).filter((v) => v?.['.type'] === 'host');
        openModal(
          'Add Static IP Reservation',
          `${row('Choose known device', sel([['', '— Custom MAC —'], ...opts], '', 'id="d-pick"'))}
           ${row('Hostname', inp('', 'my-server', 'text', 'id="d-name" maxlength="63"'))}
           ${row('MAC address', inp('', 'AA:BB:CC:DD:EE:FF', 'text', 'id="d-mac" spellcheck="false"'))}
           ${row('Fixed IPv4 address', inp(prefix, `${prefix}50`, 'text', 'id="d-ip" inputmode="decimal"'))}
           <div class="login-err hide" id="d-err" role="alert"></div>`,
          '<button type="button" class="btn m-close">Cancel</button><button type="button" class="btn primary m-save">Save lease</button>',
          (host, close) => {
            const err = (m) => { const e = host.querySelector('#d-err'); e.textContent = m; e.classList.toggle('hide', !m); };
            host.querySelector('#d-pick').onchange = (e) => {
              const c = snap.clients.find((x) => x.mac === e.target.value);
              if (!c) return;
              host.querySelector('#d-mac').value = c.mac;
              host.querySelector('#d-name').value = c.name.replace(/[^a-zA-Z0-9-]/g, '-').slice(0, 30);
              if (c.ip) host.querySelector('#d-ip').value = c.ip;
            };
            host.querySelector('.m-save').onclick = async () => {
              const name = host.querySelector('#d-name').value.trim().replace(/[^a-zA-Z0-9-]/g, '-') || 'device';
              const mac = host.querySelector('#d-mac').value.trim().toUpperCase();
              const ip = host.querySelector('#d-ip').value.trim();
              if (!MAC_RE.test(mac)) return err('Enter a valid MAC address (AA:BB:CC:DD:EE:FF).');
              if (!isIPv4(ip)) return err('Enter a complete IPv4 address, e.g. ' + `${prefix}50`);
              if (lan.addr) {
                const mask = lan.mask >= 8 && lan.mask <= 30 ? (0xffffffff << (32 - lan.mask)) >>> 0 : 0xffffff00;
                if ((ip2int(ip) & mask) !== (ip2int(lan.addr) & mask)) return err(`The address must be inside your LAN (${lan.addr}/${lan.mask}).`);
                if (ip === lan.addr) return err('That address belongs to the router itself.');
              }
              if (existing.some((h) => String(h.mac || '').toUpperCase() === mac)) return err('This MAC already has a reservation.');
              if (existing.some((h) => h.ip === ip)) return err('This IP is already reserved for another device.');
              const b = host.querySelector('.m-save');
              b.disabled = true;
              try {
                await uciAdd('dhcp', 'host', undefined, { name, mac, ip });
                await uciCommit('dhcp');
                const ok = await runInit('/etc/init.d/dnsmasq', 'restart');
                toast(ok ? 'Static DHCP reservation saved' : 'Saved, but dnsmasq did not restart. It applies after the next restart.');
                close();
                load();
              } catch (e) { b.disabled = false; err(`Could not save: ${e.message}`); }
            };
          }
        );
      });

      el.querySelectorAll('[data-del-dhcp]').forEach((b) => {
        b.onclick = () => confirmModal('Remove reservation', 'Remove this static IP assignment?', 'Remove', true, async () => {
          await uciDelete('dhcp', b.dataset.delDhcp);
          await uciCommit('dhcp');
          const ok = await runInit('/etc/init.d/dnsmasq', 'restart');
          toast(ok ? 'Reservation deleted' : 'Deleted, but dnsmasq did not restart');
          load();
        });
      });

      el.querySelectorAll('[data-wol]').forEach((b) => { b.onclick = () => wake(b.dataset.wol, b.dataset.wname); });

      el.querySelector('#cm-reset')?.addEventListener('click', () => {
        confirmModal('Reset all usage', 'Clear the recorded bandwidth usage of every device: the live session and the 7-day to 6-month history. To reset one device, use the reset icon on its row.', 'Reset all devices', true, async () => {
          await ubusCall('luci.clientmonitor', 'resetData', { mac: 'all' });
          toast('All usage counters cleared');
          load();
        });
      });

      el.querySelector('#pc-add')?.addEventListener('click', async () => {
        const fw = await safeUci('firewall');
        openSchedModal(null, readRules(fw));
      });
      el.querySelectorAll('[data-pc-edit]').forEach((b) => {
        b.onclick = async () => {
          const rules = readRules(await safeUci('firewall'));
          const r = rules.find((x) => x.id === b.dataset.pcEdit);
          if (r) openSchedModal(r, rules);
        };
      });
      el.querySelectorAll('[data-pc-tg]').forEach((c) => {
        c.onchange = async () => {
          const next = c.checked;
          c.disabled = true;
          try {
            await uciSet('firewall', c.dataset.pcTg, { enabled: next ? '1' : '0' });
            await uciCommit('firewall');
            const ok = await runInit('/etc/init.d/firewall', 'reload');
            toast(ok ? (next ? 'Schedule enabled' : 'Schedule disabled') : 'Saved, but the firewall reload failed');
          } catch (e) { c.checked = !next; toast(`Could not change schedule: ${e.message}`); }
          load();
        };
      });
      el.querySelectorAll('[data-pc-del]').forEach((b) => {
        b.onclick = () => confirmModal('Delete schedule', 'Remove this blocked days & hours rule from the firewall?', 'Delete', true, async () => {
          await uciDelete('firewall', b.dataset.pcDel);
          await uciCommit('firewall');
          const ok = await runInit('/etc/init.d/firewall', 'reload');
          toast(ok ? 'Schedule deleted' : 'Deleted, but the firewall reload failed');
          load();
        });
      });
    };

    await load();
    let fullTimer = null;
    let liveTimer = null;
    const fullLoop = () => {
      if (!ctx.alive()) return;
      fullTimer = setTimeout(async () => {
        try { if (tab === 'list' && !document.hidden) await load(true); } catch { /* keep polling */ } finally { fullLoop(); }
      }, getPollingProfile().clientFullMs);
    };
    const liveLoop = () => {
      if (!ctx.alive()) return;
      liveTimer = setTimeout(async () => {
        try { if (tab === 'list' && !document.hidden) await pollLive(); } catch { /* keep polling */ } finally { liveLoop(); }
      }, getPollingProfile().clientLiveMs);
    };
    const onVisible = () => { if (!document.hidden && tab === 'list' && ctx.alive()) pollLive(); };
    document.addEventListener('visibilitychange', onVisible);
    fullLoop();
    liveLoop();
    pollLive();
    ctx.onCleanup(() => {
      clearTimeout(fullTimer);
      clearTimeout(liveTimer);
      clearTimeout(retryTimer);
      document.removeEventListener('visibilitychange', onVisible);
    });
  };

  register('client-monitor', mountClientMonitor('list'));
  register('devices', mountClientMonitor('dhcp'));
  register('usage', mountClientMonitor('usage'));
  register('parental', mountClientMonitor('schedule'));
}
