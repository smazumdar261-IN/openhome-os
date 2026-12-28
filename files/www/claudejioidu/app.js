// OpenHome OS — Pure ES Design Application Entry & Router
import { login, logout, restoreSession, setAuthExpiredHandler, ubusCall, sanitizeName } from './ubus.js?v=11';
import { esc, ic, bd, toast } from './ui.js?v=9';
import { registerGeneralPages } from './pages/general.js?v=57';
import { registerTimelinePage } from './pages/timeline.js?v=5';
import { registerConnectionsPage } from './pages/connections.js?v=5';
import { registerHardwarePage } from './pages/hardware.js?v=15';
import { registerRoutesPage } from './pages/routes.js?v=3';
import { registerProtectionPage } from './pages/protection.js?v=14';
import { registerMapPage } from './pages/map.js?v=18';
import { registerClientPages } from './pages/clients.js?v=37';
import { registerWifiPages } from './pages/wifi.js?v=33';
import { registerMeshPage } from './pages/mesh.js?v=13';
import { registerSchedulePage } from './pages/wifi-schedule.js?v=4';
import { registerNetworkPages } from './pages/network.js?v=31';
import { registerSecurityPages } from './pages/security.js?v=20';
import { registerFirewallPage } from './pages/firewall.js?v=9';
import { registerDnsPages } from './pages/dns.js?v=24';
import { registerServicePages } from './pages/services.js?v=19';
import { registerSystemPages } from './pages/system.js?v=28';
import { confirmModal, detectModel } from './pages/shared.js?v=19';

const GROUPS = [
  {
    id: 'general', label: 'General', items: [
      ['overview', 'Overview', 'grid'],
      ['map', 'Network Map', 'map'],
      ['client-monitor', 'Client Monitor', 'users'],
      ['connections', 'Live Connections', 'pulse'],
      ['timeline', 'Timeline', 'clock'],
      ['speedtest', 'Speed Test', 'pulse'],
    ]
  },
  {
    id: 'wifi', label: 'Wi-Fi & Mesh', items: [
      [null, 'Wi-Fi Settings', ''],
      ['wifi-24', '2.4 GHz', 'wifi', 1],
      ['wifi-5', '5 GHz', 'wifi', 1],
      ['wifi-smart', 'Smart Connect', 'mesh', 1],
      ['mesh', 'Mesh & Roaming', 'mesh'],
      ['extend', 'Extend Wi-Fi', 'repeat'],
      ['wifi-schedule', 'Wi-Fi Schedule', 'clock'],
      ['channel-analysis', 'Channel Analysis', 'sliders'],
    ]
  },
  {
    id: 'network', label: 'Network', items: [
      ['wan', 'Internet (WAN)', 'globe'],
      ['dualwan', 'Dual WAN', 'repeat'],
      ['lan', 'LAN & DHCP', 'chip'],
      ['ipv6', 'IPv6', 'globe'],
      ['ddns', 'Dynamic DNS', 'globe'],
      ['qos', 'QoS & Bandwidth', 'sliders'],
      ['routes', 'Routing & Policy', 'map'],
    ]
  },
  {
    id: 'security', label: 'Security', items: [
      ['aiprotect', 'Network Protection', 'shield'],
      ['device-dns', 'Device DNS Filter', 'shield'],
      ['dns', 'DNS & Ad Blocking', 'globe'],
      ['vpn', 'VPN & Tailscale', 'lock'],
      ['firewall', 'Firewall', 'shield'],
      ['security', 'Port Forwards & DMZ', 'lock'],
    ]
  },
  {
    id: 'services', label: 'Services', items: [
      ['usb', 'USB Storage & DLNA', 'file'],
      ['wol', 'Wake-on-LAN', 'wake'],
      ['cron', 'Cron & Tasks', 'clock'],
      ['startup', 'Startup Services', 'play'],
      ['watchcat', 'Auto-Reconnect', 'heart'],
    ]
  },
  {
    id: 'system', label: 'System', items: [
      ['admin', 'Password & Access', 'gear'],
      ['hardware', 'Ports & Hardware', 'chip'],
      ['leds', 'LED Indicators', 'bulb'],
      ['processes', 'Processes', 'chip'],
      ['log', 'System Log', 'file'],
      ['firmware', 'Firmware & Backup', 'down'],
      ['software', 'Apps & Packages', 'list'],
      [null, 'Diagnostics', ''],
      ['doctor', 'Network Doctor', 'heart', 1],
      ['compat', 'Diagnostics & Report', 'shield', 1],
      ['ping', 'Network Toolkit', 'pulse', 1],
      ['terminal', 'Terminal', 'term'],
    ]
  }
];

