// EasyMesh & Roaming (2-tab): Role-first Wireless True Mesh (802.11s + k/v/r + usteer)
// and LAN True Mesh (Wired backhaul, Multi-Router Manager, Node Announcement, WAN-as-LAN).
import { ubusCall, uciSet, uciApply, uciConfirm, uciRevert, fileRead } from '../ubus.js?v=11';
import { esc, ic, head, panel, row, inp, sel, tg, seg, bd, toast, openKeep, openModal } from '../ui.js?v=9';
import { safeCall, safeUci, confirmModal } from './shared.js?v=19';
import { loadCaps, capsProblem, describeCaps, capsTable, chip, apIfaces, roamingStats, copyText } from './wifi-caps.js?v=1';

const ipanel = (icon, title, body, right = '', cls = '') => panel(title, body, right, cls).replace('<h2>', `<h2>${ic(icon)}`);
const topTile = (icon, k, v, sub) => `<div class="ov-tile"><div class="k">${ic(icon)}${esc(k)}</div><div class="v">${v}</div><div class="m">${sub}</div></div>`;
const on = (v) => String(v) === '1' || v === true;
const hex4 = (s) => { let h = 7; for (const c of String(s || 'jio')) h = (h * 31 + c.charCodeAt(0)) >>> 0; return (h & 0xffff).toString(16).padStart(4, '0'); };
const freqCh = (f) => { const n = Number(f); if (!n) return null; if (n >= 2412 && n <= 2484) return n === 2484 ? 14 : (n - 2407) / 5; if (n >= 5000) return (n - 5000) / 5; return null; };
const shq = (v) => `'${String(v).replace(/'/g, `'\\''`)}'`;

function suggestApIp(lanIp, mask, dhcp, usedIps) {
  if (!lanIp || mask !== 24) return '';
  const base = lanIp.split('.').slice(0, 3).join('.');
  const start = Number(dhcp?.start) || 100;
  const limit = Number(dhcp?.limit) || 150;
  const used = new Set([...usedIps, lanIp]);
  const cands = [];
  for (let i = 2; i < start && i < 254; i++) cands.push(i);
  for (let i = start + limit; i < 254; i++) cands.push(i);
  const hit = cands.find((i) => !used.has(`${base}.${i}`));
  return hit ? `${base}.${hit}` : '';
}

function planChannels(radios) {
  const out = {};
  for (const r of radios) {
    const cur = Number(r.channel);
    const list = String(r.chanlist || '').split(/\s+/).map(Number).filter(Boolean);
    if (r.band === '2g') {
      const pool = (list.length ? list : [1, 6, 11]).filter((c) => [1, 6, 11].includes(c));
      out[r.id] = String((pool.length ? pool : [1, 6, 11]).slice().sort((a, b) => Math.abs(b - (cur || 6)) - Math.abs(a - (cur || 6)))[0]);
    } else if (r.band === '5g') {
      const hi = list.filter((c) => c >= 149);
      const lo = list.filter((c) => c < 100);
      const wantHigh = !cur || cur < 100;
      const pool = wantHigh ? hi : lo;
      out[r.id] = String((pool.length ? pool : (wantHigh ? [149] : [36]))[0]);
    }
  }
  return out;
}

export function buildSecondRouterScript(v) {
  const L = [];
  const add = (...x) => L.push(...x);
  add('#!/bin/sh',
    `# Second OpenWrt router: wired access point for ${v.ssid24 || v.ssid5 || 'your Wi-Fi'}.`,
    '# Made by OpenHome OS from the main router settings. Run over SSH on the SECOND router.',
    '#',
    "WIFI_PASS='<SAME-WIFI-PASSWORD>'",
    '',
    `AP_IP=${shq(v.apIp)}        # address of this second router (outside DHCP pool)`,
    `GW_IP=${shq(v.gwIp)}        # the main router`,
    `SSID_2G=${shq(v.ssid24)}`,
    `SSID_5G=${shq(v.ssid5)}`,
    `CH_2G=${shq(v.ch24)}        # non-overlapping 2.4G channel (main: ${v.cur24 || '?'})`,
    `CH_5G=${shq(v.ch5)}         # non-overlapping 5G channel (main: ${v.cur5 || '?'})`,
    `ENC=${shq(v.enc)}`,
    `MD=${shq(v.md)}             # shared mobility domain`,
    `FT=${v.ft ? 1 : 0}`,
    '',
    'case "$WIFI_PASS" in',
    "  ''|'<SAME-WIFI-PASSWORD>') echo 'Edit the WIFI_PASS line first.'; exit 1;;",
    'esac',
    '[ "${#WIFI_PASS}" -ge 8 ] || { echo "The Wi-Fi password needs at least 8 characters."; exit 1; }',
    '',
    '# 1) Network: fixed address, no DHCP server, no routing',
    "uci set network.lan.proto='static'",
    'uci set network.lan.ipaddr="$AP_IP"',
    "uci set network.lan.netmask='255.255.255.0'",
    'uci set network.lan.gateway="$GW_IP"',
    'uci set network.lan.dns="$GW_IP"',
    'uci -q delete network.lan.ip6assign',
    "uci set dhcp.lan.ignore='1'",
    "uci set dhcp.lan.dhcpv4='disabled'",
    "uci set dhcp.lan.dhcpv6='disabled'",
    "uci set dhcp.lan.ra='disabled'",
    ...(v.wanAsLan ? [
      '# Bridge WAN port into br-lan so the main-router cable can stay in WAN',
      'WAN_DEV=$(uci -q get network.wan.device)',
      'uci -q delete network.wan',
      'uci -q delete network.wan6',
      'case "$WAN_DEV" in',
      "  ''|br-*) ;;",
      '  *)',
      "    for dev in $(uci show network | sed -n 's/^network\\.\\([^.=]*\\)=device$/\\1/p'); do",
      '      [ "$(uci -q get network.$dev.name)" = "br-lan" ] || continue',
      '      uci -q del_list network.$dev.ports="$WAN_DEV"',
      '      uci add_list network.$dev.ports="$WAN_DEV"',
      '    done',
      '    ;;',
      'esac',
    ] : [
      'uci -q delete network.wan',
      'uci -q delete network.wan6',
    ]),
    '',
    '# 2) Wi-Fi: matching SSID/password, non-overlapping channels, 802.11k/v/r',
    "for radio in $(uci show wireless | sed -n 's/^wireless\\.\\([^.=]*\\)=wifi-device$/\\1/p'); do",
    '  band=$(uci -q get wireless.$radio.band)',
    '  case "$band" in',
    '    2g) ch="$CH_2G"; ssid="$SSID_2G";;',
    '    5g) ch="$CH_5G"; ssid="$SSID_5G";;',
    '    *) continue;;',
    '  esac',
    '  [ -n "$ssid" ] || continue',
    "  uci set wireless.$radio.disabled='0'",
    '  uci set wireless.$radio.channel="$ch"',
    "  for iface in $(uci show wireless | sed -n 's/^wireless\\.\\([^.=]*\\)=wifi-iface$/\\1/p'); do",
    '    [ "$(uci -q get wireless.$iface.device)" = "$radio" ] || continue',
    '    [ "$(uci -q get wireless.$iface.mode)" = "ap" ] || continue',
    "    uci set wireless.$iface.disabled='0'",
    "    uci set wireless.$iface.network='lan'",
    '    uci set wireless.$iface.ssid="$ssid"',
    '    uci set wireless.$iface.encryption="$ENC"',
    '    [ "$ENC" = "none" ] || uci set wireless.$iface.key="$WIFI_PASS"',
    "    uci set wireless.$iface.ieee80211k='1'",
    "    uci set wireless.$iface.bss_transition='1'",
    '    uci set wireless.$iface.mobility_domain="$MD"',
    '    uci set wireless.$iface.ieee80211r="$FT"',
    "    uci set wireless.$iface.ft_over_ds='0'",
    "    uci set wireless.$iface.ft_psk_generate_local='1'",
    '  done',
    'done',
    '',
    '# 3) usteer (LAN peer discovery enabled)',
    'cat > /etc/config/usteer <<\'EOF_USTEER\'',
    ...String(v.usteerCfg).split('\n'),
    'EOF_USTEER',
    '',
    '# 4) Install usteer on first boot if absent',
    "cat > /root/install-usteer.sh <<'EOF_INSTALL'",
    '#!/bin/sh',
    'for i in $(seq 1 60); do ping -c1 -W2 8.8.8.8 >/dev/null 2>&1 && break; sleep 5; done',
    'if command -v apk >/dev/null 2>&1; then apk update && apk add usteer; else opkg update && opkg install usteer; fi',
    'if [ -x /usr/sbin/usteer ]; then',
    '  /etc/init.d/usteer enable; /etc/init.d/usteer start',
    "  sed -i '/install-usteer.sh/d' /etc/rc.local; rm -f /root/install-usteer.sh",
    'fi',
    'EOF_INSTALL',
    'chmod +x /root/install-usteer.sh',
    "[ -f /etc/rc.local ] || printf '#!/bin/sh\\nexit 0\\n' > /etc/rc.local",
    "grep -q install-usteer /etc/rc.local || sed -i '/^exit 0/i /root/install-usteer.sh >/tmp/install-usteer.log 2>\\&1 \\&' /etc/rc.local",
    '',
    '# 5) Disable DHCP/DNS/firewall on AP node',
    '/etc/init.d/dnsmasq disable',
    '/etc/init.d/odhcpd disable',
    '/etc/init.d/firewall disable',
    '',
    'uci commit',
    v.wanAsLan
      ? 'echo "Done. The router restarts now. Keep the main router cable in the WAN port (now bridged to LAN)."'
      : 'echo "Done. The router restarts now. Then plug its LAN port into a LAN port on the main router."',
    'sleep 3; reboot');
  return L.join('\n');
}

