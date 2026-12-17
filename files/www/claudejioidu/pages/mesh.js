// EasyMesh & Roaming (v3): "Auto-Configure first, full control always available".
//  * Up front: a plain-English status summary, a one-click Auto-Configure Roaming profile, and a
//    3-step wired second-router setup with ONE copyable script pre-filled from this router.
//  * Right below, collapsible: Advanced & Manual Controls (individual 802.11k/v/r switches,
//    mobility domain, the three script tabs, option comparison) and Router Capabilities &
//    Diagnostics (full capability table, LAN ports, detected nodes, raw usteer data).
// Every state is detected on the router (openwrt.services wifi_caps, wireless UCI, ubus).
import { uciSet, uciApply, uciConfirm, uciRevert, fileRead } from '../ubus.js?v=11';
import { esc, ic, head, panel, row, inp, tg, seg, bd, toast, openKeep } from '../ui.js?v=9';
import { safeCall, safeUci, confirmModal } from './shared.js?v=13';
import { ico } from './icons.js?v=1';
import { loadCaps, capsProblem, describeCaps, capsTable, chip, apIfaces, roamingStats, copyText } from './wifi-caps.js?v=1';

const ipanel = (icon, title, body, right = '', cls = '') => panel(title, body, right, cls).replace('<h2>', `<h2>${ic(icon)}`);
const secH = (icon, t) => `<h2 class="sec-h">${ic(icon)}${esc(t)}</h2>`;
const topTile = (icon, k, v, sub) => `<div class="ov-tile"><div class="k">${ic(icon)}${esc(k)}</div><div class="v">${v}</div><div class="m">${sub}</div></div>`;
const on = (v) => String(v) === '1' || v === true;
const hex4 = (s) => { let h = 7; for (const c of String(s || 'jio')) h = (h * 31 + c.charCodeAt(0)) >>> 0; return (h & 0xffff).toString(16).padStart(4, '0'); };
const freqCh = (f) => { const n = Number(f); if (!n) return null; if (n >= 2412 && n <= 2484) return n === 2484 ? 14 : (n - 2407) / 5; if (n >= 5000) return (n - 5000) / 5; return null; };
const shq = (v) => `'${String(v).replace(/'/g, `'\\''`)}'`; // safe single-quoted shell string

// Suggest a free LAN address for the second router: below the DHCP pool, not used by any known device.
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

// Channel plan for the second AP: stay as far as possible from this router's channels.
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

/** The single script for the second router. Exported-for-test shape: plain shell, one editable line. */
export function buildSecondRouterScript(v) {
  const L = [];
  const add = (...x) => L.push(...x);
  add('#!/bin/sh',
    `# Second OpenWrt router: wired access point for ${v.ssid24 || v.ssid5 || 'your Wi-Fi'}.`,
    '# Made by OpenHome OS from the real settings of the main router. Run it over SSH on the SECOND router.',
    '#',
    '# >>> The only line you have to edit: your Wi-Fi password (the same one as on the main router) <<<',
    "WIFI_PASS='<SAME-WIFI-PASSWORD>'",
    '',
    `AP_IP=${shq(v.apIp)}        # address of this second router (outside the main router's DHCP pool)`,
    `GW_IP=${shq(v.gwIp)}        # the main router`,
    `SSID_2G=${shq(v.ssid24)}`,
    `SSID_5G=${shq(v.ssid5)}`,
    `CH_2G=${shq(v.ch24)}        # chosen away from the main router's channel ${v.cur24 || '?'}`,
    `CH_5G=${shq(v.ch5)}        # chosen away from the main router's channel ${v.cur5 || '?'}`,
    `ENC=${shq(v.enc)}`,
    `MD=${shq(v.md)}             # mobility domain: identical on every router in the group`,
    `FT=${v.ft ? 1 : 0}                      # 802.11r fast transition: same as the main router`,
    '',
    'case "$WIFI_PASS" in',
    "  ''|'<SAME-WIFI-PASSWORD>') echo 'Edit the WIFI_PASS line first.'; exit 1;;",
    'esac',
    '[ "${#WIFI_PASS}" -ge 8 ] || { echo "The Wi-Fi password needs at least 8 characters."; exit 1; }',
    '',
    '# 1) Network: fixed address, no DHCP server, no routing (the main router does all of that)',
    "uci set network.lan.proto='static'",
    'uci set network.lan.ipaddr="$AP_IP"',
    "uci set network.lan.netmask='255.255.255.0'",
    'uci set network.lan.gateway="$GW_IP"',
    'uci set network.lan.dns="$GW_IP"',
    'uci -q delete network.lan.ip6assign',
    "uci set dhcp.lan.ignore='1'",
    "uci set dhcp.lan.dhcpv6='disabled'",
    "uci set dhcp.lan.ra='disabled'",
    'uci -q delete network.wan',
    'uci -q delete network.wan6',
    '',
    '# 2) Wi-Fi: same names, password and security; different channels; roaming settings',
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
    '# 3) usteer settings (same as the main router)',
    'cat > /etc/config/usteer <<\'EOF_USTEER\'',
    ...String(v.usteerCfg).split('\n'),
    'EOF_USTEER',
    '',
    '# 4) usteer installs itself on first boot, once this router can reach the internet through the main router',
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
    '# 5) A wired access point needs none of these',
    '/etc/init.d/dnsmasq disable',
    '/etc/init.d/odhcpd disable',
    '/etc/init.d/firewall disable',
    '',
    'uci commit',
    'echo "Done. The router restarts now. Then plug its LAN port into a LAN port on the main router."',
    'sleep 3; reboot');
  return L.join('\n');
}