const NAV_ALIASES = {
  guest: 'wifi-24',
  wireless: 'wifi-24',
  devices: 'client-monitor',
  usage: 'client-monitor',
  traffic: 'client-monitor', // old Traffic & Usage bookmarks land on Client Monitor (live speed)
  parental: 'client-monitor',
  tailscale: 'vpn',
  portfwd: 'security',
  upnp: 'security',
  dmz: 'security',
  'adguard-lan': 'device-dns', // old "AdGuard LAN Filter" bookmarks keep working
  logs: 'log', // old #logs links open the System Log page
  toolkit: 'ping',
  compatibility: 'compat',
  'support-report': 'compat',
  events: 'timeline',
  history: 'timeline',
};

const COMMAND_EXTRAS = [
  { id: 'speedtest', label: 'Speed Test (Jitter, Loss & History)', cat: 'Network', icon: 'pulse', hash: '#speedtest' },
  { id: 'compat', label: 'Compatibility Center & Support Report', cat: 'System', icon: 'shield', hash: '#compat' },
  { id: 'toolkit', label: 'Network Toolkit (DNS, MTU, Conns, Subnet)', cat: 'System', icon: 'pulse', hash: '#ping' },
  { id: 'devices', label: 'Static DHCP & Wake Reservations', cat: 'General', icon: 'users', hash: '#devices' },
  { id: 'usage', label: 'Bandwidth Usage History', cat: 'General', icon: 'pulse', hash: '#usage' },
  { id: 'parental', label: 'Parental Controls & Schedules', cat: 'General', icon: 'clock', hash: '#parental' },
  { id: 'device-dns', label: 'Device DNS Filter (AdGuard & NextDNS)', cat: 'Security', icon: 'shield', hash: '#device-dns' },
  { id: 'firewall', label: 'Firewall & Open Ports', cat: 'Security', icon: 'shield', hash: '#firewall' },
  { id: 'portfwd', label: 'Port Forwarding (NAT)', cat: 'Security', icon: 'lock', hash: '#portfwd' },
  { id: 'upnp', label: 'UPnP & NAT-PMP', cat: 'Security', icon: 'lock', hash: '#upnp' },
  { id: 'dmz', label: 'DMZ Host', cat: 'Security', icon: 'lock', hash: '#dmz' },
  { id: 'tailscale', label: 'Tailscale VPN', cat: 'Security', icon: 'lock', hash: '#tailscale' },
];

export const pages = {};
const register = (id, fn) => { pages[id] = fn; };
registerGeneralPages(register);
registerTimelinePage(register);
registerConnectionsPage(register);
registerHardwarePage(register);
registerRoutesPage(register);
registerProtectionPage(register); // General tab 'aiprotect' now lives in pages/protection.js
registerMapPage(register);
registerClientPages(register);
registerWifiPages(register);
registerMeshPage(register); // EasyMesh & Roaming: wired OpenWrt mesh, roaming assist, capability detection
registerSchedulePage(register); // Wi-Fi schedule editor
registerNetworkPages(register);
registerSecurityPages(register);
registerFirewallPage(register);
registerDnsPages(register);
registerServicePages(register);
registerSystemPages(register);

const root = () => document.getElementById('root');
let theme = (() => {
  try { return localStorage.getItem('jio-theme') === 'dark' ? 'dark' : 'light'; } catch { return 'light'; }
})();
let routeToken = 0;
let cleanups = [];
let openGroup = 'general';
let currentRoute = 'overview';
let userName = null;
let cmdEscListener = null;

const NODE_LOCKED_ROUTES = new Set([
  'wan', 'dualwan', 'lan', 'ipv6', 'ddns', 'qos',
  'device-dns', 'dns', 'vpn', 'firewall', 'security',
  'wifi-24', 'wifi-5', 'wifi-smart', 'extend', 'wifi-schedule',
]);
let meshState = { role: 'main', mainIp: '192.168.1.1', lanIp: '', lanProto: '', wanAsLan: false, wirelessMesh: false, sync: null };
if (typeof window !== 'undefined') window.__openhomeMeshState = meshState;

