// Shared OpenWrt RPC & client-normalization helpers (single source of truth)
import { ubusCall, ubusList, uciGet, uciApply, uciConfirm, uciRevert, fileRead, sanitizeName } from '../ubus.js?v=11';
import { esc, ic, bd, toast, openModal, closeModal, openKeep, inp } from '../ui.js?v=9';


// ---- Adaptive polling profile (auto-tunes by hardware tier, overridable per browser) ----
export const POLL_MODES = [
  ['auto', 'Auto (Hardware-Tier)'],
  ['eco', 'Eco (Low RAM / CPU)'],
  ['balanced', 'Balanced'],
  ['live', 'Live (Fastest)'],
];
const POLL_PRESETS = {
  eco: { label: 'Eco', overviewMs: 12000, slowMs: 40000, rateMs: 5000, clientLiveMs: 4000, clientFullMs: 15000 },
  balanced: { label: 'Balanced', overviewMs: 8000, slowMs: 30000, rateMs: 3500, clientLiveMs: 2500, clientFullMs: 10000 },
  live: { label: 'Live', overviewMs: 5000, slowMs: 20000, rateMs: 2500, clientLiveMs: 1500, clientFullMs: 8000 },
};
export function getPollingMode() {
  try {
    const v = localStorage.getItem('oh-poll-mode') || 'auto';
    return POLL_MODES.some((m) => m[0] === v) ? v : 'auto';
  } catch { return 'auto'; }
}
export function setPollingMode(mode) {
  const m = POLL_MODES.some((x) => x[0] === mode) ? mode : 'auto';
  try { localStorage.setItem('oh-poll-mode', m); } catch { /* ignore */ }
  return m;
}
export function getPollingProfile() {
  const mode = getPollingMode();
  const tier = (typeof window !== 'undefined' && window.__openhomeHwState?.tier) || 'full';
  const effective = mode !== 'auto' ? mode : (tier === 'micro-node' ? 'eco' : tier === 'core-node' ? 'balanced' : 'live');
  return { mode, effective, tier, ...POLL_PRESETS[effective] };
}

