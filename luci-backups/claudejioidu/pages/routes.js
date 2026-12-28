// OpenWrt Routing Policy — live ip route (IPv4/IPv6), ip rule policy routing, and VPN routes.
// Pure read-only view; zero config changes required.

import { fileExec } from '../ubus.js?v=11';
import { esc, ic, head, panel, tiles, tbl, bd } from '../ui.js?v=9';
import { safeCall } from './shared.js?v=19';

function parseRoutes(raw) {
  return String(raw || '').split('\n').map((l) => l.trim()).filter(Boolean).map((line) => {
    const t = line.split(/\s+/);
    const dst = t[0] || '—';
    const vi = t.indexOf('via');
    const di = t.indexOf('dev');
    const mi = t.indexOf('metric');
    const pi = t.indexOf('proto');
    return {
      dst,
      via: vi >= 0 ? t[vi + 1] : 'direct',
      dev: di >= 0 ? t[di + 1] : '—',
      metric: mi >= 0 ? t[mi + 1] : '—',
      proto: pi >= 0 ? t[pi + 1] : '—',
      raw: line,
    };
  });
}

function parseRules(raw) {
  return String(raw || '').split('\n').map((l) => l.trim()).filter(Boolean).map((line) => {
    const m = /^(\d+):\s*(.*)$/.exec(line);
    return { prio: m ? m[1] : '—', desc: m ? m[2] : line };
  });
}

export function registerRoutesPage(register) {
  register('routes', async (el, ctx) => {
    const load = async () => {
      const [diagRes, ov] = await Promise.all([
        safeCall('openhome', 'net_diag'),
        safeCall('openwrt.services', 'sys_overview'),
      ]);
      let r4Raw = '', r6Raw = '', ruleRaw = '';
      if (diagRes?.ok) {
        r4Raw = diagRes.route4 || '';
        r6Raw = diagRes.route6 || '';
        ruleRaw = diagRes.rules || '';
      } else {
        const [r4Res, r6Res, ruleRes] = await Promise.all([
          fileExec('ip', ['-4', 'route', 'show']).catch(() => null),
          fileExec('ip', ['-6', 'route', 'show']).catch(() => null),
          fileExec('ip', ['rule', 'show']).catch(() => null),
        ]);
        r4Raw = r4Res?.stdout || '';
        r6Raw = r6Res?.stdout || '';
        ruleRaw = ruleRes?.stdout || '';
      }
      if (!ctx.alive()) return;
      const r4 = parseRoutes(r4Raw);
      const r6 = parseRoutes(r6Raw);
      const rules = parseRules(ruleRaw);
      const def4 = r4.find((r) => r.dst === 'default');
      const wgList = Array.isArray(ov?.wireguard) ? ov.wireguard : [];

      el.innerHTML = `<div class="oh-hw-page">
        ${head('Routing & Policy', 'See how your router sends internet traffic (advanced view).', 'Network',
          `<a class="btn sm" href="#firewall">${ic('shield')} Firewall Matrix</a><button type="button" class="btn sm" id="rt-ref">${ic('refresh')} Refresh</button>`)}
        ${tiles([
          ['Default internet path', esc(def4 ? def4.dev : '—'), esc(def4 ? `via ${def4.via}` : 'No default route')],
          ['IPv4 routes', String(r4.length), 'Standard home routes'],
          ['IPv6 routes', String(r6.length), 'IPv6 paths'],
          ['Priority rules', String(rules.length), wgList.length ? `${wgList.length} VPN tunnel(s)` : 'Standard OpenWrt'],
        ])}
        ${panel('Internet Paths (IPv4)', tbl(
          [['Destination', '1.3fr'], ['Next hop', '1fr'], ['Interface', '120px'], ['Source', '90px'], ['Priority', '80px']],
          r4.map((r) => [
            `<b class="mono">${esc(r.dst)}</b>`,
            `<span class="mono">${esc(r.via)}</span>`,
            bd(r.dev, r.dst === 'default' ? 'good' : 'acc'),
            `<span class="sub">${esc(r.proto)}</span>`,
            `<span class="mono">${esc(r.metric)}</span>`,
          ]),
          'No IPv4 routes found.'
        ))}
        ${panel('Traffic Rules (advanced)', tbl(
          [['Order', '100px'], ['Rule', '1fr']],
          rules.map((r) => [`<span class="mono">${esc(r.prio)}</span>`, `<span class="mono">${esc(r.desc)}</span>`]),
          'No policy rules found.'
        ))}
        ${panel('Internet Paths (IPv6)', tbl(
          [['Destination', '1.5fr'], ['Next hop', '1fr'], ['Interface', '120px'], ['Priority', '80px']],
          r6.slice(0, 40).map((r) => [
            `<span class="mono">${esc(r.dst)}</span>`,
            `<span class="mono">${esc(r.via)}</span>`,
            bd(r.dev),
            `<span class="mono">${esc(r.metric)}</span>`,
          ]),
          'No IPv6 routes found.'
        ))}
      </div>`;

      el.querySelector('#rt-ref')?.addEventListener('click', load);
    };

    el.innerHTML = `<div class="panel"><div class="empty">Loading routing tables…</div></div>`;
    await load();
  });
}
