// Security pages: adguard-lan, vpn (WireGuard / Tailscale / OpenVPN), security (Firewall / Port Forward / UPnP / DMZ)
import { ubusCall, uciGet, uciSet, uciAdd, uciDelete, uciCommit, fileExec } from '../ubus.js?v=11';
import { esc, ic, head, panel, row, inp, sel, tg, acts, tiles, kv, adv, seg, tbl, btn, bd, deviceIcon, fmtBytes, toast, openModal } from '../ui.js?v=9';
import { safeCall, safeUci, confirmModal } from './shared.js?v=19';
import { ico, iconBtn, deviceIconSvg } from './icons.js?v=5';

const getSid = () => { try { return sessionStorage.getItem('untangled-session') || ''; } catch { return ''; } };
async function uploadToTmp(file, path) {
  const fd = new FormData();
  fd.append('sessionid', getSid());
  fd.append('filename', path);
  fd.append('filedata', file);
  const r = await fetch('/cgi-bin/cgi-upload', { method: 'POST', body: fd });
  if (!r.ok) throw new Error(`Upload failed (HTTP ${r.status})`);
  return r.json().catch(() => ({}));
}

export function registerSecurityPages(register) {
  // 1. DEVICE DNS FILTER — AdGuard and NextDNS per-device tabs
  const mountDeviceDns = async (el, ctx) => {
    let tab = 'adguard';
    let q = '';
    let devFilter = 'online'; // 'online' (online or enabled) | 'all'
    let ag = null;            // luci.adguard_lan getStatus
    let ov = null;            // adguard-overview stats
    let nd = null;            // luci.adguard_lan nextdnsStatus
    let adgHome = null;       // openhome adguard_home_status
    let iconByMac = new Map();

    const loadIcons = async () => {
      if (iconByMac.size) return;
      const live = await safeCall('luci.clientmonitor', 'getClients', { period: 'current' });
      const list = Array.isArray(live?.clients) ? live.clients : [];
      for (const c of list) {
        if (c.mac && c.icon) iconByMac.set(String(c.mac).toLowerCase(), c.icon);
      }
    };
    const iconFor = (d) => {
      const saved = iconByMac.get(String(d.mac || '').toLowerCase());
      if (saved) return deviceIconSvg(saved);
      // Fall back to the hostname heuristic, mapped onto the shared icon set.
      const guess = { phone: 'mobile', cam: 'camera' }[deviceIcon(d.hostname || d.name || '')] || 'laptop';
      return deviceIconSvg(guess);
    };

    const devices = () => {
      const src = tab === 'nextdns' ? nd?.devices : (ag?.devices || ag?.clients);
      return Array.isArray(src) ? src : [];
    };
    const isOn = (d) => tab === 'nextdns'
      ? d.nextdns_enabled !== false
      : Boolean(d.adguard_enabled ?? d.enabled ?? d.adguard);
    // Both backends report "LAN" as the fallback; present it as Ethernet.
    const connLabel = (t) => {
      const s = String(t || '');
      if (/^wi-?fi$/i.test(s)) return 'Wi-Fi';
      if (/^(ethernet|lan|wired)$/i.test(s)) return 'Ethernet';
      return s || 'Online';
    };
    // Never render the full NextDNS profile id; first 6 chars are enough to identify it.
    const maskProfile = (id) => (id ? `${String(id).slice(0, 6)}…` : '');
    const visible = () => devices().filter((d) => {
      if (devFilter === 'online' && !(d.online || isOn(d))) return false;
      if (!q) return true;
      const s = `${d.hostname || d.name || ''} ${d.ip || ''} ${d.mac || ''} ${d.conn_type || ''}`.toLowerCase();
      return s.includes(q.toLowerCase());
    });

    const load = async () => {
      const jobs = [loadIcons()];
      if (tab === 'adguard') {
        jobs.push(safeCall('luci.adguard_lan', 'getStatus').then((r) => { ag = r; }));
        jobs.push(safeCall('openhome', 'adguard_home_status').then((r) => { adgHome = r; }));
        jobs.push(safeCall('adguard-overview', 'get').then((r) => { ov = r; }));
      } else {
        jobs.push(safeCall('luci.adguard_lan', 'nextdnsStatus').then((r) => { nd = r; }));
      }
      await Promise.all(jobs);
      if (!ctx.alive()) return;
      render();
    };

    const render = () => {
      const hadFocus = document.activeElement && document.activeElement.id === 'ddf-q';
      const caret = hadFocus ? document.activeElement.selectionStart : null;
      const list = visible();
      const all = devices();
      const isNd = tab === 'nextdns';
      const ndInfo = nd?.nextdns || {};
      const isLocal = String(adgHome?.mode || ag?.adguard_mode || '') === 'local';
      const agHost = String(ag?.adguard_host || (isLocal ? (adgHome?.local_host || adgHome?.host) : adgHome?.vps_host) || '').trim();
      const agPort = Number(ag?.adguard_port || adgHome?.port) || (isLocal && agHost === '127.0.0.1' ? 5335 : 53);
      const isLanNode = isLocal && agHost !== '' && agHost !== '127.0.0.1';
      const agConfigured = Boolean(isLocal ? (isLanNode || adgHome?.local_installed) : (ag?.adguard_configured || adgHome?.vps_configured || agHost));
      const agServer = agConfigured && agHost ? agHost : 'Not configured';
      const bypassDns = nd?.bypass_dns || '—';
      const wgUp = Boolean(ag?.wg_up ?? adgHome?.wg_up);
      const dnsOk = Boolean(ag?.adguard_dns_ok || (isLocal ? (isLanNode ? adgHome?.reachable : adgHome?.local_running) : adgHome?.reachable));
      const nftNote = ag?.nft_rules_active ? ` · nftables (${ag.nft_elements || 0})` : '';

      const actions = isNd
        ? `<a class="btn sm" href="https://my.nextdns.io/" target="_blank" rel="noopener" title="Open the NextDNS portal in a new tab">${ico('ext')} Open NextDNS</a><button type="button" class="btn sm primary" id="ddf-sync" title="Re-apply the per-device DNS bypass rules">${ic('refresh')} Sync nftables</button>`
        : `<a class="btn sm" href="${esc(/^https?:\/\//i.test(String(ov?.admin_url || '')) ? ov.admin_url : 'http://adguard.lan')}" target="_blank" rel="noopener" title="Open the AdGuard Home dashboard in a new tab">${ico('ext')} Open ${esc(/^https?:\/\//i.test(String(ov?.admin_url || '')) ? String(ov.admin_url).replace(/^https?:\/\//i, '') : 'adguard.lan')}</a><button type="button" class="btn sm primary" id="ddf-sync" title="Re-apply the per-device nftables DNS redirect rules">${ic('refresh')} Sync nftables</button>`;

      const adgTiles = tiles([
        isLocal
          ? ['Local AdGuard', dnsOk ? 'Running' : (isLanNode ? 'Unreachable' : (adgHome?.local_installed ? 'Stopped' : 'Not installed')), `${agHost ? `${esc(agHost)}:${agPort}` : 'Local mode'}${isLanNode ? ' · LAN node' : ''}${nftNote}`]
          : ['WireGuard VPS tunnel', wgUp ? 'Connected' : 'Down', `${agConfigured ? (dnsOk ? `DNS ${esc(agServer)} OK` : `DNS ${esc(agServer)} unreachable`) : 'VPS IP not configured'}${ag?.handshake_age_sec != null ? ` · ${ag.handshake_age_sec}s ago` : ''}${nftNote}`],
        ['Protected devices', `${all.filter((d) => isOn(d)).length} / ${all.length}`, ag?.router_using_adguard ? 'Router upstream active' : `ONT DNS ${esc(ag?.ont_dns || '—')}`],
        ['Total DNS queries (24h)', Number(ov?.num_dns_queries || 0).toLocaleString(), `${isLocal ? (isLanNode ? `LAN node ${esc(agHost)}` : 'Local') : 'VPS'} ${esc(ov?.version || '')}`.trim()],
        ['Blocked ads/trackers', Number(ov?.num_blocked_filtering || 0).toLocaleString(), ov?.protection_enabled ? 'Protection on' : 'Paused'],
      ]);

      const ndTiles = tiles([
        ['NextDNS proxy', ndInfo.running ? 'Running' : 'Stopped', `${esc(ndInfo.listen || '127.0.0.1')}:${esc(String(ndInfo.port || 5053))}`],
        ['Active profile', ndInfo.profile ? `<code class="mono">${esc(maskProfile(ndInfo.profile))}</code>` : 'Not configured', ndInfo.active ? 'NextDNS is the router DNS' : 'Not the active DNS'],
        ['Protected devices', `${nd?.enabled || 0} / ${nd?.total || 0}`, 'Toggle a device off to bypass NextDNS'],
        ['Bypassed now', String(nd?.bypassed || 0), nd?.rules ? `${nd.rules} nft rules → ${esc(bypassDns)}` : `No rules · target ${esc(bypassDns)}`],
      ]);

      const emptyMsg = !isNd
        ? (!ag ? 'AdGuard LAN controller is not available on this router.'
          : all.length && !list.length
            ? (devFilter === 'online' ? 'No online or AdGuard-enabled devices match. Switch to All known devices to inspect offline devices.' : 'No devices match your search.')
            : 'No devices found in the AdGuard LAN controller.')
        : (!nd ? 'NextDNS device status is not available on this router.'
          : all.length && !list.length
            ? (devFilter === 'online' ? 'No online or NextDNS-protected devices match. Switch to All known devices to inspect offline devices.' : 'No devices match your search.')
            : 'No devices found.');

      el.innerHTML = `<div class="secwrap wf2 ddf">${head('Device DNS Filter', isNd
        ? 'Per-device NextDNS filtering through the shared router proxy — one profile, no per-device portal setup.'
        : isLocal
          ? `Per-device DNS routing through your local AdGuard Home${agHost ? ` (${esc(agHost)})` : ''}.`
          : 'Per-device DNS routing through your VPS AdGuard Home over WireGuard (wg_vps).', 'Security', actions)}
        <div class="ddf-tabs">${seg('data-ddf-tab', [['adguard', 'AdGuard'], ['nextdns', 'NextDNS']], tab)}</div>
        ${isNd && nd && !ndInfo.active ? `<div class="ddf-note"><b>NextDNS is not the active DNS right now.</b> Devices use the router's current provider; bypass rules still apply. Turn on NextDNS in <a href="#dns">DNS &amp; Ad Blocking</a> to filter with the profile above.</div>` : ''}
        ${isNd ? ndTiles : adgTiles}
        <div class="ddf-bar">
          <div class="grp">
            <button type="button" class="btn sm primary" id="ddf-all-on" title="${isNd ? 'Keep NextDNS filtering on for the devices shown' : 'Route the devices currently shown through AdGuard DNS'}">Enable all</button>
            <button type="button" class="btn sm" id="ddf-all-off" title="${isNd ? 'Bypass NextDNS for every known device' : 'Stop routing every device through AdGuard DNS'}">Disable all</button>
            <span class="hint sx-inline">${isNd ? `Bypass target <code class="mono">${esc(bypassDns)}</code>` : `Active server <code class="mono">${esc(agServer)}</code>`}</span>
          </div>
          <div class="grp ddf-search">
            <input type="search" class="cm-search" id="ddf-q" placeholder="Search device, IP, MAC…" aria-label="Search devices by name, IP or MAC" value="${esc(q)}">
          </div>
        </div>
        <div class="ddf-filterrow">
          ${seg('data-ddf-filter', [['online', 'Online / Enabled'], ['all', 'All known devices']], devFilter)}
          <span class="hint sx-inline">Showing ${list.length} of ${all.length} devices${devFilter === 'online' ? ' — offline devices are hidden until you choose All known devices' : ''}</span>
        </div>
        ${tbl(
          [['Device', 'minmax(200px,2fr)'], ['IP / Connection', '165px'], ['MAC', '155px'], [isNd ? 'NextDNS' : 'AdGuard DNS', '110px']],
          list.map((d) => {
            const on = isOn(d);
            const name = d.hostname || d.name || d.ip || d.mac;
            const hint = isNd
              ? (d.adguard_enabled
                ? 'Routed → AdGuard (takes precedence)'
                : (on ? 'Filtered by NextDNS' : `Bypass → ${esc(bypassDns)}`))
              : (on ? `Routed → ${esc(agServer)}` : `ONT ${esc(ag?.ont_dns || 'Direct')}`);
            const attrs = isNd
              ? `data-nd-mac="${esc(d.mac || '')}" data-nd-name="${esc(name)}"`
              : `data-ag-mac="${esc(d.mac || '')}" data-ag-ip="${esc(d.ip || '')}" data-ag-name="${esc(name)}"`;
            return [
              `<div class="cname"><div class="devicon">${iconFor(d)}</div><div><b>${esc(name)}</b><span>${d.online ? bd(connLabel(d.conn_type), d.conn_type === 'Wi-Fi' ? 'good' : '') : bd('Offline')} ${d.is_static ? bd('Static') : ''}</span></div></div>`,
              `<span class="mono">${esc(d.ip || 'No IP')}</span><div class="hint">${hint}</div>`,
              `<span class="mono">${esc(d.mac || '—')}</span>`,
              tg(on, '', name, attrs),
            ];
          }),
          emptyMsg
        )}</div>`;

      const qEl = el.querySelector('#ddf-q');
      if (qEl && hadFocus) { qEl.focus(); try { qEl.setSelectionRange(caret, caret); } catch { /* ignore */ } }
      qEl?.addEventListener('input', (e) => { q = e.target.value; render(); });

      el.querySelectorAll('[data-ddf-tab]').forEach((b) => {
        b.onclick = () => {
          const next = b.dataset.ddfTab === 'nextdns' ? 'nextdns' : 'adguard';
          if (next === tab) return;
          tab = next; q = ''; devFilter = 'online';
          el.querySelector('[data-ddf-tab]')?.focus?.();
          load();
        };
      });
      el.querySelectorAll('[data-ddf-filter]').forEach((b) => {
        b.onclick = () => { devFilter = b.dataset.ddfFilter; render(); };
      });

      el.querySelector('#ddf-sync')?.addEventListener('click', async (e) => {
        const b = e.currentTarget;
        b.disabled = true;
        try {
          const r = isNd
            ? await ubusCall('luci.adguard_lan', 'nextdnsSync', {})
            : await safeCall('luci.adguard_lan', 'sync');
          if (r && r.success === false) throw new Error(r.error || 'Sync rejected');
          toast(isNd ? `NextDNS nftables synced (${r?.rules ?? 0} bypass rules)` : 'AdGuard LAN nftables synced');
          load();
        } catch (err) {
          toast(`Failed: ${err.message}`);
          b.disabled = false;
        }
      });

      el.querySelector('#ddf-all-on')?.addEventListener('click', async () => {
        try {
          if (isNd) {
            const devList = list.map((d) => ({ mac: d.mac })).filter((d) => d.mac);
            const r = await ubusCall('luci.adguard_lan', 'nextdnsEnableBulk', { devices: devList });
            if (r && r.success === false) throw new Error(r.error || 'Enable all rejected');
            toast(`NextDNS filtering on for ${devList.length} shown devices`);
          } else {
            const devList = list.filter((d) => d.mac && d.ip).map((d) => ({ mac: d.mac, ip: d.ip, name: d.hostname || d.name || 'device' }));
            await ubusCall('luci.adguard_lan', 'enableBulk', { devices: devList });
            toast(`Enabled AdGuard DNS for ${devList.length} shown LAN devices`);
          }
          load();
        } catch (err) {
          toast(`Failed: ${err.message}`);
        }
      });

      el.querySelector('#ddf-all-off')?.addEventListener('click', async () => {
        try {
          const r = isNd
            ? await ubusCall('luci.adguard_lan', 'nextdnsDisableAll', {})
            : await ubusCall('luci.adguard_lan', 'disableAll', {});
          if (r && r.success === false) throw new Error(r.error || 'Disable all rejected');
          toast(isNd ? 'NextDNS bypassed for the known devices' : 'Disabled per-device AdGuard redirection');
          load();
        } catch (err) {
          toast(`Failed: ${err.message}`);
        }
      });

      el.querySelectorAll('[data-ag-mac]').forEach((inpEl) => {
        inpEl.onchange = async () => {
          const en = inpEl.checked;
          try {
            const res = await ubusCall('luci.adguard_lan', 'toggleDevice', {
              mac: inpEl.dataset.agMac,
              ip: inpEl.dataset.agIp,
              name: inpEl.dataset.agName || 'device',
              enable: en ? '1' : '0',
            });
            if (res && res.success === false) throw new Error(res.error || 'Toggle rejected');
            toast(en ? `${inpEl.dataset.agName} routed to AdGuard` : `${inpEl.dataset.agName} bypassed AdGuard`);
            load();
          } catch (err) {
            toast(`Failed: ${err.message}`);
            inpEl.checked = !en;
          }
        };
      });
      el.querySelectorAll('[data-nd-mac]').forEach((inpEl) => {
        inpEl.onchange = async () => {
          const en = inpEl.checked;
          try {
            const res = await ubusCall('luci.adguard_lan', 'nextdnsToggle', {
              mac: inpEl.dataset.ndMac,
              enable: en ? '1' : '0',
            });
            if (res && res.success === false) throw new Error(res.error || 'Toggle rejected');
            toast(en ? `${inpEl.dataset.ndName} filtered by NextDNS` : `${inpEl.dataset.ndName} bypasses NextDNS`);
            load();
          } catch (err) {
            toast(`Failed: ${err.message}`);
            inpEl.checked = !en;
          }
        };
      });
    };

    await load();
  };
  register('adguard-lan', mountDeviceDns);
  // New bookmark name; the old #adguard-lan hash keeps working.
  register('device-dns', mountDeviceDns);

  // 2. VPN & TAILSCALE
  const mountVpn = (defaultTab = 'wg') => async (el, ctx) => {
    let tab = defaultTab;
    const load = async () => {
      const [wgListRes, wgVpsRes, tsStat, ovpnCfg] = await Promise.all([
        tab === 'wg' ? safeCall('openhome', 'wg_list') : null,
        tab === 'wg' ? safeCall('openhome', 'wg_vps_status') : null,
        tab === 'ts' ? fileExec('tailscale', ['status', '--json']).catch(() => null) : null,
        tab === 'ovpn' ? safeUci('openvpn') : null,
      ]);
      if (!ctx.alive()) return;

      let body = '';
      if (tab === 'wg') {
        const tunnels = Array.isArray(wgListRes?.tunnels) ? wgListRes.tunnels : [];
        const wgVps = wgVpsRes && typeof wgVpsRes === 'object' ? wgVpsRes : {};
        const upCount = tunnels.filter((t) => t.up).length;
        const adg = tunnels.find((t) => t.managed || t.name === 'wg_vps');
        const vpsConfigured = Boolean(wgVps.configured || adg);
        const vpsUp = Boolean(wgVps.up || adg?.up);
        const vpsEndpoint = wgVps.endpoint || adg?.endpoint || '';
        const fmtAge = (s) => {
          const n = Number(s);
          if (!Number.isFinite(n) || n < 0) return null;
          if (n < 90) return `${Math.round(n)}s ago`;
          if (n < 5400) return `${Math.round(n / 60)}m ago`;
          return `${(n / 3600).toFixed(1)}h ago`;
        };
        const statLine = (t) => {
          const hs = fmtAge(t.handshake_age_sec);
          const parts = [];
          if (t.up) parts.push(bd('Connected', 'good'));
          else parts.push(bd(t.enabled ? 'Starting' : 'Off'));
          if (hs) parts.push(`handshake ${hs}`);
          if (t.rx_bytes != null || t.tx_bytes != null) parts.push(`↓ ${fmtBytes(t.rx_bytes || 0)} · ↑ ${fmtBytes(t.tx_bytes || 0)}`);
          return parts.map((x) => `<span>${x}</span>`).join('');
        };
        const wgVpsBadge = wgVps.configured
          ? bd(wgVps.up ? 'Configured · Up' : (wgVps.enabled ? 'Configured · Starting' : 'Configured · Off'), wgVps.up ? 'good' : 'warn')
          : bd('Not configured', 'warn');
        const wgVpsStatusBits = [];
        if (wgVps.configured) {
          if (wgVps.addresses) wgVpsStatusBits.push(`<span class="mono">${esc(wgVps.addresses)}</span>`);
          if (wgVps.endpoint) wgVpsStatusBits.push(`endpoint <span class="mono">${esc(wgVps.endpoint)}</span>`);
          const hsText = fmtAge(wgVps.handshake_age_sec);
          if (hsText) wgVpsStatusBits.push(`handshake ${hsText}`);
          wgVpsStatusBits.push(wgVps.firewall_configured ? 'firewall zone ready' : 'firewall not set up');
          if (!wgVps.private_key_set) wgVpsStatusBits.push('private key missing');
        }
        body = `${tiles([
          ['WireGuard tunnels', String(tunnels.length), `${upCount} connected now`],
          ['Private keys', 'On router', 'Never shown to the browser'],
          ['AdGuard VPS link', vpsConfigured ? (vpsUp ? 'Up' : 'Down') : 'Not configured', vpsConfigured
            ? `wg_vps${vpsEndpoint ? ` · <span class="mono">${esc(vpsEndpoint)}</span>` : ''}${wgVps.firewall_configured ? ' · firewall ready' : ''}`
            : 'Configure wg_vps below'],
        ])}
        ${panel('VPN tunnels', tunnels.length ? tunnels.map((t) => `
          <div class="vpn-row">
            <div class="vpn-meta"><b><i class="oh-led ${t.up ? 'up' : t.enabled ? 'warn' : 'off'}" aria-hidden="true"></i>${esc(t.name)}</b> ${t.up ? '<span class="oh-vpn-flow"><i></i>Live</span>' : ''} ${t.managed || t.readonly ? bd(t.managed ? 'AdGuard VPS' : 'Managed', 'warn') : ''}
              <div class="hint">${esc(t.addresses || 'No address')}${t.endpoint ? ` · <span class="mono">${esc(t.endpoint)}</span>` : ''} · ${t.peers} peer${t.peers === 1 ? '' : 's'}</div>
              <div class="hint vpn-stat">${statLine(t)}</div>
            </div>
            ${t.readonly ? `<span class="hint vpn-ro">${ico('lock')}<span>Read-only<br>Managed tunnel</span></span>` : tg(Boolean(t.enabled), t.up ? 'Connected' : (t.enabled ? 'Starting' : 'Off'), `Tunnel ${t.name}`, `data-wgt="${esc(t.name)}"`)}
          </div>`).join('') : `<div class="empty">No WireGuard tunnels configured yet. Configure wg_vps or import a .conf file below.</div>`)}
        ${panel('AdGuard VPS tunnel (wg_vps)', `
          <p class="hint sx-lead">${wgVps.configured
            ? `Connect the router to your VPS WireGuard endpoint. Settings are saved in <code>/etc/config/network</code>; private keys stay on the router and are never shown again.`
            : 'Enter the WireGuard details for your VPS, or import its .conf file. The tunnel carries DNS to your AdGuard Home VPS.'}</p>
          ${wgVpsStatusBits.length ? `<p class="hint sx-lead">${wgVpsBadge} ${wgVpsStatusBits.join(' · ')}</p>` : ''}
          <div class="wgv-form">
            ${row('Interface address(es)', `<input class="ctl mono" id="wv-addr" type="text" value="${esc(wgVps.addresses || '')}" placeholder="10.8.0.2/32" autocomplete="off" spellcheck="false" aria-label="wg_vps interface address in CIDR form">`, 'Comma or space separated CIDR addresses for wg_vps.')}
            ${row('Listen port', `<input class="ctl mono" id="wv-lp" type="number" min="0" max="65535" value="${esc(wgVps.listen_port ? String(wgVps.listen_port) : '')}" placeholder="51820" aria-label="wg_vps listen port">`, 'Optional. Leave blank unless your VPS restricts the port.')}
            ${row('VPS private key', `<input class="ctl mono" id="wv-priv" type="password" value="" placeholder="${wgVps.private_key_set ? 'Saved — leave blank to keep' : 'Private key from the VPS'}" autocomplete="off" spellcheck="false" aria-label="wg_vps private key">`, 'Never displayed again after saving.')}
            ${row('VPS public key', `<input class="ctl mono" id="wv-pub" type="text" value="${esc(wgVps.peer_public_key || '')}" placeholder="VPS WireGuard public key" autocomplete="off" spellcheck="false" aria-label="VPS WireGuard public key">`)}
            ${row('Preshared key', `<input class="ctl mono" id="wv-psk" type="password" value="" placeholder="${wgVps.preshared_key_set ? 'Saved — leave blank to keep' : 'Optional preshared key'}" autocomplete="off" spellcheck="false" aria-label="Optional preshared key">`, 'Optional. Saved on the router only.')}
            ${row('Endpoint host', `<input class="ctl mono" id="wv-host" type="text" value="${esc(wgVps.endpoint_host || '')}" placeholder="vps.example.com or 203.0.113.10" autocomplete="off" spellcheck="false" aria-label="VPS endpoint host or IP">`)}
            ${row('Endpoint port', `<input class="ctl mono" id="wv-port" type="number" min="1" max="65535" value="${esc(String(wgVps.endpoint_port || 51820))}" placeholder="51820" aria-label="VPS endpoint port">`)}
            ${row('Allowed IPs', `<input class="ctl mono" id="wv-allowed" type="text" value="${esc(wgVps.allowed_ips || '')}" placeholder="10.8.0.0/24 or 203.0.113.10/32" autocomplete="off" spellcheck="false" aria-label="Allowed IPs routed through wg_vps">`, 'Installed as routes through wg_vps. For AdGuard DNS only (keeping WAN failover), use the VPS subnet or AdGuard IP/32, not 0.0.0.0/0.')}
            ${row('Persistent keepalive', `<input class="ctl mono" id="wv-ka" type="number" min="0" max="65535" value="${esc(String(wgVps.persistent_keepalive || 25))}" placeholder="25" aria-label="PersistentKeepalive seconds">`, 'Seconds between keepalive packets; 25 is typical behind NAT.')}
            ${row('Firewall setup', tg(true, '', 'Configure firewall zone and LAN forwarding', 'id="wv-fw"'), 'Adds wg_vps to the vpn firewall zone with LAN → VPN forwarding and masquerade.')}
          </div>
          <div class="form-actions"><button type="button" class="btn primary" id="wv-save">${ic('check')} Save &amp; apply wg_vps</button></div>
        `)}
        ${panel('Import .conf into wg_vps', `
          <p class="hint sx-lead">Importing replaces the wg_vps tunnel settings above and a single [Peer] entry. The private key and preshared key are stored on the router only. Your other imported tunnels are not changed.</p>
          <label class="drop" id="wv-drop">
            <input type="file" id="wv-file" accept=".conf,text/plain" hidden>
            <b id="wv-lbl">Choose a WireGuard <code>.conf</code> file for the VPS</b>
            <span>Fills wg_vps with the interface address, endpoint, keys and firewall/routing setup.</span>
          </label>
          <div class="form-actions"><button type="button" class="btn primary" id="wv-import" disabled>Import wg_vps</button></div>
        `)}
        ${panel('Import another tunnel', `
          <p class="hint sx-lead">Choose the file from your VPN provider. The router reads the keys and makes a new tunnel. Your AdGuard tunnel is not changed.</p>
          <label class="drop" id="wg-drop">
            <input type="file" id="wg-file" accept=".conf,text/plain" hidden>
            <b id="wg-lbl">Click or drop a WireGuard <code>.conf</code> file</b>
            <span>One file makes one tunnel. Turn it on only when you need it.</span>
          </label>
          <div class="form-actions"><button type="button" class="btn primary" id="wg-go" disabled>Import tunnel</button></div>
        `)}
        ${adv('Advanced', tunnels.length ? tunnels.map((t) => row(t.name, `<span class="mono">${esc(t.addresses || '—')}</span>`, `${t.up ? 'up' : 'down'} · ${t.peers} peer(s)${t.endpoint ? ` · <span class="mono">${esc(t.endpoint)}</span>` : ''}${fmtAge(t.handshake_age_sec) ? ` · handshake ${fmtAge(t.handshake_age_sec)}` : ''}${t.rx_bytes != null || t.tx_bytes != null ? ` · ↓ ${fmtBytes(t.rx_bytes || 0)} ↑ ${fmtBytes(t.tx_bytes || 0)}` : ''}${t.managed ? ' · AdGuard VPS (editable above)' : t.readonly ? ' · Managed (read-only)' : ''}`)).join('') : '<div class="hint">No tunnels.</div>')}`;
      } else if (tab === 'ts') {
        let ts = null;
        try { if (tsStat?.stdout) ts = JSON.parse(tsStat.stdout); } catch {}
        const self = ts?.Self || {};
        const state = ts?.BackendState || (tsStat ? 'Stopped' : 'Not installed');
        body = panel('Tailscale Mesh VPN', !tsStat
          ? `<p class="sx-p">Install <code>tailscale</code> in <a href="#software">Software</a> (or run <code>apk add tailscale</code> on the router) to join your Tailnet without opening inbound router ports.</p>`
          : `${kv([
              ['Backend state', bd(state, state === 'Running' ? 'good' : 'warn')],
              ['Node name', esc(self.HostName || 'router')],
              ['Tailscale IP', `<span class="mono">${esc((self.TailscaleIPs || []).join(', ') || '—')}</span>`],
              ['Tailnet', esc(ts?.CurrentTailnet?.Name || '—')],
              ['Login URL', ts?.AuthURL ? `<a href="${esc(ts.AuthURL)}" target="_blank" rel="noopener">Authenticate in Tailscale</a>` : 'Authenticated'],
            ])}
            <div class="acts2 sx-top">
              <button type="button" class="btn primary sm" id="ts-up">Connect</button>
              <button type="button" class="btn sm" id="ts-dn">Disconnect</button>
            </div>`);
      } else {
        const list = Object.entries(ovpnCfg || {}).filter(([, v]) => v?.['.type'] === 'openvpn').map(([id, v]) => ({ id, ...v }));
        body = tbl(
          [['Instance', '1.4fr'], ['Config / Role', '1.4fr'], ['Enabled', '90px']],
          list.map((o) => [
            `<b>${esc(o.id)}</b>`,
            `<span class="mono">${esc(o.config || o.dev || 'tun0')}</span>`,
            tg(String(o.enabled || '0') === '1', '', o.id, `data-ovpn="${esc(o.id)}"`),
          ]),
          'No OpenVPN profiles configured in /etc/config/openvpn.'
        );
      }

      el.innerHTML = `<div class="secwrap wf2">${head('VPN & Private Tunnels', 'Manage WireGuard, Tailscale, and OpenVPN connections.', 'Security',
        seg('data-vpn', [['wg', 'WireGuard'], ['ts', 'Tailscale'], ['ovpn', 'OpenVPN']], tab))}
        ${body}</div>`;

      el.querySelectorAll('[data-vpn]').forEach((b) => { b.onclick = () => { tab = b.dataset.vpn; load(); }; });
      el.querySelectorAll('[data-wgt]').forEach((c) => {
        c.onchange = async () => {
          const name = c.dataset.wgt;
          const on = c.checked;
          c.disabled = true;
          try {
            const r = await ubusCall('openhome', 'wg_toggle', { name, on });
            if (!r?.ok) throw new Error(r?.error || 'Toggle failed');
            toast(`${name} ${on ? 'on' : 'off'}`);
            setTimeout(load, 900);
          } catch (err) {
            c.checked = !on;
            c.disabled = false;
            toast(`Failed: ${err.message}`);
          }
        };
      });
      let wgFile = null;
      const wgFileEl = el.querySelector('#wg-file');
      if (wgFileEl) {
        wgFileEl.onchange = (e) => {
          wgFile = e.target.files?.[0] || null;
          if (wgFile) {
            el.querySelector('#wg-lbl').textContent = wgFile.name;
            el.querySelector('#wg-go').disabled = false;
          }
        };
        el.querySelector('#wg-go').onclick = async (e) => {
          if (!wgFile) return;
          const b = e.currentTarget;
          b.disabled = true;
          b.textContent = 'Importing…';
          try {
            await uploadToTmp(wgFile, '/tmp/openhome-wg-import.conf');
            const name = wgFile.name.replace(/\.conf$/i, '');
            const r = await ubusCall('openhome', 'wg_import', { path: '/tmp/openhome-wg-import.conf', name });
            if (!r?.ok) throw new Error(r?.error || 'Import failed');
            toast(`Tunnel ${r.name} imported`);
            load();
          } catch (err) {
            b.disabled = false;
            b.textContent = 'Import tunnel';
            toast(`Failed: ${err.message}`);
          }
        };
      }
      let wvFile = null;
      const wvFileEl = el.querySelector('#wv-file');
      if (wvFileEl) {
        wvFileEl.onchange = (e) => {
          wvFile = e.target.files?.[0] || null;
          if (wvFile) {
            el.querySelector('#wv-lbl').textContent = wvFile.name;
            el.querySelector('#wv-import').disabled = false;
          }
        };
        el.querySelector('#wv-import').onclick = async (e) => {
          if (!wvFile) return;
          const b = e.currentTarget;
          b.disabled = true;
          b.textContent = 'Importing…';
          try {
            await uploadToTmp(wvFile, '/tmp/openhome-wg-vps-import.conf');
            const setupFirewall = Boolean(el.querySelector('#wv-fw')?.checked);
            const r = await ubusCall('openhome', 'wg_vps_import', { path: '/tmp/openhome-wg-vps-import.conf', setup_firewall: setupFirewall });
            if (!r?.ok) throw new Error(r?.error || 'Import failed');
            toast('wg_vps imported');
            load();
          } catch (err) {
            b.disabled = false;
            b.textContent = 'Import wg_vps';
            toast(`Failed: ${err.message}`);
          }
        };
      }
      el.querySelector('#wv-save')?.addEventListener('click', async (e) => {
        const b = e.currentTarget;
        const val = (id) => String(el.querySelector(id)?.value ?? '').trim();
        const old = b.innerHTML;
        b.disabled = true;
        b.textContent = 'Saving…';
        try {
          const r = await ubusCall('openhome', 'wg_vps_save', {
            addresses: val('#wv-addr'),
            listen_port: Number(val('#wv-lp') || 0),
            private_key: val('#wv-priv'),
            peer_public_key: val('#wv-pub'),
            preshared_key: val('#wv-psk'),
            endpoint_host: val('#wv-host'),
            endpoint_port: Number(val('#wv-port') || 51820),
            allowed_ips: val('#wv-allowed'),
            persistent_keepalive: Number(val('#wv-ka') || 0),
            setup_firewall: Boolean(el.querySelector('#wv-fw')?.checked),
          });
          if (!r?.ok) throw new Error(r?.error || 'Save failed');
          toast('wg_vps saved');
          load();
        } catch (err) {
          b.disabled = false;
          b.innerHTML = old;
          toast(`Failed: ${err.message}`);
        }
      });
      el.querySelector('#ts-up')?.addEventListener('click', async () => { await fileExec('tailscale', ['up']); toast('Tailscale connecting…'); load(); });
      el.querySelector('#ts-dn')?.addEventListener('click', async () => { await fileExec('tailscale', ['down']); toast('Tailscale disconnected'); load(); });
      el.querySelectorAll('[data-ovpn]').forEach((c) => {
        c.onchange = async () => {
          await uciSet('openvpn', c.dataset.ovpn, { enabled: c.checked ? '1' : '0' });
          await uciCommit('openvpn');
          await fileExec('/etc/init.d/openvpn', ['restart']).catch(() => null);
          toast(`OpenVPN ${c.dataset.ovpn} updated`);
        };
      });
    };
    await load();
  };
  register('vpn', mountVpn('wg'));
  register('tailscale', mountVpn('ts'));

  // 3. FIREWALL & SECURITY (Firewall / Port Forward / UPnP / DMZ)
  // #portfwd, #upnp and #dmz open the matching tab of Firewall (advanced).
  const SEC_TABS = { portfwd: 'pf', upnp: 'upnp', dmz: 'dmz' };
  const mountSecurity = (defaultTab = 'fw') => async (el, ctx) => {
    let tab = SEC_TABS[location.hash.replace(/^#/, '').split('?')[0]] || defaultTab;
    const load = async () => {
      const [fwCfg, upnpCfg] = await Promise.all([
        safeUci('firewall'),
        tab === 'upnp' ? uciGet('upnpd').then((r) => r?.values ?? r ?? {}).catch(() => null) : Promise.resolve(null),
      ]);
      if (!ctx.alive()) return;

      const entries = Object.entries(fwCfg);
      const defaults = entries.find(([, v]) => v?.['.type'] === 'defaults')?.[1] || {};
      const zones = entries.filter(([, v]) => v?.['.type'] === 'zone').map(([id, v]) => ({ id, ...v }));
      const rules = entries.filter(([, v]) => v?.['.type'] === 'rule' && !String(v.name || '').startsWith('JIO_PC_')).map(([id, v]) => ({ id, ...v }));
      const isDmzName = (n) => /^JIO_DMZ(_\d+)?$/.test(String(n || ''));
      const redirects = entries.filter(([, v]) => v?.['.type'] === 'redirect' && !isDmzName(v.name)).map(([id, v]) => ({ id, ...v }));
      const dmzNum = (v) => (v.name === 'JIO_DMZ' ? 1 : parseInt(String(v.name).replace('JIO_DMZ_', ''), 10) || 1);
      const dmzEntries = entries
        .filter(([, v]) => v?.['.type'] === 'redirect' && isDmzName(v.name))
        .map(([id, v]) => ({ id, ...v }))
        .sort((a, b) => dmzNum(a) - dmzNum(b));

      let body = '';
      let dmzRowFn = null;
      if (tab === 'fw') {
        body = `${panel('Global Firewall Policy (fw4 / nftables)', `
            ${kv([
              ['SYN flood protection', bd(String(defaults.synflood_protect ?? defaults.syn_flood ?? '1') === '1' ? 'Active' : 'Off', 'good')],
              ['Input policy', esc(defaults.input || 'REJECT')],
              ['Forward policy', esc(defaults.forward || 'REJECT')],
            ])}
          `, `<button type="button" class="btn sm" id="fw-rel">${ic('refresh')} Reload Firewall</button>`)}
          ${panel('Zones', tbl(
            [['Zone', '120px'], ['Input', '100px'], ['Output', '100px'], ['Forward', '100px'], ['Masquerade', '100px']],
            zones.map((z) => [`<b>${esc(z.name || z.id)}</b>`, esc(z.input || '—'), esc(z.output || '—'), esc(z.forward || '—'), z.masq === '1' ? bd('NAT On', 'good') : '—'])
          ))}
          ${tbl(
            [['Rule', '1.4fr'], ['Match', '1.4fr'], ['Target', '100px'], ['Enabled', '80px']],
            rules.slice(0, 30).map((r) => [
              `<b>${esc(r.name || r.id)}</b>`,
              `<span class="mono">${esc(r.src || '*')} → ${esc(r.dest || 'router')} ${r.dest_port ? `:${r.dest_port}` : ''}</span>`,
              bd(r.target || 'ACCEPT', r.target === 'DROP' || r.target === 'REJECT' ? 'crit' : 'good'),
              tg(String(r.enabled ?? '1') !== '0', '', r.name || r.id, `data-fwr="${esc(r.id)}"`),
            ]),
            'No custom traffic rules.'
          )}${rules.length > 30 ? `<p class="hint sx-inline">Showing the first 30 of ${rules.length} rules.</p>` : ''}`;
      } else if (tab === 'pf') {
        body = `${panel('Port Forwarding Rules', `<div class="sx-toolbar">
            <span class="hint sx-inline">Expose a local server port on the internet via NAT DNAT rules.</span>
            <button type="button" class="btn sm primary" id="pf-add">${ic('plus')} Add Port Forward</button>
          </div>
          ${tbl(
            [['Name', '1.2fr'], ['Protocol', '90px'], ['External Port', '120px'], ['Internal Target', '1.4fr'], ['Active', '76px'], ['', '48px']],
            redirects.map((r) => [
              `<b>${esc(r.name || r.id)}</b>`,
              esc((Array.isArray(r.proto) ? r.proto.join('+') : r.proto || 'tcp udp').toUpperCase()),
              `<span class="mono">${esc(r.src_dport || '*')}</span>`,
              `<span class="mono">${esc(r.dest_ip || '')}:${esc(r.dest_port || r.src_dport || '')}</span>`,
              tg(String(r.enabled ?? '1') !== '0', '', r.name || r.id, `data-fwr="${esc(r.id)}"`),
              iconBtn('trash', `Delete port forward ${r.name || r.id}`, `data-pf-del="${esc(r.id)}"`, 'bordered danger'),
            ]),
            'No port forwarding rules active.'
          )}`)}`;
      } else if (tab === 'upnp') {
        const upnpEntry = upnpCfg ? Object.entries(upnpCfg).find(([, v]) => v?.['.type'] === 'upnpd') : null;
        const en = String(upnpEntry?.[1]?.enabled || upnpEntry?.[1]?.enable_upnp || '0') === '1';
        const sec = upnpEntry?.[1]?.secure_mode === undefined ? true : String(upnpEntry[1].secure_mode) === '1';
        body = !upnpCfg
          ? panel('UPnP not installed', `<p class="sx-p">Install <code>miniupnpd</code> in <a href="#software">Software</a> to allow automatic game/console port mapping. On this firmware packages come from <code>apk</code>, for example <code>apk add miniupnpd-nftables</code> (check the exact name with <code>apk search miniupnpd</code>).</p>`)
          : panel('UPnP & NAT-PMP Service', `
              ${row('Enable UPnP / NAT-PMP', tg(en, en ? 'Active' : 'Disabled', 'UPnP', 'id="up-en"'))}
              ${row('Secure mode', tg(sec, 'Only allow apps to forward ports to their own IP', 'Secure UPnP', 'id="up-sec"'))}
              ${acts('js-upnp-save', 'Save UPnP settings', false, '')}
            `);
      } else {
        const en = dmzEntries.length ? String(dmzEntries[0].enabled ?? '1') === '1' : false;
        dmzRowFn = (ip, i, n) => `
          <div class="dmz-row"><span class="dmz-n mono" aria-hidden="true">${i + 1}.</span>${inp(ip || '', '192.168.1.100', 'text', `inputmode="decimal" autocomplete="off" aria-label="DMZ IPv4 address ${i + 1}"`)}<span class="dmz-ctl">${iconBtn('up', `Move DMZ IP ${i + 1} up (higher priority)`, `data-dmz-up="${i}" ${i === 0 ? 'disabled' : ''}`, 'bordered')}${iconBtn('down', `Move DMZ IP ${i + 1} down`, `data-dmz-down="${i}" ${i >= n - 1 ? 'disabled' : ''}`, 'bordered')}${iconBtn('trash', `Remove DMZ IP ${i + 1}`, `data-dmz-del="${i}"`, 'bordered danger')}</span></div>`;
        const dmzIps0 = dmzEntries.length ? dmzEntries.map((d) => d.dest_ip || '') : [''];
        const dmzList = dmzIps0.map((ip, i) => dmzRowFn(ip, i, dmzIps0.length)).join('');
        body = panel('DMZ Host', `
          <p class="hint sx-lead">Forwards all unsolicited inbound WAN ports to trusted LAN host(s) below. Only use when specific Port Forwarding isn\'t sufficient — a DMZ host is exposed to the whole internet.</p>
          ${row('Enable DMZ', tg(en, en ? 'Forwarding all ports' : 'Disabled', 'DMZ', 'id="dmz-en"'))}
          ${row('DMZ internal IPv4', `<div class="dmz-list" id="dmz-list">${dmzList}</div><button type="button" class="btn sm sx-add" id="dmz-add">${ic('plus')} Add another DMZ IP</button>`, 'Stored as ordered fw4 redirects: JIO_DMZ, JIO_DMZ_2, JIO_DMZ_3… Clearing all IPs and saving removes the DMZ rules.')}
          ${adv('How multiple DMZ IPs behave (fw4)', `<p class="hint sx-inline">Each entry becomes a catch-all DNAT redirect in <code>/etc/config/firewall</code> (WAN → LAN, all protocols and ports), evaluated in list order. Under fw4/nftables the <b>first enabled matching redirect wins</b> for each unsolicited inbound flow, so traffic goes to the first DMZ IP only — later entries are ordered standbys, not load-balancing, and one connection is never split across hosts. To send different ports to different hosts, use specific Port Forwards instead. Reordering the list here reorders the rules on save.</p>`)}
          ${acts('js-dmz-save', 'Save & Reload Firewall', false, '')}
        `);
      }

      el.innerHTML = `<div class="secwrap wf2">${head('Firewall (advanced)', 'The technical firewall: policy, zones, rules, port forwards, UPnP and DMZ.', 'Security',
        seg('data-sec', [['fw', 'Firewall'], ['pf', 'Port Forwards'], ['upnp', 'UPnP'], ['dmz', 'DMZ']], tab))}
        ${body}</div>`;

      el.querySelectorAll('[data-sec]').forEach((b) => { b.onclick = () => { tab = b.dataset.sec; load(); }; });
      el.querySelector('#fw-rel')?.addEventListener('click', async () => { await fileExec('/etc/init.d/firewall', ['reload']); toast('Firewall reloaded'); });
      el.querySelectorAll('[data-fwr]').forEach((c) => {
        c.onchange = async () => {
          await uciSet('firewall', c.dataset.fwr, { enabled: c.checked ? '1' : '0' });
          await uciCommit('firewall');
          await fileExec('/etc/init.d/firewall', ['reload']).catch(() => null);
          toast('Firewall rule updated');
        };
      });
      el.querySelector('#pf-add')?.addEventListener('click', async () => {
        const dump = await safeCall('network.interface', 'dump');
        const lanAddr = (dump?.interface || []).find((i) => i.interface === 'lan')?.['ipv4-address']?.[0]?.address || '';
        const lanPrefix = /^\d+\.\d+\.\d+\.\d+$/.test(lanAddr) ? `${lanAddr.split('.').slice(0, 3).join('.')}.` : '';
        openModal(
          'Add Port Forward',
          `${row('Rule name', inp('', 'Minecraft Server', 'text', 'id="pf-n"'))}
           ${row('Protocol', sel([['tcp udp', 'TCP + UDP'], ['tcp', 'TCP only'], ['udp', 'UDP only']], 'tcp udp', 'id="pf-pr"'))}
           ${row('External port', inp('', '25565', 'text', 'id="pf-ext"'))}
           ${row('Internal IPv4', inp(lanPrefix, lanPrefix ? `${lanPrefix}50` : 'LAN IPv4 address', 'text', 'id="pf-ip"'))}
           ${row('Internal port', inp('', '25565', 'text', 'id="pf-int"'))}`,
          `<button type="button" class="btn m-close">Cancel</button><button type="button" class="btn primary m-save">Save rule</button>`,
          (host, close) => {
            host.querySelector('.m-save').onclick = async () => {
              const name = host.querySelector('#pf-n').value.trim() || 'Forward';
              const proto = host.querySelector('#pf-pr').value.split(' ');
              const src_dport = host.querySelector('#pf-ext').value.trim();
              const dest_ip = host.querySelector('#pf-ip').value.trim();
              const dest_port = host.querySelector('#pf-int').value.trim() || src_dport;
              if (!src_dport || !dest_ip) { toast('External port and internal IP are required'); return; }
              await uciAdd('firewall', 'redirect', undefined, { name, src: 'wan', dest: 'lan', proto, src_dport, dest_ip, dest_port, target: 'DNAT', enabled: '1' });
              await uciCommit('firewall');
              await fileExec('/etc/init.d/firewall', ['reload']).catch(() => null);
              toast('Port forward added');
              close();
              load();
            };
          }
        );
      });
      el.querySelectorAll('[data-pf-del]').forEach((b) => {
        b.onclick = () => confirmModal('Delete port forward', 'Remove this DNAT rule from the fw4 firewall?', 'Delete', true, async () => {
          await uciDelete('firewall', b.dataset.pfDel);
          await uciCommit('firewall');
          await fileExec('/etc/init.d/firewall', ['reload']).catch(() => null);
          toast('Rule removed');
          load();
        });
      });
      el.querySelector('.js-upnp-save')?.addEventListener('click', async () => {
        const upnpEntry = Object.entries(upnpCfg || {}).find(([, v]) => v?.['.type'] === 'upnpd');
        const id = upnpEntry?.[0] || 'config';
        const en = el.querySelector('#up-en').checked ? '1' : '0';
        const sec = el.querySelector('#up-sec').checked ? '1' : '0';
        await uciSet('upnpd', id, { enabled: en, enable_upnp: en, secure_mode: sec });
        await uciCommit('upnpd');
        await fileExec('/etc/init.d/miniupnpd', [en === '1' ? 'restart' : 'stop']).catch(() => null);
        toast('UPnP settings saved');
      });
      const dmzListEl = el.querySelector('#dmz-list');
      const readDmzIps = () => (dmzListEl ? [...dmzListEl.querySelectorAll('input')].map((i) => i.value.trim()) : []);
      const paintDmz = (ips) => {
        if (!dmzListEl) return;
        const list = ips.length ? ips : [''];
        dmzListEl.innerHTML = list.map((ip, i) => dmzRowFn(ip, i, list.length)).join('');
        dmzListEl.querySelectorAll('[data-dmz-del]').forEach((b) => {
          b.onclick = () => { const cur = readDmzIps(); cur.splice(Number(b.dataset.dmzDel), 1); paintDmz(cur); };
        });
        const move = (from, to) => { const cur = readDmzIps(); if (to < 0 || to >= cur.length) return; const [x] = cur.splice(from, 1); cur.splice(to, 0, x); paintDmz(cur); };
        dmzListEl.querySelectorAll('[data-dmz-up]').forEach((b) => { b.onclick = () => move(Number(b.dataset.dmzUp), Number(b.dataset.dmzUp) - 1); });
        dmzListEl.querySelectorAll('[data-dmz-down]').forEach((b) => { b.onclick = () => move(Number(b.dataset.dmzDown), Number(b.dataset.dmzDown) + 1); });
      };
      if (dmzListEl) paintDmz(readDmzIps());
      el.querySelector('#dmz-add')?.addEventListener('click', () => paintDmz([...readDmzIps(), '']));
      el.querySelector('.js-dmz-save')?.addEventListener('click', async () => {
        const en = el.querySelector('#dmz-en').checked;
        const seen = new Set();
        const ips = [];
        for (const raw of readDmzIps()) {
          if (!raw) continue;
          if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(raw) || raw.split('.').some((o) => Number(o) > 255)) { toast(`Invalid IPv4 address: ${raw}`); return; }
          if (!seen.has(raw)) { seen.add(raw); ips.push(raw); }
        }
        if (en && !ips.length) { toast('Enter at least one DMZ LAN IP'); return; }
        const dmzName = (i) => (i === 0 ? 'JIO_DMZ' : `JIO_DMZ_${i + 1}`);
        const entryIds = dmzEntries.map((d) => d.id);
        for (let i = entryIds.length - 1; i >= ips.length; i--) await uciDelete('firewall', entryIds[i]);
        for (let i = 0; i < ips.length; i++) {
          const vals = { name: dmzName(i), src: 'wan', dest: 'lan', proto: 'all', target: 'DNAT', dest_ip: ips[i], enabled: en ? '1' : '0' };
          if (i < entryIds.length) {
            await uciSet('firewall', entryIds[i], vals);
            await uciDelete('firewall', entryIds[i], 'src_dport').catch(() => null);
            await uciDelete('firewall', entryIds[i], 'dest_port').catch(() => null);
          } else {
            await uciAdd('firewall', 'redirect', undefined, vals);
          }
        }
        await uciCommit('firewall');
        await fileExec('/etc/init.d/firewall', ['reload']).catch(() => null);
        toast(ips.length ? `DMZ configuration updated (${ips.length} target${ips.length > 1 ? 's' : ''})` : 'DMZ configuration updated');
        load();
      });
    };
    await load();
  };
  register('security', mountSecurity('fw'));
  register('portfwd', mountSecurity('pf'));
  register('upnp', mountSecurity('upnp'));
  register('dmz', mountSecurity('dmz'));
}