// ---- Mesh Node read-only state (single source of truth from window.__openhomeMeshState) --
export function getMeshNodeState() {
  const ms = (typeof window !== 'undefined' && window.__openhomeMeshState) || null;
  const isNode = Boolean(ms && ms.role === 'node');
  const rawMain = String(ms?.mainIp || '192.168.1.1').trim() || '192.168.1.1';
  const mainUrl = /^https?:\/\//i.test(rawMain) ? rawMain : `http://${rawMain}`;
  const mainIp = rawMain.replace(/^https?:\/\//i, '').replace(/\/.*$/, '') || '192.168.1.1';
  return { isNode, mainIp, mainUrl, ms };
}

export function nodeLockBadge(mainIp, mainUrl) {
  return `<a class="oh-node-badge" href="${esc(mainUrl)}" target="_blank" rel="noopener" title="Managed by main router (${esc(mainIp)})">${ic('lock')}<span>Managed by main router (${esc(mainIp)})</span></a>`;
}

export function nodeLockBanner(mainIp, mainUrl, subject = 'These settings') {
  return `<div class="oh-node-banner" role="note">${ic('lock')}<div class="oh-node-banner-t"><b>Read-only on Mesh Node</b><span>${esc(subject)} are managed by the main router (<a href="${esc(mainUrl)}" target="_blank" rel="noopener">${esc(mainIp)}</a>).</span></div><a class="btn sm pill" href="${esc(mainUrl)}" target="_blank" rel="noopener">Open ${esc(mainIp)}</a></div>`;
}

// Matches app.js's full .mesh-lock-card used by locked Wi-Fi / Network / Security routes.
export function meshNodeLockCard(mainIp, mainUrl, detail = 'This page is managed by your Main Router to prevent conflicts and keep roaming unified.') {
  const href = `${mainUrl.replace(/\/+$/, '')}/`;
  return `
    <section class="panel mesh-lock-card">
      <div class="panel-h"><h2>${ic('lock')} Managed by Main Router (${esc(mainIp)})</h2>${bd('Mesh Node Mode', 'warn')}</div>
      <div class="panel-b">
        <p class="lead">This router is currently in <b>Mesh Node</b> mode. ${esc(detail)} (<code>${esc(mainIp)}</code>)</p>
        <div class="form-actions" style="justify-content:flex-start;flex-wrap:wrap">
          <a class="btn primary" href="${esc(href)}" target="_blank" rel="noopener">${ic('globe')} Open Main Router UI</a>
          <a class="btn" href="#mesh">${ic('mesh')} Go to True Mesh &amp; Roaming</a>
        </div>
      </div>
    </section>`;
}


// ---- Router model: detected from the live system, never hard-coded -----------------------
// Order: ubus system.board.model -> /tmp/sysinfo/model (same source OpenWrt uses) ->
// board_name (prettified) -> neutral brand fallback. The result is cached for the session
// because the hardware cannot change while the page is open.
const MODEL_FALLBACK = 'OpenHome Router';
let modelCache = null;
const cleanStr = (s) => String(s ?? '').replace(/\0/g, '').replace(/\s+/g, ' ').trim();
export async function detectModel(board) {
  if (modelCache) return modelCache;
  let m = cleanStr(board?.model);
  if (!m) {
    try { m = cleanStr((await fileRead('/tmp/sysinfo/model'))?.data); } catch { /* not present */ }
  }
  if (!m) m = cleanStr(board?.board_name).replace(/[,_]+/g, ' ');
  if (m) modelCache = m;
  return m || MODEL_FALLBACK;
}
// Short firmware tag, e.g. "r35553" or "23.05.4" (never just the first word of the OS name)
export function osShort(board) {
  const rel = board?.release || {};
  const rev = cleanStr(rel.revision);
  if (/^r\d+/.test(rev)) return rev.split('-')[0];
  const ver = cleanStr(rel.version);
  if (ver && !/snapshot/i.test(ver)) return ver;
  const m = cleanStr(rel.description).match(/\br\d{3,}\b/);
  return m ? m[0] : (ver || 'OpenHome OS');
}

export const safeCall = (obj, method, args = {}) => ubusCall(obj, method, args).catch(() => null);
export const safeUci = (cfg, sec) => uciGet(cfg, sec).then((r) => r?.values ?? r ?? {}).catch(() => ({}));

// OpenWrt netifd network.wireless.status requires { device } over uhttpd-mod-ubus;
// luci-rpc.getWirelessDevices returns all radios and interfaces in a single call.
export async function getWirelessStatus(uciWifi) {
  const res = await safeCall('luci-rpc', 'getWirelessDevices');
  if (res && typeof res === 'object' && Object.keys(res).length) return res;
  const wCfg = uciWifi || await safeUci('wireless');
  const out = {};
  const radios = Object.entries(wCfg || {}).filter(([, v]) => v?.['.type'] === 'wifi-device').map(([id]) => id);
  await Promise.all(radios.map(async (r) => {
    const st = await safeCall('network.wireless', 'status', { device: r });
    if (st && st[r]) out[r] = st[r];
    else if (st && typeof st === 'object') Object.assign(out, st);
  }));
  return out;
}

export function parseNetDev(raw) {
  const out = {};
  for (const line of String(raw || '').split('\n')) {
    const idx = line.indexOf(':');
    if (idx < 0) continue;
    const ifc = line.slice(0, idx).trim();
    const nums = line.slice(idx + 1).trim().split(/\s+/).map(Number);
    if (nums.length >= 10 && Number.isFinite(nums[0]) && Number.isFinite(nums[8])) {
      out[ifc] = { rx: nums[0], tx: nums[8] };
    }
  }
  return out;
}

export function bandLabel(freq, bandOpt) {
  const f = Number(freq) || 0;
  if (f >= 5900) return '6 GHz';
  if (f >= 4900) return '5 GHz';
  if (f >= 2400 && f < 2600) return '2.4 GHz';
  const b = String(bandOpt || '').toLowerCase();
  if (b.includes('6')) return '6 GHz';
  if (b.includes('5') || b === 'a') return '5 GHz';
  if (b.includes('2')) return '2.4 GHz';
  return 'Wi-Fi';
}

export function dbmToBars(dbm) {
  const s = Number(dbm);
  if (!Number.isFinite(s) || s >= 0) return 4;
  if (s >= -58) return 4;
  if (s >= -68) return 3;
  if (s >= -78) return 2;
  return 1;
}

export function findWanInterface(dump) {
  const list = dump?.interface || [];
  const withDefault = list.find((i) => i.up && (i.route || []).some((r) => r.target === '0.0.0.0' && Number(r.mask) === 0));
  if (withDefault) return withDefault;
  return list.find((i) => i.interface === 'wan' || i.interface === 'wwan')
    || list.find((i) => i.up && i.interface !== 'loopback' && i.interface !== 'lan')
    || list[0]
    || null;
}

export function confirmModal(title, message, confirmLabel = 'Confirm', danger = true, onConfirm) {
  openModal(
    title,
    `<p style="color:var(--ink-dim);margin:6px 0 8px">${esc(message)}</p>`,
    `<button type="button" class="btn m-cancel">Cancel</button><button type="button" class="btn ${danger ? 'danger' : 'primary'} m-ok">${esc(confirmLabel)}</button>`,
    (host, close) => {
      host.querySelector('.m-cancel').onclick = close;
      host.querySelector('.m-ok').onclick = async () => {
        const b = host.querySelector('.m-ok');
        b.disabled = true;
        b.textContent = 'Working…';
        try {
          await onConfirm?.();
          close();
        } catch (e) {
          b.disabled = false;
          b.textContent = confirmLabel;
          const p = host.querySelector('.modal-b p');
          if (p) p.insertAdjacentHTML('afterend', `<div class="login-err">${esc(e.message || String(e))}</div>`);
        }
      };
    }
  );
}

export function promptModal(title, label, initial, onSubmit) {
  openModal(
    title,
    `<div class="form-row"><div class="lbl">${esc(label)}</div><div>${inp(initial, '', 'text', 'id="pm-inp"')}</div></div>`,
    `<button type="button" class="btn m-cancel">Cancel</button><button type="button" class="btn primary m-ok">Save</button>`,
    (host, close) => {
      const iEl = host.querySelector('#pm-inp');
      iEl?.focus();
      iEl?.select();
      const go = async () => {
        const val = iEl.value.trim();
        await onSubmit?.(val);
        close();
      };
      host.querySelector('.m-cancel').onclick = close;
      host.querySelector('.m-ok').onclick = go;
      iEl?.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
    }
  );
}

// Single authoritative snapshot of router radios, hostapd associations, and clientmonitor records
export async function fetchSnapshot({ period = 'current', includePeriod = false } = {}) {
  const [board, sysinfo, ifdump, devStatus, uciWifi, cmRes, hintsRes, leasesRes, ubusObjs, usteerCli, usteerRemote, uciMesh] = await Promise.all([
    safeCall('system', 'board'),
    safeCall('system', 'info'),
    safeCall('network.interface', 'dump'),
    safeCall('network.device', 'status'),
    safeUci('wireless'),
    safeCall('luci.clientmonitor', 'getClients', includePeriod ? { period } : { period: 'current' }),
    safeCall('luci-rpc', 'getHostHints'),
    safeCall('luci-rpc', 'getDHCPLeases'),
    ubusList().catch(() => ({})),
    safeCall('usteer', 'get_clients'),
    safeCall('usteer', 'remote_info'),
    safeUci('openhome_mesh'),
  ]);
  const wireless = await getWirelessStatus(uciWifi);

  const netDev = {};
  if (devStatus && typeof devStatus === 'object') {
    for (const [ifc, info] of Object.entries(devStatus)) {
      const st = info?.statistics;
      if (st && typeof st === 'object') {
        netDev[ifc] = { rx: Number(st.rx_bytes || 0), tx: Number(st.tx_bytes || 0) };
      }
    }
  }

  // Build interface -> metadata & hostapd/iwinfo active stations
  const ifMap = new Map(); // ifname -> { ssid, band, freq, channel, radio, secId, up }
  const ssids = [];
  const radios = [];
  const uciIfaces = Object.entries(uciWifi)
    .filter(([, v]) => v?.['.type'] === 'wifi-iface')
    .map(([id, v]) => ({ id, ...v }));
  const slotRank = (id) => (/^default_radio/.test(id) ? 0 : 1);
  const slotMap = new Map();
  for (const rId of [...new Set(uciIfaces.map((u) => u.device).filter(Boolean))]) {
    const rList = uciIfaces.filter((u) => u.device === rId && u.mode !== 'sta')
      .slice().sort((a, b) => slotRank(a.id) - slotRank(b.id));
    rList.forEach((u, idx) => slotMap.set(u.id, idx + 1));
  }

  if (wireless && typeof wireless === 'object') {
    for (const [radioName, radio] of Object.entries(wireless)) {
      const cfg = radio?.config || {};
      const radioBand = bandLabel(0, cfg.band || (Number(cfg.channel) > 14 ? '5g' : '2g'));
      radios.push({
        id: radioName,
        band: radioBand,
        channel: cfg.channel || 'auto',
        htmode: cfg.htmode || '',
        txpower: cfg.txpower ?? null,
        disabled: Boolean(radio?.disabled || uciWifi[radioName]?.disabled === '1'),
        up: Boolean(radio?.up),
      });
      for (const iface of radio?.interfaces || []) {
        const icfg = iface?.config || {};
        const uciMatch = uciIfaces.find((u) => (iface.section && u.id === iface.section) || (u.device === radioName && u.ssid === icfg.ssid));
        const ifname = iface?.ifname || '';
        const secId = iface?.section || uciMatch?.id || ifname || `${radioName}-${ssids.length}`;
        const rawNet = icfg.network ?? uciMatch?.network ?? 'lan';
        const entry = {
          id: secId,
          slot: slotMap.get(secId) || 0,
          radio: radioName,
          ifname,
          ssid: String(icfg.ssid ?? uciMatch?.ssid ?? '').trim(),
          mode: icfg.mode || uciMatch?.mode || 'ap',
          network: Array.isArray(rawNet) ? (rawNet[0] || 'lan') : String(rawNet || 'lan'),
          band: radioBand,
          channel: cfg.channel || 'auto',
          disabled: String(uciMatch?.disabled ?? (radio?.disabled ? '1' : '0')) === '1' || Boolean(radio?.disabled),
          up: Boolean(radio?.up && ifname),
          hidden: String(icfg.hidden || uciMatch?.hidden || '0') === '1',
          encryption: icfg.encryption || uciMatch?.encryption || 'none',
          clients: 0,
        };
        ssids.push(entry);
        if (ifname) ifMap.set(ifname, entry);
      }
    }
  }
  // Also include disabled UCI wifi-ifaces missing from runtime wireless status
  for (const u of uciIfaces) {
    if (!ssids.some((s) => s.id === u.id)) {
      const rCfg = uciWifi[u.device] || {};
      const rBand = bandLabel(0, rCfg.band || (Number(rCfg.channel) > 14 ? '5g' : '2g'));
      if (u.device && !radios.some((r) => r.id === u.device)) {
        radios.push({
          id: u.device,
          band: rBand,
          channel: rCfg.channel || 'auto',
          htmode: rCfg.htmode || '',
          txpower: rCfg.txpower ?? null,
          disabled: String(rCfg.disabled || '0') === '1',
          up: false,
        });
      }
      const rawNet = u.network ?? 'lan';
      ssids.push({
        id: u.id,
        slot: slotMap.get(u.id) || 0,
        radio: u.device || '',
        ifname: '',
        ssid: String(u.ssid || '').trim(),
        mode: u.mode || 'ap',
        network: Array.isArray(rawNet) ? (rawNet[0] || 'lan') : String(rawNet || 'lan'),
        band: rBand,
        channel: rCfg.channel || 'auto',
        disabled: String(u.disabled || '0') === '1',
        up: false,
        hidden: String(u.hidden || '0') === '1',
        encryption: u.encryption || 'none',
        clients: 0,
      });
    }
  }

  // Query hostapd.* and iwinfo in parallel for every live AP ifname
  const wifiStaByMac = new Map();
  const hostapdObjs = Object.keys(ubusObjs || {}).filter((k) => k.startsWith('hostapd.'));
  const ifnames = [...new Set([...ifMap.keys(), ...hostapdObjs.map((k) => k.slice(8))])];
  await Promise.all(ifnames.map(async (ifn) => {
    const meta = ifMap.get(ifn) || { band: ifn.includes('0') ? '2.4 GHz' : '5 GHz', ssid: '' };
    const [hap, iw] = await Promise.all([
      hostapdObjs.includes(`hostapd.${ifn}`) ? safeCall(`hostapd.${ifn}`, 'get_clients') : null,
      safeCall('iwinfo', 'assoclist', { device: ifn }),
    ]);
    const list = [];
    if (hap?.clients && typeof hap.clients === 'object') {
      for (const [m, info] of Object.entries(hap.clients)) {
        list.push({ mac: m.toUpperCase(), signal: info?.signal, rateRx: info?.rx?.rate, rateTx: info?.tx?.rate, authorized: info?.authorized });
      }
    }
    const iwList = Array.isArray(iw?.results) ? iw.results : [];
    for (const r of iwList) {
      const mac = String(r.mac || '').toUpperCase();
      if (!mac) continue;
      const prev = list.find((x) => x.mac === mac);
      const sig = r.signal ?? prev?.signal;
      if (prev) {
        if (prev.signal == null) prev.signal = sig;
        prev.noise = r.noise;
        prev.rxRate = r.rx?.rate;
        prev.txRate = r.tx?.rate;
      } else {
        list.push({ mac, signal: sig, noise: r.noise, rxRate: r.rx?.rate, txRate: r.tx?.rate });
      }
    }
    const bandFromMeta = meta.band && meta.band !== 'Wi-Fi' ? meta.band : bandLabel(hap?.freq, '');
    if (meta && typeof meta.clients === 'number') meta.clients = list.length;
    for (const st of list) {
      wifiStaByMac.set(st.mac, {
        ifname: ifn,
        ssid: meta.ssid || '',
        band: bandFromMeta,
        signal: st.signal,
        noise: st.noise,
        rxRate: st.rxRate,
        txRate: st.txRate,
      });
    }
  }));

  // Normalize clients from luci.clientmonitor + host hints + DHCP leases + Wi-Fi stations
  const byMac = new Map();
  const hints = hintsRes && typeof hintsRes === 'object' ? hintsRes : {};
  const leases = Array.isArray(leasesRes?.dhcp_leases) ? leasesRes.dhcp_leases : [];
  const cmClients = Array.isArray(cmRes?.clients) ? cmRes.clients : [];

  const ensure = (macRaw) => {
    const mac = String(macRaw || '').toUpperCase();
    if (!/^([0-9A-F]{2}:){5}[0-9A-F]{2}$/.test(mac)) return null;
    if (!byMac.has(mac)) {
      byMac.set(mac, {
        mac,
        name: '',
        hostname: '',
        ip: '',
        online: false,
        conn: 'offline', // 'wifi' | 'wired' | 'offline'
        band: '',        // '5 GHz' | '2.4 GHz' | '6 GHz' | 'Wired' | 'Offline'
        ssid: '',
        ifname: '',
        signal: null,
        bars: 0,
        rxBytes: 0,
        txBytes: 0,
        totalBytes: 0,
        rxBps: 0,
        txBps: 0,
        blocked: false,
        quarantined: false,
        approved: true,
        lastSeen: 0,
        icon: 'generic',   // one of the 14 device categories, from the backend
        iconAuto: 'generic', // auto-detected category (kept for the "use automatic icon" action)
        iconManual: false,
        vendor: '',
        ouiVendor: '',
        meshNode: false,
        meshRole: '',
        meshSource: '',
        apIp: '',
        apName: '',
        apLocal: false,
      });
    }
    return byMac.get(mac);
  };

  for (const c of cmClients) {
    const rec = ensure(c.mac);
    if (!rec) continue;
    rec.name = c.customName || c.hostname || c.name || rec.name;
    rec.hostname = c.hostname || rec.hostname;
    rec.ip = c.ip || (Array.isArray(c.ipaddrs) ? c.ipaddrs[0] : '') || rec.ip;
    rec.online = Boolean(c.online ?? c.connected ?? c.active);
    rec.blocked = Boolean(c.blocked);
    rec.quarantined = Boolean(c.quarantined); // set by the backend's auto-quarantine
    rec.approved = c.approved === undefined ? true : Boolean(c.approved);
    rec.rxBytes = Number(c.rxBytes ?? c.rx_bytes ?? c.rx ?? 0) || 0;
    rec.txBytes = Number(c.txBytes ?? c.tx_bytes ?? c.tx ?? 0) || 0;
    rec.totalBytes = Number(c.totalBytes ?? c.total_bytes ?? (rec.rxBytes + rec.txBytes)) || 0;
    // rx_speed / tx_speed are bytes per second, computed by the backend (nlbwmon sample diff)
    rec.rxBps = Number(c.rx_speed ?? c.rxSpeed ?? c.rx_bps ?? 0) || 0;
    rec.txBps = Number(c.tx_speed ?? c.txSpeed ?? c.tx_bps ?? 0) || 0;
    rec.lastSeen = Number(c.lastSeen ?? c.last_seen ?? 0) || 0;
    if (typeof c.icon === 'string' && c.icon) rec.icon = c.icon;
    if (typeof c.icon_auto === 'string' && c.icon_auto) rec.iconAuto = c.icon_auto;
    rec.iconManual = Boolean(c.icon_manual);
    if (typeof c.vendor === 'string') rec.vendor = c.vendor;
    if (typeof c.oui_vendor === 'string') rec.ouiVendor = c.oui_vendor;
    if (c.mesh_node) { rec.meshNode = true; rec.meshRole = c.mesh_role || 'node'; rec.meshSource = c.mesh_source || 'mesh'; }
    const rawConn = String(c.connection || c.type || c.iface || '').toLowerCase();
    if (c.band) rec.band = c.band;
    if (c.ssid) rec.ssid = c.ssid;
    if (c.ifname) rec.ifname = c.ifname;
    if (rawConn.includes('wire') || rawConn.includes('eth') || rawConn === 'lan') rec.conn = 'wired';
    else if (rawConn.includes('wifi') || rawConn.includes('wlan') || rawConn.includes('ghz')) rec.conn = 'wifi';
    if (c.signal != null) rec.signal = Number(c.signal);
  }
  // The backend is the authority on who is online and how they are connected.
  // Only fall back to DHCP leases / host hints when it returned nothing at all.
  const backendOk = cmClients.length > 0;

  for (const [m, h] of Object.entries(hints)) {
    const rec = backendOk ? byMac.get(String(m).toUpperCase()) : ensure(m);
    if (!rec) continue;
    if (!rec.name) rec.name = h?.name || h?.host || '';
    if (!rec.hostname) rec.hostname = h?.host || h?.name || '';
    if (!rec.ip) rec.ip = h?.ipaddrs?.[0] || h?.ipv4 || '';
  }

  for (const l of leases) {
    const rec = backendOk ? byMac.get(String(l.macaddr || '').toUpperCase()) : ensure(l.macaddr);
    if (!rec) continue;
    if (!rec.name && l.hostname && l.hostname !== '*') rec.name = l.hostname;
    if (!rec.hostname && l.hostname && l.hostname !== '*') rec.hostname = l.hostname;
    if (!rec.ip && l.ipaddr) rec.ip = l.ipaddr;
    // A DHCP lease only proves the address was handed out, not that the device is connected
    if (!backendOk && !rec.lastSeen) {
      rec.online = true;
      rec.dhcpOnly = true;
    }
  }

  // Map usteer remote AP keys ("<ip>#hostapd.phy1-ap0") to exact SSID, band, and node hostname
  const meshNodeNames = new Map();
  if (uciMesh && typeof uciMesh === 'object') {
    for (const sec of Object.values(uciMesh)) {
      if (sec?.['.type'] !== 'node' || !sec.ip) continue;
      const hn = String(sec.hostname || '').trim();
      const generic = !hn || /^openwrt$/i.test(hn);
      meshNodeNames.set(String(sec.ip).trim(), generic ? '' : hn);
    }
  }
  const remoteApByKey = new Map();
  if (usteerRemote && typeof usteerRemote === 'object') {
    for (const [k, info] of Object.entries(usteerRemote)) {
      const hash = k.indexOf('#');
      if (hash < 1 || !info || typeof info !== 'object') continue;
      const ip = k.slice(0, hash);
      const ifn = k.slice(hash + 1).replace(/^hostapd\./, '');
      remoteApByKey.set(k, {
        ip,
        name: meshNodeNames.get(ip) || '',
        ifname: ifn,
        ssid: String(info.ssid || ''),
        band: bandLabel(info.freq, ifn.includes('1') ? '5g' : '2g'),
      });
    }
  }
  const hasRemoteMesh = remoteApByKey.size > 0;
  const lanIf = (ifdump?.interface || []).find((i) => i.interface === 'lan');
  const localLanIp = lanIf?.['ipv4-address']?.[0]?.address || '';

  const remoteStaByMac = new Map();
  if (usteerCli && typeof usteerCli === 'object') {
    for (const [macRaw, entries] of Object.entries(usteerCli)) {
      if (!entries || typeof entries !== 'object') continue;
      const mac = String(macRaw || '').toUpperCase();
      let best = null;
      for (const [apKey, st] of Object.entries(entries)) {
        if (!apKey.includes('#') || !st || st.connected !== true) continue;
        const ap = remoteApByKey.get(apKey);
        if (!ap) continue;
        const sig = Number(st.signal);
        const validSig = Number.isFinite(sig) && sig < 0 ? sig : null;
        if (!best || (validSig != null && (best.signal == null || validSig > best.signal))) {
          best = { ...ap, signal: validSig };
        }
      }
      if (best) remoteStaByMac.set(mac, best);
    }
  }

  for (const [mac, st] of wifiStaByMac.entries()) {
    const rec = backendOk ? byMac.get(mac) : ensure(mac);
    if (!rec) continue;
    if (backendOk && !rec.online) continue; // hostapd only enriches devices the backend says are online
    rec.online = true;
    rec.dhcpOnly = false;
    rec.conn = 'wifi';
    if (!rec.band || rec.band === 'Wi-Fi') rec.band = st.band;
    if (!rec.ssid) rec.ssid = st.ssid;
    if (!rec.ifname) rec.ifname = st.ifname;
    if (st.signal != null) rec.signal = st.signal;
    rec.bars = dbmToBars(rec.signal);
    rec.apLocal = true;
    rec.apIp = localLanIp;
    rec.apName = hasRemoteMesh ? 'Main' : '';
  }

  // Enrich clients associated with remote True Mesh nodes via usteer (never label them Wired)
  for (const [mac, st] of remoteStaByMac.entries()) {
    if (wifiStaByMac.has(mac)) continue; // local hostapd association is authoritative if both appear briefly during roam
    const rec = backendOk ? byMac.get(mac) : ensure(mac);
    if (!rec) continue;
    if (backendOk && !rec.online) continue;
    rec.online = true;
    rec.dhcpOnly = false;
    rec.conn = 'wifi';
    rec.ssid = st.ssid || rec.ssid;
    rec.band = st.band || rec.band;
    rec.ifname = st.ifname || rec.ifname;
    if (st.signal != null) rec.signal = st.signal;
    rec.bars = rec.signal != null ? dbmToBars(rec.signal) : 4;
    rec.apLocal = false;
    rec.apIp = st.ip;
    rec.apName = st.name || '';
  }

  // Fill a missing SSID / band from the radio config of the interface the client sits on
  for (const rec of byMac.values()) {
    if (rec.conn !== 'wifi' || !rec.ifname) continue;
    const meta = ifMap.get(rec.ifname);
    if (!meta) continue;
    if (!rec.ssid) rec.ssid = meta.ssid || '';
    if ((!rec.band || rec.band === 'Wi-Fi') && meta.band) rec.band = meta.band;
  }

  for (const rec of byMac.values()) {
    if (!rec.online) {
      rec.conn = 'offline';
      rec.band = 'Offline';
      rec.bars = 0;
    } else if (rec.conn === 'wifi' || rec.ifname || /ghz/i.test(rec.band)) {
      rec.conn = 'wifi';
      if (!rec.band || rec.band === 'Offline') rec.band = 'Wi-Fi';
      rec.bars = rec.signal != null ? dbmToBars(rec.signal) : 4;
    } else {
      rec.conn = 'wired';
      rec.band = 'Wired';
      rec.bars = 4;
    }
    if (!rec.name) rec.name = rec.hostname || rec.ip || rec.mac;
  }

  const clients = [...byMac.values()];
  const wan = findWanInterface(ifdump);
  const modelRaw = await detectModel(board);
  return {
    board: { ...(board || {}), modelClean: sanitizeName(modelRaw), osClean: sanitizeName(board?.release?.description || 'OpenHome OS'), osShort: osShort(board) },
    sysinfo: sysinfo || {},
    ifdump: ifdump?.interface || [],
    devStatus: devStatus || {},
    wan,
    wanDev: wan?.l3_device || wan?.device || 'eth1',
    netDev,
    radios,
    ssids,
    clients,
    has6GHz: ssids.some((s) => s.band === '6 GHz') || clients.some((c) => c.band === '6 GHz'),
    cmFallback: !backendOk,
    cmRaw: cmRes || {},
  };
}

/**
 * Canonical 90-second auto-rollback helper for network, Wi-Fi, DNS, and firewall edits.
 * Wraps OpenWrt uci.apply(rollback=true) with OpenHome's Keep/Revert confirmation dialog.
 */
export async function safeApply({ seconds = 90, onKeep, onRevert, successMsg = 'Changes saved' } = {}) {
  await uciApply(true, seconds);
  openKeep({
    seconds,
    onKeep: async () => {
      await uciConfirm();
      if (successMsg) toast(successMsg);
      await onKeep?.();
    },
    onRevert: async () => {
      await uciRevert().catch(() => null);
      toast('Reverted changes automatically');
      await onRevert?.();
    },
  });
}