function updateMeshStateFromStatus(ms) {
  if (!ms || typeof ms !== 'object') return;
  meshState.role = ms.role === 'node' ? 'node' : 'main';
  meshState.mainIp = ms.lan?.gateway || ms.lan_mesh?.main_ip || '192.168.1.1';
  meshState.lanIp = ms.lan?.ip || '';
  meshState.lanProto = ms.lan?.proto || '';
  meshState.wanAsLan = Boolean(ms.wan_as_lan);
  meshState.wirelessMesh = Boolean(ms.wireless_mesh?.enabled);
  meshState.sync = ms.sync || null;
  if (typeof window !== 'undefined') window.__openhomeMeshState = meshState;
}

const TIER_GATED_ROUTES = new Set(['qos', 'usb', 'vpn', 'dualwan', 'terminal', 'usage']);
let hwState = { tier: 'full', memTotalKb: 0, overlayFreeKb: 0, capabilities: {} };
if (typeof window !== 'undefined') window.__openhomeHwState = hwState;

function updateHwState(hs) {
  if (!hs || typeof hs !== 'object') return;
  hwState.tier = (hs.tier === 'core-node' || hs.tier === 'micro-node' || hs.tier === 'full') ? hs.tier : 'full';
  hwState.memTotalKb = Number(hs.mem_total_kb || 0);
  hwState.overlayFreeKb = Number(hs.overlay_free_kb || 0);
  hwState.capabilities = (hs.capabilities && typeof hs.capabilities === 'object') ? hs.capabilities : {};
  if (typeof window !== 'undefined') window.__openhomeHwState = hwState;
}

function isRouteTierExcluded(routeId) {
  if (hwState.tier === 'full') return false;
  if (!TIER_GATED_ROUTES.has(routeId)) return false;
  if (Object.prototype.hasOwnProperty.call(hwState.capabilities, routeId)) {
    return hwState.capabilities[routeId] === false;
  }
  return hwState.tier === 'micro-node';
}

function applyMeshLockdown() {
  const isNode = meshState.role === 'node';
  const mainIp = meshState.mainIp || '192.168.1.1';
  const tip = `Managed by ${mainIp}`;
  const tierTip = `Excluded / Offloaded on this hardware tier (${hwState.tier})`;
  document.querySelectorAll('.nav-item[data-route]').forEach((a) => {
    const rid = a.dataset.route;
    const meshLocked = isNode && NODE_LOCKED_ROUTES.has(rid);
    const tierLocked = !meshLocked && isRouteTierExcluded(rid);
    const locked = meshLocked || tierLocked;
    a.classList.toggle('is-locked', locked);
    a.classList.toggle('is-tier-excluded', tierLocked);
    a.setAttribute('aria-disabled', locked ? 'true' : 'false');
    if (meshLocked) a.title = tip;
    else if (tierLocked) a.title = tierTip;
    else a.removeAttribute('title');
    const prev = a.querySelector('.tag.lock');
    if (locked) {
      const labelTxt = meshLocked ? tip : 'Excluded / Offloaded';
      const titleTxt = meshLocked ? tip : tierTip;
      if (!prev) {
        const tag = document.createElement('span');
        tag.className = 'tag lock';
        tag.title = titleTxt;
        tag.innerHTML = `${ic('lock')}<span>${esc(labelTxt)}</span>`;
        a.appendChild(tag);
      } else {
        prev.title = titleTxt;
        prev.innerHTML = `${ic('lock')}<span>${esc(labelTxt)}</span>`;
      }
    } else if (prev) {
      prev.remove();
    }
  });
}

function applyRedact(on) {
  document.documentElement.classList.toggle('redact-on', Boolean(on));
  try { localStorage.setItem('oh-redact', on ? '1' : '0'); } catch {}
  document.querySelectorAll('.js-redact-btn').forEach((b) => {
    b.title = on ? 'Show sensitive IPs/MACs' : 'Hide sensitive IPs/MACs (screenshot privacy)';
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
    b.classList.toggle('is-on', Boolean(on));
  });
}

try { if (localStorage.getItem('oh-redact') === '1') document.documentElement.classList.add('redact-on'); } catch {}

function applyTheme(next) {
  theme = next === 'dark' ? 'dark' : 'light';
  document.documentElement.dataset.theme = theme === 'dark' ? 'dark' : '';
  if (theme !== 'dark') document.documentElement.removeAttribute('data-theme');
  try { localStorage.setItem('jio-theme', theme); } catch {}
  document.querySelectorAll('.js-theme-btn').forEach((b) => {
    b.innerHTML = ic(theme === 'dark' ? 'sun' : 'moon');
    b.title = theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme';
  });
}