export function registerMeshPage(register) {
  register('mesh', async (el, ctx) => {
    el.classList.add('ov2', 'wf2');
    ctx.onCleanup(() => el.classList.remove('ov2', 'wf2'));

    let meshTab = 'lan'; // 'wireless' | 'lan'
    let role = null; // 'main' | 'node' (synced from router on first load)
    let tabPk = 'uci';
    let wanAsLan = false;
    let draft = null;
    let wmDraft = null;
    let nodeTargetIp = '';
    let probeIp = '';
    let probeRes = null;
    let S = null;
    const open = { diag: false };

    const fetchAll = async (force = true) => {
      const [raw, meshSt, uciW, uciD, ifd, hints, cmRes, usteerTxt, ov] = await Promise.all([
        loadCaps(force),
        safeCall('openwrt.services', 'mesh_status'),
        safeUci('wireless'),
        safeUci('dhcp'),
        safeCall('network.interface', 'dump'),
        safeCall('luci-rpc', 'getHostHints'),
        safeCall('luci.clientmonitor', 'getClients', { period: 'current' }),
        fileRead('/etc/config/usteer').then((r) => r?.data || '').catch(() => ''),
        safeCall('openwrt.services', 'sys_overview'),
      ]);
      S = { raw, meshSt, uciW, uciD, ifd, hints, cmRes, usteerTxt, ov };
      if (!role) role = (meshSt?.role === 'node') ? 'node' : 'main';
      if (meshSt && typeof meshSt.wan_as_lan === 'boolean') wanAsLan = meshSt.wan_as_lan;
      window.dispatchEvent(new CustomEvent('openhome-mesh-role', {
        detail: { role, mainIp: meshSt?.lan?.gateway || meshSt?.lan_mesh?.main_ip || '192.168.1.1' },
      }));
    };

    const derive = () => {
      const { raw, meshSt, uciW, uciD, ifd, hints, cmRes, usteerTxt, ov } = S;
      const aps = apIfaces(uciW);
      const rs = roamingStats(aps);
      const rows = describeCaps(raw, aps);
      const rowOf = (id) => rows.find((r) => r.id === id);
      const U = raw?.usteer || {};
      const peers = Object.entries(U.remote_hosts || {});
      const lan = (ifd?.interface || []).find((i) => i.interface === 'lan');
      const lanV4 = lan?.['ipv4-address']?.[0];
      const dhcpLan = Object.values(uciD || {}).find((v) => v?.['.type'] === 'dhcp' && (v['.name'] === 'lan' || v.interface === 'lan'));
      const usedIps = Object.values(hints || {}).flatMap((h) => (h?.ipv4 ? [h.ipv4] : (h?.ipaddrs || [])));
      const apIp = suggestApIp(lanV4?.address, lanV4?.mask, dhcpLan, usedIps);
      const radios = Object.entries(uciW || {}).filter(([, v]) => v?.['.type'] === 'wifi-device').map(([id, v]) => ({ id, ...v }));
      const chPlan = planChannels(radios);
      const ports = Array.isArray(ov?.ports) ? ov.ports.filter((p) => p.role === 'lan') : [];
      const main24 = aps.find((a) => !a.guest && !a.off && a.band === '2.4 GHz');
      const main5 = aps.find((a) => !a.guest && !a.off && a.band === '5 GHz');
      const r24 = radios.find((r) => r.band === '2g');
      const r5 = radios.find((r) => r.band === '5g');
      const mds = rs.live.map((a) => String(a.mobility_domain || '').toLowerCase()).filter((m) => /^[0-9a-f]{4}$/.test(m));
      const md = mds.sort((a, b) => mds.filter((x) => x === b).length - mds.filter((x) => x === a).length)[0] || hex4(rs.live[0]?.ssid || main24?.ssid || main5?.ssid);
      const optimal = rs.total > 0 && rs.live.every((a) => on(a.ieee80211k) && (on(a.bss_transition) || on(a.ieee80211v)) && String(a.mobility_domain || '').toLowerCase() === md);
      const ft = rs.total > 0 && rs.r === rs.total;
      const cmClients = Array.isArray(cmRes?.clients) ? cmRes.clients.filter((c) => c.ip) : [];
      return { raw, meshSt, aps, rs, rows, rowOf, U, peers, lanV4, dhcpLan, apIp, radios, chPlan, ports, main24, main5, r24, r5, md, optimal, ft, usteerTxt, cmClients };
    };

    const usteerConfig = (d) => (d.usteerTxt.trim() ? d.usteerTxt.trim()
      : ['config usteer', "\toption network 'lan'", "\toption local_mode '0'", "\toption syslog '1'", `\tlist ssid_list '${String(d.main24?.ssid || d.main5?.ssid || 'OpenWRT').replace(/'/g, '')}'`].join('\n'));

    const scriptFor = (d, overrideIp = '') => buildSecondRouterScript({
      apIp: overrideIp || d.apIp || '<FREE-IP-IN-YOUR-LAN>', gwIp: d.lanV4?.address || '<THIS-ROUTER-IP>',
      ssid24: d.main24?.ssid || '', ssid5: d.main5?.ssid || '',
      ch24: d.r24 ? d.chPlan[d.r24.id] || '' : '', ch5: d.r5 ? d.chPlan[d.r5.id] || '' : '',
      cur24: d.r24?.channel, cur5: d.r5?.channel,
      enc: d.main24?.encryption || d.main5?.encryption || 'psk2', md: d.md, ft: d.ft, usteerCfg: usteerConfig(d),
      wanAsLan,
    });

    const applyRoaming = async (valsFor, okMsg, btn) => {
      const d = derive();
      if (btn) btn.disabled = true;
      try {
        for (const a of d.rs.live) await uciSet('wireless', a.id, valsFor(a));
        await uciApply(true, 90);
        await safeCall('openwrt.services', 'wifi_apply');
        openKeep({
          seconds: 90,
          onKeep: async () => { await uciConfirm(); toast(okMsg); draft = null; await refresh(); },
          onRevert: async () => { await uciRevert().catch(() => null); toast('Reverted the roaming changes'); draft = null; await refresh(); },
        });
      } catch (err) {
        toast(`Could not apply: ${err.message}`);
        if (btn) btn.disabled = false;
      }
    };

    const disc = (id, icon, title, sub, body) => `<details class="disc" data-disc="${id}" ${open[id] ? 'open' : ''}>
      <summary><span class="disc-i">${ic(icon)}</span><span class="disc-t"><b>${esc(title)}</b><small>${esc(sub)}</small></span><span class="disc-chev" aria-hidden="true"></span></summary>
      <div class="disc-b">${body}</div></details>`;

    const paint = () => {
      const d = derive();
      const { raw, meshSt, rs, rows, rowOf, U, peers, apIp, md, cmClients } = d;
      const uRow = rowOf('usteer');
      const problem = capsProblem();
      const wm = meshSt?.wireless_mesh || {};
      const dhcp = meshSt?.dhcp || {};
      const lanInfo = meshSt?.lan || {};
      const nodes = Array.isArray(meshSt?.nodes) ? meshSt.nodes : [];
      const curIp = lanInfo.ip || d.lanV4?.address || '';
      const curGw = lanInfo.gateway || '192.168.1.1';

      if (!wmDraft) {
        wmDraft = {
          meshId: wm.mesh_id || 'OpenHomeMesh',
          key: '',
          band: wm.band === '2g' ? '2g' : '5g',
          lanMode: lanInfo.proto === 'dhcp' ? 'dhcp' : 'static',
          staticIp: (curIp && curIp !== '192.168.1.1') ? curIp : (apIp || '192.168.1.2'),
          gateway: curGw || '192.168.1.1',
        };
      }
      if (!nodeTargetIp) nodeTargetIp = curGw || '192.168.1.1';

      // ---- Top status tiles (consumer-friendly plain labels) ----
      const kvrTxt = rs.total ? [rs.k ? 'k' : '', rs.v ? 'v' : '', rs.r ? 'r' : ''].filter(Boolean).join(' · ') || 'Off' : '—';
      const top = `<div class="ov-top4">
        ${topTile('mesh', 'Router role', esc(role === 'node' ? 'Mesh Node' : 'Main Router'), esc(wm.enabled ? 'Wireless + wired mesh' : nodes.length ? `${nodes.length} linked node${nodes.length === 1 ? '' : 's'}` : 'Ready to link'))}
        ${topTile('pulse', 'Fast roaming', esc(rs.k || rs.v || rs.r ? 'On' : 'Off'), rs.total ? `Seamless handoff (${esc(kvrTxt)})` : 'No main Wi-Fi found')}
        ${topTile('shield', 'Auto steering', uRow?.state === 'active' ? `<i class="oh-led up" aria-hidden="true"></i>Active` : esc(uRow?.state === 'limited' ? 'Installed' : uRow?.state === 'unknown' ? 'Unknown' : 'Off'), 'Moves devices to stronger AP')}
        ${topTile('chip', 'DHCP & WAN port', esc(dhcp.disabled ? 'DHCP Off (Node)' : 'DHCP Active'), esc(meshSt?.wan_as_lan ? 'WAN port acts as LAN' : 'Normal WAN + LAN ports'))}
      </div>`;

      const banner = !raw ? `<section class="ms-note warn" role="alert">${ic('alert')}<div><b>${esc(problem?.title || 'Backend update needed')}</b><span>${esc(problem ? `${problem.body} ${problem.fix}` : 'Capability check did not answer.')}</span></div></section>` : '';

      // ---- Balanced Role + Transport selector bar ----
      const roleBar = `<div class="panel"><div class="panel-b oh-mesh-bar">
        <div class="oh-mesh-grp">
          <div class="oh-mesh-k">1. This router's role</div>
          ${seg('data-role', [['main', 'Main Router'], ['node', 'Mesh Node']], role)}
        </div>
        <div class="oh-mesh-grp">
          <div class="oh-mesh-k">2. Connection type</div>
          ${seg('data-mtab', [['lan', 'Wired LAN Mesh'], ['wireless', 'Wireless Mesh']], meshTab)}
        </div>
      </div></div>`;

      // ---- Tab 1: Wireless True Mesh ----
      const hasCollision = role === 'node' && wmDraft.lanMode === 'static' && (wmDraft.staticIp === '192.168.1.1' || wmDraft.staticIp === wmDraft.gateway || curIp === '192.168.1.1');
      const wpadOk = raw?.wpad?.mesh !== false;
      const dhcpLockRow = role === 'node'
        ? row('LAN DHCP on Node', `${bd(dhcp.disabled ? 'Auto-locked Off' : 'Will Auto-Lock Off', 'good')}`, 'Hidden/locked automatically for Mesh Nodes (`dhcp.lan.ignore=1`, DHCPv4/v6/RA disabled). Prior settings are backed up and cleanly restored when Wireless True Mesh is disabled.')
        : row('LAN DHCP on Main Router', `${bd('Enabled', 'good')}`, 'Stays active on the Main Router to assign IPs to clients and nodes.');

      const nodeReachRows = role === 'node' ? `
        ${hasCollision ? `<section class="ms-note warn" role="alert">${ic('alert')}<div><b>IP collision guard</b><span>Never connect two routers with the same LAN IP (e.g. both <code>192.168.1.1</code>). Pick a free IP on the main subnet (like <code>192.168.1.2</code>) or switch the node LAN to DHCP.</span></div></section>` : ''}
        ${row('Node LAN reachability', seg('data-wmlan', [['dhcp', 'DHCP from Main Router'], ['static', 'Static IP on Main Subnet']], wmDraft.lanMode), 'Keeps this node reachable after LAN DHCP is disabled.')}
        <div id="wm-static-wrap" class="${wmDraft.lanMode === 'static' ? '' : 'hide'}">
          ${row('Node Static IP', inp(wmDraft.staticIp, '192.168.1.2', 'text', 'id="wm-ip" spellcheck="false"'), 'Must not equal the Main Router IP (e.g. 192.168.1.1).')}
          ${row('Main Router Gateway', inp(wmDraft.gateway, '192.168.1.1', 'text', 'id="wm-gw" spellcheck="false"'))}
        </div>` : '';

      const wirelessTab = ipanel('wifi', `Wireless Mesh · ${role === 'node' ? 'Mesh Node' : 'Main Router'}`, `
        <p class="lead">Connect mesh routers wirelessly with encrypted backhaul and seamless whole-home roaming.</p>
        ${!wpadOk ? `<section class="ms-note warn" role="alert">${ic('alert')}<div><b>Wireless mesh support missing</b><span>Installed wpad (${esc(raw?.wpad?.name || 'unknown')}) may lack 802.11s support. Install <code>wpad-mesh-mbedtls</code> or <code>wpad-openssl</code>.</span></div></section>` : ''}
        ${row('Mesh network name', inp(wmDraft.meshId, 'OpenHomeMesh', 'text', 'id="wm-id" maxlength="32" spellcheck="false"'), 'Use the exact same name on every mesh router.')}
        ${row('Mesh password', `<div class="pwrow">${inp(wmDraft.key, 'Min 8 characters', 'password', 'id="wm-key" autocomplete="new-password"')}<button type="button" class="btn sm" id="wm-eye">${ic('eye')}<span>Show</span></button></div>`, 'Must match identically on Main Router and every node.')}
        ${row('Backhaul band', seg('data-wmband', [['5g', '5 GHz (Faster)'], ['2g', '2.4 GHz (Longer range)']], wmDraft.band))}
        ${dhcpLockRow}
        ${nodeReachRows}
        <div class="form-actions">
          <button type="button" class="btn primary" id="wm-enable">${ic('check')} ${wm.enabled ? 'Update Wireless Mesh' : 'Enable Wireless Mesh'}</button>
          ${wm.enabled || dhcp.backup_saved ? `<button type="button" class="btn" id="wm-disable">${ic('x')} Disable &amp; Revert DHCP</button>` : ''}
        </div>
      `, wm.enabled ? bd('Active', 'good') : bd('Off', ''));

      // ---- Tab 2: LAN True Mesh ----
      const wanTogglePanel = ipanel('repeat', 'WAN Port Mode', `
        ${row('Use WAN port as an extra LAN port', tg(Boolean(meshSt?.wan_as_lan), meshSt?.wan_as_lan ? 'WAN acts as LAN' : 'Normal WAN port', 'Use WAN port as LAN port', 'id="lan-wan-tg"'), 'Helpful when connecting this router to your main router by cable via the WAN port. Safe &amp; reversible — turns back to normal WAN anytime.')}
      `, meshSt?.wan_as_lan ? bd('WAN → LAN', 'good') : bd('Normal WAN', ''));

      const cmPickerOpts = [['', 'Choose a device from your LAN…'], ...cmClients.map((c) => [c.ip, `${c.name || c.hostname || 'Device'} (${c.ip})${c.meshNode ? ' [Mesh Node]' : ''}`])];
      const liveStripHtml = nodes.length ? `<div class="oh-mesh-strip" role="list" aria-label="Live mesh links">
        <div class="oh-ms-hub" role="listitem"><span class="oh-ms-ic">${ic('chip')}</span><b>Main Router</b><small class="mono">${esc(curIp || '192.168.1.1')}</small></div>
        <div class="oh-ms-spokes">
          ${nodes.map((n) => {
            const on = Boolean(n.online);
            const cls = on ? (n.usteer_peer ? 'wifi' : 'lan') : 'off';
            return `<div class="oh-ms-spoke ${cls}" role="listitem">
              <div class="oh-ms-line" aria-hidden="true"></div>
              <div class="oh-ms-node">
                <i class="oh-led ${on ? 'up' : 'off'}" aria-hidden="true"></i>
                <div><b>${esc(n.hostname || 'Mesh Node')}</b><small>${esc(n.ip || '')}${typeof n.clients === 'number' && on ? ` · ${n.clients} dev` : on ? ' · Online' : ' · Offline'}</small></div>
              </div>
            </div>`;
          }).join('')}
        </div>
      </div>` : '';

      const nodesListHtml = nodes.length ? `<div class="oh-mesh-nodes">${nodes.map((n) => {
        const on = Boolean(n.online);
        const subBits = [n.ip, n.model, on && typeof n.clients === 'number' ? `${n.clients} Wi-Fi device${n.clients === 1 ? '' : 's'}` : (on ? 'Connected' : 'Offline')].filter(Boolean);
        return `
        <div class="oh-mn-row${on ? ' is-on' : ''}">
          <div class="oh-mn-l">
            <div class="devicon">${ic(n.usteer_peer ? 'wifi' : 'chip')}</div>
            <div class="oh-mn-info">
              <div class="oh-mn-t"><i class="oh-led ${on ? 'up' : 'off'}" style="margin-right:2px" aria-hidden="true"></i><b>${esc(n.hostname || 'Mesh Node')}</b>${n.kind === 'openhome' ? bd('OpenHome OS', 'good') : n.kind === 'stock_openwrt' ? bd('Stock OpenWrt', 'warn') : ''}${n.paired ? bd('Paired', 'good') : ''}${n.mac_conflict ? bd('Duplicate MAC', 'warn') : ''}</div>
              <div class="oh-mn-sub">${esc(subBits.join(' · '))}${n.mac ? ` <span class="mono sub">· ${esc(n.mac)}</span>` : ''}</div>
              ${n.mac_conflict ? `<div class="oh-mn-warn">Duplicate MAC matches ${esc(n.conflict_with || 'another router')} — click <b>Sync Wi-Fi</b> to fix automatically.</div>` : ''}
            </div>
          </div>
          <div class="oh-mn-acts">
            ${n.kind === 'openhome' || n.paired ? `<button type="button" class="btn sm primary" data-syncnode="${esc(n.ip)}" data-paired="${n.paired ? '1' : '0'}">${ic('refresh')} Sync Wi-Fi</button>` : `<button type="button" class="btn sm" data-reprobe="${esc(n.ip)}">${ic('search')} Re-probe</button>`}
            <a class="btn sm" href="http://${esc(n.ip)}/" target="_blank" rel="noopener">Open UI</a>
            ${n.source === 'saved' ? `<button type="button" class="btn sm" data-rmnode="${esc(n.ip)}">Remove</button>` : ''}
          </div>
        </div>`;
      }).join('')}</div>` : '<div class="empty" style="margin-top:8px">No wired mesh nodes added yet. Add one below to sync Wi-Fi automatically.</div>';

      const mainLanIp = d.lanV4?.address || curIp || '192.168.1.1';
      const sameSubnet = (a, b) => Boolean(a && b) && a.split('.').slice(0, 3).join('.') === b.split('.').slice(0, 3).join('.');
      const fallbackApIp = (probeRes?.ip && sameSubnet(probeRes.ip, mainLanIp)) ? probeRes.ip : (d.apIp || suggestApIp(mainLanIp, 24, d.dhcpLan, []) || '192.168.1.3');
      const probeWrongSubnet = Boolean(probeRes?.ip && !sameSubnet(probeRes.ip, mainLanIp));
      const probeFallbackHtml = probeRes ? `
        <div class="ms-note ${probeRes.openhome && !probeRes.mac_conflict ? '' : 'warn'}" style="margin-top:14px">
          ${ic(probeRes.openhome && !probeRes.mac_conflict ? 'check' : 'alert')}
          <div style="min-width:0;flex:1">
            <b>${esc(probeRes.hostname || 'Probed Node')} — ${esc(probeRes.ip)} ${probeRes.mac ? `(${esc(probeRes.mac)})` : ''}</b>
            <span>${probeRes.openhome
              ? `OpenHome OS detected${probeRes.model ? ` (${esc(probeRes.model)})` : ''}${probeRes.usteer_peer ? ' · usteer peer active' : ''}.${probeRes.mac_conflict ? ` <b>Duplicate MAC</b> matches ${esc(probeRes.conflict_with || 'another router')} — click <b>Sync Wi-Fi</b> to auto-assign a unique MAC.` : ''}`
              : `Stock OpenWrt / no OpenHome OS helper detected. Node IP/MAC is saved for Client Monitor; run the script below over SSH on that router to link it.${probeWrongSubnet ? ` <b>Note:</b> ${esc(probeRes.ip)} is on a different subnet than ${esc(mainLanIp)}, so the script sets <code>AP_IP='${esc(fallbackApIp)}'</code> automatically.` : ''}`}</span>
          </div>
        </div>
        ${!probeRes.openhome ? `<div class="codeblock" style="margin-top:10px"><div class="cb-bar"><span class="mono">stock-openwrt-node.sh (${esc(fallbackApIp)})</span><button type="button" class="btn sm" id="probe-copy">${ic('file')} Copy fallback script</button></div><pre><code>${esc(scriptFor(d, fallbackApIp))}</code></pre></div>` : ''}
      ` : '';

      const syncInfo = meshSt?.sync || {};
      const hasPairedNodes = nodes.some((n) => n.paired);
      const nodesPanel = role === 'main'
        ? ipanel('mesh', 'Connected Mesh Nodes', `${liveStripHtml}${nodesListHtml}`, hasPairedNodes ? `<button type="button" class="btn sm primary" id="lan-sync-all">${ic('refresh')} Sync All Nodes</button>` : (nodes.length ? bd(`${nodes.length} Node${nodes.length === 1 ? '' : 's'}`, 'good') : ''))
        : '';

      const lanRolePanel = role === 'node'
        ? ipanel('mesh', 'Mesh Node & Wi-Fi Sync', `
            <p class="lead">Links this node to your Main Router so Wi-Fi name, password, and roaming stay synced automatically.</p>
            <div class="qs-vals" style="margin-bottom:14px">
              <div><small>Node IP</small><b class="mono">${esc(curIp || '—')}</b></div>
              <div><small>Node MAC</small><b class="mono">${esc(lanInfo.mac || '—')}</b></div>
              <div><small>6-Digit Pairing PIN</small><b class="mono" style="letter-spacing:.12em;font-size:16px">${esc(syncInfo.pin || '—')}</b></div>
              <div><small>Main Router IP</small><b class="mono">${esc(nodeTargetIp || '192.168.1.1')}</b></div>
            </div>
            ${row('Allow Main Router Wi-Fi Sync', tg(syncInfo.allow !== false, syncInfo.allow !== false ? 'Allowed' : 'Blocked', 'Allow Main Router Wi-Fi Sync', 'id="node-sync-allow"'), 'Lets your Main Router keep Wi-Fi &amp; roaming updated automatically.')}
            <div class="form-actions" style="margin-bottom:14px">
              <button type="button" class="btn sm" id="node-pin-copy">${ic('file')} Copy 6-Digit PIN</button>
              <button type="button" class="btn sm" id="node-pin-regen">${ic('refresh')} New PIN</button>
            </div>
            ${row('Main Router IP', inp(nodeTargetIp, '192.168.1.1', 'text', 'id="lan-main-ip" spellcheck="false"'))}
            <div class="form-actions">
              <button type="button" class="btn primary" id="lan-announce">${ic('check')} Enable &amp; Announce Node</button>
            </div>
          `, meshSt?.lan_mesh?.enabled ? bd('Announced', 'good') : bd('Node Ready', ''))
        : ipanel('plus', 'Add a Wired Mesh Node', `
            <p class="hint" style="margin:0">Select a connected router or enter its IP address, then pair using its 6-digit PIN.</p>
            <div class="oh-add-form">
              <label class="dx-field"><span>Pick from your LAN</span>${sel(cmPickerOpts, probeIp, 'id="lan-cm-pick" style="max-width:none"')}</label>
              <div class="oh-or"><span>or enter IP manually</span></div>
              <label class="dx-field"><span>Wired Node IP</span>
                <div style="display:flex;gap:8px;flex-wrap:wrap"><input class="ctl mono" id="lan-probe-ip" type="text" value="${esc(probeIp)}" placeholder="192.168.1.2" spellcheck="false" style="flex:1;min-width:140px;max-width:none"><button type="button" class="btn primary" id="lan-probe-btn">${ic('search')} Probe &amp; Add</button></div>
              </label>
            </div>
            ${probeFallbackHtml}
            <p class="hint oh-card-foot">Works automatically with OpenHome OS nodes. For stock OpenWrt, use the setup script on the right.</p>
          `);

      const secondRouterPanel = ipanel('repeat', 'Add another OpenWrt router by cable', `
        ${seg('data-wmode', [['lan', 'Cable to LAN port'], ['wan2lan', 'Use WAN port as LAN']], wanAsLan ? 'wan2lan' : 'lan')}
        <ol class="qs">
          <li><span class="ms-n">1</span><div><b>Connect to the second router</b><p>Open SSH: <code>ssh root@192.168.1.1</code></p></div></li>
          <li><span class="ms-n">2</span><div><b>Copy &amp; run the setup script</b><p>Sets IP <code>${esc(apIp || '192.168.1.2')}</code>, roaming${wanAsLan ? ', WAN→LAN,' : ''} and disables duplicate DHCP.</p>
            <button type="button" class="btn sm primary" id="qs-copy">${ic('file')} Copy script</button></div></li>
          <li><span class="ms-n">3</span><div><b>Plug into your Main Router</b><p>${wanAsLan ? 'Keep the cable in the second router’s WAN port.' : 'Connect a LAN port on the second router to a LAN port here.'}</p></div></li>
        </ol>
      `);

      const lanTab = `${role === 'main' ? `${nodesPanel}` : ''}<div class="oh-mesh-pair">${lanRolePanel}${secondRouterPanel}</div>${wanTogglePanel}`;

      // ---- Collapsed: Advanced & Developer Diagnostics ----
      const sName = rs.live.map((a) => `${esc(a.ssid)} <span class="nw">(${esc(a.band)})</span>`).join(', ');
      const first = rs.live[0];
      if (!draft) draft = { k: rs.total > 0 && rs.k === rs.total, v: rs.total > 0 && rs.v === rs.total, r: rs.total > 0 && rs.r === rs.total, md: first?.mobility_domain || md, ftds: on(first?.ft_over_ds) };
      const manual = rs.total ? `
        <h3 class="disc-h">Roaming switches (${rs.total} main SSID${rs.total === 1 ? '' : 's'}: ${sName})</h3>
        <div class="form-actions" style="margin-bottom:10px"><button type="button" class="btn sm primary" id="rm-auto">${ic('check')} ${d.optimal ? 'Re-apply 802.11k/v Profile' : 'Auto-Configure Roaming (k/v)'}</button></div>
        ${row('802.11k · neighbour reports', tg(draft.k, draft.k ? 'On' : 'Off', '802.11k', 'id="rm-k"'))}
        ${row('802.11v · BSS transition', tg(draft.v, draft.v ? 'On' : 'Off', '802.11v', 'id="rm-v"'))}
        ${row('802.11r · fast transition', tg(draft.r, draft.r ? 'On' : 'Off', '802.11r', 'id="rm-r"'))}
        <div id="rm-r-more" class="${draft.r ? '' : 'hide'}">
          ${row('Mobility domain', inp(draft.md, 'e048', 'text', 'id="rm-md" maxlength="4" spellcheck="false" style="max-width:120px"'))}
          ${row('Fast transition over DS', tg(draft.ftds, draft.ftds ? 'On' : 'Off', 'FT over DS', 'id="rm-ds"'))}
        </div>
        <div class="form-actions"><button type="button" class="btn primary" id="rm-apply">${ic('check')} Apply roaming switches</button></div>`
        : '<div class="empty">No enabled main SSID was found.</div>';

      const pm = raw?.pkg_manager?.name;
      const pkgLines = [
        pm === 'opkg' ? 'opkg update && opkg install usteer' : 'apk update && apk add usteer',
        '/etc/init.d/usteer enable && /etc/init.d/usteer start',
      ];
      const packs = { uci: ['second-router.sh', scriptFor(d)], pkg: ['install-usteer.sh', pkgLines.join('\n')], usteer: ['/etc/config/usteer', usteerConfig(d)] };
      const [pkName, pkText] = packs[tabPk];
      const scriptsBlock = `<h3 class="disc-h">Scripts &amp; configs</h3>${seg('data-pk', [['uci', 'Second router'], ['pkg', 'Packages'], ['usteer', 'usteer config']], tabPk)}
        <div class="codeblock"><div class="cb-bar"><span class="mono">${esc(pkName)}</span><button type="button" class="btn sm" id="cb-copy">${ic('file')} Copy</button></div><pre><code>${esc(pkText)}</code></pre></div>`;

      const portsHtml = d.ports.length ? `<div class="ms-ports">${d.ports.map((p) => `<span class="ms-port ${p.up ? 'up' : ''}"><i></i>${esc(p.name)}<small>${p.up ? (p.speed > 0 ? (p.speed >= 1000 ? `${p.speed / 1000} Gbps` : `${p.speed} Mbps`) : 'Linked') : 'No link'}</small></span>`).join('')}</div>` : '<p class="hint">LAN port status unavailable.</p>';
      const rawJson = esc(JSON.stringify({ mesh_status: meshSt, pkg_manager: raw?.pkg_manager, wpad: raw?.wpad, usteer: U, easymesh: raw?.easymesh }, null, 2));
      const diagBody = `${manual}<hr class="disc-hr">${scriptsBlock}<hr class="disc-hr"><h3 class="disc-h">Firmware capabilities &amp; LAN ports</h3>${capsTable(rows)}${portsHtml}<hr class="disc-hr"><h3 class="disc-h">Raw Mesh / usteer JSON</h3><pre class="codeblock-raw">${rawJson}</pre>`;

      el.innerHTML = `<div class="oh-hw-page">${head('True Mesh & Roaming', 'Link multiple routers into one seamless home Wi-Fi network.', 'Wi-Fi & Mesh', `<button type="button" class="btn sm" id="ms-ref">${ic('refresh')} Refresh</button>`)}
        ${banner}${top}${roleBar}
        ${meshTab === 'wireless' ? wirelessTab : lanTab}
        ${disc('diag', 'sliders', 'Advanced & Developer Diagnostics', 'Manual 802.11k/v/r switches, scripts, firmware capabilities, LAN ports, raw JSON', diagBody)}</div>`;
      bind(d, pkText);
    };

    const syncDraft = () => {
      const q = (id) => el.querySelector(id);
      if (draft) {
        if (q('#rm-k')) draft.k = q('#rm-k').checked;
        if (q('#rm-v')) draft.v = q('#rm-v').checked;
        if (q('#rm-r')) draft.r = q('#rm-r').checked;
        if (q('#rm-md')) draft.md = q('#rm-md').value.trim().toLowerCase();
        if (q('#rm-ds')) draft.ftds = q('#rm-ds').checked;
      }
      if (wmDraft) {
        if (q('#wm-id')) wmDraft.meshId = q('#wm-id').value.trim();
        if (q('#wm-key')) wmDraft.key = q('#wm-key').value;
        if (q('#wm-ip')) wmDraft.staticIp = q('#wm-ip').value.trim();
        if (q('#wm-gw')) wmDraft.gateway = q('#wm-gw').value.trim();
      }
      if (q('#lan-main-ip')) nodeTargetIp = q('#lan-main-ip').value.trim();
      if (q('#lan-probe-ip')) probeIp = q('#lan-probe-ip').value.trim();
    };

    const refresh = async () => { await fetchAll(true); if (ctx.alive()) paint(); };

    const bind = (d, pkText) => {
      el.querySelector('#ms-ref')?.addEventListener('click', () => { draft = null; wmDraft = null; toast('Refreshing…'); refresh(); });
      el.querySelectorAll('details.disc').forEach((x) => x.addEventListener('toggle', () => { open[x.dataset.disc] = x.open; }));
      el.querySelectorAll('[data-role]').forEach((b) => {
        b.onclick = () => {
          syncDraft();
          role = b.dataset.role;
          window.dispatchEvent(new CustomEvent('openhome-mesh-role', {
            detail: { role, mainIp: S?.meshSt?.lan?.gateway || nodeTargetIp || '192.168.1.1' },
          }));
          paint();
        };
      });
      el.querySelectorAll('[data-mtab]').forEach((b) => { b.onclick = () => { syncDraft(); meshTab = b.dataset.mtab; paint(); }; });
      el.querySelectorAll('[data-wmlan]').forEach((b) => { b.onclick = () => { syncDraft(); wmDraft.lanMode = b.dataset.wmlan; paint(); }; });
      el.querySelectorAll('[data-wmband]').forEach((b) => { b.onclick = () => { syncDraft(); wmDraft.band = b.dataset.wmband; paint(); }; });
      el.querySelectorAll('[data-pk]').forEach((b) => { b.onclick = () => { syncDraft(); tabPk = b.dataset.pk; paint(); }; });
      el.querySelectorAll('[data-wmode]').forEach((b) => { b.onclick = () => { syncDraft(); wanAsLan = b.dataset.wmode === 'wan2lan'; paint(); }; });

      el.querySelector('#cb-copy')?.addEventListener('click', async () => { toast((await copyText(pkText)) ? 'Copied to clipboard' : 'Copy failed.'); });
      el.querySelector('#qs-copy')?.addEventListener('click', async () => { toast((await copyText(scriptFor(d))) ? 'Script copied. Edit WIFI_PASS, then run on second router.' : 'Copy failed.'); });
      el.querySelector('#probe-copy')?.addEventListener('click', async () => { toast((await copyText(scriptFor(d, fallbackApIp))) ? 'Fallback script copied.' : 'Copy failed.'); });

      el.querySelector('#wm-eye')?.addEventListener('click', (e) => {
        const b = e.currentTarget, i = el.querySelector('#wm-key');
        if (!i) return;
        i.type = i.type === 'password' ? 'text' : 'password';
        b.querySelector('span').textContent = i.type === 'text' ? 'Hide' : 'Show';
      });

      const showMeshKeyModal = (title, msg, detail = '') => {
        openModal(title,
          `<section class="ms-note warn" role="alert" style="margin:0">${ic('alert')}<div><b>${esc(msg)}</b>${detail ? `<span class="mono" style="font-size:12px;margin-top:6px;word-break:break-word">${esc(detail)}</span>` : ''}</div></section>`,
          `<button type="button" class="btn primary" id="wm-pw-ok">Fix Password</button>`,
          (host, close) => {
            host.querySelector('#wm-pw-ok')?.addEventListener('click', () => {
              close();
              const k = el.querySelector('#wm-key');
              if (k) { k.focus(); k.select?.(); }
            });
          });
      };

      el.querySelector('#wm-enable')?.addEventListener('click', async (e) => {
        syncDraft();
        const btn = e.currentTarget;
        if (!wmDraft.meshId) { toast('Enter a Mesh ID.'); return; }
        if ((wmDraft.key || '').length < 8) {
          showMeshKeyModal('Wrong Mesh Password', '802.11s SAE mesh requires a password of at least 8 characters (identical on Main Router and every Mesh Node).');
          return;
        }
        btn.disabled = true;
        const origTxt = btn.innerHTML;
        btn.textContent = 'Applying & checking mesh link…';
        try {
          const pre = await safeCall('openwrt.services', 'wifi_link_check', { mode: 'mesh', ssid: wmDraft.meshId });
          const sinceTs = Number(pre?.server_ts) || 0;
          const r = await ubusCall('openwrt.services', 'mesh_wireless_apply', {
            enable: true, role, mesh_id: wmDraft.meshId, key: wmDraft.key,
            band: wmDraft.band, lan_mode: wmDraft.lanMode,
            static_ip: wmDraft.staticIp, gateway: wmDraft.gateway,
          });
          if (!r?.ok) { toast(r?.error || 'Failed to enable Wireless True Mesh'); btn.disabled = false; btn.innerHTML = origTxt; return; }

          const tries = role === 'node' ? 6 : 3;
          let meshRes = null;
          for (let i = 0; i < tries; i++) {
            await new Promise((res) => setTimeout(res, 1500));
            if (!ctx.alive()) return;
            meshRes = await safeCall('openwrt.services', 'wifi_link_check', { mode: 'mesh', ssid: wmDraft.meshId, since: sinceTs });
            if (meshRes?.status === 'wrong_key' || meshRes?.status === 'connected') break;
          }

          if (meshRes?.status === 'wrong_key') {
            btn.disabled = false;
            btn.innerHTML = origTxt;
            showMeshKeyModal(
              'Wrong Mesh Password',
              `The 802.11s SAE password for "${wmDraft.meshId}" did not match the peer router. Enter the exact same password used on the other router and apply again.`,
              meshRes.reason || ''
            );
            return;
          }
          if (role === 'node' && meshRes?.status !== 'connected') {
            toast('Mesh enabled — no peer linked yet. Verify Mesh ID, Band, and Password match the Main Router.');
          } else {
            toast(role === 'node' ? 'Wireless True Mesh connected (LAN DHCP locked off)' : 'Wireless True Mesh enabled on Main Router');
          }
          setTimeout(refresh, 800);
        } catch (err) { toast(`Error: ${err.message}`); btn.disabled = false; btn.innerHTML = origTxt; }
      });

      el.querySelector('#wm-disable')?.addEventListener('click', async (e) => {
        const btn = e.currentTarget;
        btn.disabled = true;
        try {
          const r = await ubusCall('openwrt.services', 'mesh_wireless_apply', { enable: false, role });
          if (!r?.ok) { toast(r?.error || 'Could not disable Wireless True Mesh'); btn.disabled = false; return; }
          toast(r.dhcp_reverted ? '802.11s removed & LAN DHCP reverted to saved settings' : '802.11s removed back to normal AP mode');
          setTimeout(refresh, 1500);
        } catch (err) { toast(`Error: ${err.message}`); btn.disabled = false; }
      });

      el.querySelector('#lan-wan-tg')?.addEventListener('change', (e) => {
        const want = e.target.checked;
        const doToggle = async () => {
          try {
            const r = await ubusCall('openwrt.services', 'mesh_wan_as_lan', { enable: want, dry_run: false });
            if (!r?.ok) { toast(r?.error || 'WAN port toggle failed'); await refresh(); return; }
            wanAsLan = want;
            toast(want ? `WAN port (${r.wan_device}) bridged into br-lan` : `Restored WAN port (${r.wan_device}) to wan/wan6`);
            setTimeout(refresh, 1800);
          } catch (err) { toast(`Error: ${err.message}`); await refresh(); }
        };
        if (!want && d.meshSt?.wan_carrier) {
          confirmModal('Restore WAN port?', 'A cable is currently plugged into the WAN port. Removing it from br-lan will disconnect traffic on that cable unless you move it to a LAN port.', 'Restore WAN', true, doToggle);
          e.target.checked = true;
        } else {
          doToggle();
        }
      });

      el.querySelector('#lan-announce')?.addEventListener('click', async (e) => {
        syncDraft();
        const btn = e.currentTarget;
        btn.disabled = true;
        try {
          const r = await ubusCall('openwrt.services', 'mesh_lan_announce', { enable: true, role: 'node', target_ip: nodeTargetIp });
          if (!r?.ok) { toast(r?.error || 'Announcement failed'); btn.disabled = false; return; }
          toast(`Announced ${r.node?.ip} (${r.node?.mac}) as Mesh Node`);
          await refresh();
        } catch (err) { toast(`Error: ${err.message}`); btn.disabled = false; }
      });

      el.querySelector('#lan-cm-pick')?.addEventListener('change', (e) => {
        probeIp = e.target.value;
        const inpEl = el.querySelector('#lan-probe-ip');
        if (inpEl) inpEl.value = probeIp;
      });

      el.querySelector('#lan-probe-btn')?.addEventListener('click', async (e) => {
        syncDraft();
        if (!probeIp) { toast('Enter or pick a Wired Node IP.'); return; }
        const btn = e.currentTarget;
        btn.disabled = true;
        try {
          const r = await ubusCall('openwrt.services', 'mesh_probe_node', { ip: probeIp, save: true });
          if (!r?.ok) { toast(r?.error || 'Probe failed'); btn.disabled = false; return; }
          probeRes = r;
          if (r.mac_conflict) {
            toast(`Duplicate MAC (${r.mac}) matches ${r.conflict_with || 'another node'} — click Sync Wi-Fi to auto-fix it.`);
          } else {
            toast(r.openhome ? `Identified OpenHome node ${r.ip}` : `Added ${r.ip} (${r.mac || 'no MAC'}) — stock OpenWrt fallback ready`);
          }
          await refresh();
        } catch (err) { toast(`Error: ${err.message}`); btn.disabled = false; }
      });

      el.querySelectorAll('[data-reprobe]').forEach((b) => {
        b.onclick = async () => {
          const ip = b.dataset.reprobe;
          b.disabled = true;
          try {
            const r = await ubusCall('openwrt.services', 'mesh_probe_node', { ip, save: true });
            if (!r?.ok) { toast(r?.error || 'Probe failed'); b.disabled = false; return; }
            probeRes = r;
            toast(r.openhome ? `Detected OpenHome OS on ${ip}${r.mac_conflict ? ' (duplicate MAC — click Sync Wi-Fi to fix)' : ''}` : `Still detected as ${r.kind || 'unknown'} on ${ip}`);
            await refresh();
          } catch (err) { toast(`Error: ${err.message}`); b.disabled = false; }
        };
      });

      el.querySelectorAll('[data-rmnode]').forEach((b) => {
        b.onclick = async () => {
          await ubusCall('openwrt.services', 'mesh_remove_node', { ip: b.dataset.rmnode }).catch(() => null);
          toast(`Removed ${b.dataset.rmnode}`);
          await refresh();
        };
      });

      const runNodeSync = async (ip, pin = '') => {
        const res = await ubusCall('openwrt.services', 'mesh_sync_node', pin ? { ip, pin } : { ip });
        if (!res?.ok) {
          toast(res?.error || 'Wi-Fi sync failed');
          return false;
        }
        const fixed = (res.synced || []).filter((s) => s.mac_fixed);
        if (fixed.length) {
          toast(`Fixed duplicate MAC on ${fixed.map((s) => `${s.ip} → ${s.new_mac}`).join(', ')} and synced Wi-Fi!`);
        } else {
          toast(`Synced Wi-Fi & roaming to ${ip || 'all paired nodes'}`);
        }
        await refresh();
        return true;
      };

      el.querySelectorAll('[data-syncnode]').forEach((b) => {
        b.onclick = async () => {
          const ip = b.dataset.syncnode;
          if (b.dataset.paired === '1') {
            b.disabled = true;
            await runNodeSync(ip);
            b.disabled = false;
            return;
          }
          openModal(`Pair & Sync Wi-Fi (${ip})`, `
            <p class="hint" style="margin:0 0 12px">Enter the 6-digit Pairing PIN shown on <b>${esc(ip)}</b> under <b>True Mesh &amp; Roaming</b>. Once paired, future syncs take 1 click.</p>
            ${row('6-Digit Node PIN', inp('', 'e.g. 482913', 'text', 'id="pair-pin-inp" maxlength="6" inputmode="numeric" spellcheck="false"'))}
          `, `<button type="button" class="btn" id="pair-cancel">Cancel</button><button type="button" class="btn primary" id="pair-go">Pair &amp; Sync Wi-Fi</button>`,
          (host, close) => {
            const inpPin = host.querySelector('#pair-pin-inp');
            const goBtn = host.querySelector('#pair-go');
            host.querySelector('#pair-cancel')?.addEventListener('click', close);
            inpPin?.addEventListener('keydown', (ke) => { if (ke.key === 'Enter') goBtn?.click(); });
            goBtn?.addEventListener('click', async () => {
              const p = (inpPin?.value || '').trim();
              if (!/^\d{6}$/.test(p)) { toast('Enter the exact 6-digit PIN from the Node.'); return; }
              goBtn.disabled = true;
              try {
                const ok = await runNodeSync(ip, p);
                if (ok) close(); else goBtn.disabled = false;
              } catch (err) {
                toast(`Error: ${err.message}`);
                goBtn.disabled = false;
              }
            });
            setTimeout(() => inpPin?.focus(), 50);
          });
        };
      });

      el.querySelector('#lan-sync-all')?.addEventListener('click', async (e) => {
        const btn = e.currentTarget;
        btn.disabled = true;
        await runNodeSync('');
        btn.disabled = false;
      });

      el.querySelector('#node-pin-copy')?.addEventListener('click', async () => {
        const p = S?.meshSt?.sync?.pin || '';
        toast(p && (await copyText(p)) ? `Copied PIN ${p}` : 'Copy failed.');
      });
      el.querySelector('#node-pin-regen')?.addEventListener('click', async (e) => {
        e.currentTarget.disabled = true;
        const r = await ubusCall('openwrt.services', 'mesh_sync_node', { regen_pin: true }).catch(() => null);
        toast(r?.ok ? `New Pairing PIN: ${r.pin}` : 'Could not regenerate PIN');
        await refresh();
      });
      el.querySelector('#node-sync-allow')?.addEventListener('change', async (e) => {
        const allow = e.target.checked;
        const r = await ubusCall('openwrt.services', 'mesh_sync_node', { allow }).catch(() => null);
        toast(r?.ok ? (allow ? 'Main Router Wi-Fi sync allowed' : 'Main Router Wi-Fi sync blocked') : 'Update failed');
        await refresh();
      });

      el.querySelector('#rm-auto')?.addEventListener('click', (e) => applyRoaming(() => ({
        ieee80211k: '1', rrm_neighbor_report: '1', rrm_beacon_report: '1',
        bss_transition: '1', ieee80211v: '1', mobility_domain: d.md,
      }), 'Roaming profile saved', e.currentTarget));

      el.querySelector('#rm-r')?.addEventListener('change', (e) => { el.querySelector('#rm-r-more')?.classList.toggle('hide', !e.target.checked); syncDraft(); });
      ['#rm-k', '#rm-v', '#rm-ds', '#rm-md'].forEach((s) => el.querySelector(s)?.addEventListener('change', syncDraft));
      el.querySelector('#rm-apply')?.addEventListener('click', (e) => {
        syncDraft();
        const btn = e.currentTarget;
        if (draft.r && !/^[0-9a-f]{4}$/.test(draft.md)) { toast('Mobility domain must be 4 hex characters.'); return; }
        const run = () => applyRoaming(() => {
          const vals = {
            ieee80211k: draft.k ? '1' : '0', rrm_neighbor_report: draft.k ? '1' : '0', rrm_beacon_report: draft.k ? '1' : '0',
            bss_transition: draft.v ? '1' : '0', ieee80211v: draft.v ? '1' : '0', ieee80211r: draft.r ? '1' : '0',
          };
          if (draft.r) Object.assign(vals, { mobility_domain: draft.md, ft_over_ds: draft.ftds ? '1' : '0', ft_psk_generate_local: '1' });
          return vals;
        }, 'Roaming settings saved', btn);
        if (draft.r && d.rs.r !== d.rs.total) confirmModal('Turn on 802.11r?', 'Some older IoT devices cannot connect with 802.11r on.', 'Apply', false, run);
        else run();
      });
    };

    await fetchAll(true);
    if (ctx.alive()) paint();

    // Auto-refresh live mesh node status every 6s while visible (never interrupts active typing)
    let pollTimer = null;
    const pollMesh = () => {
      if (!ctx.alive()) return;
      pollTimer = setTimeout(async () => {
        try {
          if (!document.hidden && ctx.alive()) {
            const ae = document.activeElement;
            const typing = ae && el.contains(ae) && /^(INPUT|SELECT|TEXTAREA)$/.test(ae.tagName);
            if (!typing) {
              const nextMs = await safeCall('openwrt.services', 'mesh_status');
              if (ctx.alive() && nextMs && S) {
                const prevSig = JSON.stringify((S.meshSt?.nodes || []).map((n) => [n.ip, Boolean(n.online), n.clients || 0, Boolean(n.usteer_peer)]));
                const nextSig = JSON.stringify((nextMs.nodes || []).map((n) => [n.ip, Boolean(n.online), n.clients || 0, Boolean(n.usteer_peer)]));
                if (prevSig !== nextSig) {
                  S.meshSt = nextMs;
                  paint();
                }
              }
            }
          }
        } catch { /* keep last */ } finally { pollMesh(); }
      }, 6000);
    };
    pollMesh();
    ctx.onCleanup(() => clearTimeout(pollTimer));
  });
}
