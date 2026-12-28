// Network pages: wan, dualwan, lan, ipv6, ddns, qos
// v14 — every page is wrapped in .nw (vertical rhythm 18px desktop / 14px mobile, see styles.css v36),
//        DDNS Sync/Delete with feedback, QoS icon remove + custom priority select, offload warnings.
import { ubusCall, uciGet, uciSet, uciAdd, uciDelete, uciCommit, uciApply, uciConfirm, uciRevert, fileExec, fileRead } from '../ubus.js?v=11';
import { esc, ic, head, panel, row, inp, sel, tg, acts, tiles, kv, adv, seg, tbl, btn, bd, fmtBytes, fmtDur, fmtSpeed, toast, openModal, openKeep } from '../ui.js?v=9';
import { safeCall, safeUci, findWanInterface, confirmModal } from './shared.js?v=19';
import {
  speedtestStart, speedtestStatus, speedtestCancel, speedtestHistory, speedtestClearHistory,
  pollSpeedtestJob, safeRecommendedMbps, renderInlineSpeedBox, finitePos, fmtMbps, fmtMs, fmtAt,
} from './speedtest-client.js?v=1';

const TRASH = '<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6h18M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2m2 0-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6m5 5v6m4-6v6"/></svg>';
const WARN = '<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0zM12 9v4m0 4h.01"/></svg>';
const INFO = '<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4m0-4h.01"/></svg>';

const asArr = (v) => (Array.isArray(v) ? v : v == null || v === '' ? [] : [v]);
const splitList = (s) => String(s || '').split(/[,\s]+/).map((x) => x.trim()).filter(Boolean);
const note = (kind, html) => `<div class="nw-note ${kind}" role="${kind === 'crit' || kind === 'warn' ? 'alert' : 'note'}">${kind === 'info' ? INFO : WARN}<div>${html}</div></div>`;
const maskToPrefix = (m) => { const p = String(m || '').split('.').map(Number); if (p.length !== 4 || p.some((n) => !(n >= 0 && n <= 255))) return null; const b = p.map((n) => n.toString(2).padStart(8, '0')).join(''); return /^1*0*$/.test(b) ? b.indexOf('0') < 0 ? 32 : b.indexOf('0') : null; };
const prefixToMask = (n) => { n = Number(n); if (!(n >= 0 && n <= 32)) return null; const b = '1'.repeat(n).padEnd(32, '0'); return [0, 8, 16, 24].map((i) => parseInt(b.slice(i, i + 8), 2)).join('.'); };
const isIPv4 = (s) => /^(25[0-5]|2[0-4]\d|1?\d?\d)(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}$/.test(s);
const normalizeMac = (s) => {
  const hex = String(s || '').trim().toLowerCase().replace(/[^0-9a-f]/g, '');
  return hex.length === 12 ? hex.match(/.{2}/g).join(':') : '';
};
const isValidUnicastMac = (s) => {
  const m = /^([0-9a-f]{2}):([0-9a-f]{2}):([0-9a-f]{2}):([0-9a-f]{2}):([0-9a-f]{2}):([0-9a-f]{2})$/i.exec(String(s || '').trim());
  if (!m) return false;
  const norm = m[0].toLowerCase();
  if (norm === '00:00:00:00:00:00' || norm === 'ff:ff:ff:ff:ff:ff') return false;
  return (parseInt(m[1], 16) & 1) === 0;
};
const randomLocalMac = () => {
  const b = new Uint8Array(6);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) crypto.getRandomValues(b);
  else for (let i = 0; i < 6; i++) b[i] = Math.floor(Math.random() * 256);
  b[0] = (b[0] & 0xfe) | 0x02;
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join(':');
};
const getCloneCandidates = async (wanDevName) => {
  const [leases, arpRaw] = await Promise.all([
    getLeases().catch(() => []),
    fileRead('/proc/net/arp').then((r) => String(r?.data || '')).catch(() => ''),
  ]);
  const byMac = new Map();
  for (const l of leases) {
    const m = normalizeMac(l.mac);
    if (m && isValidUnicastMac(m)) byMac.set(m, { mac: m, ip: l.ip || '', host: l.host || '' });
  }
  for (const ln of arpRaw.split('\n').slice(1)) {
    const cols = ln.trim().split(/\s+/);
    if (cols.length < 6 || cols[2] === '0x0' || (wanDevName && cols[5] === wanDevName)) continue;
    const m = normalizeMac(cols[3]);
    if (!m || !isValidUnicastMac(m)) continue;
    const prev = byMac.get(m);
    if (prev) { if (!prev.ip && cols[0]) prev.ip = cols[0]; }
    else byMac.set(m, { mac: m, ip: cols[0] || '', host: '' });
  }
  return Array.from(byMac.values()).sort((a, b) => (b.host ? 1 : 0) - (a.host ? 1 : 0) || a.ip.localeCompare(b.ip));
};
const fmtLeft = (sec) => { sec = Number(sec); if (!Number.isFinite(sec)) return '—'; if (sec <= 0) return 'expired'; const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60); return h ? `${h}h ${m}m` : `${m}m`; };
const getLeases = async () => {
  const r = await safeCall('luci-rpc', 'getDHCPLeases');
  const l = r?.dhcp_leases;
  if (Array.isArray(l)) return l.map((x) => ({ host: x.hostname || '', ip: x.ipaddr || '', mac: x.macaddr || '', left: x.expires }));
  try { // fallback: dnsmasq lease file (volatile in /tmp)
    const raw = String((await fileRead('/tmp/dhcp.leases'))?.data || '');
    const now = Math.floor(Date.now() / 1000);
    return raw.split('\n').map((ln) => ln.trim().split(/\s+/)).filter((a) => a.length >= 4)
      .map((a) => ({ host: a[3] === '*' ? '' : a[3], ip: a[2], mac: a[1], left: Number(a[0]) === 0 ? null : Number(a[0]) - now }));
  } catch { return []; }
};
const wrap = (inner) => `<div class="ntw">${inner}</div>`;
const run = async (b, label, fn) => { // disable a button while an async action runs
  const old = b.innerHTML; b.disabled = true; if (label) b.textContent = label;
  try { return await fn(); } finally { b.disabled = false; b.innerHTML = old; }
};

