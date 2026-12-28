// Live Connections — real-time connection tracking viewer + Top Destinations.
// Prefers standard luci.getConntrackList (already ACL-permitted on all OpenWrt builds),
// with fallback to /proc/net/nf_conntrack.

import { fileRead } from '../ubus.js?v=11';
import { esc, ic, head, panel, tiles, tbl, bd, fmtBytes } from '../ui.js?v=9';
import { safeCall } from './shared.js?v=19';

const DEST_SVG = {
  cf: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M16.6 18H7.2a4.2 4.2 0 0 1-.8-8.3A5.5 5.5 0 0 1 17 10.6a3.7 3.7 0 0 1-.4 7.4Z"/></svg>',
  gg: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 10.2v3.9h5.4c-.2 1.3-1.5 3.7-5.4 3.7a6 6 0 1 1 0-12c1.7 0 2.9.7 3.6 1.4l2.7-2.6A9.8 9.8 0 0 0 12 2a10 10 0 1 0 0 20c5.8 0 9.6-4 9.6-9.7 0-.7-.1-1.3-.2-2.1H12Z"/></svg>',
  meta: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 15c0-4 2.5-7 5-7 2 0 3.2 2 5 5 1.8 3 3 3 4 3 1.5 0 2-1.5 2-3s-1-4-3-4c-2 0-3.2 2-5 5s-3 3-4.5 3C5 17 4 16 4 15Z"/></svg>',
  tg: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M21 4 3.6 10.8c-1.2.5-1.2 1.2-.2 1.5l4.4 1.4 10.2-6.4c.5-.3.9-.1.5.2l-8.3 7.5-.3 4.6c.4 0 .6-.2.9-.4l2.2-2.1 4.5 3.3c.8.5 1.4.2 1.6-.8L22 5.4c.3-1.2-.4-1.7-1-1.4Z"/></svg>',
  gh: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2a10 10 0 0 0-3.2 19.5c.5.1.7-.2.7-.5v-1.7c-2.8.6-3.4-1.3-3.4-1.3-.5-1.1-1.1-1.4-1.1-1.4-.9-.6.1-.6.1-.6 1 .1 1.5 1 1.5 1 .9 1.5 2.3 1.1 2.9.8.1-.6.3-1.1.6-1.3-2.2-.3-4.6-1.1-4.6-4.9 0-1.1.4-2 1-2.7-.1-.2-.4-1.3.1-2.6 0 0 .8-.3 2.7 1a9.4 9.4 0 0 1 5 0c1.9-1.3 2.7-1 2.7-1 .5 1.3.2 2.4.1 2.6.6.7 1 1.6 1 2.7 0 3.8-2.4 4.6-4.6 4.9.4.3.7.9.7 1.8v2.7c0 .3.2.6.7.5A10 10 0 0 0 12 2Z"/></svg>',
  ap: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M16.7 12.8c0-2.1 1.7-3.1 1.8-3.2-1-1.5-2.5-1.7-3.1-1.7-1.3-.1-2.5.8-3.2.8s-1.7-.8-2.8-.8c-1.4 0-2.7.8-3.5 2.1-1.5 2.6-.4 6.5 1.1 8.6.7 1 1.6 2.2 2.7 2.1 1.1 0 1.5-.7 2.8-.7s1.7.7 2.8.7c1.2 0 1.9-1 2.6-2.1.8-1.2 1.2-2.4 1.2-2.5 0 0-2.4-.9-2.4-3.2ZM14.6 6.4c.6-.7 1-1.7.9-2.7-.9 0-2 .6-2.6 1.3-.6.6-1.1 1.7-.9 2.6 1 .1 2-.5 2.6-1.2Z"/></svg>',
  ms: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M3 3h8.5v8.5H3V3Zm9.5 0H21v8.5h-8.5V3ZM3 12.5h8.5V21H3v-8.5Zm9.5 0H21V21h-8.5v-8.5Z"/></svg>',
};

