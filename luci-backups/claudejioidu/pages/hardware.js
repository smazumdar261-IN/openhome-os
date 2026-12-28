// Ports & Hardware — consumer-friendly OpenWrt hardware view.
// One unified Network Ports table with inline animated RJ45 jacks (zero duplicate port strip),
// balanced Processor + Storage/Memory cards, plain grouped Temperatures, and Queue Shaping stats.

import { fileExec, fileRead } from '../ubus.js?v=11';
import { esc, ic, head, panel, tiles, kv, tbl, bd, fmtBytes, fmtDur } from '../ui.js?v=9';
import { safeCall } from './shared.js?v=19';
import { rj45SocketSvg } from './rj45.js?v=2';

function parseCores(raw) {
  const out = {};
  for (const line of String(raw || '').split('\n')) {
    const m = /^cpu(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)/.exec(line.trim());
    if (!m) continue;
    const nums = m.slice(2).map(Number);
    const total = nums.reduce((a, b) => a + b, 0);
    const idle = nums[3] + (nums[4] || 0);
    out[`Core ${Number(m[1]) + 1}`] = { busy: total - idle, total };
  }
  return out;
}

function parseBrctlMacs(raw) {
  const byPort = {};
  for (const line of String(raw || '').split('\n').slice(1)) {
    const parts = line.trim().split(/\s+/);
    if (parts.length < 3 || parts[2] === 'yes') continue;
    const p = parts[0], mac = parts[1].toUpperCase();
    if (!byPort[p]) byPort[p] = [];
    if (!byPort[p].includes(mac)) byPort[p].push(mac);
  }
  return byPort;
}

