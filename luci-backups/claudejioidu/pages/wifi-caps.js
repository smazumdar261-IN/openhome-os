// Wi-Fi & Mesh capability model.
// One source of truth for "what does THIS firmware actually support". Facts come from the
// openwrt.services `wifi_caps` backend call (files, processes, ubus objects, installed packages,
// usteer live data) plus the wireless UCI config. Nothing is assumed: if the backend is older
// than this UI, every state degrades to "unknown" instead of pretending.
import { ubusCall } from '../ubus.js?v=11';
import { esc } from '../ui.js?v=9';

const TTL_MS = 15000;
let cache = null;

let lastError = null;

/** Raw facts from the router, or null when the backend has no wifi_caps (not updated yet). */
export async function loadCaps(force = false) {
  if (!force && cache && Date.now() - cache.ts < TTL_MS) return cache.raw;
  let raw = null;
  try {
    const r = await ubusCall('openwrt.services', 'wifi_caps', {});
    if (r && typeof r === 'object' && !r.error) { raw = r; lastError = null; } else lastError = { code: 'backend', message: String(r?.error || 'empty reply') };
  } catch (e) {
    lastError = { code: e?.code, message: e?.message || 'request failed' };
  }
  cache = { ts: Date.now(), raw };
  return raw;
}

/** Plain-English reason why the probe did not answer, with the exact fix. Null when it answered. */
export function capsProblem() {
  if (!lastError) return null;
  const { code, message } = lastError;
  const fix = 'On the router run: /etc/init.d/rpcd restart (apply_update.py --push does this for you), then sign in again.';
  if (code === 6) return { title: 'The router refused the capability check', body: 'The new access list (ACL) for openwrt.services is not loaded yet.', fix };
  if (code === 3 || /not found|unknown method/i.test(message)) return { title: 'The router does not know the capability check yet', body: 'The new backend file is installed but rpcd has not reloaded its method list, or the update has not been installed.', fix };
  if (code === 4) return { title: 'The openwrt.services backend is missing', body: 'The router has no openwrt.services object. The backend files from the update are not installed.', fix: 'Install the update with apply_update.py --push.' };
  return { title: 'The capability check did not answer', body: `The router replied: ${message}.`, fix };
}

export const STATE_LABEL = { active: 'Active', limited: 'Limited', missing: 'Missing', unknown: 'Unknown' };
export const chip = (state, text) => `<span class="cap ${state}"><i aria-hidden="true"></i>${esc(text || STATE_LABEL[state])}</span>`;

const asArr = (v) => (Array.isArray(v) ? v : v == null || v === '' ? [] : String(v).split(/\s+/).filter(Boolean));
const on = (v, d = false) => (v === undefined ? d : String(v) === '1' || v === true);

/** AP interfaces (not STA) from the wireless UCI dump, with band and guest flags. */
export function apIfaces(uciW) {
  const radios = Object.entries(uciW || {}).filter(([, v]) => v?.['.type'] === 'wifi-device').map(([id, v]) => ({ id, ...v }));
  const bandOf = (devId) => {
    const r = radios.find((x) => x.id === devId);
    return r?.band === '5g' ? '5 GHz' : r?.band === '6g' ? '6 GHz' : r?.band === '2g' ? '2.4 GHz' : (Number(r?.channel) > 14 ? '5 GHz' : '2.4 GHz');
  };
  return Object.entries(uciW || {})
    .filter(([, v]) => v?.['.type'] === 'wifi-iface' && (v.mode || 'ap') === 'ap')
    .map(([id, v]) => ({
      id, ...v,
      band: bandOf(v.device),
      guest: asArr(v.network)[0] === 'guest',
      off: on(v.disabled),
    }));
}

/** How many ENABLED, non-guest AP SSIDs have 802.11k / v / r switched on. */
export function roamingStats(aps) {
  const live = aps.filter((a) => !a.off && !a.guest);
  const count = (fn) => live.filter(fn).length;
  return {
    total: live.length,
    k: count((a) => on(a.ieee80211k)),
    v: count((a) => on(a.bss_transition) || on(a.ieee80211v)),
    r: count((a) => on(a.ieee80211r)),
    live,
  };
}