function runCleanups() {
  routeToken++;
  for (const fn of cleanups) { try { fn(); } catch {} }
  cleanups = [];
}

function groupForRoute(id) {
  const norm = NAV_ALIASES[id] || id;
  for (const g of GROUPS) {
    if (g.items.some((x) => x[0] === norm)) return g.id;
  }
  return 'general';
}

function renderLogin(errMsg = '') {
  runCleanups();
  userName = null;
  document.body.dataset.view = 'login';
  root().innerHTML = `
    <div class="auth">
      <button type="button" class="tbtn auth-theme js-theme-btn" aria-label="Toggle theme">${ic(theme === 'dark' ? 'sun' : 'moon')}</button>
      <div class="auth-hero">
        <div class="auth-hero-glow" aria-hidden="true"><i></i><i></i><i></i></div>
        <div class="auth-hero-body">
          <div class="auth-brand">
            <img class="auth-logo jio-logo-light" src="./assets/openhome-light-mode.png?v=2" alt="OpenHome OS — Consumer Router UI for OpenWrt">
            <img class="auth-logo jio-logo-dark" src="./assets/openhome-dark-mode.png?v=2" alt="OpenHome OS — Consumer Router UI for OpenWrt">
          </div>
          <h2>Experience smarter connectivity with complete control over your home network.</h2>
          <p class="lead">Everything runs on your router. Your data stays in your home.</p>
          <ul class="auth-points">
            <li>${ic('map')}<span>Live topology &amp; effortless Wi-Fi control</span></li>
            <li>${ic('shield')}<span>Self-healing firewall, DNS &amp; mesh roaming</span></li>
            <li>${ic('pulse')}<span>Pure local speed — runs directly on your router</span></li>
          </ul>
        </div>
      </div>
      <main class="auth-main">
        <form class="auth-card" id="login-form" method="post" action="./">
          <div class="auth-card-head">
            <span class="jio-card-emblem" aria-hidden="true">
              <svg viewBox="0 0 88 84" fill="none">
                <defs><linearGradient id="jhg" x1="14" y1="28" x2="74" y2="78" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#1fe6c5"/><stop offset="1" stop-color="#0b91eb"/></linearGradient></defs>
                <path d="M24 20C35 10 53 10 64 20" stroke="#18d8cb" stroke-width="4.5" stroke-linecap="round"/>
                <path d="M31 28C39 21 49 21 57 28" stroke="#12c2e9" stroke-width="4.5" stroke-linecap="round"/>
                <path d="M44 33L69 51C71 53 72 56 71 59L68 71C67 74 64 76 61 76L27 76C24 76 21 74 20 71L17 59C16 56 17 53 19 51Z" fill="url(#jhg)"/>
                <g fill="#fff"><circle cx="44" cy="58" r="2.8"/><circle cx="51" cy="54" r="2.8"/><circle cx="54" cy="61" r="2.8"/><circle cx="49" cy="67" r="2.8"/><circle cx="39" cy="67" r="2.8"/><circle cx="34" cy="61" r="2.8"/><circle cx="37" cy="54" r="2.8"/></g>
              </svg>
            </span>
            <h1>Sign In</h1>
            <p>Use your router admin credentials to continue.</p>
          </div>
          <div id="login-err" class="${errMsg ? 'login-err' : 'hide'}">${esc(errMsg)}</div>
          <label for="lu">Username</label>
          <div class="field">
            ${ic('users')}
            <input id="lu" name="username" type="text" value="root" autocomplete="username" autocapitalize="none" autocorrect="off" spellcheck="false" required>
          </div>
          <label for="lp">Password</label>
          <div class="field">
            ${ic('lock')}
            <input id="lp" name="password" type="password" placeholder="Enter password" autocomplete="current-password">
            <button type="button" class="field-btn" id="l-eye" tabindex="-1" aria-label="Show password">${ic('eye')}</button>
          </div>
          <button type="submit" class="btn auth-submit" id="l-sub">Sign In →</button>
          <div class="jio-help">
            <details>
              <summary><span>Need help?</span> <b>Learn more ›</b></summary>
              <div>Sign in with your router admin account (default: <code>root</code>). Leave the password empty if none is set, or open <a href="/luci/">LuCI (Safe Mode)</a>.</div>
            </details>
          </div>
        </form>
      </main>
    </div>`;

  root().querySelectorAll('.js-redact-btn').forEach((b) => { b.onclick = () => applyRedact(!document.documentElement.classList.contains('redact-on')); });
  applyRedact(document.documentElement.classList.contains('redact-on'));
  root().querySelectorAll('.js-theme-btn').forEach((b) => { b.onclick = () => applyTheme(theme === 'dark' ? 'light' : 'dark'); });
  const pw = root().querySelector('#lp');
  root().querySelector('#l-eye').onclick = () => { pw.type = pw.type === 'password' ? 'text' : 'password'; };
  root().querySelector('#login-form').onsubmit = async (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    const u = root().querySelector('#lu').value.trim() || 'root';
    const p = pw.value;
    const btn = root().querySelector('#l-sub');
    const err = root().querySelector('#login-err');
    btn.disabled = true;
    btn.textContent = 'Signing in…';
    err.className = 'hide';
    try {
      await login(u, p);
      if (window.PasswordCredential && navigator.credentials?.store) {
        try {
          await navigator.credentials.store(new window.PasswordCredential(form));
        } catch {}
      }
      userName = u;
      if (!location.hash) {
        try { history.pushState(null, '', `${location.pathname}#overview`); } catch {}
      }
      renderShell();
    } catch (ex) {
      btn.disabled = false;
      btn.textContent = 'Sign In →';
      err.className = 'login-err';
      err.textContent = ex?.code === 6 ? 'Incorrect username or password.' : `Sign in failed: ${ex?.message || ex}`;
    }
  };
  pw?.focus();
  // Trigger native browser/Google Password Manager saved-password popup on HTTPS origins.
  if (window.isSecureContext && navigator.credentials?.get && window.PasswordCredential) {
    navigator.credentials.get({ password: true, mediation: 'optional' }).then((cred) => {
      if (!cred || !cred.password || document.body.dataset.view !== 'login') return;
      const uEl = root().querySelector('#lu');
      const pEl = root().querySelector('#lp');
      if (uEl && cred.id) uEl.value = cred.id;
      if (pEl && !pEl.value) pEl.value = cred.password;
    }).catch(() => {});
  }
}