export function registerMeshPage(register) {
  register('mesh', async (el, ctx) => {
    el.classList.add('ov2', 'wf2'); // same visual scope as the Overview
    ctx.onCleanup(() => el.classList.remove('ov2', 'wf2'));

    let tabPk = 'uci';
    let draft = null;
    let S = null; // last fetched router data
    const open = { adv: false, diag: false };

    const fetchAll = async (force = true) => {
      const [raw, uciW, uciD, ifd, hints, usteerTxt, ov] = await Promise.all([
        loadCaps(force),
        safeUci('wireless'),
        safeUci('dhcp'),
        safeCall('network.interface', 'dump'),
        safeCall('luci-rpc', 'getHostHints'),
        fileRead('/etc/config/usteer').then((r) => r?.data || '').catch(() => ''),
        safeCall('openwrt.services', 'sys_overview'),
      ]);
      S = { raw, uciW, uciD, ifd, hints, usteerTxt, ov };
    };

    // ---- derive everything the page shows from the fetched data ----
    const derive = () => {
      const { raw, uciW, uciD, ifd, hints, usteerTxt, ov } = S;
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
      // one mobility domain for the whole group: the most common existing one, else derived from the SSID
      const mds = rs.live.map((a) => String(a.mobility_domain || '').toLowerCase()).filter((m) => /^[0-9a-f]{4}$/.test(m));
      const md = mds.sort((a, b) => mds.filter((x) => x === b).length - mds.filter((x) => x === a).length)[0] || hex4(rs.live[0]?.ssid || main24?.ssid || main5?.ssid);
      const optimal = rs.total > 0 && rs.live.every((a) => on(a.ieee80211k) && (on(a.bss_transition) || on(a.ieee80211v)) && String(a.mobility_domain || '').toLowerCase() === md);
      const ft = rs.total > 0 && rs.r === rs.total;
      return { raw, aps, rs, rows, rowOf, U, peers, lanV4, apIp, radios, chPlan, ports, main24, main5, r24, r5, md, optimal, ft, usteerTxt };
    };

    const usteerConfig = (d) => (d.usteerTxt.trim() ? d.usteerTxt.trim()
      : ['config usteer', "\toption network 'lan'", "\toption syslog '1'", `\tlist ssid_list '${String(d.main24?.ssid || d.main5?.ssid || 'YOUR-SSID').replace(/'/g, '')}'`].join('\n'));

    const scriptFor = (d) => buildSecondRouterScript({
      apIp: d.apIp || '<FREE-IP-IN-YOUR-LAN>', gwIp: d.lanV4?.address || '<THIS-ROUTER-IP>',
      ssid24: d.main24?.ssid || '', ssid5: d.main5?.ssid || '',
      ch24: d.r24 ? d.chPlan[d.r24.id] || '' : '', ch5: d.r5 ? d.chPlan[d.r5.id] || '' : '',
      cur24: d.r24?.channel, cur5: d.r5?.channel,
      enc: d.main24?.encryption || d.main5?.encryption || 'psk2', md: d.md, ft: d.ft, usteerCfg: usteerConfig(d),
    });

    // ---- apply roaming settings with the 90 s keep/revert safety check ----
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
      const { raw, rs, rows, rowOf, U, peers, apIp, md } = d;
      const uRow = rowOf('usteer');
      const problem = capsProblem();

      // ---- tiles ----
      const kvrTxt = rs.total ? [rs.k ? 'k' : '', rs.v ? 'v' : '', rs.r ? 'r' : ''].filter(Boolean).join(' · ') || 'Off' : '—';
      const top = `<div class="ov-top4">
        ${topTile('mesh', 'Mesh mode', esc(peers.length ? 'Wired AP group' : 'Single router'), esc(!raw ? 'Capability probe not available' : peers.length ? `${peers.length} other router${peers.length === 1 ? '' : 's'} seen` : 'No second router detected yet'))}
        ${topTile('pulse', 'Fast roaming', esc(kvrTxt), `On ${rs.k} / ${rs.v} / ${rs.r} of ${rs.total} main SSIDs (k / v / r)`)}
        ${topTile('shield', 'Steering (usteer)', esc(uRow?.state === 'active' ? 'Running' : uRow?.state === 'limited' ? 'Installed' : uRow?.state === 'unknown' ? 'Unknown' : 'Not installed'), esc(uRow?.detail || ''))}
        ${topTile('chip', 'EasyMesh (Multi-AP)', esc(rowOf('easymesh')?.state === 'active' ? 'Available' : rowOf('easymesh')?.state === 'unknown' ? 'Unknown' : 'Not available'), esc(rowOf('easymesh')?.state === 'missing' ? 'No controller/agent on this firmware' : rowOf('easymesh')?.detail || ''))}
      </div>`;

      // ---- plain-English summary (always visible, never a silent failure) ----
      const roamState = !rs.total ? 'unknown' : d.optimal ? 'active' : 'limited';
      const roamText = !rs.total ? 'No enabled main Wi-Fi network was found.'
        : d.optimal ? `Phones can move between access points smoothly. 802.11k and 802.11v are on for all ${rs.total} main network${rs.total === 1 ? '' : 's'}.`
          : `Roaming help is not fully set up (802.11k on ${rs.k} of ${rs.total}, 802.11v on ${rs.v} of ${rs.total}). Auto-Configure below fixes this in one click.`;
      const steerState = !raw ? 'unknown' : uRow?.state === 'active' ? 'active' : uRow?.state === 'limited' ? 'limited' : 'missing';
      const steerText = !raw ? 'Not verified: the router did not answer the capability check.'
        : uRow?.state === 'active' ? 'usteer is running. It moves phones to the better band or access point and finds a second router.'
          : uRow?.state === 'limited' ? `usteer is installed but not working yet. ${uRow.detail}`
            : 'usteer is not installed. You only need it when you add a second router.';
      const secState = !raw ? 'unknown' : peers.length ? 'active' : 'limited';
      const secText = !raw ? 'Not verified.' : peers.length ? `${peers.length} second router${peers.length === 1 ? ' is' : 's are'} connected over the cable.` : 'No second router is connected. That is fine if you only have one.';
      const g = (state, title, text) => `<li class="gl"><span class="gl-d ${state}" aria-hidden="true"></span><div><b>${esc(title)}</b><span>${esc(text)}</span></div>${chip(state)}</li>`;
      const banner = !raw ? `<section class="ms-note warn" role="alert">${ico('alert')}<div><b>${esc(problem?.title || 'Backend update needed for full detection')}</b><span>${esc(problem ? `${problem.body} ${problem.fix}` : 'The router did not answer the capability check. Install the update with apply_update.py --push.')} Roaming controls below still work from the wireless settings.</span></div></section>` : '';
      const glance = ipanel('pulse', 'Your Wi-Fi at a glance', `<ul class="glance">${g(roamState, 'Roaming between access points', roamText)}${g(steerState, 'Smart steering', steerText)}${g(secState, 'Second router', secText)}</ul>`);

      // ---- A: Auto-Configure Roaming ----
      const sName = rs.live.map((a) => `${esc(a.ssid)} <span class="nw">(${esc(a.band)})</span>`).join(', ');
      const prof = (label, now, willSet) => `<li class="${now ? 'done' : 'todo'}"><i aria-hidden="true"></i><span>${label}</span><em>${now ? 'Already set' : willSet}</em></li>`;
      const kOk = rs.total > 0 && rs.k === rs.total;
      const vOk = rs.total > 0 && rs.v === rs.total;
      const mdOk = rs.total > 0 && rs.live.every((a) => String(a.mobility_domain || '').toLowerCase() === md);
      const auto = ipanel('pulse', 'Auto-Configure Roaming', rs.total ? `
        <p class="lead">One click applies the safest high-performance roaming profile to your ${rs.total} main network${rs.total === 1 ? '' : 's'}: ${sName}.</p>
        <ul class="prof">
          ${prof('802.11k neighbour reports: On', kOk, 'Will turn on')}
          ${prof('802.11v BSS transition: On', vOk, 'Will turn on')}
          ${prof(`Shared mobility domain: <code>${esc(md)}</code>`, mdOk, 'Will set')}
          <li class="keep"><i aria-hidden="true"></i><span>802.11r fast transition: ${d.ft ? 'On' : 'Off'}</span><em>Left as is</em></li>
        </ul>
        <p class="hint">802.11r stays ${d.ft ? 'on because you already use it' : 'off by default, because some older phones and smart-home gadgets cannot join a network that uses it'}. You can change it under Advanced.</p>
        <div class="form-actions"><button type="button" class="btn primary" id="rm-auto">${ic('check')} ${d.optimal ? 'Already configured · re-apply' : 'Auto-Configure Roaming'}</button></div>
        <p class="hint" style="margin:10px 0 0">Wi-Fi reloads when applied. You get 90 seconds to keep or revert, so you cannot lock yourself out.</p>`
        : '<div class="empty">No enabled main SSID was found in the wireless configuration.</div>', d.optimal ? bd('Configured', 'good') : bd('Needs setup', 'warn'));

      // ---- B: second router, 3 steps ----
      const ssidTxt = [d.main24?.ssid, d.main5?.ssid].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join(' / ') || '—';
      const second = ipanel('repeat', 'Add a second router by cable', `
        <ol class="qs">
          <li><span class="ms-n">1</span><div><b>Connect your computer to the second router</b><p>Use only the second router for now, not this one. A new OpenWrt router starts at <code>192.168.1.1</code>, the same as this router, so the two must not be linked yet. Then open an SSH session: <code>ssh root@192.168.1.1</code></p></div></li>
          <li><span class="ms-n">2</span><div><b>Copy the script, change one line, paste it</b><p>Edit only <code>WIFI_PASS</code>. The script sets the address, channels, Wi-Fi and roaming, then restarts the router.</p>
            <button type="button" class="btn sm primary" id="qs-copy">${ic('file')} Copy script</button></div></li>
          <li><span class="ms-n">3</span><div><b>Plug it into this router</b><p>Cable from a LAN port on the second router to a LAN port here (not WAN). usteer installs itself within a minute or two, once it can reach the internet through this router.</p>
            <div class="qs-st">${chip(peers.length ? 'active' : raw ? 'limited' : 'unknown', peers.length ? 'Second router connected' : raw ? 'Waiting for it to appear' : 'Not verified')}</div></div></li>
        </ol>
        <div class="qs-vals"><div><small>Second router address</small><b class="mono">${esc(apIp || 'Pick a free address')}</b></div><div><small>Wi-Fi name</small><b>${esc(ssidTxt)}</b></div>
          <div><small>Channels (2.4 / 5 GHz)</small><b>${esc(d.r24 ? d.chPlan[d.r24.id] || 'auto' : '—')} / ${esc(d.r5 ? d.chPlan[d.r5.id] || 'auto' : '—')}</b></div><div><small>Mobility domain</small><b class="mono">${esc(md)}</b></div></div>
        <p class="hint" style="margin:12px 0 0">Your password is never put in the script. ${apIp ? '' : 'Your LAN is not a /24, so the address is left for you to choose. '}Channels are a starting plan; check them in Channel Analysis.</p>`);

      // ---- Advanced & Manual Controls ----
      const first = rs.live[0];
      if (!draft) draft = { k: rs.total > 0 && rs.k === rs.total, v: rs.total > 0 && rs.v === rs.total, r: rs.total > 0 && rs.r === rs.total, md: first?.mobility_domain || md, ftds: on(first?.ft_over_ds) };
      const manual = rs.total ? `
        <h3 class="disc-h">Roaming switches</h3>
        <p class="hint" style="margin:0 0 6px">Applies to ${rs.total} main (non-guest) SSID${rs.total === 1 ? '' : 's'}: ${sName}.</p>
        ${row('802.11k · neighbour reports', tg(draft.k, draft.k ? 'On' : 'Off', '802.11k', 'id="rm-k"'), 'Tells phones which other access points are nearby so they can pick one faster.')}
        ${row('802.11v · BSS transition', tg(draft.v, draft.v ? 'On' : 'Off', '802.11v', 'id="rm-v"'), 'Lets the router politely ask a phone to move to a better access point.')}
        ${row('802.11r · fast transition', tg(draft.r, draft.r ? 'On' : 'Off', '802.11r', 'id="rm-r"'), 'Skips most of the handshake when moving. A few old devices and IoT gadgets cannot join with it on.')}
        <div id="rm-r-more" class="${draft.r ? '' : 'hide'}">
          ${row('Mobility domain', inp(draft.md, 'a1b2', 'text', 'id="rm-md" maxlength="4" spellcheck="false" style="max-width:120px"'), 'Four hex characters. It must be identical on every router in the group.')}
          ${row('Fast transition over DS', tg(draft.ftds, draft.ftds ? 'On' : 'Off', 'FT over DS', 'id="rm-ds"'), 'Keep off unless your clients need it. Over-the-air is the most compatible.')}
        </div>
        <div class="form-actions"><button type="button" class="btn primary" id="rm-apply">${ic('check')} Apply these switches</button></div>`
        : '<div class="empty">No enabled main SSID was found in the wireless configuration.</div>';

      const pm = raw?.pkg_manager?.name;
      const pkgLines = [
        '# Manual route: install usteer yourself on BOTH routers, with the package manager each one uses.',
        pm === 'apk' ? '# This router uses apk (opkg is not installed here):' : pm === 'opkg' ? '# This router uses opkg:' : '# Package manager not detected on this router:',
        pm === 'opkg' ? 'opkg update && opkg install usteer' : 'apk update && apk add usteer',
        '# Second router, if it runs OpenWrt 24.10 or older (opkg):',
        'opkg update && opkg install usteer',
        '/etc/init.d/usteer enable && /etc/init.d/usteer start',
        '# Keep the same wpad flavour on both routers (check with: apk list -I | grep wpad).',
      ];
      const usteerNote = d.usteerTxt.trim() ? "# Copy of this router's /etc/config/usteer. Use the same values on the second router.\n" : '# This router has no /etc/config/usteer yet. A minimal file for both routers:\n';
      const packs = { uci: ['second-router.sh', scriptFor(d)], pkg: ['install-usteer.sh', pkgLines.join('\n')], usteer: ['/etc/config/usteer', usteerNote + usteerConfig(d)] };
      const [pkName, pkText] = packs[tabPk];
      const scriptsBlock = `<h3 class="disc-h">Second-router scripts</h3>${seg('data-pk', [['uci', 'Second router'], ['pkg', 'Packages'], ['usteer', 'usteer config']], tabPk)}
        <div class="codeblock"><div class="cb-bar"><span class="mono">${esc(pkName)}</span><button type="button" class="btn sm" id="cb-copy">${ic('file')} Copy</button></div><pre><code>${esc(pkText)}</code></pre></div>
        <p class="hint" style="margin:10px 0 0">The Wi-Fi password is never written here. Replace <code>&lt;SAME-WIFI-PASSWORD&gt;</code> yourself.</p>`;

      const optRow = (name, back, roam2, here, st) => `<div class="cmp-row"><div class="cmp-n"><b>${esc(name)}</b><small>${esc(back)}</small></div><div class="cmp-r">${esc(roam2)}</div><div class="cmp-s">${chip(st, here)}</div></div>`;
      const stU = uRow?.state;
      const stE = rowOf('easymesh')?.state;
      const stS = rowOf('scan')?.state;
      const cmp = `<h3 class="disc-h">Mesh options compared</h3><div class="cmp"><div class="cmp-row cmp-h"><div>Option</div><div>What you get</div><div>On this router</div></div>
        ${optRow('Same SSID on two routers', 'Any backhaul', 'Phones decide when to move. No steering, no fast transition.', 'Works', 'active')}
        ${optRow('Wired OpenWrt APs + 802.11k/v/r + usteer', 'Ethernet to a LAN port', 'Steered, fast roaming, full wired speed to the second router.', stU === 'active' ? (peers.length ? 'Running' : 'Ready') : stU === 'limited' ? 'Needs start' : stU === 'unknown' ? 'Not verified' : 'Needs usteer', stU === 'active' ? 'active' : stU === 'limited' ? 'limited' : stU === 'unknown' ? 'unknown' : 'missing')}
        ${optRow('EasyMesh / Multi-AP', 'Wired or wireless', 'Central controller manages every node.', stE === 'active' ? 'Detected' : stE === 'unknown' ? 'Not verified' : 'Not on this firmware', stE === 'active' ? 'active' : stE === 'unknown' ? 'unknown' : 'missing')}
        ${optRow('Wi-Fi repeater (Extend Wi-Fi)', 'Wireless uplink', 'Easy, but a single radio halves its airtime and the uplink may force your channel.', stS === 'active' ? 'Available' : stS === 'unknown' ? 'Not verified' : 'Needs Wi-Fi scanning', stS === 'active' ? 'limited' : stS === 'unknown' ? 'unknown' : 'missing')}
      </div>`;
      const advBody = `${manual}<hr class="disc-hr">${scriptsBlock}<hr class="disc-hr">${cmp}`;

      // ---- Router Capabilities & Diagnostics ----
      const localInfo = Object.entries(U.local_info || {});
      const nodeRow = (name, o, here) => {
        const ch = freqCh(o?.freq) ?? o?.channel;
        const bits = [o?.ssid ? esc(o.ssid) : '', ch ? `Ch ${esc(ch)}` : '', o?.n_assoc != null ? `${esc(o.n_assoc)} client${Number(o.n_assoc) === 1 ? '' : 's'}` : '', o?.load != null ? `load ${esc(o.load)}%` : '', o?.noise != null ? `${esc(o.noise)} dBm noise` : ''].filter(Boolean);
        return `<div class="ms-node ${here ? 'here' : ''}"><div class="devicon">${ic(here ? 'chip' : 'wifi')}</div><div class="dn"><b>${esc(name)}</b><small>${bits.join(' · ') || (here ? 'This router' : 'Peer node')}</small></div>${here ? bd('This router', 'good') : bd('Peer', '')}</div>`;
      };
      const remoteInfo = Object.entries(U.remote_info || {});
      const nodes = `${localInfo.length ? localInfo.map(([k, v]) => nodeRow(k, v, true)).join('') : `<div class="ms-node here"><div class="devicon">${ic('chip')}</div><div class="dn"><b>This router</b><small>${raw?.ubus?.usteer ? 'usteer returned no local node data' : 'usteer data not available'}</small></div>${bd('This router', 'good')}</div>`}
        ${remoteInfo.length ? remoteInfo.map(([k, v]) => nodeRow(k, v, false)).join('') : peers.map(([k, v]) => nodeRow(k, v, false)).join('')}
        ${!peers.length && !remoteInfo.length ? '<div class="empty">No second router detected.</div>' : ''}`;
      const portsHtml = d.ports.length ? `<div class="ms-ports">${d.ports.map((p) => `<span class="ms-port ${p.up ? 'up' : ''}"><i></i>${esc(p.name)}<small>${p.up ? (p.speed > 0 ? (p.speed >= 1000 ? `${p.speed / 1000} Gbps` : `${p.speed} Mbps`) : 'Linked') : 'No link'}</small></span>`).join('')}</div>` : '<p class="hint">LAN port status is not available.</p>';
      const rawJson = raw ? esc(JSON.stringify({ pkg_manager: raw.pkg_manager, wpad: raw.wpad, ubus: raw.ubus, ubus_methods: raw.ubus_methods, usteer: { binary: U.binary, init: U.init, config: U.config, running: U.running, peers: peers.length, local_info: U.local_info, remote_hosts: U.remote_hosts }, easymesh: raw.easymesh }, null, 2)) : '';
      const diagBody = `<h3 class="disc-h">Firmware capabilities ${raw ? bd('Detected on router', 'good') : bd('Not verified', 'warn')}</h3>${capsTable(rows)}
        <hr class="disc-hr"><h3 class="disc-h">LAN ports and nodes</h3>${portsHtml}<div class="ms-nodes" style="margin-top:12px">${nodes}</div>
        ${raw ? `<hr class="disc-hr"><h3 class="disc-h">Raw usteer / detection data</h3><pre class="codeblock-raw">${rawJson}</pre>` : ''}`;
      const okRows = rows.filter((r) => r.state === 'active').length;
      const diagSub = raw ? `${okRows} of ${rows.length} features active · ${peers.length} peer${peers.length === 1 ? '' : 's'}` : 'Capability check did not answer';

      el.innerHTML = `${head('EasyMesh & Roaming', 'Smooth roaming and an optional wired second router. Everything shown is detected on this router.', 'Wi-Fi & Mesh', `<button type="button" class="btn sm" id="ms-ref">${ic('refresh')} Refresh</button>`)}
        ${banner}${top}${glance}
        ${secH('check', 'Quick setup')}
        <div class="grid12 eq"><div class="s6">${auto}</div><div class="s6">${second}</div></div>
        ${disc('adv', 'sliders', 'Advanced & manual controls', '802.11k / v / r switches, mobility domain, full scripts, option comparison', advBody)}
        ${disc('diag', 'shield', 'Router capabilities & diagnostics', diagSub, diagBody)}`;
      bind(d, pkText);
    };

    const syncDraft = () => {
      if (!draft) return;
      const q = (id) => el.querySelector(id);
      if (q('#rm-k')) draft.k = q('#rm-k').checked;
      if (q('#rm-v')) draft.v = q('#rm-v').checked;
      if (q('#rm-r')) draft.r = q('#rm-r').checked;
      if (q('#rm-md')) draft.md = q('#rm-md').value.trim().toLowerCase();
      if (q('#rm-ds')) draft.ftds = q('#rm-ds').checked;
    };

    const refresh = async () => { await fetchAll(true); if (ctx.alive()) paint(); };

    const bind = (d, pkText) => {
      el.querySelector('#ms-ref')?.addEventListener('click', () => { draft = null; toast('Refreshing…'); refresh(); });
      el.querySelectorAll('details.disc').forEach((x) => x.addEventListener('toggle', () => { open[x.dataset.disc] = x.open; }));
      el.querySelectorAll('[data-pk]').forEach((b) => { b.onclick = () => { syncDraft(); tabPk = b.dataset.pk; paint(); }; });
      el.querySelector('#cb-copy')?.addEventListener('click', async () => { toast((await copyText(pkText)) ? 'Copied to clipboard' : 'Copy failed. Select the text and copy it manually.'); });
      el.querySelector('#qs-copy')?.addEventListener('click', async () => { toast((await copyText(scriptFor(d))) ? 'Script copied. Edit the WIFI_PASS line, then paste it on the second router.' : 'Copy failed. Open Advanced & manual controls and copy it from there.'); });

      // one-click profile: k on, v on, shared mobility domain; 802.11r is left exactly as it is
      el.querySelector('#rm-auto')?.addEventListener('click', (e) => applyRoaming((a) => ({
        ieee80211k: '1', rrm_neighbor_report: '1', rrm_beacon_report: '1',
        bss_transition: '1', ieee80211v: '1',
        mobility_domain: d.md,
      }), 'Roaming profile saved', e.currentTarget));

      el.querySelector('#rm-r')?.addEventListener('change', (e) => { el.querySelector('#rm-r-more')?.classList.toggle('hide', !e.target.checked); syncDraft(); });
      ['#rm-k', '#rm-v', '#rm-ds', '#rm-md'].forEach((s) => el.querySelector(s)?.addEventListener('change', syncDraft));
      el.querySelector('#rm-apply')?.addEventListener('click', (e) => {
        syncDraft();
        const btn = e.currentTarget;
        if (draft.r && !/^[0-9a-f]{4}$/.test(draft.md)) { toast('Mobility domain must be 4 hex characters, e.g. a1b2'); return; }
        const run = () => applyRoaming(() => {
          const vals = {
            ieee80211k: draft.k ? '1' : '0', rrm_neighbor_report: draft.k ? '1' : '0', rrm_beacon_report: draft.k ? '1' : '0',
            bss_transition: draft.v ? '1' : '0', ieee80211v: draft.v ? '1' : '0', ieee80211r: draft.r ? '1' : '0',
          };
          if (draft.r) Object.assign(vals, { mobility_domain: draft.md, ft_over_ds: draft.ftds ? '1' : '0', ft_psk_generate_local: '1' });
          return vals;
        }, 'Roaming settings saved', btn);
        if (draft.r && d.rs.r !== d.rs.total) confirmModal('Turn on 802.11r?', 'Fast transition improves roaming, but some older phones, printers and smart-home devices cannot connect to an SSID that uses it. You can turn it off again here.', 'Apply', false, run);
        else run();
      });
    };

    await fetchAll(true);
    if (ctx.alive()) paint();
  });
}