/** Rows for the "Capabilities on this firmware" table. state: active | limited | missing | unknown */
export function describeCaps(raw, aps) {
  const rows = [];
  const add = (id, title, state, detail, hint = '') => rows.push({ id, title, state, detail, hint });
  if (!raw) {
    const pr = capsProblem();
    add('backend', 'Router capability probe', 'missing', pr ? `${pr.title}. ${pr.body} ${pr.fix}` : 'The router backend has no wifi_caps call yet, so features below cannot be verified. Install this update (apply_update.py --push) and restart rpcd.');
  }
  const rs = roamingStats(aps || []);
  const U = raw?.usteer || {};
  const ub = raw?.ubus || {};
  const um = raw?.ubus_methods || {};

  // hostapd = the engine that actually does 802.11k/v/r
  const hostIfs = Object.values(raw?.hostapd?.interfaces || {});
  if (!raw) add('hostapd', 'hostapd (802.11k/v/r engine)', 'unknown', 'Not verified.');
  else if (!ub.hostapd) add('hostapd', 'hostapd (802.11k/v/r engine)', 'missing', 'No hostapd ubus object: access points are not managed by hostapd.');
  else add('hostapd', 'hostapd (802.11k/v/r engine)', 'active', `${hostIfs.filter((i) => i.state === 'ENABLED').length} of ${hostIfs.length} BSS running.`);

  const flavor = raw?.wpad?.flavor;
  const kvrState = !raw ? 'unknown' : flavor === 'mini' ? 'limited' : rs.total && rs.k === rs.total && rs.v === rs.total && rs.r === rs.total ? 'active' : 'limited';
  add('kvr', 'Fast roaming 802.11k / v / r', kvrState,
    `Enabled on k ${rs.k} · v ${rs.v} · r ${rs.r} of ${rs.total} main SSID${rs.total === 1 ? '' : 's'}.${flavor === 'mini' ? ' wpad-mini builds lack some of these.' : ''}`,
    raw?.wpad?.name ? `wpad package: ${raw.wpad.name}` : '');

  // usteer = steering daemon that also talks to other routers over the LAN
  let uState = 'missing';
  let uDetail = 'usteer is not installed. Band steering and multi-router roaming need it.';
  if (!raw) { uState = 'unknown'; uDetail = 'Not verified.'; }
  else if (U.running && ub.usteer) { uState = 'active'; uDetail = `Daemon running${raw.packages?.usteer ? ` (usteer ${raw.packages.usteer})` : ''}.`; }
  else if (U.binary || U.init || raw.packages?.usteer) { uState = 'limited'; uDetail = U.running ? 'Running, but its ubus object is not visible.' : 'Installed but not running.'; }
  add('usteer', 'usteer (band steering + roaming)', uState, uDetail, U.config ? '/etc/config/usteer present' : 'No /etc/config/usteer yet');

  const methods = um.usteer || [];
  const peers = Object.keys(U.remote_hosts || {}).length;
  if (!raw) add('peers', 'Other usteer routers on the LAN', 'unknown', 'Not verified.');
  else if (!ub.usteer) add('peers', 'Other usteer routers on the LAN', 'missing', 'usteer ubus object is absent, so no peer discovery.');
  else if (!methods.includes('remote_hosts')) add('peers', 'Other usteer routers on the LAN', 'limited', `This usteer build does not expose remote_hosts (methods: ${methods.join(', ') || 'none'}).`);
  else add('peers', 'Other usteer routers on the LAN', peers ? 'active' : 'limited', peers ? `${peers} peer router${peers === 1 ? '' : 's'} seen over the LAN.` : 'Running, but no second router has joined yet.');

  add('easymesh', 'EasyMesh / Multi-AP (prplMesh)', !raw ? 'unknown' : raw.easymesh?.present ? 'active' : 'missing',
    !raw ? 'Not verified.' : raw.easymesh?.present ? 'A Multi-AP controller or agent was detected.' : 'No controller or agent on this firmware (no ieee1905 / prplMesh objects or packages). Role switching cannot be offered.');

  const legacy = ub['untangled.mesh'];
  add('legacy', 'Old "mesh role" service (untangled.mesh)', !raw ? 'unknown' : legacy ? 'active' : 'missing',
    !raw ? 'Not verified.' : legacy ? 'Backend object present.' : 'This backend object does not exist on the router, so controller/agent role buttons are not shown.');

  const w = raw?.wpad;
  add('s80211s', 'Wireless mesh (802.11s)', !raw ? 'unknown' : w?.mesh ? 'limited' : 'missing',
    !raw ? 'Not verified.' : w?.mesh ? 'wpad can do 802.11s, but no mesh interface is configured here.' : `${w?.name || 'wpad'} has no 802.11s mesh support.`);

  const scanOk = (um.iwinfo || []).includes('scan');
  add('scan', 'Wi-Fi scanning (Extend Wi-Fi, Channel Analysis)', !raw ? 'unknown' : ub.iwinfo && scanOk ? 'active' : ub.iwinfo ? 'limited' : 'missing',
    !raw ? 'Not verified.' : ub.iwinfo ? (scanOk ? 'iwinfo scan is available.' : 'iwinfo is present but has no scan method.') : 'No iwinfo ubus object.');

  const pm = raw?.pkg_manager;
  add('pkg', 'Package manager', !raw ? 'unknown' : pm?.name === 'none' ? 'missing' : 'active',
    !raw ? 'Not verified.' : pm?.name === 'apk' ? 'apk is the package manager. opkg is not present, so opkg commands will fail on this router.' : pm?.name === 'opkg' ? 'opkg is the package manager.' : 'Neither apk nor opkg found.');

  const ws = raw?.wifi_schedule || {};
  add('schedule', 'Wi-Fi schedule (wifi_schedule)', !raw ? 'unknown' : ws.script && ws.config ? 'active' : ws.config || ws.init ? 'limited' : 'missing',
    !raw ? 'Not verified.' : ws.script ? `Script present; ${ws.cron_lines} cron line${ws.cron_lines === 1 ? '' : 's'} installed.` : 'Config exists but /usr/bin/wifi_schedule.sh is missing, so rules cannot be applied.');

  const op = raw?.channel_optimizer || {};
  add('optimizer', 'Channel optimizer script', !raw ? 'unknown' : op.script ? 'active' : 'missing',
    !raw ? 'Not verified.' : op.script ? (op.cron ? `Runs automatically: ${op.cron}` : 'Present; runs only when started manually.') : 'wifi-channel-optimizer is not installed.');
  return rows;
}

export const capsTable = (rows) => `<div class="cap-list">${rows.map((r) => `<div class="cap-row">
  <div class="cap-t"><b>${esc(r.title)}</b><small>${esc(r.detail)}</small>${r.hint ? `<small class="mono">${esc(r.hint)}</small>` : ''}</div>${chip(r.state)}</div>`).join('')}</div>`;

/** Copy text; falls back to a hidden textarea where the async Clipboard API is blocked (http, WebView). */
export async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* fall through */ }
  try {
    const t = document.createElement('textarea');
    t.value = text; t.style.position = 'fixed'; t.style.opacity = '0';
    document.body.appendChild(t); t.select();
    const ok = document.execCommand('copy');
    t.remove();
    return ok;
  } catch { return false; }
}
