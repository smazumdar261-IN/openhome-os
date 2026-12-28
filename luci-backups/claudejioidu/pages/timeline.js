// 2-Pane Time Machine (Timeline) — category counts + device filter rail + day-grouped events.
// Merges real openhome.net_history outages and OpenWrt logread events; zero backend changes.

import { fileExec } from '../ubus.js?v=11';
import { esc, ic, head, panel, bd } from '../ui.js?v=9';
import { safeCall } from './shared.js?v=19';

const CATS = [
  ['all', 'All events', 'list'],
  ['outage', 'Health & Outages', 'heart'],
  ['wifi', 'Wi-Fi & Roaming', 'wifi'],
  ['dhcp', 'Clients & DHCP', 'users'],
  ['dns', 'DNS & Firewall', 'shield'],
  ['system', 'System', 'gear'],
];

const classifyLog = (line) => {
  const s = line.toLowerCase();
  if (/hostapd|ieee80211|usteer|nl80211|deauth|assoc|roam|wifi|wireless|mt76|ath/.test(s)) return 'wifi';
  if (/dnsmasq-dhcp|dhcpack|dhcpdiscover|dhcprequest|lease|rogue-dhcp/.test(s)) return 'dhcp';
  if (/adguard|nextdns|dnsmasq|unbound|nftables|fw4|firewall|drop|reject|wireguard|wg_/.test(s)) return 'dns';
  if (/link is down|carrier lost|timeout|unreachable|offline|outage|failover|error|panic|oom|warn/.test(s)) return 'outage';
  return 'system';
};

const severityOf = (line) => {
  const s = line.toLowerCase();
  if (/panic|oom|crit|fatal|link is down|outage|unreachable|segfault/.test(s)) return ['crit', 'Critical'];
  if (/warn|err|fail|timeout|deauth|dropped|retry/.test(s)) return ['warn', 'Notice'];
  if (/link is up|connected|started|ready|synced|reloaded|assoc/.test(s)) return ['ok', 'OK'];
  return ['muted', 'Info'];
};

function parseLogLine(raw, idx) {
  const m = raw.match(/^(?:[A-Z][a-z]{2}\s+([A-Z][a-z]{2}\s+\d+)\s+(\d{2}:\d{2}:\d{2})\s+\d{4})\s+(\S+)\s+([^:]+):\s*(.*)$/);
  const [sev, sevLabel] = severityOf(raw);
  return {
    id: `log-${idx}`,
    day: m ? m[1] : 'Recent',
    time: m ? m[2] : '—',
    cat: classifyLog(raw),
    sev,
    sevLabel,
    source: m ? m[3].trim() : 'system',
    msg: m ? m[4].trim() : raw.trim(),
    meta: m ? m[2] : '',
  };
}

function parseOutageEvents(netHist) {
  const outages = Array.isArray(netHist?.outages) ? netHist.outages : [];
  return outages.map((o, i) => {
    const start = Number(o.start || o.ts || 0);
    const d = start > 0 ? new Date(start * 1000) : null;
    const day = d ? d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : 'ISP Events';
    const time = d ? `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}` : '—';
    const dur = Number(o.duration_s || o.duration || 0);
    return {
      id: `out-${i}`,
      day,
      time,
      cat: 'outage',
      sev: o.dns_only ? 'warn' : 'crit',
      sevLabel: o.dns_only ? 'DNS' : 'Outage',
      source: 'ISP Monitor',
      msg: `${o.dns_only ? 'DNS issue' : 'Connectivity drop'}${dur > 0 ? ` (${dur}s)` : ''}${o.reason ? ` — ${o.reason}` : ''}`,
      meta: '',
    };
  });
}

