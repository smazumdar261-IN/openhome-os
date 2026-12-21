// Network Map: Pure Claude SVG Topology + Offline Separation + Instant Inspector
import { ubusCall } from '../ubus.js?v=11';
import { esc, ic, head, panel, tiles, kv, btn, bd, sigHtml, deviceIcon, fmtBytes, fmtSpeed, fmtDur, toast } from '../ui.js?v=9';
import { statusDot, ico } from './icons.js?v=1';
import { safeCall, fetchSnapshot, promptModal, getMeshNodeState, meshNodeLockCard } from './shared.js?v=17';

export function registerMapPage(register) {
  register('map', async (el, ctx) => {
    const initialNode = getMeshNodeState();
    if (initialNode.isNode) {
      el.innerHTML = meshNodeLockCard(
        initialNode.mainIp,
        initialNode.mainUrl,
        'Network Map and topology controls are managed by your Main Router to prevent conflicts and keep roaming unified.'
      );
      return;
    }
    let snap = null;
    let selected = { kind: 'router', id: 'router' }; // { kind: 'router'|'hub'|'device', id: string }

    // nowrap helpers: keep number + unit together
    const nw = (t) => `<span class="nw">${esc(String(t))}</span>`;
    const dbm = (v) => nw(`${v ?? '—'} dBm`);

    const buckets = (s) => {
      const online5 = s.clients.filter((c) => c.online && c.conn === 'wifi' && c.band === '5 GHz');
      const online24 = s.clients.filter((c) => c.online && c.conn === 'wifi' && c.band !== '5 GHz' && c.band !== '6 GHz');
      const online6 = s.clients.filter((c) => c.online && c.conn === 'wifi' && c.band === '6 GHz');
      const wired = s.clients.filter((c) => c.online && c.conn === 'wired');
      const offline = s.clients.filter((c) => !c.online);
      return { '5 GHz': online5, '2.4 GHz': online24, '6 GHz': online6, Wired: wired, Offline: offline };
    };

    const drawSvg = () => {
      if (!snap) return '';
      const b = buckets(snap);
      const hubs = [
        { id: '5 GHz', label: '5 GHz Wi-Fi', count: b['5 GHz'].length, color: 'var(--accent)' },
        { id: '2.4 GHz', label: '2.4 GHz Wi-Fi', count: b['2.4 GHz'].length, color: 'var(--accent)' },
        ...(snap.has6GHz ? [{ id: '6 GHz', label: '6 GHz Wi-Fi', count: b['6 GHz'].length, color: 'var(--accent)' }] : []),
        { id: 'Wired', label: 'Wired LAN', count: b.Wired.length, color: 'var(--good)' },
      ];

      const W = 740, H = 430;
      const rx = 370, ry = 132;
      const spacing = hubs.length === 4 ? 170 : 210;
      const startX = rx - ((hubs.length - 1) * spacing) / 2;
      const hubY = 252;

      // Active preview nodes: show up to 4 top nodes for the currently selected hub (never Offline unless clicked!)
      const activeHubId = selected.kind === 'hub'
        ? selected.id
        : selected.kind === 'device'
          ? (snap.clients.find((c) => c.mac === selected.id)?.band || '5 GHz')
          : null;
      const previewClients = activeHubId && b[activeHubId] ? b[activeHubId].slice(0, 5) : [];

      const wanIp = snap.wan?.['ipv4-address']?.[0]?.address || 'No WAN IP';
      const wanUp = Boolean(snap.wan?.up);

      return `<div class="mapw"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Network topology map">
        <!-- WAN -> Router -->
        <line x1="${rx}" y1="62" x2="${rx}" y2="104" stroke="${wanUp ? 'var(--good)' : 'var(--crit)'}" stroke-width="2.5"/>
        <g class="nd ${selected.kind === 'wan' ? 'sel' : ''}" data-pick="wan:wan">
          <rect x="${rx - 95}" y="16" width="190" height="46" rx="14" stroke-width="1.5"/>
          <circle cx="${rx - 73}" cy="39" r="5" fill="${wanUp ? 'var(--good)' : 'var(--crit)'}"/>
          <text x="${rx - 60}" y="35" font-weight="700">Internet (${esc(snap.wanDev)})</text>
          <text x="${rx - 60}" y="51" class="s">${wanUp ? esc(wanIp) : 'Disconnected'}</text>
        </g>

        <!-- Router Center Hub -->
        <g class="hub ${selected.kind === 'router' && selected.id === 'router' ? 'sel' : ''}" data-pick="router:router">
          <circle class="bg" cx="${rx}" cy="${ry}" r="42" fill="var(--panel-2)" stroke="var(--accent)" stroke-width="2.2"/>
          <circle class="ring" cx="${rx}" cy="${ry}" r="48" fill="none" stroke="var(--accent)" stroke-opacity=".22" stroke-width="${selected.kind === 'router' ? 4 : 1.5}"/>
          <text x="${rx}" y="${ry - 3}" text-anchor="middle" font-weight="800">Router</text>
          <text x="${rx}" y="${ry + 13}" text-anchor="middle" class="s">${snap.clients.filter((c) => c.online).length} online</text>
        </g>

        <!-- Spokes & Hub Circles -->
        ${hubs.map((h, idx) => {
          const hx = startX + idx * spacing;
          const isSel = selected.kind === 'hub' && selected.id === h.id;
          return `<line x1="${rx}" y1="${ry + 42}" x2="${hx}" y2="${hubY - 32}" stroke="${h.count ? h.color : 'var(--line)'}" stroke-width="2" stroke-opacity="${h.count ? 0.7 : 0.45}"/>
            <g class="hub ${isSel ? 'sel' : ''}" data-pick="hub:${esc(h.id)}">
              <circle class="bg" cx="${hx}" cy="${hubY}" r="32" fill="var(--panel-2)" stroke="${h.color}" stroke-width="${isSel ? 2.6 : 1.6}"/>
              <text x="${hx}" y="${hubY - 3}" text-anchor="middle" font-weight="700">${esc(h.id)}</text>
              <text x="${hx}" y="${hubY + 13}" text-anchor="middle" class="s">${h.count} device${h.count === 1 ? '' : 's'}</text>
            </g>`;
        }).join('')}

        <!-- Separate Offline Circle (strictly separated, collapsed by default) -->
        <line x1="${rx - 36}" y1="${ry + 22}" x2="112" y2="${ry}" stroke="var(--line)" stroke-width="1.6" stroke-dasharray="4 4"/>
        <g class="hub ${selected.kind === 'hub' && selected.id === 'Offline' ? 'sel' : ''}" data-pick="hub:Offline">
          <circle class="bg" cx="84" cy="${ry}" r="28" fill="var(--panel-2)" stroke="var(--muted)" stroke-width="${selected.kind === 'hub' && selected.id === 'Offline' ? 2.4 : 1.4}" stroke-dasharray="3 2"/>
          <text x="84" y="${ry - 3}" text-anchor="middle" font-weight="700">Offline</text>
          <text x="84" y="${ry + 12}" text-anchor="middle" class="s">${b.Offline.length}</text>
        </g>

        <!-- Selected Hub Expanded Nodes (max 5 visual pills along bottom) -->
        ${previewClients.map((c, i) => {
          const span = Math.min(620, previewClients.length * 142);
          const cx = (W / 2) - span / 2 + (i + 0.5) * (span / previewClients.length);
          const cy = 365;
          const hubIdx = hubs.findIndex((h) => h.id === activeHubId);
          const srcX = hubIdx >= 0 ? startX + hubIdx * spacing : 84;
          const srcY = hubIdx >= 0 ? hubY + 32 : ry + 28;
          const isSel = selected.kind === 'device' && selected.id === c.mac;
          return `<path d="M ${srcX} ${srcY} C ${srcX} ${cy - 30}, ${cx} ${srcY + 25}, ${cx} ${cy - 24}" fill="none" stroke="var(--line)" stroke-width="1.4"/>
            <g class="nd ${isSel ? 'sel' : ''}" data-pick="device:${esc(c.mac)}">
              <rect x="${cx - 64}" y="${cy - 24}" width="128" height="48" rx="11" stroke-width="1.5"/>
              <title>${esc(c.name)}</title>
              <text x="${cx}" y="${cy - 4}" text-anchor="middle" font-weight="600">${esc(c.name.slice(0, 14))}</text>
              <text x="${cx}" y="${cy + 12}" text-anchor="middle" class="s">${esc(c.ip || c.mac.slice(9))}</text>
            </g>`;
        }).join('')}
      </svg>
        <div class="map-legend" aria-hidden="true">
          <span><i class="lg good"></i>Online link</span>
          <span><i class="lg acc"></i>Wi-Fi band</span>
          <span><i class="lg off"></i>Offline (dashed)</span>
          <span class="hint">${ic('eye')} Tap a node to inspect</span>
        </div>
      </div>`;
    };

    // Mobile layout: the same topology as a vertical tree (Internet -> Router -> bands -> devices).
    // The wide SVG is hidden on small screens (CSS), so nothing needs horizontal scrolling.
    const drawTree = () => {
      if (!snap) return '';
      const b = buckets(snap);
      const wanUp = Boolean(snap.wan?.up);
      const wanIp = snap.wan?.['ipv4-address']?.[0]?.address || '';
      const hubs = [
        { id: '5 GHz', label: '5 GHz Wi-Fi', icon: 'wifi' },
        { id: '2.4 GHz', label: '2.4 GHz Wi-Fi', icon: 'wifi' },
        ...(snap.has6GHz ? [{ id: '6 GHz', label: '6 GHz Wi-Fi', icon: 'wifi' }] : []),
        { id: 'Wired', label: 'Wired LAN', icon: 'list' },
        { id: 'Offline', label: 'Offline', icon: 'clock', off: true },
      ];
      const activeHub = selected.kind === 'hub' ? selected.id
        : selected.kind === 'device' ? (snap.clients.find((c) => c.mac === selected.id)?.online ? snap.clients.find((c) => c.mac === selected.id)?.band : 'Offline')
          : null;
      const hubKey = (id) => (id === 'Wired' || id === 'Offline' ? id : id);
      return `<div class="mtree" aria-label="Network topology">
        <button type="button" class="mt-node ${selected.kind === 'wan' ? 'sel' : ''}" data-pick="wan:wan">
          <span class="mt-dot ${wanUp ? 'ok' : 'bad'}"></span><span class="mt-t"><b>Internet (${esc(snap.wanDev)})</b><small>${wanUp ? esc(wanIp || 'Connected') : 'Disconnected'}</small></span>
        </button>
        <div class="mt-link ${wanUp ? 'ok' : 'bad'}" aria-hidden="true"></div>
        <button type="button" class="mt-node router ${selected.kind === 'router' && selected.id === 'router' ? 'sel' : ''}" data-pick="router:router">
          <span class="mt-ic">${ic('chip')}</span><span class="mt-t"><b>Router</b><small>${snap.clients.filter((c) => c.online).length} online</small></span>
        </button>
        <div class="mt-branches">
          ${hubs.map((h) => {
    const list = b[hubKey(h.id)] || [];
    const open = activeHub === h.id;
    return `<div class="mt-branch ${h.off ? 'off' : ''} ${open ? 'open' : ''}">
              <button type="button" class="mt-hub ${selected.kind === 'hub' && selected.id === h.id ? 'sel' : ''}" data-pick="hub:${esc(h.id)}" aria-expanded="${open}">
                <span class="mt-ic">${ic(h.icon)}</span><span class="mt-t"><b>${esc(h.label)}</b><small>${list.length} device${list.length === 1 ? '' : 's'}</small></span><span class="mt-chev" aria-hidden="true"></span>
              </button>
              ${open ? `<div class="mt-devs">${list.length ? list.map((c) => `<button type="button" class="mt-dev ${selected.kind === 'device' && selected.id === c.mac ? 'sel' : ''}" data-pick="device:${esc(c.mac)}">
                <span class="devicon">${ic(deviceIcon(c.name))}</span><span class="mt-t"><b>${esc(c.name)}</b><small class="mono">${esc(c.ip || c.mac)}${c.blocked ? ' · Blocked' : ''}</small></span>${c.online ? (c.conn === 'wifi' ? sigHtml(c.bars) : '') : statusDot('off', 'Offline')}
              </button>`).join('') : '<div class="mt-empty">No devices here.</div>'}</div>` : ''}
            </div>`;
  }).join('')}
        </div>
      </div>`;
    };

    const drawInspector = () => {
      if (!snap) return '';
      const b = buckets(snap);
      const online = snap.clients.filter((c) => c.online).length;
      const groupRow = (id, label, list) => `<button type="button" class="devrow2 grp" data-pick="hub:${esc(id)}">
          <div class="devicon">${ic(id === 'Wired' ? 'list' : id === 'Offline' ? 'clock' : 'wifi')}</div>
          <div class="dn"><b>${esc(label)}</b><small>${list.length} device${list.length === 1 ? '' : 's'}</small></div>
          <div class="rt map-rt">${ico('chev')}</div></button>`;
      const groupsList = () => `<div class="devlist">${[
        groupRow('5 GHz', '5 GHz Wi-Fi', b['5 GHz']),
        groupRow('2.4 GHz', '2.4 GHz Wi-Fi', b['2.4 GHz']),
        ...(snap.has6GHz ? [groupRow('6 GHz', '6 GHz Wi-Fi', b['6 GHz'])] : []),
        groupRow('Wired', 'Wired LAN', b.Wired),
        groupRow('Offline', 'Offline', b.Offline),
      ].join('')}</div>`;

      const { isNode, mainIp } = getMeshNodeState();
      const lockTip = `Managed by main router (${mainIp})`;
      if (selected.kind === 'wan') {
        const w = snap.wan || {};
        return panel('Internet (ISP / WAN)', `
          ${kv([
    ['Interface', `<span class="mono">${esc(snap.wanDev)}</span>`],
    ['Status', w.up ? bd('Connected', 'good') : bd('Disconnected', 'crit')],
    ['Protocol', esc(String(w.proto || '—').toUpperCase())],
    ['WAN IPv4', `<span class="mono">${esc(w['ipv4-address']?.[0]?.address || '—')}</span>`],
    ['Gateway', `<span class="mono">${esc(w.route?.find((r) => r.target === '0.0.0.0')?.nexthop || w.route?.[0]?.nexthop || '—')}</span>`],
    ['DNS servers', `<span class="mono">${esc((w['dns-server'] || []).join(', ') || 'Auto')}</span>`],
    ['Connected for', w.up ? fmtDur(w.uptime) : '—'],
    ['Shared by', `${online} online device${online === 1 ? '' : 's'}`],
  ])}
          <div class="acts2 map-links">${isNode
            ? `<button type="button" class="btn sm is-node-locked" disabled aria-disabled="true" title="${esc(lockTip)}">${ic('lock')} Internet settings</button>`
            : `<a class="btn sm" href="#wan">${ic('globe')} Internet settings</a>`}</div>`);
      }

      if (selected.kind === 'router') {
        const mem = snap.sysinfo?.memory;
        const memPct = mem?.total ? Math.round(((mem.total - (mem.available ?? mem.free ?? 0)) / mem.total) * 100) : null;
        const lan = (snap.ifdump || []).find((i) => i.interface === 'lan');
        const l1 = Array.isArray(snap.sysinfo?.load) ? (snap.sysinfo.load[0] / 65536).toFixed(2) : null;
        return panel(snap.board.modelClean, `
          ${kv([
    ['Firmware', esc(snap.board.osClean || '—')],
    ['Hostname', `<span class="mono">${esc(snap.board.hostname || '—')}</span>`],
    ['LAN address', `<span class="mono">${esc(lan?.['ipv4-address']?.[0]?.address || '—')}</span>`],
    ['System uptime', fmtDur(snap.sysinfo?.uptime)],
    ['Memory used', memPct == null ? '—' : `${memPct}%`],
    ['Load (1 min)', l1 ?? '—'],
    ['Clients', `${online} online · ${snap.clients.length - online} offline`],
  ])}
          <div class="map-sub">Connected groups</div>
          ${groupsList()}
          <div class="acts2 map-links">
            ${isNode
              ? `<button type="button" class="btn sm is-node-locked" disabled aria-disabled="true" title="${esc(lockTip)}">${ic('lock')} Wi-Fi settings</button>`
              : `<a class="btn sm" href="#wifi-24">${ic('wifi')} Wi-Fi settings</a>`}
          </div>`);
      }

      if (selected.kind === 'hub') {
        const list = b[selected.id] || [];
        const titles = { Wired: 'Wired LAN', Offline: 'Offline devices' };
        const note = selected.id === 'Offline' ? 'Known devices that are not connected right now.' : selected.id === 'Wired' ? 'Devices connected by Ethernet cable to the LAN ports.' : `Devices connected on ${selected.id} Wi-Fi.`;
        return panel(`${titles[selected.id] || `${selected.id} Wi-Fi`} (${list.length})`, `
          <p class="hint map-note">${esc(note)}</p>
          ${list.length ? `<div class="devlist">${list.map((c) => `
            <button type="button" class="devrow2" data-pick="device:${esc(c.mac)}">
              <div class="devicon">${ic(deviceIcon(c.name))}</div>
              <div class="dn"><b>${esc(c.name)}</b><small><span class="nw">${esc(c.ip || c.mac)}</span>${c.quarantined ? ' <span class="nw">· Quarantined</span>' : c.blocked ? ' <span class="nw">· Blocked</span>' : ''}</small></div>
              <div class="rt map-rt">${c.online ? (c.conn === 'wifi' ? `${sigHtml(c.bars)}<small class="mono">${dbm(c.signal)}</small>` : bd('Wired', 'good')) : bd('Offline')}</div>
            </button>`).join('')}</div>` : `<div class="empty">No devices in this group.</div>`}
        `, `<button type="button" class="btn sm" data-pick="router:router">${ic('map')} Router</button>`);
      }

      const dev = snap.clients.find((c) => c.mac === selected.id);
      if (!dev) {
        selected = { kind: 'router', id: 'router' }; // device vanished (e.g. removed): fall back to the router view
        return drawInspector();
      }
      return panel(dev.name, `
        <div class="map-devhead">
          <div class="devicon">${ic(deviceIcon(dev.name))}</div>
          ${bd(dev.online ? dev.band : 'Offline', dev.online ? 'good' : '')}
          ${dev.quarantined ? bd('Quarantined', 'warn') : dev.blocked ? bd('Blocked', 'crit') : ''}
          ${!dev.approved && !dev.quarantined ? bd('Unapproved', 'warn') : ''}
        </div>
        ${kv([
          ['IP address', `<span class="mono">${esc(dev.ip || '—')}</span>`],
          ['MAC address', `<span class="mono">${esc(dev.mac)}</span>`],
          ['Connection', dev.ssid ? `${esc(dev.band)} · ${esc(dev.ssid)}` : esc(dev.band)],
          ['Signal', dev.conn === 'wifi' && dev.online ? `<span class="map-sig">${sigHtml(dev.bars)} ${dbm(dev.signal)}</span>` : '—'],
          ['Live speed', dev.online ? `<span class="map-rates"><span class="map-rate">${ic('down')} ${nw(fmtSpeed(dev.rxBps))}</span><span class="map-rate up">${ic('down')} ${nw(fmtSpeed(dev.txBps))}</span></span>` : 'Offline'],
          ['Session data', `<span class="map-rates"><span class="map-rate">${ic('down')} ${nw(fmtBytes(dev.rxBytes))}</span><span class="map-rate up">${ic('down')} ${nw(fmtBytes(dev.txBytes))}</span></span>`],
        ])}
        <div class="acts2 map-acts" style="margin-top:16px">
          ${btn(`${ic('edit')} Rename`, isNode ? `id="mi-ren" disabled aria-disabled="true" title="${esc(lockTip)}"` : 'id="mi-ren"')}
          ${dev.quarantined || !dev.approved ? btn(`${ic('check')} Approve device`, isNode ? `id="mi-app" disabled aria-disabled="true" title="${esc(lockTip)}"` : 'id="mi-app"', 'primary') : ''}
          ${dev.quarantined ? '' : btn(dev.blocked ? `${ic('unlock')} Unblock` : `${ic('block')} Block Internet`, isNode ? `id="mi-blk" disabled aria-disabled="true" title="${esc(lockTip)}"` : 'id="mi-blk"', dev.blocked ? 'primary' : 'danger')}
          ${btn(`${ic('power')} Wake (WoL)`, isNode ? `id="mi-wol" disabled aria-disabled="true" title="${esc(lockTip)}"` : 'id="mi-wol"')}
        </div>
      `, `<button type="button" class="btn sm" data-pick="hub:${esc(dev.online ? dev.band : 'Offline')}">${ic('map')} Back to ${esc(dev.online ? dev.band : 'Offline')}</button>`);
    };

    const bindInteractions = () => {
      el.querySelectorAll('[data-pick]').forEach((node) => {
        if (node.tagName.toLowerCase() === 'g') { // SVG nodes: make them keyboard reachable
          node.setAttribute('role', 'button');
          node.setAttribute('tabindex', '0');
          node.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); node.onclick(); } });
        }
        node.onclick = () => {
          const [kind, ...rest] = node.dataset.pick.split(':');
          selected = { kind, id: rest.join(':') };
          renderDomOnly(); // Instant synchronous switch!
          if (window.matchMedia('(max-width:980px)').matches && el.querySelector('#map-insp')?.getBoundingClientRect().top > window.innerHeight) {
            el.querySelector('#map-insp')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }
        };
      });
      const dev = selected.kind === 'device' ? snap?.clients.find((c) => c.mac === selected.id) : null;
      if (dev && !getMeshNodeState().isNode) {
        el.querySelector('#mi-ren')?.addEventListener('click', () => {
          promptModal('Rename device', 'Device name', dev.name, async (name) => {
            if (!name) return;
            await ubusCall('luci.clientmonitor', 'setName', { mac: dev.mac, name });
            dev.name = name;
            toast(`Renamed to ${name}`);
            renderDomOnly();
          });
        });
        el.querySelector('#mi-blk')?.addEventListener('click', async () => {
          try {
            await ubusCall('luci.clientmonitor', 'toggleBlock', { mac: dev.mac, name: dev.name, ip: dev.ip, state: dev.blocked ? 'unblock' : 'block' });
            toast(dev.blocked ? 'Device unblocked' : 'Device blocked');
          } catch (e) { toast(`Could not change block state: ${e.message}`); }
          refresh(false); // re-read the real state instead of flipping it locally
        });
        el.querySelector('#mi-app')?.addEventListener('click', async () => {
          try { await ubusCall('luci.clientmonitor', 'approveClient', { mac: dev.mac, name: dev.name, ip: dev.ip }); toast('Device approved'); } catch (e) { toast(`Could not approve: ${e.message}`); }
          refresh(false);
        });
        el.querySelector('#mi-wol')?.addEventListener('click', async () => {
          const lan = (snap.ifdump || []).find((i) => i.interface === 'lan');
          const r = await safeCall('openwrt.services', 'wol_wake', { mac: dev.mac, iface: lan?.l3_device || lan?.device || 'br-lan' });
          toast(r && r.ok !== false ? `Magic packet sent to ${dev.name}` : `Wake-on-LAN failed: ${r?.error || 'no response'}`);
        });
      }
    };

    const renderDomOnly = () => {
      if (!snap || !ctx.alive()) return;
      const { isNode, mainIp, mainUrl } = getMeshNodeState();
      if (isNode) {
        el.innerHTML = meshNodeLockCard(
          mainIp,
          mainUrl,
          'Network Map and topology controls are managed by your Main Router to prevent conflicts and keep roaming unified.'
        );
        return;
      }
      const b = buckets(snap);
      const online = snap.clients.filter((c) => c.online).length;
      const keepX = el.querySelector('.mapw')?.scrollLeft || 0;
      el.innerHTML = `${head('Network Map', 'Interactive topology grouped by Wi-Fi band, wired ports, and offline history.', 'General', `<button type="button" class="btn sm" id="map-ref">${ic('refresh')} Refresh</button>`)}
        <div class="map-kpis">${tiles([
          ['Online devices', `${ic('users')} ${online}`, `${nw(`${b['5 GHz'].length} on 5 GHz`)} · ${nw(`${b['2.4 GHz'].length} on 2.4 GHz`)}`],
          ['Wired LAN', `${ic('list')} ${b.Wired.length}`, 'Ethernet bridge'],
          ['Offline history', `${ic('clock')} ${b.Offline.length}`, 'Click Offline node to inspect'],
          ['WAN gateway', `${ic('globe')} ${snap.wan?.up ? 'Connected' : 'Down'}`, `<span class="mono">${esc(snap.wan?.['ipv4-address']?.[0]?.address || '—')}</span>`],
        ])}</div>
        <div class="map-split">
          ${panel('Topology', `<p class="map-click-hint">${ic('eye')} Click the Internet, Router, a Wi-Fi band, Wired LAN or Offline node to see its devices and details.</p><div class="map-desktop">${drawSvg()}</div><div class="map-mobile">${drawTree()}</div>`, `<span class="badge">${online} active · ${b.Offline.length} offline</span>`)}
          <div id="map-insp">${drawInspector()}</div>
        </div>`;
      el.querySelector('#map-ref')?.addEventListener('click', () => refresh(true));
      const mw = el.querySelector('.mapw');
      if (mw && keepX) mw.scrollLeft = keepX;
      bindInteractions();
    };

    const refresh = async (showToast = false) => {
      const next = await fetchSnapshot({ period: 'current' });
      if (!ctx.alive()) return;
      snap = next;
      renderDomOnly();
      if (showToast) toast('Topology refreshed');
    };

    await refresh(false);
    let timer = null;
    const poll = () => {
      if (!ctx.alive()) return;
      timer = setTimeout(async () => { try { await refresh(false); } finally { poll(); } }, 7000);
    };
    poll();
    ctx.onCleanup(() => clearTimeout(timer));
  });
}