function closeCmd() {
  const host = document.getElementById('cmd');
  if (host) host.innerHTML = '';
  if (cmdEscListener) { document.removeEventListener('keydown', cmdEscListener); cmdEscListener = null; }
}

function openCmd() {
  const host = document.getElementById('cmd');
  if (!host) return;
  const allItems = [
    ...GROUPS.flatMap((g) => g.items.filter((it) => it[0]).map(([id, label, icon]) => ({ id, label, cat: g.label, icon, hash: `#${id}` }))),
    ...COMMAND_EXTRAS,
    { id: '_theme', label: `Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`, cat: 'Quick action', icon: theme === 'dark' ? 'sun' : 'moon', run: () => applyTheme(theme === 'dark' ? 'light' : 'dark') },
    { id: '_reboot', label: 'Reboot router', cat: 'Quick action', icon: 'power', run: () => confirmModal('Reboot router?', 'Restart the router now?', 'Reboot', true, () => ubusCall('system', 'reboot', {})) },
  ];
  let idx = 0;

  host.innerHTML = `<div class="overlay top" id="cmd-back" role="presentation">
    <div class="cmdbox" role="dialog" aria-modal="true" aria-label="Command palette">
      <div class="cmd-in">${ic('search')}<input id="cmd-q" placeholder="Jump to any page or quick action…" autocomplete="off"></div>
      <div class="cmd-results" id="cmd-res"></div>
      <div class="cmd-foot"><span><b>↑↓</b> Navigate</span><span><b>↵</b> Open</span><span><b>Esc</b> Close</span></div>
    </div>
  </div>`;

  const input = host.querySelector('#cmd-q');
  const resBox = host.querySelector('#cmd-res');

  const filtered = () => {
    const q = input.value.trim().toLowerCase();
    return q ? allItems.filter((x) => `${x.label} ${x.cat} ${x.id}`.toLowerCase().includes(q)) : allItems.slice(0, 14);
  };

  const launch = (item) => {
    closeCmd();
    if (item.run) item.run();
    else if (item.hash) location.hash = item.hash;
  };

  const drawResults = () => {
    const list = filtered();
    idx = Math.min(idx, Math.max(0, list.length - 1));
    resBox.innerHTML = list.length ? list.map((item, i) => {
      const locked = meshState.role === 'node' && NODE_LOCKED_ROUTES.has(item.id);
      return `
      <button type="button" class="cmd-item ${i === idx ? 'on' : ''}" data-ci="${i}">
        <span class="ci">${ic(locked ? 'lock' : item.icon)}</span>
        <span class="ct"><b>${esc(item.label)}</b></span>
        <span class="cat">${esc(locked ? `Managed by ${meshState.mainIp}` : item.cat)}</span>
      </button>`;
    }).join('') : `<div class="cmd-empty">No matching screens or actions.</div>`;
    resBox.querySelectorAll('[data-ci]').forEach((b) => {
      b.onclick = () => launch(list[Number(b.dataset.ci)]);
    });
  };

  input.oninput = () => { idx = 0; drawResults(); };
  input.onkeydown = (e) => {
    const list = filtered();
    if (e.key === 'ArrowDown' && list.length) { e.preventDefault(); idx = (idx + 1) % list.length; drawResults(); }
    else if (e.key === 'ArrowUp' && list.length) { e.preventDefault(); idx = (idx - 1 + list.length) % list.length; drawResults(); }
    else if (e.key === 'Enter' && list[idx]) { e.preventDefault(); launch(list[idx]); }
  };
  host.querySelector('#cmd-back').onclick = (e) => { if (e.target.id === 'cmd-back') closeCmd(); };
  cmdEscListener = (e) => { if (e.key === 'Escape') closeCmd(); };
  document.addEventListener('keydown', cmdEscListener);
  drawResults();
  input.focus();
}