export function registerNetworkPages(register) {
  // 1. INTERNET (WAN)
  register('wan', async (el, ctx) => {
    const load = async () => {
      const [netCfg, dump, devSt] = await Promise.all([
        safeUci('network'),
        safeCall('network.interface', 'dump'),
        safeCall('network.device', 'status'),
      ]);
      if (!ctx.alive()) return;
      const w = netCfg.wan || {};
      const live = findWanInterface(dump);
      const wanDevName = w.device || (live?.device && !String(live.device).startsWith('pppoe-') ? live.device : '') || w.ifname || '';
      const wanDevEntry = wanDevName ? Object.entries(netCfg).find(([, v]) => v?.['.type'] === 'device' && v.name === wanDevName) : null;
      const wanDevSecId = wanDevEntry?.[0] || null;
      const savedMac = normalizeMac(wanDevEntry?.[1]?.macaddr || w.macaddr || '');
      const liveMac = normalizeMac(devSt?.[wanDevName]?.macaddr || devSt?.[live?.device]?.macaddr || '');
      const cloneDevices = await getCloneCandidates(wanDevName);
      if (!ctx.alive()) return;

      let proto = w.proto || 'dhcp';
      let macMode = savedMac ? (cloneDevices.some((d) => d.mac === savedMac) ? 'clone' : 'custom') : 'default';
      let customMacVal = savedMac;
      let cloneMacVal = cloneDevices.some((d) => d.mac === savedMac) ? savedMac : (cloneDevices[0]?.mac || '');
      const customDns = String(w.peerdns ?? '1') === '0';
      const dnsVal = asArr(w.dns).join(', ') || '1.1.1.1, 8.8.8.8';
      const liveDns = (live?.['dns-server'] || []).join(', ');
      const privWan = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/.test(live?.['ipv4-address']?.[0]?.address || '');

      const paintMacBody = () => {
        if (macMode === 'clone') {
          if (!cloneDevices.length) return `<div class="hint nw-pad">No LAN devices found in DHCP leases or ARP table yet. Switch to <b>Custom MAC</b> to enter one manually.</div>`;
          const opts = cloneDevices.map((d) => [d.mac, `${d.host || d.ip || 'Device'} — ${d.mac.toUpperCase()}${d.host && d.ip ? ` (${d.ip})` : ''}`]);
          return `${row('Clone from device', `<div class="pwrow">${sel(opts, cloneMacVal, 'id="w-mac-clone"')}<button type="button" class="btn sm" id="w-mac-refresh" title="Refresh device list">${ic('refresh')}</button></div>`, 'Copies the selected LAN device\'s MAC onto your WAN port')}
            ${row('MAC to apply', inp(cloneMacVal ? cloneMacVal.toUpperCase() : '', '00:11:22:33:44:55', 'text', 'id="w-mac-preview" style="font-family:var(--font-mono)" readonly'))}`;
        }
        if (macMode === 'custom') {
          return `${row('Custom MAC address', `<div class="pwrow">${inp(customMacVal ? customMacVal.toUpperCase() : '', '02:11:22:33:44:55', 'text', 'id="w-mac" autocapitalize="off" autocomplete="off" spellcheck="false"')}<button type="button" class="btn sm" id="w-mac-rand">Random</button><button type="button" class="btn sm" id="w-mac-clear">Clear</button></div>`, 'Unicast MAC (12 hex digits). Accepts colons, hyphens, or raw hex.')}`;
        }
        return `<div class="hint nw-pad">Using the router\'s built-in factory hardware MAC address${liveMac ? ` (<span class="mono">${esc(liveMac.toUpperCase())}</span>)` : ''}. No override is saved.</div>`;
      };

      const bindMacInputs = () => {
        const cloneSel = el.querySelector('#w-mac-clone');
        if (cloneSel) cloneSel.onchange = () => { cloneMacVal = cloneSel.value; const p = el.querySelector('#w-mac-preview'); if (p) p.value = cloneMacVal.toUpperCase(); };
        el.querySelector('#w-mac-refresh')?.addEventListener('click', async (ev) => {
          await run(ev.currentTarget, '…', async () => {
            const fresh = await getCloneCandidates(wanDevName);
            cloneDevices.length = 0; cloneDevices.push(...fresh);
            if (cloneDevices.length && !cloneDevices.some((d) => d.mac === cloneMacVal)) cloneMacVal = cloneDevices[0].mac;
            const body = el.querySelector('#w-mac-body');
            if (body) { body.innerHTML = paintMacBody(); bindMacInputs(); }
            toast(`Found ${cloneDevices.length} LAN device${cloneDevices.length === 1 ? '' : 's'}`);
          });
        });
        el.querySelector('#w-mac')?.addEventListener('input', (ev) => { customMacVal = ev.currentTarget.value.trim(); });
        el.querySelector('#w-mac-rand')?.addEventListener('click', () => { customMacVal = randomLocalMac(); const i = el.querySelector('#w-mac'); if (i) i.value = customMacVal.toUpperCase(); toast('Generated random locally-administered MAC'); });
        el.querySelector('#w-mac-clear')?.addEventListener('click', () => { customMacVal = ''; const i = el.querySelector('#w-mac'); if (i) { i.value = ''; i.focus(); } });
      };

      const paintForm = () => {
        const dyn = proto === 'pppoe'
          ? `${row('PPPoE username', inp(w.username || '', 'user@isp', 'text', 'id="w-user" autocomplete="off" autocapitalize="off"'))}
             ${row('PPPoE password', `<div class="pwrow">${inp(w.password || '', 'Password', 'password', 'id="w-pass" autocomplete="new-password"')}<button type="button" class="btn sm js-eye" aria-label="Show or hide password">${ic('eye')}<span>Show</span></button></div>`)}`
          : proto === 'static'
            ? `${row('Static IPv4', inp(w.ipaddr || '', '203.0.113.10', 'text', 'id="w-ip" inputmode="decimal"'))}
               ${row('Netmask', inp(w.netmask || '255.255.255.0', '255.255.255.0', 'text', 'id="w-mask" inputmode="decimal"'))}
               ${row('Gateway', inp(w.gateway || '', '203.0.113.1', 'text', 'id="w-gw" inputmode="decimal"'))}`
            : `<div class="hint nw-pad">IP address, gateway and routes are acquired automatically from your ISP via DHCP.</div>`;

        el.innerHTML = wrap(`${head('Internet (WAN)', 'Configure your upstream fiber/cable connection, custom DNS, and WAN MAC address.', 'Network',
          `<button type="button" class="btn sm" id="w-renew">${ic('refresh')} Reconnect WAN</button>`)}
          ${tiles([
            ['WAN status', live?.up ? 'Connected' : 'Disconnected', esc(live?.l3_device || live?.device || 'wan')],
            ['IPv4 address', esc(live?.['ipv4-address']?.[0]?.address || '—'), `Protocol: ${esc(proto.toUpperCase())}`],
            ['Default gateway', esc(live?.route?.[0]?.nexthop || '—'), 'Next hop'],
            ['Connection uptime', fmtDur(live?.uptime), esc(liveDns || 'Auto DNS')],
          ])}
          ${privWan ? note('info', '<b>Private WAN address.</b> This router is behind another router or ONT (double NAT). Port forwarding and Dynamic DNS will not be reachable from the internet until the upstream device forwards traffic or runs in bridge mode.') : ''}
          ${panel('Connection Settings', `
            ${row('Connection type', sel([['dhcp', 'DHCP (Automatic)'], ['pppoe', 'PPPoE (Fiber / DSL Login)'], ['static', 'Static IPv4']], proto, 'id="w-proto"'))}
            <div id="w-dyn">${dyn}</div>
            ${row('Use custom DNS servers', tg(customDns, customDns ? 'Override ISP DNS' : 'Use ISP DNS', 'Custom DNS', 'id="w-cdns"'))}
            ${row('DNS servers', inp(dnsVal, '1.1.1.1, 8.8.8.8', 'text', `id="w-dns" ${customDns ? '' : 'disabled'}`), 'Comma or space separated IPs')}
            ${adv('Advanced WAN options', `${row('MTU', inp(w.mtu || '', '1500 (1492 for PPPoE)', 'number', 'id="w-mtu" min="576" max="9000" inputmode="numeric"'))}`)}
          `)}
          ${panel('WAN MAC Address (Clone / Custom)', `
            ${row('Current active MAC', `<span class="mono">${esc(liveMac ? liveMac.toUpperCase() : '—')}</span> ${savedMac ? bd('Custom override', 'acc') : bd('Factory default')}`, wanDevName ? `Interface device: ${esc(wanDevName)}${wanDevSecId ? ' (DSA device)' : ''}` : 'Auto-detected on apply')}
            ${row('MAC mode', seg('data-wmac', [['default', 'Default'], ['clone', 'Clone MAC'], ['custom', 'Custom MAC']], macMode), 'Some ISPs bind DHCP leases to a specific router or PC MAC')}
            <div id="w-mac-body">${paintMacBody()}</div>
          `, savedMac ? bd(savedMac.toUpperCase(), 'acc') : bd('Default'))}
          ${acts('js-save', 'Save & Apply WAN')}`);

        el.querySelector('#w-proto').onchange = (e) => { proto = e.target.value; paintForm(); };
        el.querySelector('#w-cdns').onchange = (e) => { el.querySelector('#w-dns').disabled = !e.target.checked; };
        el.querySelector('.js-eye')?.addEventListener('click', (e) => {
          const b = e.currentTarget, i = b.previousElementSibling;
          i.type = i.type === 'password' ? 'text' : 'password';
          b.querySelector('span').textContent = i.type === 'text' ? 'Hide' : 'Show';
        });
        el.querySelectorAll('[data-wmac]').forEach((b) => {
          b.onclick = () => {
            if (macMode === 'custom') { const v = el.querySelector('#w-mac')?.value; if (v != null) customMacVal = v.trim(); }
            else if (macMode === 'clone') { const v = el.querySelector('#w-mac-clone')?.value; if (v != null) cloneMacVal = v; }
            macMode = b.dataset.wmac;
            el.querySelectorAll('[data-wmac]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
            const body = el.querySelector('#w-mac-body');
            if (body) { body.innerHTML = paintMacBody(); bindMacInputs(); }
          };
        });
        bindMacInputs();
        el.querySelector('#w-renew').onclick = () => confirmModal('Reconnect WAN?', 'The internet connection drops for a few seconds while the WAN interface restarts.', 'Reconnect', false, async () => {
          await ubusCall('network.interface.wan', 'down').catch(() => null);
          await ubusCall('network.interface.wan', 'up');
          toast('WAN interface restarted');
          setTimeout(load, 2500);
        });
        el.querySelector('.js-discard').onclick = load;
        el.querySelector('.js-save').onclick = async (e) => {
          const vals = { proto };
          const del = [];
          if (proto === 'pppoe') {
            vals.username = el.querySelector('#w-user').value.trim();
            vals.password = el.querySelector('#w-pass').value;
            if (!vals.username) { toast('PPPoE username is required'); return; }
            del.push('ipaddr', 'netmask', 'gateway');
          } else if (proto === 'static') {
            vals.ipaddr = el.querySelector('#w-ip').value.trim();
            vals.netmask = el.querySelector('#w-mask').value.trim() || '255.255.255.0';
            vals.gateway = el.querySelector('#w-gw').value.trim();
            if (!isIPv4(vals.ipaddr) || !isIPv4(vals.netmask) || (vals.gateway && !isIPv4(vals.gateway))) { toast('Enter a valid IPv4 address, netmask and gateway'); return; }
            del.push('username', 'password');
          } else del.push('username', 'password', 'ipaddr', 'netmask', 'gateway');
          const cdns = el.querySelector('#w-cdns').checked;
          vals.peerdns = cdns ? '0' : '1';
          if (cdns) {
            vals.dns = splitList(el.querySelector('#w-dns').value);
            if (!vals.dns.length) { toast('Enter at least one DNS server or turn custom DNS off'); return; }
          } else del.push('dns');
          const mtu = el.querySelector('#w-mtu').value.trim();
          if (mtu) vals.mtu = mtu; else del.push('mtu');

          let mac = '';
          if (macMode === 'clone') {
            mac = normalizeMac(el.querySelector('#w-mac-clone')?.value || cloneMacVal);
            if (!mac) { toast('Select a device to clone its MAC, or switch to Default / Custom MAC'); return; }
          } else if (macMode === 'custom') {
            const rawMac = (el.querySelector('#w-mac')?.value ?? customMacVal).trim();
            mac = normalizeMac(rawMac);
            if (!rawMac || !mac) { toast('Custom MAC must contain 12 hex digits (e.g. 02:11:22:33:44:55)'); return; }
          }
          if (mac && !isValidUnicastMac(mac)) { toast('Enter a valid unicast MAC address (first byte must be even, not 00:… or ff:…)'); return; }

          await run(e.currentTarget, 'Applying…', async () => {
            try {
              for (const o of del) if (w[o] !== undefined) await uciDelete('network', 'wan', o).catch(() => null);
              const useDsaDevice = Boolean(wanDevName && (wanDevSecId || w.device));
              if (useDsaDevice) {
                if (w.macaddr !== undefined) await uciDelete('network', 'wan', 'macaddr').catch(() => null);
                if (mac) {
                  if (wanDevSecId) await uciSet('network', wanDevSecId, { macaddr: mac });
                  else await uciAdd('network', 'device', undefined, { name: wanDevName, macaddr: mac });
                } else if (wanDevSecId && wanDevEntry?.[1]?.macaddr !== undefined) {
                  await uciDelete('network', wanDevSecId, 'macaddr').catch(() => null);
                }
              } else {
                if (mac) vals.macaddr = mac;
                else if (w.macaddr !== undefined) await uciDelete('network', 'wan', 'macaddr').catch(() => null);
              }
              await uciSet('network', 'wan', vals);
              await uciApply(true, 90);
            } catch (err) { toast(`Could not apply WAN: ${err.message}`); return; }
            openKeep({
              seconds: 90,
              onKeep: async () => { await uciConfirm(); toast(mac ? `WAN saved (MAC ${mac.toUpperCase()})` : 'WAN settings saved'); load(); },
              onRevert: async () => { await uciRevert().catch(() => null); toast('Reverted WAN settings'); load(); },
            });
          });
        };
      };
      paintForm();
    };
    await load();
  });

  // 2. DUAL WAN — mwan3 is not installed on this build; only enable controls when it exists.
  register('dualwan', async (el, ctx) => {
    const load = async () => {
      const [netCfg, dump, mwanRes, extraRes] = await Promise.all([
        safeUci('network'),
        safeCall('network.interface', 'dump'),
        uciGet('mwan3').then((r) => r?.values ?? r ?? {}).catch(() => null),
        safeCall('openhome', 'extra_pkgs_status'),
      ]);
      if (!ctx.alive()) return;
      const live = Object.fromEntries((dump?.interface || []).map((i) => [i.interface, i]));
      const candidates = Object.entries(netCfg)
        .filter(([id, v]) => v?.['.type'] === 'interface' && !['loopback', 'lan', 'guest'].includes(id) && !id.endsWith('6') && v.proto !== 'wireguard')
        .map(([id]) => id);

      const ifRows = candidates.map((id) => {
        const v = netCfg[id] || {}; const l = live[id];
        return [`<b>${esc(id)}</b>`, esc(String(v.proto || '—').toUpperCase()), esc(v.device || l?.device || '—'),
          l?.up ? bd('Up', 'good') : bd(l ? 'Down' : 'Not active', 'warn'), esc(v.metric || '—')];
      });
      const ifTable = tbl([['Interface', '1fr'], ['Protocol', '110px'], ['Device', '1fr'], ['State', '120px'], ['Metric', '90px']], ifRows, 'No extra WAN-capable interfaces found.');

      const mwanPkg = (extraRes?.packages || []).find((p) => p.id === 'mwan3');
      const mwanCfg = mwanRes || {};
      const mwanInstalled = Boolean(mwanPkg?.installed || Object.keys(mwanCfg).length);
      if (!mwanInstalled) {
        el.innerHTML = wrap(`${head('Dual WAN (Failover & Load Balance)', 'Combine a primary uplink with a backup uplink.', 'Network')}
          ${note('warn', '<b>mwan3 is not installed on this router.</b> Failover and load balancing are unavailable until the package is added. Nothing here changes your current single-WAN setup.')}
          ${panel('Install mwan3 (manual)', `
            <p class="nw-p">This firmware uses <code>apk</code>, not <code>opkg</code>. Connect over SSH and run:</p>
            <div class="codeblock"><pre>apk update
apk search mwan3
apk add mwan3</pre></div>
            <p class="hint">If <code>apk search</code> finds nothing, the package feed for your release does not carry mwan3. After installing, reload this page and the policy controls appear here.</p>`)}
          <p class="hint">Detected uplinks: interfaces that could act as a primary or backup. A second uplink only needs its own interface (for example a USB modem or a second WAN port).</p>
          ${ifTable}
          ${panel('Basic failover without mwan3', `<p class="nw-p">For a simple backup link you can give the preferred uplink a lower route <b>metric</b> than the backup one (Network → Interfaces → Advanced). Traffic uses the lowest metric while it is up. This does <b>not</b> probe the internet, so it will not detect an upstream outage behind a link that is still up.</p>`)}`);
        return;
      }

      const ifaces = Object.entries(mwanCfg).filter(([, v]) => v?.['.type'] === 'interface').map(([id, v]) => ({ id, ...v }));
      const activeIfs = ifaces.filter((i) => String(i.enabled || '0') === '1');
      const pol = Object.values(mwanCfg).find((v) => v?.['.type'] === 'policy');
      const mode = !activeIfs.length ? 'off' : asArr(pol?.use_member).length >= 2 && String(pol?.last_resort || '') !== 'unreachable' && (Object.values(mwanCfg).filter((v) => v?.['.type'] === 'member').every((m) => String(m.metric) === '1')) ? 'balance' : 'failover';
      const primary = activeIfs[0]?.id || candidates[0] || 'wan';
      const backup = activeIfs[1]?.id || candidates.find((c) => c !== primary) || '';
      const pingNow = asArr(activeIfs[0]?.track_ip)[0] || '1.1.1.1';

      el.innerHTML = wrap(`${head('Dual WAN (Failover & Load Balance)', 'Combine primary fiber with a secondary backup uplink using mwan3.', 'Network')}
        ${candidates.length < 2 ? note('warn', 'Only one WAN-capable interface exists. Add a second uplink interface before enabling Dual WAN.') : ''}
        ${panel('Multi-WAN Policy', `
          ${row('Mode', seg('data-dw', [['off', 'Disabled'], ['failover', 'Failover'], ['balance', 'Load balance']], mode), 'Failover uses Backup only when Primary drops')}
          ${row('Primary interface', sel(candidates.map((c) => [c, c]), primary, 'id="dw-p"'))}
          ${row('Backup interface', sel(candidates.map((c) => [c, c]), backup || candidates[1] || primary, 'id="dw-b"'))}
          ${row('Ping probe target', inp(pingNow, '1.1.1.1', 'text', 'id="dw-ping"'), 'A reachable public IP used to decide whether an uplink is alive')}
        `)}
        ${ifTable}
        ${acts('js-save', 'Apply Dual WAN')}`);

      let nextMode = mode;
      el.querySelectorAll('[data-dw]').forEach((b) => {
        b.onclick = () => {
          nextMode = b.dataset.dw;
          el.querySelectorAll('[data-dw]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
        };
      });
      el.querySelector('.js-discard').onclick = load;
      el.querySelector('.js-save').onclick = async (e) => {
        const p = el.querySelector('#dw-p').value;
        const b = el.querySelector('#dw-b').value;
        const pingIp = el.querySelector('#dw-ping').value.trim() || '1.1.1.1';
        if (nextMode !== 'off' && (!p || !b || p === b)) { toast('Choose two different interfaces'); return; }
        await run(e.currentTarget, 'Applying…', async () => {
          try {
            for (const [id, v] of Object.entries(mwanCfg)) {
              if (['member', 'policy', 'rule'].includes(v?.['.type'])) await uciDelete('mwan3', id).catch(() => null);
              if (v?.['.type'] === 'interface') await uciSet('mwan3', id, { enabled: '0' }).catch(() => null);
            }
            if (nextMode !== 'off') {
              for (const ifn of [p, b]) {
                await uciDelete('mwan3', ifn).catch(() => null);
                await uciAdd('mwan3', 'interface', ifn, { enabled: '1', family: 'ipv4', track_ip: [pingIp], count: '1', timeout: '2', interval: '5', down: '3', up: '3' });
              }
              await uciAdd('mwan3', 'member', `${p}_m`, { interface: p, metric: '1', weight: '1' });
              await uciAdd('mwan3', 'member', `${b}_m`, { interface: b, metric: nextMode === 'failover' ? '2' : '1', weight: '1' });
              await uciAdd('mwan3', 'policy', 'balanced', { use_member: [`${p}_m`, `${b}_m`], last_resort: 'default' });
              await uciAdd('mwan3', 'rule', 'default_rule', { dest_ip: '0.0.0.0/0', proto: 'all', use_policy: 'balanced' });
            }
            await uciCommit('mwan3');
            await fileExec('/etc/init.d/mwan3', [nextMode === 'off' ? 'stop' : 'restart']);
            toast(`Dual WAN ${nextMode === 'off' ? 'disabled' : 'applied'}`);
            load();
          } catch (err) { toast(`Dual WAN failed: ${err.message}`); }
        });
      };
    };
    await load();
  });

  // 3. LAN & DHCP
  register('lan', async (el, ctx) => {
    const load = async () => {
      const [netCfg, dhcpCfg, dump, leases] = await Promise.all([safeUci('network'), safeUci('dhcp'), safeCall('network.interface', 'dump'), getLeases()]);
      if (!ctx.alive()) return;
      const lan = netCfg.lan || {};
      const dl = dhcpCfg.lan || {};
      const dhcpOn = String(dl.ignore || '0') !== '1';
      // OpenWrt 23+/apk builds store the LAN address as a CIDR list entry ("192.168.1.1/24").
      const rawIp = String(asArr(lan.ipaddr)[0] || '192.168.1.1');
      let ip = rawIp.split('/')[0];
      let mask = lan.netmask || (rawIp.includes('/') ? prefixToMask(rawIp.split('/')[1]) : null) || '255.255.255.0';
      const opts = asArr(dl.dhcp_option);
      const opt6 = opts.find((x) => String(x).startsWith('6,'));
      const lanDns = opt6 ? String(opt6).slice(2) : '';

      const liveLan = (dump?.interface || []).find((i) => i.interface === 'lan');
      const liveIp = liveLan?.['ipv4-address']?.[0];
      const pStart = Number(dl.start || 100), pLim = Number(dl.limit || 150);
      const base = ip.split('.').slice(0, 3).join('.');
      const poolTxt = dhcpOn && maskToPrefix(mask) >= 24 ? `${base}.${pStart} – ${base}.${Math.min(254, pStart + pLim - 1)}` : (dhcpOn ? `offset ${pStart}, ${pLim} leases` : 'DHCP off');
      const leaseRows = leases.map((x) => [`<b>${esc(x.host || '—')}</b>`, `<span class="mono">${esc(x.ip)}</span>`, `<span class="mono">${esc(x.mac)}</span>`, esc(x.left == null ? 'static' : fmtLeft(x.left))]);

      el.innerHTML = wrap(`${head('LAN & DHCP Server', 'Configure router LAN IP subnet and local DHCP address pool.', 'Network')}
        ${tiles([
          ['LAN address', esc(liveIp ? `${liveIp.address}/${liveIp.mask}` : '—'), esc(liveLan?.l3_device || 'br-lan')],
          ['DHCP server', dhcpOn ? 'Running' : 'Disabled', esc(poolTxt)],
          ['Active leases', String(leases.length), `Lease time ${esc(dl.leasetime || '12h')}`],
          ['LAN uptime', fmtDur(liveLan?.uptime), liveLan?.up ? 'Interface up' : 'Interface down'],
        ])}
        ${panel('LAN Settings', `
          ${row('Router LAN IPv4', inp(ip, '192.168.1.1 or 192.168.1.1/24', 'text', 'id="l-ip" inputmode="decimal" autocapitalize="off"'), 'A /prefix here overrides the subnet mask. Changing it moves the admin page to the new address')}
          ${row('Subnet mask', inp(mask, '255.255.255.0', 'text', 'id="l-mask" inputmode="decimal"'))}
          ${row('DHCP server enabled', tg(dhcpOn, dhcpOn ? 'Assigning IPv4 addresses' : 'Disabled', 'Enable DHCP', 'id="l-dhcp"'))}
        `)}
        ${panel('DHCP Pool & DNS', `
          ${row('Start offset', inp(dl.start || '100', '100', 'number', 'id="l-st" min="2" max="250" inputmode="numeric"'))}
          ${row('Max leases', inp(dl.limit || '150', '150', 'number', 'id="l-lim" min="1" max="250" inputmode="numeric"'))}
          ${row('Lease time', inp(dl.leasetime || '12h', '12h', 'text', 'id="l-lt" autocapitalize="off"'), 'For example 30m, 12h or 2d')}
          ${row('DNS server', inp(lanDns, '192.168.1.1', 'text', 'id="l-dns"'), 'Comma separated. Leave empty to hand out the router itself')}
        `)}
        ${acts('js-save', 'Save & Apply LAN')}
        ${tbl([['Host', 'minmax(100px,1.2fr)'], ['IP address', '1fr'], ['MAC address', '1.2fr'], ['Time left', '110px']], leaseRows, 'No active DHCP leases.')}`);

      el.querySelector('#l-dhcp').onchange = (e) => {
        ['#l-st', '#l-lim', '#l-lt', '#l-dns'].forEach((s) => { el.querySelector(s).disabled = !e.target.checked; });
      };
      if (!dhcpOn) ['#l-st', '#l-lim', '#l-lt', '#l-dns'].forEach((s) => { el.querySelector(s).disabled = true; });
      el.querySelector('.js-discard').onclick = load;
      el.querySelector('.js-save').onclick = async (e) => {
        let ipaddr = el.querySelector('#l-ip').value.trim();
        let netmask = el.querySelector('#l-mask').value.trim() || '255.255.255.0';
        if (ipaddr.includes('/')) { const [a0, p0] = ipaddr.split('/'); const m0 = prefixToMask(p0); if (!m0 || !/^\d+$/.test(p0)) { toast('Invalid /prefix'); return; } ipaddr = a0; netmask = m0; }
        if (!isIPv4(ipaddr)) { toast('Enter a valid LAN IPv4 address'); return; }
        const prefix = maskToPrefix(netmask);
        if (prefix == null || prefix > 30) { toast('Enter a valid subnet mask (for example 255.255.255.0)'); return; }
        const dhcpVals = {};
        let dnsVal = [];
        const dhcpChecked = el.querySelector('#l-dhcp').checked;
        let stNum = 100, limNum = 150;
        if (dhcpChecked) {
          const st = Number(el.querySelector('#l-st').value) || 100;
          const lim = Number(el.querySelector('#l-lim').value) || 150;
          stNum = st; limNum = lim;
          if (st < 2 || lim < 1 || st + lim > 255 && prefix >= 24) { toast('DHCP pool does not fit inside the subnet'); return; }
          const lt = el.querySelector('#l-lt').value.trim() || '12h';
          if (!/^\d+[smhdw]?$|^infinite$/.test(lt)) { toast('Lease time must look like 30m, 12h or 2d'); return; }
          Object.assign(dhcpVals, { ignore: '0', start: String(st), limit: String(lim), leasetime: lt });
          dnsVal = splitList(el.querySelector('#l-dns').value);
          if (dnsVal.some((d) => !isIPv4(d))) { toast('DHCP DNS option needs IPv4 addresses'); return; }
        } else dhcpVals.ignore = '1';
        const other = opts.filter((x) => x && !String(x).startsWith('6,'));
        const nextOpts = dnsVal.length ? [...other, `6,${dnsVal.join(',')}`] : other;
        const changedIp = ipaddr !== ip;

        // Build plain-English safety warnings before committing an IP change.
        const warnings = [];
        if (changedIp) {
          const ipOct = ipaddr.split('.').map(Number);
          if (dhcpChecked && prefix >= 24 && ipOct[3] >= stNum && ipOct[3] < stNum + limNum) {
            warnings.push(`${ipaddr} is inside the DHCP pool (.${stNum}–.${Math.min(254, stNum + limNum - 1)}). Consider a static IP outside the pool (like .2–.99) or disable DHCP if this is a Mesh Node.`);
          }
          try {
            const dump = await safeCall('network.interface', 'dump');
            const wanIf = (dump?.interface || []).find((x) => x?.interface === 'wan');
            const wanIp = wanIf?.['ipv4-address']?.[0]?.address;
            const wanMask = Number(wanIf?.['ipv4-address']?.[0]?.mask);
            if (wanIp && isIPv4(wanIp) && Number.isFinite(wanMask)) {
              const toInt = (s) => s.split('.').reduce((acc, o) => ((acc << 8) | Number(o)) >>> 0, 0);
              const common = Math.min(prefix, wanMask);
              const bitmask = common === 0 ? 0 : (0xffffffff << (32 - common)) >>> 0;
              if ((toInt(ipaddr) & bitmask) === (toInt(wanIp) & bitmask)) {
                warnings.push(`This subnet overlaps your WAN port (${wanIp}/${wanMask}). Normal routing/internet will break unless you enable "Use WAN port as LAN port" under True Mesh & Roaming (Mesh Node mode).`);
              }
            }
          } catch {}
        }

        const go = async (btnEl) => run(btnEl, 'Applying…', async () => {
          try {
            // Store as CIDR list so the format already used on this router is preserved.
            if (lan.netmask !== undefined) await uciDelete('network', 'lan', 'netmask').catch(() => null);
            await uciSet('network', 'lan', { ipaddr: [`${ipaddr}/${prefix}`] });
            await uciSet('dhcp', 'lan', dhcpVals);
            if (nextOpts.length) await uciSet('dhcp', 'lan', { dhcp_option: nextOpts });
            else if (dl.dhcp_option !== undefined) await uciDelete('dhcp', 'lan', 'dhcp_option').catch(() => null);
            // Changing the router's own LAN IP cannot be confirmed from the old origin before
            // OpenWrt's 90s rollback fires — commit directly after explicit user confirmation.
            await uciApply(!changedIp, 90);
          } catch (err) { toast(`Could not apply LAN: ${err.message}`); return; }
          if (changedIp) {
            const proto = location.protocol === 'https:' ? 'https' : 'http';
            const nextUrl = `${proto}://${ipaddr}/openhomeos/`;
            toast(`LAN IP updated to ${ipaddr} (committed)`);
            openModal('LAN IP Updated', `
              <p style="margin:0 0 10px">Your router's LAN address has been permanently changed to <b>${esc(ipaddr)}</b>.</p>
              <p class="hint" style="margin:0 0 12px">Your device may take a few seconds to renew its IP address (or unplug/replug Ethernet / toggle Wi-Fi), then open the new address below:</p>
              <p style="margin:0"><a class="btn primary" href="${esc(nextUrl)}">Open ${esc(nextUrl)}</a></p>
            `, `<button type="button" class="btn" id="lan-ip-close">Close</button>`,
            (host, close) => { host.querySelector('#lan-ip-close')?.addEventListener('click', close); });
            return;
          }
          openKeep({
            seconds: 90,
            onKeep: async () => { await uciConfirm(); toast('LAN & DHCP saved'); load(); },
            onRevert: async () => { await uciRevert().catch(() => null); toast('Reverted LAN changes'); load(); },
          });
        });
        const b = e.currentTarget;
        if (changedIp) {
          const warnHtml = warnings.length ? `\n\nWarning:\n• ${warnings.join('\n• ')}` : '';
          confirmModal('Change router LAN address?', `This change is saved permanently right after you click Apply (no unreachable rollback timer). Reconnect at ${ipaddr} once devices renew their address.${warnHtml}`, 'Apply', warnings.length > 0, () => go(b));
        } else go(b);
      };
    };
    await load();
  });

  // 4. IPV6
  register('ipv6', async (el, ctx) => {
    const load = async () => {
      const [wan6Res, dhcpLanRes] = await Promise.all([
        uciGet('network', 'wan6').then((r) => r?.values ?? null).catch(() => null),
        uciGet('dhcp', 'lan').then((r) => r?.values ?? {}).catch(() => ({})),
      ]);
      if (!ctx.alive()) return;
      const wanEn = wan6Res ? String(wan6Res.disabled || '0') !== '1' : true;
      const valid = ['server', 'relay', 'disabled'];
      const cur = [dhcpLanRes.ra, dhcpLanRes.dhcpv6].find((x) => valid.includes(x));
      const lanMode = cur || 'disabled';
      const dns = asArr(dhcpLanRes.dns).join(', ');

      el.innerHTML = wrap(`${head('IPv6 Settings', 'Configure WAN IPv6 prefix delegation and LAN SLAAC / DHCPv6 mode.', 'Network')}
        ${lanMode === 'disabled' ? note('info', 'IPv6 distribution to LAN clients is currently <b>disabled</b> on this router. Choose Server to hand out addresses, once your ISP provides IPv6.') : ''}
        ${panel('IPv6 Routing & Delegation', `
          ${wan6Res ? row('Enable WAN IPv6 (wan6)', tg(wanEn, wanEn ? 'Enabled' : 'Disabled', 'WAN IPv6', 'id="v6-wan"')) : row('WAN IPv6', bd('No wan6 interface in UCI'))}
          ${row('LAN distribution mode', sel([['server', 'Server (SLAAC + DHCPv6)'], ['relay', 'Relay ISP prefix'], ['disabled', 'Disabled']], lanMode, 'id="v6-mode"'))}
          ${row('Custom IPv6 DNS servers', inp(dns, '2606:4700:4700::1111, 2001:4860:4860::8888', 'text', 'id="v6-dns" autocapitalize="off"'), 'Comma separated, advertised to LAN clients')}
        `)}
        ${acts('js-save', 'Save IPv6 settings')}`);

      el.querySelector('.js-discard').onclick = load;
      el.querySelector('.js-save').onclick = async (e) => {
        const mode = el.querySelector('#v6-mode').value;
        const dnsList = splitList(el.querySelector('#v6-dns').value);
        if (dnsList.some((d) => !d.includes(':'))) { toast('Enter IPv6 addresses for DNS'); return; }
        await run(e.currentTarget, 'Saving…', async () => {
          try {
            if (wan6Res) await uciSet('network', 'wan6', { disabled: el.querySelector('#v6-wan').checked ? '0' : '1' });
            await uciSet('dhcp', 'lan', { ra: mode, dhcpv6: mode });
            if (mode === 'relay') await uciSet('dhcp', 'lan', { ndp: 'relay' });
            else if (dhcpLanRes.ndp !== undefined) await uciDelete('dhcp', 'lan', 'ndp').catch(() => null);
            if (dnsList.length) await uciSet('dhcp', 'lan', { dns: dnsList });
            else if (dhcpLanRes.dns !== undefined) await uciDelete('dhcp', 'lan', 'dns').catch(() => null);
            await uciCommit('network');
            await uciCommit('dhcp');
            await fileExec('/etc/init.d/odhcpd', ['restart']).catch(() => null);
            await fileExec('/etc/init.d/network', ['reload']).catch(() => null);
            toast('IPv6 configuration saved');
            load();
          } catch (err) { toast(`Could not save IPv6: ${err.message}`); }
        });
      };
    };
    await load();
  });

  // 5. DYNAMIC DNS  (UCI `ddns` + /etc/init.d/ddns; there is no ddns ubus object)
  register('ddns', async (el, ctx) => {
    const PROVIDERS = [
      ['duckdns.org', 'DuckDNS'],
      ['no-ip.com', 'No-IP'],
      ['cloudflare.com-v4', 'Cloudflare v4'],
      ['freedns.afraid.org-basicauth', 'FreeDNS (afraid.org)'],
      ['dyndns.org', 'DynDNS'],
    ];
    const provName = (s) => (PROVIDERS.find((p) => p[0] === s.service_name)?.[1]) || s.service_name || (s.update_url ? 'Custom URL' : '—');
    const safeId = (s) => /^[A-Za-z0-9_]+$/.test(s);
    const rd = async (p) => { try { return String((await fileRead(p))?.data || '').trim(); } catch { return ''; } };
    const initDdns = (args) => fileExec('/etc/init.d/ddns', args);

    const load = async () => {
      const ddns = await uciGet('ddns').then((r) => r?.values ?? r ?? {}).catch(() => null);
      if (!ctx.alive()) return;
      const svcs = ddns ? Object.entries(ddns).filter(([, v]) => v?.['.type'] === 'service').map(([id, v]) => ({ id, ...v })) : [];
      // Last known state written by ddns-scripts (best effort, never blocks the page).
      const stat = {};
      await Promise.all(svcs.map(async (s) => {
        const [upd, ip, err] = await Promise.all([rd(`/var/run/ddns/${s.id}.update`), rd(`/var/run/ddns/${s.id}.ip`), rd(`/var/run/ddns/${s.id}.err`)]);
        stat[s.id] = { upd: Number(upd) || 0, ip, err };
      }));
      if (!ctx.alive()) return;
      const stCell = (s) => {
        const t = stat[s.id] || {};
        if (String(s.enabled || '0') !== '1') return bd('Paused', 'warn');
        if (t.err) return `<span title="${esc(t.err)}">${bd('Error', 'crit')}</span>`;
        if (t.upd) return `<span title="${esc(new Date(t.upd * 1000).toLocaleString())}">${bd('Updated', 'good')} <small class="sub">${esc(t.ip || '')}</small></span>`;
        return bd('Waiting', '');
      };

      el.innerHTML = wrap(`${head('Dynamic DNS', 'Keep a fixed hostname pointed at your changing public IP address.', 'Network',
        ddns ? `<button type="button" class="btn sm primary" id="ddns-add">${ic('plus')} Add hostname</button>` : '')}
        ${!ddns ? panel('ddns-scripts not installed', `<p class="nw-p">The <code>ddns</code> UCI config was not found. Install the updater over SSH (this firmware uses <code>apk</code>):</p><div class="codeblock"><pre>apk update
apk add ddns-scripts</pre></div>`)
          : `${note('info', 'Profiles live in <code>/etc/config/ddns</code>; <b>Add hostname</b> creates a new one. The <b>refresh</b> icon restarts the updater for one profile so it re-checks your WAN IP; the <b>bin</b> icon stops and deletes the profile. Disabled profiles must be switched on before syncing.')}
            ${tbl(
              [['Profile', 'minmax(90px,1.1fr)'], ['Hostname', 'minmax(110px,1.4fr)'], ['Provider', '120px'], ['Status', '140px'], ['Enabled', '70px'], ['', '96px']],
              svcs.map((s) => [
                `<b>${esc(s.id)}</b>${String(s.use_ipv6 || '0') === '1' ? ` ${bd('IPv6', 'acc')}` : ''}`,
                `<span class="mono">${esc(s.lookup_host || s.domain || '—')}</span>`,
                esc(provName(s)),
                stCell(s),
                tg(String(s.enabled || '0') === '1', '', `Enable ${s.id}`, `data-dd-tg="${esc(s.id)}"`),
                `<div class="row-acts"><button type="button" class="cm-ico-btn bordered" data-dd-sync="${esc(s.id)}" aria-label="Sync ${esc(s.id)} now (update IP)" title="Sync ${esc(s.id)} now (update IP)">${ic('refresh')}</button><button type="button" class="cm-ico-btn bordered danger" data-dd-del="${esc(s.id)}" aria-label="Delete ${esc(s.id)} DDNS profile" title="Delete ${esc(s.id)} DDNS profile">${TRASH}</button></div>`,
              ]),
              'No Dynamic DNS profiles in /etc/config/ddns yet. Use “Add hostname” to create one.'
            )}`}`);

      if (!ddns) return;
      el.querySelector('#ddns-add')?.addEventListener('click', () => {
        openModal(
          'Add Dynamic DNS Hostname',
          `${row('Profile name', inp('myddns', 'myddns', 'text', 'id="dd-id" autocapitalize="off"'), 'Letters, numbers and underscores')}
           ${row('Provider', sel(PROVIDERS, 'duckdns.org', 'id="dd-prov"'))}
           ${row('Hostname / Domain', inp('', 'myhome.duckdns.org', 'text', 'id="dd-dom" autocapitalize="off"'))}
           ${row('Username', inp('', 'Optional or domain prefix', 'text', 'id="dd-user" autocomplete="off"'))}
           ${row('Password / Token', inp('', 'API Token or password', 'password', 'id="dd-pw" autocomplete="new-password"'))}
           <div class="hint nw-pad">The profile follows your <b>wan</b> interface IP address and is written to <code>/etc/config/ddns</code>.</div>`,
          `<button type="button" class="btn m-close">Cancel</button><button type="button" class="btn primary m-save">Save DDNS</button>`,
          (host, close) => {
            host.querySelector('.modal')?.classList.add('nw-modal');
            host.querySelector('.m-save').onclick = async (e) => {
              const name = host.querySelector('#dd-id').value.trim().replace(/[^A-Za-z0-9_]/g, '_') || 'ddns_1';
              const service_name = host.querySelector('#dd-prov').value;
              const domain = host.querySelector('#dd-dom').value.trim();
              const username = host.querySelector('#dd-user').value.trim();
              const password = host.querySelector('#dd-pw').value;
              if (!domain) { toast('Hostname is required'); return; }
              if (ddns[name]) { toast(`A profile named “${name}” already exists`); return; }
              const vals = { enabled: '1', service_name, domain, lookup_host: domain, ip_source: 'network', ip_network: 'wan', interface: 'wan', use_ipv6: '0' };
              if (username) vals.username = username;
              if (password) vals.password = password;
              await run(e.currentTarget, 'Saving…', async () => {
                try {
                  await uciAdd('ddns', 'service', name, vals);
                  await uciCommit('ddns');
                  await initDdns(['reload']).catch(() => null);
                  toast('Dynamic DNS profile saved');
                  close();
                  load();
                } catch (err) { toast(`Could not save: ${err.message}`); }
              });
            };
          }
        );
      });

      el.querySelectorAll('[data-dd-tg]').forEach((c) => {
        c.onchange = async () => {
          const id = c.dataset.ddTg;
          c.disabled = true;
          try {
            await uciSet('ddns', id, { enabled: c.checked ? '1' : '0' });
            await uciCommit('ddns');
            if (c.checked) await initDdns(['restart', id]).catch(() => initDdns(['restart']));
            else await initDdns(['stop', id]).catch(() => null);
            toast(c.checked ? `${id} enabled` : `${id} paused`);
            load();
          } catch (err) { c.checked = !c.checked; c.disabled = false; toast(`Could not change ${id}: ${err.message}`); }
        };
      });

      el.querySelectorAll('[data-dd-sync]').forEach((b) => {
        b.onclick = async () => {
          const id = b.dataset.ddSync;
          if (!safeId(id)) { toast('Unsupported profile name'); return; }
          const s = svcs.find((x) => x.id === id);
          if (String(s?.enabled || '0') !== '1') { toast(`${id} is paused. Switch it on first, then sync.`); return; }
          await run(b, null, async () => {
            b.classList.add('spin');
            try {
              await initDdns(['restart', id]).catch(() => initDdns(['restart']));
              await new Promise((r) => setTimeout(r, 4000));
              const err = await rd(`/var/run/ddns/${id}.err`);
              toast(err ? `Sync started for ${id}, but the updater reported: ${err.slice(0, 90)}` : `Sync triggered for ${id}`);
            } catch (e) { toast(`Sync failed: ${e.message}`); }
            b.classList.remove('spin');
          });
          load();
        };
      });

      el.querySelectorAll('[data-dd-del]').forEach((b) => {
        b.onclick = () => {
          const id = b.dataset.ddDel;
          confirmModal('Delete DDNS profile', `Delete “${id}”? It is stopped and removed from this router. Your provider account is not changed.`, 'Delete', true, async () => {
            await initDdns(['stop', id]).catch(() => null);
            await uciDelete('ddns', id);
            await uciCommit('ddns');
            await initDdns(['reload']).catch(() => null);
            toast(`Deleted ${id}`);
            load();
          });
        };
      });
    };
    await load();
  });

  // 6. QOS (SQM) — algorithm, script, link layer and overhead are chosen by the backend.
  register('qos', async (el, ctx) => {
    const PRIOS = [['low', 'Low priority'], ['medium', 'Medium priority'], ['high', 'High priority']];
    let poller = null;
    ctx.onCleanup(() => { poller?.stop(); poller = null; });
    const stopPoll = () => { poller?.stop(); poller = null; };

    const load = async (keepScroll = false) => {
      stopPoll();
      const y = keepScroll ? window.scrollY : null;
      const [st, dump, qosDevs, netCfg, stStat, diagRes] = await Promise.all([
        safeCall('openhome', 'sqm_status'),
        safeCall('network.interface', 'dump'),
        safeCall('openhome', 'qos_devices'),
        safeUci('network'),
        speedtestStatus(),
        safeCall('openhome', 'net_diag'),
      ]);
      if (!ctx.alive()) return;
      const tcText = diagRes?.ok ? String(diagRes.tc || '') : String((await fileExec('tc', ['-s', 'qdisc', 'show']).catch(() => null))?.stdout || '');
      const tcGroups = new Map();
      const parseBacklogBytes = (txt) => {
        const m = /^(\d+(?:\.\d+)?)(K|M|G)?b$/i.exec(String(txt || '').trim());
        if (!m) return 0;
        const mult = m[2] ? ({ k: 1024, m: 1048576, g: 1073741824 }[m[2].toLowerCase()] || 1) : 1;
        return Math.round(Number(m[1]) * mult);
      };
      let tcCur = null;
      const flushTc = () => {
        if (!tcCur) return;
        const key = `${tcCur.dev}|${tcCur.kind}`;
        const prev = tcGroups.get(key) || { kind: tcCur.kind, dev: tcCur.dev, sent: 0, drops: 0, ecn: 0, backlogB: 0, lanes: 0 };
        prev.sent += tcCur.sent;
        prev.drops += tcCur.drops;
        prev.ecn += tcCur.ecn;
        prev.backlogB += tcCur.backlogB;
        prev.lanes += 1;
        tcGroups.set(key, prev);
      };
      for (const ln of tcText.split('\n')) {
        const mh = /^qdisc\s+(cake|fq_codel)\s+\S+\s+dev\s+(\S+)/.exec(ln);
        if (mh) { flushTc(); tcCur = { kind: mh[1], dev: mh[2], sent: 0, drops: 0, ecn: 0, backlogB: 0 }; continue; }
        if (/^qdisc\s+/.test(ln)) { flushTc(); tcCur = null; continue; }
        if (!tcCur) continue;
        const ms = /Sent\s+(\d+)\s+bytes\s+\d+\s+pkt\s+\(dropped\s+(\d+)/.exec(ln);
        if (ms) { tcCur.sent = Number(ms[1]); tcCur.drops = Number(ms[2]); }
        const mb = /backlog\s+(\S+)/.exec(ln); if (mb) tcCur.backlogB = parseBacklogBytes(mb[1]);
        const me = /ecn_mark\s+(\d+)/.exec(ln); if (me) tcCur.ecn = Number(me[1]);
      }
      flushTc();
      const cakeStats = [...tcGroups.values()].filter((q) => q.kind === 'cake' || q.sent > 0);
      const qLabel = (dev) => (dev === 'wan' ? 'Internet (wan)' : dev.startsWith('ifb') ? `Download (${dev})` : dev);
      const cakePanel = cakeStats.length
        ? panel('Live Queue Stats (CAKE / fq_codel)', `<div class="oh-cake-grid">${cakeStats.map((q) => `<div class="oh-cake-card"><div class="oh-cake-h"><span>${esc(qLabel(q.dev))}${q.lanes > 1 ? ` <small class="hint" style="font-weight:500">· ${q.lanes} lanes</small>` : ''}</span>${bd(q.kind === 'cake' ? 'CAKE' : 'fq_codel', q.kind === 'cake' ? 'good' : 'acc')}</div><div class="oh-cake-kpis"><div><span>Sent</span><b>${fmtBytes(q.sent)}</b></div><div><span>Drops</span><b class="${q.drops > 0 ? 'warn' : ''}">${q.drops.toLocaleString()}</b></div><div><span>ECN</span><b>${q.ecn.toLocaleString()}</b></div><div><span>Backlog</span><b>${q.backlogB > 0 ? fmtBytes(q.backlogB) : '0b'}</b></div></div></div>`).join('')}</div>`, bd(`${cakeStats.length} active`))
        : '';

      const devs = [];
      for (const it of dump?.interface || []) {
        const d = it.l3_device || it.device;
        if (d && d !== 'lo' && !devs.some((x) => x[0] === d)) devs.push([d, `${d} (${it.interface})`]);
      }
      // Also offer every UCI interface device (br-guest, br-lan, wan, wg_vps ...) even while it is down.
      for (const [id, v] of Object.entries(netCfg || {})) {
        if (v?.['.type'] !== 'interface' || id === 'loopback') continue;
        const d = v.proto === 'wireguard' ? id : (v.device || id);
        if (d && !devs.some((x) => x[0] === d)) devs.push([d, `${d} (${id})`]);
      }
      const wanDev = findWanInterface(dump)?.l3_device || devs[0]?.[0] || 'wan';
      const inDevs = (v) => Boolean(v) && devs.some((x) => x[0] === v);
      const curDev = inDevs(st?.interface) ? st.interface
        : inDevs(st?.wan_device) ? st.wan_device
        : inDevs(wanDev) ? wanDev : (devs[0]?.[0] || wanDev);
      if (!devs.length) devs.push([curDev, curDev]);
      const en = Boolean(st?.enabled);
      const dl = Math.round((Number(st?.download) || 0) / 1000);
      const ul = Math.round((Number(st?.upload) || 0) / 1000);
      const last = stStat?.last || st?.speedtest || null;
      let stRunning = Boolean(stStat?.running);
      let stJob = stStat?.job || null;
      let stLast = last;
      const sqmActive = Boolean(st?.active);
      const ftActive = st?.flowtable_offload_active === true;
      const swOff = String(st?.flow_offloading) === '1';
      const hwOff = String(st?.flow_offloading_hw) === '1';
      const offloadOn = ftActive || swOff || hwOff;
      const offload = ftActive ? (hwOff ? 'Hardware offload on' : 'Offload on (flowtable)')
        : swOff ? 'Software offload on' : 'Offloading off';
      const bufferbloat = sqmActive ? bd('Controlled', 'good')
        : en ? bd('Enabled but not active', 'crit') : bd('Not shaped', 'warn');
      const algo = st?.cake ? 'CAKE' : 'fq_codel';

      const allQosDevs = Array.isArray(qosDevs) ? qosDevs : (qosDevs?.devices || []);
      const hasActiveFlag = allQosDevs.some((d) => d && 'active' in d);
      const shownQosDevs = hasActiveFlag ? allQosDevs.filter((d) => d.active) : allQosDevs;
      const hiddenRuleCount = allQosDevs.filter((d) => d.configured && !d.active).length;
      const ruleCount = allQosDevs.filter((d) => d.configured && ((Number(d.down) || 0) > 0 || (Number(d.up) || 0) > 0 || String(d.prio || 'medium').toLowerCase() !== 'medium')).length;

      // Offload ↔ SQM/CAKE explanation (plain consumer copy upfront; raw flags stay in Advanced).
      let offloadNote = '';
      if (sqmActive && ftActive) offloadNote = note('crit', '<b>Fast Path is still on while SQM is running.</b> Press <b>Save &amp; Apply QoS</b> again — the router turns offloading off automatically so queues can shape traffic.');
      else if (offloadOn && !en && !ruleCount) offloadNote = note('info', `<b>Fast Path offloading is currently on.</b> Turning on SQM or any per-device limit disables it automatically and restores it when QoS is turned off.`);
      else if (offloadOn && (en || ruleCount)) offloadNote = note('warn', `<b>Fast Path offloading will be turned off when you apply.</b> ${esc(algo)} needs to inspect packets directly to prevent lag (may raise CPU load on gigabit+ lines).`);

      const devCards = shownQosDevs.map((d) => {
        const prio = String(d.prio || 'medium').toLowerCase();
        const downV = Number(d.down) || 0;
        const upV = Number(d.up) || 0;
        const dispName = (d.name && d.name !== '*') ? d.name : (d.hostname && d.hostname !== '*' ? d.hostname : (d.ip || d.mac));
        const mac = esc(d.mac);
        return `<div class="qd oh-qd" data-qd="${mac}">
          <div class="qd-id">
            <b title="MAC ${esc(d.mac || '—')}">${esc(dispName)}</b>
            <small>${esc(d.ip || '—')} · ${esc(d.mac || '')}</small>
            <small class="qd-live">↓ ${esc(fmtSpeed(d.rx))} · ↑ ${esc(fmtSpeed(d.tx))}</small>
            <div class="oh-qd-presets" role="group" aria-label="Quick presets for ${esc(dispName)}">
              <button type="button" class="oh-qd-chip${prio === 'high' ? ' on' : ''}" data-qd-preset="high" title="High priority for calls and gaming">Game / Call</button>
              <button type="button" class="oh-qd-chip${prio === 'medium' && downV === 0 && upV === 0 ? ' on' : ''}" data-qd-preset="std" title="Unlimited speed, normal priority">Normal</button>
              <button type="button" class="oh-qd-chip${prio === 'low' ? ' on' : ''}" data-qd-preset="low" title="Low priority for downloads and backups">Background</button>
            </div>
          </div>
          <label class="qd-f qd-dn"><span class="qd-l">Download (Mbps)</span><input class="ctl" type="number" min="0" step="1" inputmode="numeric" value="${downV}" data-qd-down placeholder="0" aria-label="Download limit in Mbps for ${esc(dispName)}, 0 = unlimited"></label>
          <label class="qd-f qd-up"><span class="qd-l">Upload (Mbps)</span><input class="ctl" type="number" min="0" step="1" inputmode="numeric" value="${upV}" data-qd-up placeholder="0" aria-label="Upload limit in Mbps for ${esc(dispName)}, 0 = unlimited"></label>
          <label class="qd-f qd-pr"><span class="qd-l">Priority</span>
            <span class="selx" data-prio="${esc(prio)}"><i class="pdot" aria-hidden="true"></i><select class="ctl" data-qd-prio aria-label="Priority for ${esc(dispName)}">${PRIOS.map(([v, l]) => `<option value="${v}"${prio === v ? ' selected' : ''}>${l}</option>`).join('')}</select></span>
          </label>
          <button type="button" class="cm-ico-btn bordered danger qd-rm" data-qd-rm="${mac}" aria-label="Remove QoS rule for ${esc(dispName)}" title="Remove QoS rule for ${esc(dispName)}">${TRASH}</button>
        </div>`;
      }).join('');

      const heroBadge = sqmActive
        ? `<span class="badge good"><i class="dot"></i>${esc(algo)} active</span>`
        : en ? bd('Not active', 'crit') : bd('Off', '');

      el.innerHTML = wrap(`${head('QoS (Smart Queue)', 'Stop lag in calls and games while others download. Full OpenWrt CAKE control when you need it.', 'Network')}
        ${!st?.installed ? panel('SQM not installed', `<p class="nw-p">The <code>sqm-scripts</code> package was not found. Install it over SSH (this firmware uses <code>apk</code>):</p><div class="codeblock"><pre>apk update
apk add sqm-scripts</pre></div><p class="hint">Reload this page afterwards.</p>`)
          : `${panel('Smart Queue (Anti-Lag)', `
              ${row('Enable SQM QoS', tg(en, en ? 'On' : 'Off', 'SQM', 'id="q-en"'), sqmActive ? `${esc(algo)} is actively shaping your internet link.` : en ? 'Enabled, press Save & Apply QoS to activate.' : 'One switch to keep calls and games responsive under heavy downloads.')}
              <div class="oh-qos-speeds">
                <label class="sp"><span>Download limit (Mbps)</span><input class="ctl" type="number" min="0" step="1" inputmode="numeric" id="q-dl" value="${dl || ''}" placeholder="200"></label>
                <label class="sp"><span>Upload limit (Mbps)</span><input class="ctl" type="number" min="0" step="1" inputmode="numeric" id="q-ul" value="${ul || ''}" placeholder="200"></label>
                <div class="oh-qos-st-btns">
                  <button type="button" class="btn sp-btn" id="q-test"${stRunning ? ' disabled' : ''}>${stRunning ? 'Testing…' : 'Auto-fill via Speedtest'}</button>
                  <button type="button" class="btn danger sp-btn" id="q-test-cancel"${stRunning ? '' : ' hidden'}>Cancel</button>
                </div>
              </div>
              <div class="hint nw-pad" id="q-test-note">${stRunning ? 'Speed test running on the router. SQM shaping is paused temporarily and will restore automatically.' : 'Tests your line with shaping paused temporarily, then suggests ~89% values without auto-saving.'}</div>
              <div id="q-st-inline">${renderInlineSpeedBox(stJob, stLast, stRunning)}</div>
              ${offloadNote}
              ${adv('Advanced (OpenWrt SQM & Offload)', `
                ${kv([['Offloading', esc(`${offload} (flow_offloading=${st?.flow_offloading ?? '?'}${hwOff ? ', hardware' : ''})`)], ['Bufferbloat', bufferbloat]])}
                ${row('WAN interface', sel(devs, curDev, 'id="q-if"'), 'Usually detected automatically. Change only for a second uplink.')}
                ${row('Algorithm', sel([['', `Automatic (${algo})`], ['cake', 'CAKE'], ['fq_codel', 'fq_codel']], '', 'id="q-qdisc"'), 'Automatic picks the best queue engine for this router.')}
                ${row('Queue script', sel([['', `Automatic (${st?.recommended_script || 'layer_cake.qos'})`], ['layer_cake.qos', 'layer_cake.qos (per-host fairness)'], ['piece_of_cake.qos', 'piece_of_cake.qos (simple)'], ['simple.qos', 'simple.qos (fq_codel)']], '', 'id="q-sc"'))}
                ${row('Link layer', `<b>Ethernet</b>`, 'Overhead is set automatically for Ethernet/fiber WAN links (44 bytes default).')}
              `)}
              ${acts('js-save', 'Save & Apply QoS')}
            `, heroBadge)}`}
        ${cakePanel}
        ${panel('Device Limits & Priority', `
          <p class="hint nw-pad" style="margin-top:0">Shape any connected device individually. Tap a preset (<b>Game / Call</b>, <b>Normal</b>, <b>Background</b>) or set exact Mbps limits (<b>0</b> = unlimited). Changes save instantly.</p>
          ${devCards ? `<div class="qd-head" aria-hidden="true"><span>Device &amp; quick preset</span><span>Download (Mbps)</span><span>Upload (Mbps)</span><span>Priority</span><span></span></div><div class="qd-list">${devCards}</div>` : '<p class="hint nw-pad">No devices found yet. Devices appear here automatically from DHCP leases and live traffic.</p>'}
          ${hiddenRuleCount ? `<p class="hint nw-pad">${hiddenRuleCount} saved rule(s) for offline devices are kept and will reappear when they reconnect.</p>` : ''}
        `, ruleCount ? bd(`${ruleCount} shaped`, 'good') : '')}`);

      // Per-device: save on change, no full reload (keeps focus & scroll), clear feedback.
      el.querySelectorAll('.qd').forEach((card) => {
        const mac = card.dataset.qd;
        const dn = card.querySelector('[data-qd-down]'), up = card.querySelector('[data-qd-up]'), pr = card.querySelector('[data-qd-prio]');
        const selx = card.querySelector('.selx');
        pr.addEventListener('change', () => { selx.dataset.prio = pr.value; });
        const save = async () => {
          const down = Number(dn.value), upv = Number(up.value);
          if (!Number.isInteger(down) || !Number.isInteger(upv) || down < 0 || upv < 0) { toast('Limits must be whole numbers, 0 or more'); return; }
          card.classList.add('busy');
          card.querySelectorAll('input,select,button').forEach((x) => { x.disabled = true; });
          try {
            const r = await ubusCall('openhome', 'qos_set_device', { mac, down, up: upv, prio: pr.value });
            if (!r?.ok) throw new Error(r?.error || 'Backend refused the change');
            toast('Device rule saved');
            if (r.offload && /off|disabled/i.test(r.offload)) setTimeout(() => load(true), 300);
          } catch (err) { toast(`Failed to save device limits: ${err.message}`); load(true); return; }
          card.classList.remove('busy');
          card.querySelectorAll('input,select,button').forEach((x) => { x.disabled = false; });
        };
        [dn, up, pr].forEach((c) => c.addEventListener('change', save));
        card.querySelectorAll('[data-qd-preset]').forEach((chip) => {
          chip.addEventListener('click', () => {
            const p = chip.dataset.qdPreset;
            if (p === 'high') { pr.value = 'high'; }
            else if (p === 'low') { pr.value = 'low'; }
            else { pr.value = 'medium'; dn.value = '0'; up.value = '0'; }
            selx.dataset.prio = pr.value;
            card.querySelectorAll('[data-qd-preset]').forEach((b) => b.classList.toggle('on', b === chip));
            save();
          });
        });
      });
      el.querySelectorAll('[data-qos-rm],[data-qd-rm]').forEach((b) => {
        b.onclick = () => {
          const mac = b.dataset.qdRm;
          const nm = b.closest('.qd')?.querySelector('b')?.textContent || mac;
          confirmModal(`Remove QoS rule for ${nm}?`, 'This removes its per-device limits and priority. The device keeps working at normal speed.', 'Remove', true, async () => {
            const r = await ubusCall('openhome', 'qos_remove_device', { mac });
            if (!r?.ok) throw new Error(r?.error || 'Failed to remove device');
            toast('QoS rule removed');
            load(true);
          });
        };
      });
      if (y != null) requestAnimationFrame(() => window.scrollTo(0, y));

      if (!st?.installed) return;

      // Live hint when the toggle changes
      el.querySelector('#q-en').onchange = () => toast(el.querySelector('#q-en').checked && offloadOn ? 'Applying will turn flow offloading off' : 'Press Save & Apply QoS to apply');
      el.querySelector('.js-discard').onclick = () => load();
      const testBtn = el.querySelector('#q-test');
      const cancelBtn = el.querySelector('#q-test-cancel');
      const noteEl = el.querySelector('#q-test-note');
      const inlineEl = el.querySelector('#q-st-inline');

      const syncInline = (running, job, lastRes) => {
        stRunning = running;
        if (job !== undefined) stJob = job;
        if (lastRes !== undefined) stLast = lastRes;
        if (testBtn) {
          testBtn.disabled = running;
          testBtn.textContent = running ? 'Testing…' : 'Auto-fill via Speedtest';
        }
        if (cancelBtn) cancelBtn.hidden = !running;
        if (inlineEl) inlineEl.innerHTML = renderInlineSpeedBox(stJob, stLast, running);
      };

      const handleCompletedJob = (job, stPayload, autoFill = true) => {
        const latestLast = stPayload?.last || stLast;
        syncInline(false, job, latestLast);
        if (!job) return;
        if (job.phase === 'cancelled' || job.cancelled) {
          if (noteEl) noteEl.textContent = job.message || 'Speed test cancelled. Existing QoS values were not changed.';
          toast('Speed test cancelled');
          return;
        }
        if (!job.ok || job.phase === 'error') {
          const errMsg = job.error || job.message || 'Speed test failed. Check WAN and DNS.';
          if (noteEl) noteEl.textContent = `${errMsg} Existing QoS values were not changed.`;
          toast(errMsg);
          return;
        }
        const rec = safeRecommendedMbps(job);
        if (rec.down === null) {
          if (noteEl) noteEl.textContent = 'Speed test returned invalid/zero download reading. Existing QoS values were not changed.';
          toast('Invalid speed test reading — kept existing values');
          return;
        }
        const measured = `Measured ${fmtMbps(job.down_mbps)} down, ${fmtMbps(job.up_mbps)} up${job.sqm_paused ? ' (SQM paused & restored)' : ''}.`;
        if (!autoFill) {
          if (noteEl) noteEl.textContent = `${measured} Press Run Speedtest & Auto-Fill again or edit the inputs, then Save & Apply QoS.`;
          return;
        }
        const applyValues = () => {
          const dlInput = el.querySelector('#q-dl');
          const ulInput = el.querySelector('#q-ul');
          if (dlInput && rec.down !== null) dlInput.value = rec.down;
          if (ulInput && rec.up !== null) ulInput.value = rec.up;
        };
        if (job.lower_down || job.lower_up) {
          const why = job.warning || 'The reading is much lower than the saved limit. Active traffic or test routing can cause this.';
          if (noteEl) noteEl.textContent = `${measured} ${why} Existing QoS values were not changed.`;
          toast('Speed test done. Check the warning before applying.');
          confirmModal('Apply a lower speed value?', `${measured} ${why}`, 'Use the lower values', true, () => {
            applyValues();
            if (noteEl) noteEl.textContent = `${measured} Suggested ~89% values filled in. Press Save & Apply QoS to save.`;
          });
        } else {
          applyValues();
          const upNote = rec.up !== null ? rec.up : 'unchanged';
          if (noteEl) noteEl.textContent = `${measured} Filled ~89% values: ${rec.down} / ${upNote} Mbps. Review and press Save & Apply QoS to save.`;
          toast('Speed test done. Values filled in (not auto-saved).');
        }
      };

      const attachPoller = (autoFill = true) => {
        stopPoll();
        poller = pollSpeedtestJob({
          isAlive: () => ctx.alive() && el.contains(inlineEl),
          onUpdate: (job, payload) => {
            syncInline(true, job, payload?.last || stLast);
            if (noteEl) noteEl.textContent = job?.message || 'Measuring line speed… (SQM paused temporarily)';
          },
          onDone: (job, payload) => handleCompletedJob(job, payload, autoFill),
        });
      };

      // If another tab or the standalone Speed Test page started a run, attach immediately.
      if (stRunning) {
        attachPoller(false);
      }

      cancelBtn.onclick = async () => {
        cancelBtn.disabled = true;
        if (noteEl) noteEl.textContent = 'Cancelling speed test and restoring SQM shaping…';
        const r = await speedtestCancel();
        stopPoll();
        cancelBtn.disabled = false;
        syncInline(false, r?.job || { phase: 'cancelled', message: 'Speed test cancelled.' }, stLast);
        if (noteEl) noteEl.textContent = r?.job?.message || 'Speed test cancelled. Existing QoS values were not changed.';
        toast('Speed test cancelled');
      };

      testBtn.onclick = async () => {
        const wanIface = el.querySelector('#q-if')?.value || 'auto';
        syncInline(true, { phase: 'starting', progress_pct: 5, iface: wanIface, message: `Starting speed test on ${wanIface}…` }, stLast);
        if (noteEl) noteEl.textContent = `Testing ${wanIface} with shaping temporarily paused…`;
        try {
          const r = await speedtestStart({ iface: wanIface, streams: 4 });
          if (!r?.ok) throw new Error(r?.error || 'Could not start speed test');
          if (r.attached) {
            toast('Attached to active speed test');
            if (noteEl) noteEl.textContent = `Attached to active speed test on ${r.job?.iface || 'router'}…`;
          }
          syncInline(true, r.job || stJob, stLast);
          attachPoller(true);
        } catch (err) {
          syncInline(false, { phase: 'error', error: err.message }, stLast);
          if (noteEl) noteEl.textContent = `Speed test failed: ${err.message}. Existing QoS values were not changed.`;
          toast(`Speed test failed: ${err.message}`);
        }
      };
      el.querySelector('.js-save').onclick = async (e) => {
        const b = e.currentTarget;
        const enabled = el.querySelector('#q-en').checked;
        if (enabled) {
          const dlVal = Number(el.querySelector('#q-dl').value) || 0;
          const ulVal = Number(el.querySelector('#q-ul').value) || 0;
          if (dlVal <= 0 || ulVal <= 0) { toast('Set download and upload speeds above 0 Mbps before enabling SQM'); return; }
        }
        b.disabled = true;
        b.textContent = 'Applying…';
        try {
          const r = await ubusCall('openhome', 'sqm_apply', {
            enabled,
            iface: el.querySelector('#q-if').value,
            down_mbps: Number(el.querySelector('#q-dl').value) || 0,
            up_mbps: Number(el.querySelector('#q-ul').value) || 0,
            qdisc: el.querySelector('#q-qdisc').value,
            script: el.querySelector('#q-sc').value,
          });
          if (!r?.ok) throw new Error(r?.error || 'Could not save QoS');
          toast(r.offload || 'QoS settings saved');
          load();
        } catch (err) {
          b.disabled = false;
          b.textContent = 'Save & Apply QoS';
          toast(`Failed: ${err.message}`);
        }
      };
    };
    await load();
  });

  // 7. STANDALONE SPEED TEST (multi-interface, streams, live job attach, history)
  register('speedtest', async (el, ctx) => {
    let poller = null;
    ctx.onCleanup(() => { poller?.stop(); poller = null; });
    const stopPoll = () => { poller?.stop(); poller = null; };

    let busy = false;
    let activeJob = null;
    let lastRes = null;
    let selIface = 'auto';
    let selStreams = '4';
    let devs = [['auto', 'Auto (Default WAN)']];
    let history = [];
    let statusMsg = '';

    const speedChartSvg = (list) => {
      const items = [...(list || [])].slice(0, 12).reverse();
      if (items.length < 2) return '<div class="hint">Run at least 2 speed tests to display the trend chart.</div>';
      const w = 680, h = 150, pad = 28;
      const maxV = Math.max(10, ...items.map((x) => Math.max(finitePos(x.down_mbps) || 0, finitePos(x.up_mbps) || 0)));
      const slot = (w - pad * 2) / items.length;
      const bars = items.map((x, i) => {
        const dl = finitePos(x.down_mbps) || 0, ul = finitePos(x.up_mbps) || 0;
        const bx = pad + i * slot + slot * 0.14;
        const bw = Math.max(6, slot * 0.34);
        const dh = Math.max(2, Math.round((dl / maxV) * (h - 46)));
        const uh = Math.max(2, Math.round((ul / maxV) * (h - 46)));
        const base = h - 24;
        const d = x.at ? new Date(Number(x.at) * 1000) : null;
        const lbl = d ? `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}` : `#${i + 1}`;
        return `<rect x="${bx.toFixed(1)}" y="${base - dh}" width="${bw.toFixed(1)}" height="${dh}" rx="3" fill="var(--accent)"><title>Down: ${dl} Mbps</title></rect>
          <rect x="${(bx + bw + 2).toFixed(1)}" y="${base - uh}" width="${bw.toFixed(1)}" height="${uh}" rx="3" fill="var(--good, #10b981)"><title>Up: ${ul} Mbps</title></rect>
          <text x="${(bx + bw).toFixed(1)}" y="${h - 7}" text-anchor="middle" font-size="10" fill="var(--muted)">${esc(lbl)}</text>`;
      }).join('');
      return `<svg class="chart oh-st-chart" viewBox="0 0 ${w} ${h}" role="img" aria-label="Speed test history">${bars}</svg>
        <div class="hint" style="display:flex;gap:14px;justify-content:center;margin-top:4px">
          <span><i style="display:inline-block;width:9px;height:9px;border-radius:2px;background:var(--accent);vertical-align:middle;margin-right:4px"></i>Download</span>
          <span><i style="display:inline-block;width:9px;height:9px;border-radius:2px;background:var(--good,#10b981);vertical-align:middle;margin-right:4px"></i>Upload</span>
          <span>Scale max: ${Math.round(maxV)} Mbps</span>
        </div>`;
    };

    const attachPoller = () => {
      stopPoll();
      poller = pollSpeedtestJob({
        isAlive: () => ctx.alive(),
        onUpdate: (job, payload) => {
          busy = true;
          activeJob = job;
          if (payload?.last) lastRes = payload.last;
          statusMsg = job?.message || 'Running speed test…';
          paint();
        },
        onDone: async (job, payload) => {
          busy = false;
          activeJob = job;
          if (payload?.last) lastRes = payload.last;
          if (job?.phase === 'cancelled' || job?.cancelled) {
            statusMsg = job?.message || 'Speed test cancelled.';
            toast('Speed test cancelled');
          } else if (!job?.ok || job?.phase === 'error') {
            statusMsg = job?.error || job?.message || 'Speed test failed.';
            toast(statusMsg);
          } else {
            statusMsg = job?.message || `Completed at ${fmtAt(job.at)}.`;
            toast(`Done: ${fmtMbps(job.down_mbps)} / ${fmtMbps(job.up_mbps)} · ${fmtMs(job.ping_ms)}`);
          }
          const hRes = await speedtestHistory();
          if (Array.isArray(hRes?.history)) history = hRes.history;
          paint();
        },
      });
    };

    const loadMeta = async () => {
      const [dump, netCfg, hRes] = await Promise.all([
        safeCall('network.interface', 'dump'),
        safeUci('network'),
        speedtestHistory(),
      ]);
      if (!ctx.alive()) return;
      const list = [['auto', 'Auto (Default WAN)']];
      for (const it of (dump?.interface || [])) {
        if (!it?.up || it.interface === 'loopback' || it.interface === 'lan') continue;
        const d = it.l3_device || it.device;
        if (d && d !== 'lo' && !list.some((x) => x[0] === d)) list.push([d, `${d} (${it.interface})`]);
      }
      for (const [id, v] of Object.entries(netCfg || {})) {
        if (v?.['.type'] === 'interface' && v.proto === 'wireguard' && !list.some((x) => x[0] === id)) {
          list.push([id, `${id} (WireGuard)`]);
        }
      }
      devs = list;
      history = Array.isArray(hRes?.history) ? hRes.history : [];
      busy = Boolean(hRes?.running);
      activeJob = hRes?.job || null;
      lastRes = hRes?.last || null;
      if (busy) {
        statusMsg = activeJob?.message || 'Attached to running speed test…';
        attachPoller();
      }
      paint();
    };

    const paint = () => {
      if (!ctx.alive()) return;
      const r = busy ? (activeJob || lastRes) : (lastRes || activeJob);
      const pct = busy ? Math.max(5, Math.min(99, Number(activeJob?.progress_pct) || 10)) : 100;
      const xCheck = r && (finitePos(r.byte_check_down_mbps) || finitePos(r.byte_check_up_mbps))
        ? `WAN counter cross-check: ↓ ${esc(r.byte_check_down_mbps || '—')} Mbps · ↑ ${esc(r.byte_check_up_mbps || '—')} Mbps`
        : '';
      const rec = r ? safeRecommendedMbps(r) : { down: null, up: null };
      el.innerHTML = wrap(`${head('Speed Test', 'Multi-interface diagnostics, jitter, packet loss, and /tmp RAM history — shares the same engine as QoS.', 'Network',
        `<a class="btn sm" href="#qos">${ic('sliders')} QoS Settings</a>`)}
        <div class="oh-st-page">
        ${panel('', `
          <div class="oh-st-stage">
            <button type="button" class="oh-st-go ${busy ? 'running' : ''}" id="st-run" ${busy ? 'disabled' : ''}>
              <b>${busy ? `${pct}%` : 'GO'}</b>
              <span>${busy ? 'Testing…' : 'Start test'}</span>
            </button>
            <div class="oh-st-meta">
              <label>Interface ${sel(devs, selIface, `id="st-if" ${busy ? 'disabled' : ''}`)}</label>
              <label>Streams ${sel([['1', '1 stream'], ['2', '2 streams'], ['4', '4 streams']], selStreams, `id="st-str" ${busy ? 'disabled' : ''}`)}</label>
              ${busy ? `<button type="button" class="btn sm danger" id="st-cancel">${ic('x')} Cancel</button>` : ''}
            </div>
            ${busy ? `<div class="oh-st-bar" style="width:100%;max-width:420px"><i style="width:${pct}%"></i></div>` : ''}
            ${statusMsg ? `<div class="hint">${esc(statusMsg)}</div>` : ''}
          </div>
          ${activeJob?.phase === 'cancelled' && !busy ? note('warn', esc(activeJob.message || 'Last run was cancelled. Existing saved speed results were kept.')) : ''}
          ${activeJob?.phase === 'error' && !busy ? note('crit', esc(activeJob.error || activeJob.message || 'Last run failed. Check WAN and DNS.')) : ''}
          ${r?.status === 'partial' ? note('warn', '<b>Partial result:</b> Download completed, but the upload test returned 0 Mbps.') : ''}
          ${r?.warning ? note('warn', esc(r.warning)) : ''}
        `)}
        <div class="oh-st-kpis">
          ${[
            ['Download', fmtMbps(r?.down_mbps), r?.server ? `${esc(r.server)} · ${esc(r.streams || 4)} streams` : 'No test yet'],
            ['Upload', fmtMbps(r?.up_mbps), rec.down ? `QoS ~89%: ${rec.down} / ${rec.up ?? '—'} Mbps` : 'Run a test'],
            ['Ping / Jitter', fmtMs(r?.ping_ms), r?.jitter_ms != null ? `Jitter ${esc(fmtMs(r.jitter_ms))} · ${esc(r.ping_target || '1.1.1.1')}` : 'ICMP latency'],
            ['Packet Loss', r?.loss_pct != null ? `${esc(r.loss_pct)}<small>%</small>` : '—', r?.iface ? `Interface: ${esc(r.iface)}` : 'Measured via ping'],
          ].map(([k, v, sub]) => `<div class="oh-st-kpi"><div class="k">${esc(k)}</div><div class="v">${v}</div><div class="hint">${sub}</div></div>`).join('')}
        </div>
        ${xCheck ? `<div class="hint nw-pad" style="margin:0">${xCheck}${r?.sqm_paused ? ' · SQM was temporarily paused &amp; restored.' : ''}</div>` : ''}
        <details class="oh-st-hist-det"${history.length <= 3 ? ' open' : ''}>
          <summary>
            <span>${ic('clock')} Speed test history (${history.length})</span>
            <span class="mono hint" style="margin:0">${history.length ? 'In RAM (/tmp)' : 'No history yet'}</span>
          </summary>
          <div class="oh-st-hist-body">
            <div style="display:flex;justify-content:flex-end;margin-bottom:8px">${history.length ? `<button type="button" class="btn sm" id="st-clr">Clear History</button>` : ''}</div>
            ${speedChartSvg(history)}
            <div style="margin-top:12px">
              ${tbl(
                [['Time', '1.4fr'], ['Iface', '0.8fr'], ['Down', '0.8fr'], ['Up', '0.8fr'], ['Ping', '0.7fr'], ['Jitter', '0.7fr'], ['Loss', '0.6fr'], ['Server', '0.8fr']],
                history.map((h) => [
                  esc(fmtAt(h.at)),
                  `<span class="mono">${esc(h.iface || 'auto')}</span>`,
                  `<b>${esc(h.down_mbps || '—')}</b> Mbps`,
                  `${esc(h.up_mbps || '—')} Mbps`,
                  `${esc(h.ping_ms ?? '—')} ms`,
                  `${esc(h.jitter_ms ?? '—')} ms`,
                  `${esc(h.loss_pct ?? 0)}%`,
                  esc(h.server || '—'),
                ]),
                'No tests recorded yet. History is kept in RAM (/tmp) for up to 20 runs to avoid flash wear.'
              )}
            </div>
          </div>
        </details>
        </div>`);

      el.querySelector('#st-if')?.addEventListener('change', (e) => { selIface = e.target.value; });
      el.querySelector('#st-str')?.addEventListener('change', (e) => { selStreams = e.target.value; });
      el.querySelector('#st-run')?.addEventListener('click', async () => {
        busy = true;
        statusMsg = `Starting speed test on ${selIface}…`;
        paint();
        try {
          const res = await speedtestStart({ iface: selIface, streams: Number(selStreams) || 4 });
          if (!res?.ok) throw new Error(res?.error || 'Could not start speed test');
          activeJob = res.job || null;
          if (res.attached) {
            statusMsg = `Attached to active speed test on ${activeJob?.iface || 'router'}…`;
            toast('Attached to active speed test');
          } else {
            statusMsg = activeJob?.message || 'Measuring ping, jitter, packet loss, download, and upload…';
          }
          paint();
          attachPoller();
        } catch (err) {
          busy = false;
          statusMsg = `Speed test failed: ${err.message}`;
          toast(statusMsg);
          paint();
        }
      });
      el.querySelector('#st-cancel')?.addEventListener('click', async () => {
        const r = await speedtestCancel();
        stopPoll();
        busy = false;
        activeJob = r?.job || { phase: 'cancelled', message: 'Speed test cancelled.' };
        statusMsg = activeJob.message || 'Speed test cancelled. SQM restored.';
        toast('Speed test cancelled');
        paint();
      });
      el.querySelector('#st-clr')?.addEventListener('click', () => {
        confirmModal('Clear speed test history?', 'Removes saved results from /tmp memory.', 'Clear', true, async () => {
          await speedtestClearHistory();
          history = [];
          toast('History cleared');
          paint();
        });
      });
    };

    await loadMeta();
  });
}