function destMeta(ip, port, proto) {
  const s = String(ip || '');
  const p = String(port || '');
  if (/^(1\.1\.1\.1|1\.0\.0\.1|104\.(1[6-9]|2\d|3[01])\.|172\.(6[4-9]|7[01])\.)/.test(s)) return { cls: 'cf', label: 'Cloudflare', icon: DEST_SVG.cf };
  if (/^(8\.8\.8\.8|8\.8\.4\.4|142\.250\.|142\.251\.|172\.217\.|216\.58\.|108\.177\.)/.test(s)) return { cls: 'gg', label: 'Google', icon: DEST_SVG.gg };
  if (/^(57\.144\.|157\.240\.|31\.13\.|129\.134\.|69\.63\.|66\.220\.)/.test(s)) return { cls: 'meta', label: 'Meta', icon: DEST_SVG.meta };
  if (/^(149\.154\.|91\.108\.)/.test(s)) return { cls: 'tg', label: 'Telegram', icon: DEST_SVG.tg };
  if (/^(140\.82\.|192\.30\.25[2-5]\.|185\.199\.1(0[8-9]|1[01])\.)/.test(s)) return { cls: 'gh', label: 'GitHub', icon: DEST_SVG.gh };
  if (/^17\./.test(s)) return { cls: 'ap', label: 'Apple', icon: DEST_SVG.ap };
  if (/^(13\.107\.|20\.|40\.|52\.(9[6-9]|1\d\d)\.)/.test(s)) return { cls: 'ms', label: 'Microsoft', icon: DEST_SVG.ms };
  if (p === '51820' || p === '41641') return { cls: 'vpn', label: 'VPN Tunnel', icon: ic('lock') };
  if (p === '53' || p === '853') return { cls: 'dns', label: p === '853' ? 'DoT DNS' : 'DNS', icon: ic('shield') };
  if (p === '443') return { cls: 'tls', label: proto === 'UDP' ? 'QUIC' : 'HTTPS', icon: ic('lock') };
  if (p === '123') return { cls: '', label: 'NTP', icon: ic('clock') };
  if (p === '22') return { cls: '', label: 'SSH', icon: ic('term') };
  if (p === '80') return { cls: '', label: 'HTTP', icon: ic('globe') };
  return { cls: '', label: '', icon: ic('globe') };
}

function parseConntrack(raw, byIp) {
  const rows = [];
  for (const line of String(raw || '').split('\n')) {
    const t = line.trim().split(/\s+/);
    if (t.length < 10) continue;
    const proto = (t[2] || '').toUpperCase();
    const vals = {};
    for (const tok of t) {
      const i = tok.indexOf('=');
      if (i > 0) {
        const k = tok.slice(0, i), v = tok.slice(i + 1);
        if (!vals[k]) vals[k] = [];
        vals[k].push(v);
      }
    }
    const src = vals.src?.[0] || '';
    const dst = vals.dst?.[0] || '';
    const sport = vals.sport?.[0] || '';
    const dport = vals.dport?.[0] || '';
    const bytesUp = Number(vals.bytes?.[0] || 0);
    const bytesDn = Number(vals.bytes?.[1] || 0);
    const pkts = Number(vals.packets?.[0] || 0) + Number(vals.packets?.[1] || 0);
    const offloaded = line.includes('[OFFLOAD]');
    const state = offloaded ? 'OFFLOAD' : (t.find((x) => /^(ESTABLISHED|SYN_SENT|SYN_RECV|FIN_WAIT|TIME_WAIT|CLOSE|ASSURED|UNREPLIED)$/.test(x)) || (proto === 'UDP' ? 'ACTIVE' : '—'));
    const ttl = /^\d+$/.test(t[4] || '') ? Number(t[4]) : 0;
    const dev = byIp.get(src) || '';
    rows.push({ proto, src, dst, sport, dport, bytesUp, bytesDn, total: bytesUp + bytesDn, pkts, state, ttl, offloaded, dev });
  }
  return rows;
}

function mapLuciConntrack(list, byIp) {
  return (Array.isArray(list) ? list : []).map((c) => {
    const proto = String(c.layer4 || '').toUpperCase() || '—';
    const total = Number(c.bytes || 0);
    const pkts = Number(c.packets || 0);
    const ttl = Number(c.timeout || 0);
    const offloaded = ttl === 0 && (proto === 'TCP' || proto === 'UDP');
    const state = offloaded ? 'OFFLOAD' : (String(c.state || '').toUpperCase() || (proto === 'UDP' ? 'ACTIVE' : 'ESTABLISHED'));
    const src = String(c.src || '');
    const dev = byIp.get(src) || '';
    return {
      proto,
      src,
      dst: String(c.dst || ''),
      sport: c.sport != null ? String(c.sport) : '',
      dport: c.dport != null ? String(c.dport) : '',
      bytesUp: 0,
      bytesDn: total,
      total,
      pkts,
      state,
      ttl,
      offloaded,
      dev,
    };
  });
}