function updateNavActive(id) {
  const norm = NAV_ALIASES[id] || id;
  openGroup = groupForRoute(norm);
  document.querySelectorAll('.nav-group').forEach((g) => {
    g.classList.toggle('is-open', g.dataset.gid === openGroup);
  });
  document.querySelectorAll('.nav-item').forEach((a) => {
    a.classList.toggle('active', a.dataset.route === norm);
  });
  document.querySelectorAll('.oh-bnav-it[data-bnav]').forEach((a) => {
    const on = a.dataset.bnav === norm;
    a.classList.toggle('active', on);
    if (on) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
}

async function navigate(rawId) {
  const raw = (rawId || 'overview').replace(/^#/, '').split('?')[0] || 'overview';
  // A registered page wins over an alias, so #usage / #devices / #parental open their own tab
  const id = pages[raw] ? raw : (NAV_ALIASES[raw] || raw);
  const target = pages[id] ? id : 'overview';
  currentRoute = target;
  updateNavActive(target);
  runCleanups();
  const token = routeToken;
  const ctx = {
    alive: () => token === routeToken && userName !== null,
    onCleanup: (fn) => cleanups.push(fn),
  };
  const pageEl = document.getElementById('page');
  const mainEl = document.querySelector('.main');
  if (mainEl) mainEl.scrollTop = 0;
  if (isRouteTierExcluded(target)) {
    pageEl.innerHTML = `
      <section class="panel mesh-lock-card">
        <div class="panel-h"><h2>${ic('chip')} Excluded / Offloaded on this hardware tier</h2>${bd(hwState.tier, 'warn')}</div>
        <div class="panel-b">
          <p class="lead">Excluded / Offloaded on this hardware tier (<code>${esc(hwState.tier)}</code>). This keeps memory and flash storage safe on lower-spec OpenWrt devices.</p>
          <div class="form-actions" style="justify-content:flex-start;flex-wrap:wrap">
            <a class="btn primary" href="#overview">${ic('grid')} Back to Overview</a>
          </div>
        </div>
      </section>`;
    return;
  }
  if (meshState.role === 'node' && NODE_LOCKED_ROUTES.has(target)) {
    const mainIp = meshState.mainIp || '192.168.1.1';
    pageEl.innerHTML = `
      <section class="panel mesh-lock-card">
        <div class="panel-h"><h2>${ic('lock')} Managed by Main Router (${esc(mainIp)})</h2>${bd('Mesh Node Mode', 'warn')}</div>
        <div class="panel-b">
          <p class="lead">This router is currently in <b>Mesh Node</b> mode. Network, Wi-Fi SSID/schedule, and security settings are managed by your Main Router (<code>${esc(mainIp)}</code>) to prevent DHCP conflicts and keep roaming unified.</p>
          <div class="form-actions" style="justify-content:flex-start;flex-wrap:wrap">
            <a class="btn primary" href="http://${esc(mainIp)}/" target="_blank" rel="noopener">${ic('globe')} Open Main Router UI</a>
            <a class="btn" href="#mesh">${ic('mesh')} Go to True Mesh &amp; Roaming</a>
          </div>
        </div>
      </section>`;
    return;
  }
  pageEl.innerHTML = `<div class="panel"><div class="empty">Loading…</div></div>`;
  try {
    await pages[target](pageEl, ctx);
  } catch (err) {
    if (ctx.alive()) {
      pageEl.innerHTML = `<div class="panel"><div class="panel-b"><div class="login-err">${esc(err?.message || String(err))}</div></div></div>`;
    }
  }
}

export async function renderShell() {
  document.body.dataset.view = 'app';
  const startId = location.hash.replace(/^#/, '') || 'overview';
  openGroup = groupForRoute(startId);

  root().innerHTML = `
    <div class="app">
      <div class="brandbar">
        <img class="brand-logo jio-logo-light" src="./assets/openhome-light-mode.png?v=2" alt="OpenHome OS — Consumer Router UI for OpenWrt">
        <img class="brand-logo jio-logo-dark" src="./assets/openhome-dark-mode.png?v=2" alt="OpenHome OS — Consumer Router UI for OpenWrt">
      </div>
      <header class="topbar">
        <button type="button" class="topsearch" id="open-cmd">${ic('search')}<span>Jump to screen or setting…</span><span class="kbd">Ctrl K</span></button>
        <div class="top-spacer"></div>
        <div class="pill" id="top-model"><span class="dot on"></span><span>Router</span></div>
        <button type="button" class="tbtn js-redact-btn" aria-label="Hide sensitive data" title="Hide sensitive IPs/MACs (screenshot privacy)">${ic('eye')}</button>
        <button type="button" class="tbtn js-theme-btn" aria-label="Toggle theme">${ic(theme === 'dark' ? 'sun' : 'moon')}</button>
        <button type="button" class="tbtn" id="top-reb" title="Reboot router">${ic('power')}</button>
        <button type="button" class="tbtn" id="top-out" title="Sign out">${ic('x')}</button>
      </header>
      <aside class="sidebar" id="sidebar">
        ${GROUPS.map((g) => `
          <div class="nav-group is-acc ${g.id === openGroup ? 'is-open' : ''}" data-gid="${g.id}">
            <button type="button" class="nav-label" data-gtog="${g.id}">${esc(g.label)}</button>
            <div class="nav-items">
              ${g.items.map(([id, label, icon, sub]) => (id
                ? `<a class="nav-item${sub ? ' sub' : ''}" href="#${id}" data-route="${id}">${ic(icon)}<span>${esc(label)}</span></a>`
                : `<div class="nav-sub">${esc(label)}</div>`)).join('')}
            </div>
          </div>`).join('')}
      </aside>
      <div class="scrim" id="scrim"></div>
      <main class="main"><div class="page" id="page"></div></main>
      <nav class="oh-bnav" aria-label="Quick navigation">
        <a class="oh-bnav-it" href="#overview" data-bnav="overview">${ic('grid')}<span>Overview</span></a>
        <a class="oh-bnav-it" href="#map" data-bnav="map">${ic('map')}<span>Map</span></a>
        <a class="oh-bnav-it" href="#client-monitor" data-bnav="client-monitor">${ic('users')}<span>Clients</span></a>
        <a class="oh-bnav-it" href="#connections" data-bnav="connections">${ic('pulse')}<span>Live</span></a>
        <button type="button" class="oh-bnav-it" id="bnav-menu" aria-label="Open full menu" aria-controls="sidebar" aria-expanded="false">${ic('menu')}<span>Menu</span></button>
      </nav>
    </div>`;

  const sb = root().querySelector('#sidebar');
  const scrim = root().querySelector('#scrim');
  const bnavMenu = root().querySelector('#bnav-menu');
  const setDrawerAria = (open) => {
    const v = String(open);
    bnavMenu?.setAttribute('aria-expanded', v);
  };
  const closeDrawer = () => { sb.classList.remove('open'); scrim.classList.remove('on'); setDrawerAria(false); };
  const openDrawer = () => { sb.classList.add('open'); scrim.classList.add('on'); setDrawerAria(true); };
  bnavMenu?.addEventListener('click', () => (sb.classList.contains('open') ? closeDrawer() : openDrawer()));
  scrim.onclick = closeDrawer;
  // the drawer only exists on mobile: close it when leaving that viewport or pressing Escape
  const mq = window.matchMedia('(min-width:900px)');
  const onMq = () => { if (mq.matches) closeDrawer(); };
  mq.addEventListener ? mq.addEventListener('change', onMq) : mq.addListener(onMq);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && sb.classList.contains('open')) closeDrawer(); });
  root().querySelectorAll('.nav-item').forEach((a) => a.addEventListener('click', closeDrawer));

  root().querySelectorAll('[data-gtog]').forEach((b) => {
    b.onclick = () => {
      const grp = b.closest('.nav-group');
      grp.classList.toggle('is-open');
    };
  });

  root().querySelectorAll('.js-redact-btn').forEach((b) => { b.onclick = () => applyRedact(!document.documentElement.classList.contains('redact-on')); });
  applyRedact(document.documentElement.classList.contains('redact-on'));
  root().querySelectorAll('.js-theme-btn').forEach((b) => { b.onclick = () => applyTheme(theme === 'dark' ? 'light' : 'dark'); });
  root().querySelector('#open-cmd').onclick = openCmd;
  root().querySelector('#top-reb').onclick = () => confirmModal('Reboot router?', 'Internet and Wi-Fi will pause for ~60 seconds.', 'Reboot now', true, async () => {
    await ubusCall('system', 'reboot', {});
    toast('Router rebooting…');
  });
  root().querySelector('#top-out').onclick = async () => {
    await logout();
    renderLogin('');
  };

  // Router model comes from the live system (system.board -> /tmp/sysinfo/model -> board_name)
  ubusCall('system', 'board', {}).catch(() => null).then((b) => detectModel(b)).then((m) => {
    const p = document.getElementById('top-model');
    if (p) p.innerHTML = `<span class="dot on"></span><span>${esc(sanitizeName(m))}</span>`;
  }).catch(() => null);

  // Fetch mesh_status & hw_status on boot so Mesh Node lockdown and tier gating apply immediately
  await Promise.all([
    ubusCall('openwrt.services', 'mesh_status', {}).then((ms) => updateMeshStateFromStatus(ms)).catch(() => null),
    ubusCall('openhome', 'hw_status', {}).then((hs) => updateHwState(hs)).catch(() => null),
  ]);
  applyMeshLockdown();

  navigate(startId);
}

// Global boot + hashchange + Ctrl+K
export async function boot() {
  applyTheme(theme);
  setAuthExpiredHandler(() => {
    if (userName !== null) renderLogin('Your router session expired. Please sign in again.');
  });
  window.addEventListener('hashchange', () => {
    if (userName !== null) navigate(location.hash);
  });
  window.addEventListener('openhome-mesh-role', (e) => {
    const d = e?.detail || {};
    meshState.role = d.role === 'node' ? 'node' : 'main';
    if (d.mainIp) meshState.mainIp = d.mainIp;
    if ('wanAsLan' in d) meshState.wanAsLan = Boolean(d.wanAsLan);
    if ('wan_as_lan' in d) meshState.wanAsLan = Boolean(d.wan_as_lan);
    if ('wirelessMesh' in d) meshState.wirelessMesh = Boolean(d.wirelessMesh);
    if (d.wireless_mesh && typeof d.wireless_mesh === 'object') meshState.wirelessMesh = Boolean(d.wireless_mesh.enabled);
    if ('sync' in d) meshState.sync = d.sync || null;
    if (d.lanIp) meshState.lanIp = d.lanIp;
    if (d.lanProto) meshState.lanProto = d.lanProto;
    if (typeof window !== 'undefined') window.__openhomeMeshState = meshState;
    applyMeshLockdown();
    if (userName !== null && currentRoute !== 'mesh' && meshState.role === 'node' && NODE_LOCKED_ROUTES.has(currentRoute)) {
      navigate(currentRoute);
    }
  });
  window.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && userName !== null) {
      e.preventDefault();
      openCmd();
    }
  });

  const existing = await restoreSession();
  if (existing) {
    userName = existing;
    renderShell();
  } else {
    renderLogin('');
  }
}

if (typeof window !== 'undefined' && document?.getElementById('root')) {
  boot();
}