export function registerTimelinePage(register) {
  register('timeline', async (el, ctx) => {
    let activeCat = 'all';
    let activeDev = '';
    let query = '';
    let events = [];
    let devices = [];

    const draw = () => {
      const q = query.trim().toLowerCase();
      const filtered = events.filter((e) => {
        if (activeCat !== 'all' && e.cat !== activeCat) return false;
        if (activeDev && !e.msg.toLowerCase().includes(activeDev.toLowerCase())) return false;
        if (q && !`${e.msg} ${e.source} ${e.meta}`.toLowerCase().includes(q)) return false;
        return true;
      });
      const counts = { all: events.length };
      for (const e of events) counts[e.cat] = (counts[e.cat] || 0) + 1;

      // Group filtered events by day
      const byDay = new Map();
      for (const e of filtered.slice(0, 200)) {
        if (!byDay.has(e.day)) byDay.set(e.day, []);
        byDay.get(e.day).push(e);
      }

      const bodyHtml = byDay.size
        ? [...byDay.entries()].map(([day, list]) => `<div class="oh-tm-day">${esc(day)} · ${list.length}</div>
            <div class="oh-tl-list">${list.map((e) => `<div class="oh-tl-row">
              <div class="oh-tl-time">${esc(e.time)}</div>
              <div class="oh-tl-dot ${e.sev}"></div>
              <div><div class="oh-tl-msg">${esc(e.msg)}</div><div class="oh-tl-sub">${esc(e.source)}${e.meta ? ` · ${esc(e.meta)}` : ''}</div></div>
              <div>${bd(e.sevLabel, e.sev === 'ok' ? 'good' : e.sev === 'warn' ? 'warn' : e.sev === 'crit' ? 'crit' : '')}</div>
            </div>`).join('')}</div>`).join('')
        : `<div class="empty">No matching events recorded.</div>`;

      const railHtml = `<aside class="oh-tm-rail">
        ${panel('Categories', `<div class="oh-tm-group oh-tm-cats">${CATS.map(([id, lbl, icon]) =>
          `<button type="button" class="oh-tm-cat ${activeCat === id ? 'on' : ''}" data-cat="${id}" title="${esc(lbl)}" aria-label="${esc(lbl)}"><span class="oh-tm-ci">${ic(icon)}<span class="lbl">${esc(lbl)}</span></span><span class="cnt">${counts[id] || 0}</span></button>`).join('')}</div>`)}
        ${devices.length ? panel('Devices', `<div class="oh-tm-group oh-tm-devs-desk">
          <button type="button" class="oh-tm-cat ${activeDev === '' ? 'on' : ''}" data-dev=""><span>All devices</span></button>
          ${devices.slice(0, 12).map((d) => `<button type="button" class="oh-tm-cat ${activeDev === d.token ? 'on' : ''}" data-dev="${esc(d.token)}"><span>${esc(d.label)}</span></button>`).join('')}
        </div>
        <div class="oh-tm-devs-mob">${ic('users')}<select class="ctl" id="tl-dev-sel" aria-label="Filter by device"><option value="">All devices (${devices.length})</option>${devices.slice(0, 20).map((d) => `<option value="${esc(d.token)}"${activeDev === d.token ? ' selected' : ''}>${esc(d.label)}</option>`).join('')}</select></div>`) : ''}
      </aside>`;

      el.innerHTML = `<div class="oh-hw-page">
        ${head('Timeline', 'History of internet drops, Wi-Fi changes, and device activity grouped by day.', 'General',
          `<button type="button" class="btn sm" id="tl-refresh">${ic('refresh')} Refresh</button><a class="btn sm" href="#log">${ic('file')} Raw Log</a>`)}
        <div class="oh-tm-grid">
          ${railHtml}
          <div class="stack">
            <input class="ctl" id="tl-q" type="search" placeholder="Search events, device, or service…" value="${esc(query)}" style="max-width:none;height:38px">
            ${panel(`${filtered.length} event${filtered.length === 1 ? '' : 's'}${activeDev ? ` matching ${esc(activeDev)}` : ''}`, bodyHtml, '')}
          </div>
        </div>
      </div>`;

      el.querySelector('#tl-refresh')?.addEventListener('click', load);
      el.querySelectorAll('[data-cat]').forEach((b) => { b.onclick = () => { activeCat = b.dataset.cat; draw(); }; });
      el.querySelectorAll('[data-dev]').forEach((b) => { b.onclick = () => { activeDev = b.dataset.dev; draw(); }; });
      el.querySelector('#tl-dev-sel')?.addEventListener('change', (e) => { activeDev = e.target.value; draw(); });
      const qEl = el.querySelector('#tl-q');
      if (qEl) qEl.oninput = () => {
        query = qEl.value;
        const pos = qEl.selectionStart;
        draw();
        const next = el.querySelector('#tl-q');
        if (next) { next.focus(); try { next.setSelectionRange(pos, pos); } catch {} }
      };
    };

    const load = async () => {
      const [netHist, logRes, leasesRes] = await Promise.all([
        safeCall('openhome', 'net_history'),
        fileExec('logread', ['-l', '220']).catch(() => null),
        safeCall('luci-rpc', 'getDHCPLeases'),
      ]);
      if (!ctx.alive()) return;
      const lines = String(logRes?.stdout || '').split('\n').map((l) => l.trim()).filter(Boolean).reverse();
      events = [...parseOutageEvents(netHist), ...lines.map(parseLogLine)];
      devices = (leasesRes?.dhcp_leases || [])
        .filter((l) => l && (l.macaddr || l.ipaddr))
        .map((l) => ({ label: l.hostname || l.ipaddr || l.macaddr, token: (l.macaddr || l.ipaddr || '').toLowerCase() }));
      draw();
    };

    el.innerHTML = `<div class="panel"><div class="empty">Loading timeline…</div></div>`;
    await load();
  });
}