export function registerConnectionsPage(register) {
  register('connections', async (el, ctx) => {
    let filter = 'all';
    let query = '';
    let autoRefresh = true;
    let conns = [];
    let maxCt = 16384;
    let timer = null;

    const load = async () => {
      const [luciCt, diagRes, leasesRes] = await Promise.all([
        safeCall('luci', 'getConntrackList'),
        safeCall('openhome', 'net_diag'),
        safeCall('luci-rpc', 'getDHCPLeases'),
      ]);
      if (!ctx.alive()) return;
      const byIp = new Map();
      for (const l of (leasesRes?.dhcp_leases || [])) {
        if (l.ipaddr && l.hostname) byIp.set(l.ipaddr, l.hostname);
      }
      maxCt = Number(diagRes?.conntrack?.max) || 16384;
      if (Array.isArray(luciCt?.result)) {
        conns = mapLuciConntrack(luciCt.result, byIp).sort((a, b) => b.total - a.total || b.pkts - a.pkts);
      } else {
        const [ctRes, maxRes] = await Promise.all([
          fileRead('/proc/net/nf_conntrack').catch(() => null),
          fileRead('/proc/sys/net/netfilter/nf_conntrack_max').catch(() => null),
        ]);
        if (!ctx.alive()) return;
        maxCt = Number(String(maxRes?.data || '').trim()) || maxCt;
        conns = parseConntrack(ctRes?.data || '', byIp).sort((a, b) => b.total - a.total || b.pkts - a.pkts);
      }
      draw();
    };

    const draw = () => {
      const q = query.trim().toLowerCase();
      const tcpN = conns.filter((c) => c.proto === 'TCP').length;
      const udpN = conns.filter((c) => c.proto === 'UDP').length;
      const estN = conns.filter((c) => c.state === 'ESTABLISHED' || c.state === 'OFFLOAD').length;
      const pct = Math.min(100, Math.round((conns.length / Math.max(1, maxCt)) * 100));

      const filtered = conns.filter((c) => {
        if (filter === 'tcp' && c.proto !== 'TCP') return false;
        if (filter === 'udp' && c.proto !== 'UDP') return false;
        if (filter === 'est' && c.state !== 'ESTABLISHED' && c.state !== 'OFFLOAD') return false;
        if (q && !`${c.dev} ${c.src} ${c.dst} ${c.dport} ${c.proto} ${c.state}`.toLowerCase().includes(q)) return false;
        return true;
      });

      // Top destinations aggregated directly from real conntrack bytes
      const dstMap = new Map();
      for (const c of conns) {
        if (!c.dst || /^(10\.|192\.168\.|127\.|172\.(1[6-9]|2\d|3[01])\.)/.test(c.dst)) continue;
        const key = `${c.dst}:${c.dport || '*'}`;
        const prev = dstMap.get(key) || { dst: c.dst, port: c.dport, proto: c.proto, bytes: 0, count: 0 };
        prev.bytes += c.total;
        prev.count += 1;
        dstMap.set(key, prev);
      }
      const topDst = [...dstMap.values()].sort((a, b) => b.bytes - a.bytes || b.count - a.count).slice(0, 6);

      el.innerHTML = `<div class="oh-hw-page">
        ${head('Live Connections', 'See where your home devices are connecting right now.', 'General',
          `<button type="button" class="btn sm" id="ct-auto">${autoRefresh ? '<i class="oh-live-dot" aria-hidden="true"></i>' : ic('play')} ${autoRefresh ? 'Auto: On' : 'Auto: Paused'}</button><button type="button" class="btn sm" id="ct-ref">${ic('refresh')} Refresh</button>`)}
        ${tiles([
          ['Active connections', `${conns.length}`, `of ${maxCt.toLocaleString()} max`, pct],
          ['Web / Apps (TCP)', String(tcpN), `${estN} connected`],
          ['Calls / Streaming (UDP)', String(udpN), 'DNS, video, gaming'],
          ['External services', String(dstMap.size), 'Unique destinations'],
        ])}
        ${topDst.length ? panel('Top Destinations', `<div class="oh-topdst">${topDst.map((d) => {
          const dm = destMeta(d.dst, d.port, d.proto);
          return `<div class="oh-dst-card"><div class="oh-dest-row"><span class="oh-dest-ic ${dm.cls}">${dm.icon}</span><div style="min-width:0"><b style="display:block">${esc(dm.label || d.dst)}${!dm.label && d.port ? `:${esc(d.port)}` : ''}</b><span>${dm.label ? `${esc(d.dst)}${d.port ? `:${esc(d.port)}` : ''} · ` : ''}${esc(d.proto)} · ${d.count} flow${d.count === 1 ? '' : 's'}${d.bytes > 0 ? ` · ${fmtBytes(d.bytes)}` : ''}</span></div></div></div>`;
        }).join('')}</div>`) : ''}
        <div class="oh-ct-bar">
          <div class="oh-tl-filters" role="group" aria-label="Protocol filter">
            ${[['all', 'All'], ['tcp', 'TCP'], ['udp', 'UDP'], ['est', 'Active']].map(([id, lbl]) =>
              `<button type="button" class="oh-tl-pill ${filter === id ? 'on' : ''}" data-ctf="${id}">${esc(lbl)}</button>`).join('')}
          </div>
          <input class="ctl" id="ct-q" type="search" placeholder="Filter device, IP, port…" value="${esc(query)}" style="max-width:250px;height:34px">
        </div>
        ${tbl(
          [['Device', 'minmax(150px,1.4fr)'], ['Destination', 'minmax(190px,1.6fr)'], ['Type', '72px'], ['Status', '120px'], ['Data', '120px'], ['Timeout', '74px']],
          filtered.slice(0, 120).map((c) => {
            const dm = destMeta(c.dst, c.dport, c.proto);
            const stateLbl = c.state === 'ESTABLISHED' ? 'Connected' : c.state === 'OFFLOAD' ? 'Fast Path' : c.state;
            return [
              `<b>${esc(c.dev || c.src)}</b>${c.dev ? ` <span class="mono hint">${esc(c.src)}</span>` : ''}`,
              `<div class="oh-dest-row"><span class="oh-dest-ic ${dm.cls}" title="${esc(dm.label || c.proto)}">${dm.icon}</span><div style="min-width:0"><span class="mono">${esc(c.dst)}${c.dport ? `:${esc(c.dport)}` : ''}</span>${dm.label ? ` <span class="hint">${esc(dm.label)}</span>` : ''}</div></div>`,
              bd(c.proto, c.proto === 'TCP' ? 'acc' : ''),
              bd(stateLbl, c.state === 'ESTABLISHED' || c.state === 'OFFLOAD' ? 'good' : ''),
              c.total > 0 ? (c.bytesUp > 0 ? `<span class="mono">↓ ${fmtBytes(c.bytesDn)} · ↑ ${fmtBytes(c.bytesUp)}</span>` : `<span class="mono">${fmtBytes(c.total)}</span>`) : `<span class="mono sub">${c.pkts} pkts</span>`,
              `<span class="mono sub">${c.offloaded ? 'Auto' : `${c.ttl}s`}</span>`,
            ];
          }),
          'No active connections match the filter.'
        )}
      </div>`;

      el.querySelector('#ct-ref')?.addEventListener('click', load);
      el.querySelector('#ct-auto')?.addEventListener('click', () => { autoRefresh = !autoRefresh; draw(); });
      el.querySelectorAll('[data-ctf]').forEach((b) => { b.onclick = () => { filter = b.dataset.ctf; draw(); }; });
      const qEl = el.querySelector('#ct-q');
      if (qEl) qEl.oninput = () => {
        query = qEl.value;
        const pos = qEl.selectionStart;
        draw();
        const next = el.querySelector('#ct-q');
        if (next) { next.focus(); try { next.setSelectionRange(pos, pos); } catch {} }
      };
    };

    const schedule = () => {
      if (!ctx.alive()) return;
      timer = setTimeout(async () => {
        if (autoRefresh && !document.hidden) await load();
        schedule();
      }, 4000);
    };

    el.innerHTML = `<div class="panel"><div class="empty">Loading live connections…</div></div>`;
    await load();
    schedule();
    ctx.onCleanup(() => clearTimeout(timer));
  });
}