function parseTcQdiscs(raw) {
  const groups = new Map();
  const parseBl = (txt) => {
    const m = /^(\d+(?:\.\d+)?)(K|M|G)?b$/i.exec(String(txt || '').trim());
    if (!m) return 0;
    const mult = m[2] ? ({ k: 1024, m: 1048576, g: 1073741824 }[m[2].toLowerCase()] || 1) : 1;
    return Math.round(Number(m[1]) * mult);
  };
  let cur = null;
  const flush = () => {
    if (!cur || cur.kind === 'noqueue' || cur.kind === 'mq') return;
    const key = `${cur.dev}|${cur.kind}`;
    const prev = groups.get(key) || { kind: cur.kind, dev: cur.dev, sent: 0, drops: 0, ecn: 0, backlogB: 0, lanes: 0 };
    prev.sent += cur.sent;
    prev.drops += cur.drops;
    prev.ecn += cur.ecn;
    prev.backlogB += cur.backlogB;
    prev.lanes += 1;
    groups.set(key, prev);
  };
  for (const line of String(raw || '').split('\n')) {
    const h = /^qdisc\s+(\S+)\s+\S+\s+dev\s+(\S+)/.exec(line);
    if (h) {
      flush();
      cur = (h[1] === 'cake' || h[1] === 'fq_codel')
        ? { kind: h[1], dev: h[2], sent: 0, drops: 0, ecn: 0, backlogB: 0 }
        : null;
      continue;
    }
    if (!cur) continue;
    const s = /Sent\s+(\d+)\s+bytes\s+\d+\s+pkt\s+\(dropped\s+(\d+)/.exec(line);
    if (s) { cur.sent = Number(s[1]); cur.drops = Number(s[2]); }
    const b = /backlog\s+(\S+)/.exec(line);
    if (b) cur.backlogB = parseBl(b[1]);
    const e = /ecn_mark\s+(\d+)/.exec(line);
    if (e) cur.ecn = Number(e[1]);
  }
  flush();
  return [...groups.values()].filter((q) => q.kind === 'cake' || q.sent > 0);
}

// Inline metallic chrome RJ45 socket (shared reusable SVG component)
const rj45PortSvg = (up, _isWan, speed) => rj45SocketSvg({ up, speed, cls: 'oh-rj45-inline' });

function groupTemps(temps) {
  const buckets = {
    cpu: { label: 'Processor (CPU)', vals: [] },
    wifi: { label: 'Wi-Fi Radio', vals: [] },
    flash: { label: 'Flash Storage', vals: [] },
    sys: { label: 'System / Chipset', vals: [] },
  };
  for (const [name, c] of temps) {
    const n = String(name || '').toLowerCase();
    if (/cpu|soc/.test(n)) buckets.cpu.vals.push(c);
    else if (/wcss|wifi|phy|wlan|radio/.test(n)) buckets.wifi.vals.push(c);
    else if (/ubi|nand|nvme|emmc|flash|sata/.test(n)) buckets.flash.vals.push(c);
    else buckets.sys.vals.push(c);
  }
  return Object.values(buckets).filter((b) => b.vals.length).map((b) => ({
    label: b.label,
    max: Math.max(...b.vals),
    avg: b.vals.reduce((a, x) => a + x, 0) / b.vals.length,
    count: b.vals.length,
  }));
}

function friendlyMount(s) {
  const m = String(s.mount || '');
  if (m === '/overlay') return ['Router Flash', 'Apps & settings'];
  if (m === '/tmp') return ['Temporary Memory', 'Cleared on reboot'];
  if (/^\/mnt\/|^\/media\/|\/mountd\//.test(m)) return ['USB Drive', s.mount];
  return [s.mount || 'Drive', s.device || ''];
}

export function registerHardwarePage(register) {
  register('hardware', async (el, ctx) => {
    let prevCores = null;
    let timer = null;

    const load = async () => {
      const [ov, statRes, sysinfo, board, diagRes, leasesRes] = await Promise.all([
        safeCall('openwrt.services', 'sys_overview'),
        fileRead('/proc/stat').catch(() => null),
        safeCall('system', 'info'),
        safeCall('system', 'board'),
        safeCall('openhome', 'net_diag'),
        safeCall('luci-rpc', 'getDHCPLeases'),
      ]);
      if (!ctx.alive()) return;
      const useDiag = Boolean(diagRes?.ok);
      const thermText = useDiag ? String(diagRes.thermal || '') : String((await fileExec('sh', ['-c', 'for z in /sys/class/thermal/thermal_zone*; do [ -r "$z/temp" ] && echo "$(cat "$z/type" 2>/dev/null || basename "$z")=$(cat "$z/temp")"; done']).catch(() => null))?.stdout || '');
      const brctlText = useDiag ? String(diagRes.brctl || diagRes.fdb || '') : String((await fileExec('brctl', ['showmacs', 'br-lan']).catch(() => null))?.stdout || '');
      const tcText = useDiag ? String(diagRes.tc || '') : String((await fileExec('tc', ['-s', 'qdisc', 'show']).catch(() => null))?.stdout || '');

      const nameByMac = new Map();
      for (const l of (leasesRes?.dhcp_leases || [])) {
        if (l.macaddr && l.hostname) nameByMac.set(String(l.macaddr).toUpperCase(), String(l.hostname));
      }

      const curCores = parseCores(statRes?.data);
      const corePcts = Object.entries(curCores).map(([name, c]) => {
        const p = prevCores?.[name];
        const pct = p && c.total > p.total ? Math.round(((c.busy - p.busy) / (c.total - p.total)) * 100) : null;
        return [name, pct];
      });
      prevCores = curCores;

      const temps = thermText.split('\n').map((l) => l.trim()).filter(Boolean)
        .map((l) => { const [k, v] = l.split('='); const c = Number(v) / 1000; return Number.isFinite(c) && c > 0 && c < 150 ? [k, c] : null; })
        .filter(Boolean);
      const maxTemp = temps.length ? Math.max(...temps.map((t) => t[1])) : null;
      const tempGroups = groupTemps(temps);

      const ports = Array.isArray(ov?.ports) ? ov.ports : [];
      const macsByPort = parseBrctlMacs(brctlText);
      const totalBridgeMacs = Object.values(macsByPort).reduce((a, b) => a + b.length, 0);
      const qdiscs = parseTcQdiscs(tcText);
      const ctCount = useDiag ? Number(diagRes.conntrack?.count || 0) : Number(ov?.nat?.count || 0);
      const ctMax = useDiag && Number(diagRes.conntrack?.max) > 0 ? Number(diagRes.conntrack.max) : Number(ov?.nat?.max || 16384);
      const ctPct = Math.min(100, Math.round((ctCount / Math.max(1, ctMax)) * 100));

      const mem = sysinfo?.memory || {};
      const memTotal = Number(mem.total) || 1;
      const memAvail = Number(mem.available ?? mem.free) || 0;
      const memUsed = Math.max(0, memTotal - memAvail);
      const memPct = Math.round((memUsed / memTotal) * 100);
      const swap = sysinfo?.swap || {};
      const swapTotal = Number(swap.total) || 0;
      const storList = Array.isArray(ov?.storage) ? ov.storage.filter((s) => s.mount !== '/') : [];
      const overlayEntry = storList.find((s) => s.mount === '/overlay') || storList[0];
      const upPorts = ports.filter((p) => p.up || Number(p.speed) > 0).length;

      const portRows = ports.map((p, i) => {
        const up = Boolean(p.up || Number(p.speed) > 0);
        const isWan = p.role === 'wan';
        const spdNum = Number(p.speed) || 0;
        const is100 = up && spdNum > 0 && spdNum < 1000;
        const spd = spdNum >= 1000 ? `${(spdNum / 1000).toFixed(spdNum % 1000 === 0 ? 0 : 1)} Gbps` : spdNum > 0 ? `${spdNum} Mbps` : up ? 'Up' : '—';
        const portMacs = macsByPort[String(p.port_num || i + 1)] || [];
        const tip = !up ? 'Unplugged — both LEDs off' : is100 ? `${spd} — green & orange blinking` : `${spd} — green blinking only`;
        return [
          `<div class="oh-port-cell" title="${esc(tip)}">${rj45PortSvg(up, isWan, spdNum)}<div class="oh-port-meta"><div><b>${esc(p.name || `PORT ${i + 1}`)}</b>${bd(isWan ? 'Internet' : 'LAN', isWan ? 'acc' : '')}</div></div></div>`,
          up ? bd(spd, is100 ? 'warn' : 'good') : bd('Unplugged'),
          `<span class="mono">↑ ${fmtBytes(p.tx_bytes || 0)} · ↓ ${fmtBytes(p.rx_bytes || 0)}</span>`,
          portMacs.length
            ? `<div class="oh-mac-chips">${portMacs.slice(0, 6).map((m) => {
                const nm = nameByMac.get(m);
                return nm ? `<span class="oh-mac-chip" title="${esc(m)}">${esc(nm)}</span>` : `<span class="oh-mac-chip mono oh-hw-mac" title="${esc(m)}">${esc(m)}</span>`;
              }).join('')}${portMacs.length > 6 ? `<span class="oh-mac-chip">+${portMacs.length - 6}</span>` : ''}</div>`
            : `<span class="sub">${isWan ? 'ISP modem / line' : '—'}</span>`,
        ];
      });

      const meterRow = (lbl, sub, rightTxt, pct, color) => `<div class="oh-hw-mrow">
        <div class="oh-hw-mtop">
          <div class="oh-hw-ml"><b>${esc(lbl)}</b>${sub ? `<span>${esc(sub)}</span>` : ''}</div>
          <span class="mono oh-hw-mv">${rightTxt}</span>
        </div>
        <div class="oh-hw-mbar"><i style="width:${Math.max(2, pct)}%;background:${color}"></i></div>
      </div>`;
      const coreBars = corePcts.length
        ? `<div class="oh-hw-mlist">${corePcts.map(([name, pct]) => meterRow(name, '', pct == null ? 'sampling…' : `${pct}%`, pct == null ? 2 : pct, pct > 80 ? 'var(--crit)' : pct > 55 ? 'var(--warn)' : 'var(--accent)')).join('')}</div>`
        : '<div class="hint">Processor activity unavailable.</div>';

      const storBars = storList.length
        ? `<div class="oh-hw-mlist">${storList.map((s) => {
            const [lbl, sub] = friendlyMount(s);
            return meterRow(lbl, sub, `${fmtBytes((s.used_kb || 0) * 1024)} / ${fmtBytes((s.total_kb || 0) * 1024)} · ${s.pct}%`, s.pct, s.pct > 85 ? 'var(--crit)' : 'var(--accent)');
          }).join('')}
          ${meterRow('Memory (RAM)', 'Running apps', `${fmtBytes(memUsed)} / ${fmtBytes(memTotal)} · ${memPct}%`, memPct, memPct > 85 ? 'var(--warn)' : 'var(--good)')}
        </div>`
        : '<div class="hint">No storage data reported.</div>';

      const tempBadge = (c) => (c > 75 ? bd('Hot', 'crit') : c > 62 ? bd('Warm', 'warn') : bd('Cool', 'good'));
      const thermalSummary = tempGroups.length
        ? `<div class="oh-hw-sum">${tempGroups.map((g) => `<div class="oh-hw-sum-card${g.max > 75 ? ' hot' : g.max > 62 ? ' warm' : ''}"><div class="top"><span>${esc(g.label)}</span>${tempBadge(g.max)}</div><div class="val">${g.max.toFixed(1)} °C</div><span class="sub" style="font-size:11px">${g.count > 1 ? `Avg ${g.avg.toFixed(1)} °C across ${g.count} sensors` : '1 sensor'}</span></div>`).join('')}</div>
           <details class="oh-hw-det"><summary>Show all ${temps.length} individual sensors ▾</summary><div class="oh-hw-grid">${temps.map(([name, c]) => `<div class="oh-hw-sensor${c > 75 ? ' hot' : c > 62 ? ' warm' : ''}"><div class="k">${c > 75 ? '<i class="oh-led crit"></i>' : c > 62 ? '<i class="oh-led warn"></i>' : ''}${esc(name)}</div><div class="v" style="color:${c > 75 ? 'var(--crit-ink)' : c > 62 ? 'var(--warn-ink)' : 'var(--ink)'}">${c.toFixed(1)} °C</div></div>`).join('')}</div></details>`
        : '<div class="hint">No temperature sensors reported by this router.</div>';

      const qdiscCards = qdiscs.length
        ? `<p class="hint" style="margin:0 0 12px">Smart traffic queues keep video calls and games smooth while other devices download.</p>
           <div class="oh-cake-grid">${qdiscs.map((qd) => `<div class="oh-cake-card"><div class="oh-cake-h"><span>${esc(qd.dev === 'wan' ? 'Internet (wan)' : qd.dev.startsWith('ifb') ? `Download (${qd.dev})` : qd.dev)}${qd.lanes > 1 ? ` <small class="hint" style="font-weight:500">· ${qd.lanes} lanes</small>` : ''}</span>${bd(qd.kind === 'cake' ? 'Smart Queue (CAKE)' : 'Fair Queue', qd.kind === 'cake' ? 'good' : 'acc')}</div><div class="oh-cake-kpis"><div><span>Sent</span><b>${fmtBytes(qd.sent)}</b></div><div><span>Dropped</span><b class="${qd.drops > 0 ? 'warn' : ''}">${qd.drops.toLocaleString()}</b></div><div><span>Slowdowns</span><b>${qd.ecn.toLocaleString()}</b></div><div><span>Waiting</span><b>${qd.backlogB > 0 ? fmtBytes(qd.backlogB) : '0b'}</b></div></div></div>`).join('')}</div>`
        : '<div class="hint">No traffic queues active.</div>';

      const portKey = `<div class="oh-rj45-key" style="margin:0 0 10px">
        <span><i class="oh-led green-1g" style="margin:0"></i> 1 Gbps+ (green blinking)</span>
        <span><span class="oh-led-pair" style="margin:0"><i class="oh-led green-100"></i><i class="oh-led orange"></i></span> 100 Mbps (green &amp; orange blinking)</span>
        <span><i class="oh-led off" style="margin:0"></i> Unplugged</span>
      </div>`;

      el.innerHTML = `<div class="oh-hw-page">
        ${head('Ports & Hardware', `See which cables are plugged in, how fast they are, and how healthy your ${esc(board?.model || 'router')} is.`, 'System',
          `<a class="btn sm" href="#connections">${ic('pulse')} Live Connections</a><button type="button" class="btn sm" id="hw-ref">${ic('refresh')} Refresh</button>`)}
        ${tiles([
          ['Ports connected', `${upPorts} / ${ports.length || '—'}`, `${totalBridgeMacs} wired device${totalBridgeMacs === 1 ? '' : 's'} detected`],
          ['Busy level (1m)', `${Number(ov?.loadavg?.[0] || 0).toFixed(2)}`, `${corePcts.length || '—'} cores · Up ${fmtDur(sysinfo?.uptime)}`],
          ['Memory free', `${fmtBytes(memAvail)}`, `${memPct}% in use${swapTotal ? ` · Swap\u00a0${fmtBytes(swapTotal).replace(/ /g, '\u00a0')}` : ''}`, memPct],
          ['Active connections', `${ctCount.toLocaleString()}`, `of ${ctMax.toLocaleString()} max`, ctPct],
        ])}
        ${panel('Network Ports', `${portKey}${tbl([['Port', 'minmax(175px,1.2fr)'], ['Speed', '115px'], ['Sent / Received', '190px'], ['Connected Devices', '1.4fr']], portRows, 'No physical ports reported.')}`)}
        <div class="g2 oh-g2-eq">
          ${panel('Processor Activity', `${coreBars}<div class="oh-hw-mfoot"><div><span>Kernel</span><b class="mono">${esc(board?.kernel || '—')}</b></div><div><span>Cores</span><b>${corePcts.length || '—'} active</b></div></div>`)}
          ${panel('Storage & Memory', `${storBars}<div class="oh-hw-mfoot"><div><span>Free flash</span><b class="mono">${overlayEntry ? fmtBytes((overlayEntry.avail_kb || 0) * 1024) : '—'}</b></div><div><span>Total RAM</span><b class="mono">${fmtBytes(memTotal)}</b></div></div>`)}
        </div>
        ${panel('Temperatures', thermalSummary, temps.length ? bd(`Peak ${maxTemp.toFixed(1)} °C`, maxTemp > 75 ? 'crit' : maxTemp > 62 ? 'warn' : 'good') : '')}
        ${panel('Traffic Shaping (Queues)', qdiscCards)}
      </div>`;

      el.querySelector('#hw-ref')?.addEventListener('click', load);
    };

    const schedule = () => {
      if (!ctx.alive()) return;
      timer = setTimeout(async () => { if (!document.hidden) await load(); schedule(); }, 5000);
    };
    el.innerHTML = `<div class="panel"><div class="empty">Reading router hardware…</div></div>`;
    await load();
    schedule();
    ctx.onCleanup(() => clearTimeout(timer));
  });
}
