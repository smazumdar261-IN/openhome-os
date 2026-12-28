// Firewall page: plain-language firewall control (networks, guests, blocked devices, open ports)
import { uciSet, uciAdd, uciDelete, uciCommit, fileExec } from '../ubus.js?v=11';
import { esc, ic, head, panel, row, tg, tiles, tbl, bd, toast, deviceIcon } from '../ui.js?v=9';
import { safeCall, safeUci, confirmModal } from './shared.js?v=19';
import { ico } from './icons.js?v=5';

const NET_LABEL = { lan: 'Home network', guest: 'Guest network', wan: 'Internet', vpn: 'VPN', tailscale: 'Tailscale', wg: 'VPN' };
const netLabel = (z) => NET_LABEL[z.name] || NET_LABEL[String(z.network || '').split(/\s+/)[0]] || z.name;

const secs = (cfg, type) => Object.entries(cfg || {})
  .filter(([, v]) => v && v['.type'] === type)
  .map(([id, v]) => ({ id, ...v }));

const on = (s) => !!s && String(s.enabled ?? '1') !== '0';
const isOff = (v) => !v || v === '0' || v === 'false';

const zoneOf = (cfg, name) => secs(cfg, 'zone').find((z) => z.name === name || z.id === name);
const fwdOf = (cfg, src, dest) => secs(cfg, 'forwarding').find((f) => f.src === src && f.dest === dest);
const ruleOf = (cfg, name) => secs(cfg, 'rule').find((r) => r.name === name);

async function apply() {
  await uciCommit('firewall');
  await fileExec('/etc/init.d/firewall', ['reload']).catch(() => null);
}


export function registerFirewallPage(register) {
  register('firewall', async (el, ctx) => {
    let fw = {};
    let devs = [];

    const load = async () => {
      const [cfg, clients] = await Promise.all([
        safeUci('firewall'),
        safeCall('luci.clientmonitor', 'getClients'),
      ]);
      if (!ctx.alive()) return;
      fw = cfg || {};
      devs = (Array.isArray(clients?.clients) ? clients.clients : []).filter((d) => d && d.mac);

      const zones = secs(fw, 'zone');
      const wan = zoneOf(fw, 'wan') || { id: 'wan', input: 'REJECT', masq: '1' };
      const guest = zoneOf(fw, 'guest');
      const defaults = secs(fw, 'defaults')[0] || {};
      const isDmz = (r) => /^JIO_DMZ(_\d+)?$/.test(String(r.name || ''));
      const redirects = secs(fw, 'redirect').filter((r) => !isDmz(r));
      const dmzOn = secs(fw, 'redirect').filter((r) => isDmz(r) && String(r.enabled ?? '1') !== '0').length;
      const blocked = devs.filter((d) => d.blocked);
      const wanOpen = String(wan.input || '').toUpperCase() === 'ACCEPT';
      const ping = ruleOf(fw, 'Allow-Ping');
      const floodOn = !isOff(defaults.synflood_protect ?? defaults.syn_flood ?? '1');
      const guestWan = !!fwdOf(fw, 'guest', 'wan');
      const guestLan = !!fwdOf(fw, 'guest', 'lan');

      const guestPanel = !guest
        ? panel('Guests', `<p class="hint sx-inline">You have no guest network. Add one in <a href="#wifi-24">Wi-Fi Settings</a> to keep visitors apart from your own devices.</p>`)
        : panel('Guests', `
            ${row('Guests can use the internet', tg(guestWan, '', 'Guest internet', 'id="fw-g-wan"'), 'Needed for a visitor to open a page or an app.')}
            ${row('Guests can reach your home devices', tg(guestLan, '', 'Guest to home', 'id="fw-g-lan"'), 'Keep this off. When it is on, a guest can open shared files, printers and cameras on your home network.')}
          `, bd(guestWan ? 'Online' : 'Separated', guestWan ? 'good' : ''));

      const zoneMatrixHtml = zones.length
        ? `<div class="oh-zm-wrap"><table class="oh-zm" aria-label="Firewall zone matrix"><thead><tr><th class="src">Source ↓ / Target →</th>${zones.map((tz) => `<th>${esc(netLabel(tz))}</th>`).join('')}<th>Router</th></tr></thead><tbody>${zones.map((sz) => {
            const cells = zones.map((tz) => {
              if (sz.name === tz.name) return `<td class="cell self">—</td>`;
              const fwd = fwdOf(fw, sz.name, tz.name);
              const defFwd = String(sz.forward || defaults.forward || 'REJECT').toUpperCase();
              const rules = secs(fw, 'rule').filter((r) => on(r) && r.src === sz.name && r.dest === tz.name);
              if (fwd && on(fwd)) return `<td class="cell allow" title="Allowed · ${rules.length ? `${rules.length} rule(s)` : 'Forwarding'}">Allow<small>${rules.length ? `${rules.length}r` : 'Fwd'}</small></td>`;
              if (rules.length) return `<td class="cell limit" title="Limited · ${rules.length} rule(s)">Limit<small>${rules.length}r</small></td>`;
              if (defFwd === 'ACCEPT') return `<td class="cell allow" title="Allowed · Default policy">Allow<small>Default</small></td>`;
              return `<td class="cell block" title="Blocked · ${esc(defFwd)}">Block<small>${esc(defFwd)}</small></td>`;
            }).join('');
            const inPol = String(sz.input || defaults.input || 'REJECT').toUpperCase();
            const inRules = secs(fw, 'rule').filter((r) => on(r) && r.src === sz.name && !r.dest);
            const rCell = inPol === 'ACCEPT'
              ? `<td class="cell allow" title="Allowed · ${inRules.length ? `${inRules.length} rule(s)` : 'Zone input'}">Allow<small>${inRules.length ? `${inRules.length}r` : 'Input'}</small></td>`
              : inRules.length
                ? `<td class="cell limit" title="Limited · ${inRules.length} rule(s)">Limit<small>${inRules.length}r</small></td>`
                : `<td class="cell block" title="Blocked · ${esc(inPol)}">Block<small>${esc(inPol)}</small></td>`;
            return `<tr><td class="src">${esc(netLabel(sz))}<small>${esc(sz.network || sz.name)}</small></td>${cells}${rCell}</tr>`;
          }).join('')}</tbody></table></div>`
        : `<p class="hint sx-inline">No firewall zones configured.</p>`;

      el.innerHTML = `<div class="secwrap wf2">${head('Firewall', 'Plain controls for what may come in, what may go out, and what guests may reach.', 'Security',
        `<a class="btn sm" href="#routes">${ic('globe')} Routing</a><button type="button" class="btn sm" id="fw-reload" title="Reload the fw4 / nftables firewall now">${ic('refresh')} Reload firewall</button>`)}
        ${tiles([
          ['Protection', `<i class="oh-led ${wanOpen ? 'crit' : 'up'}" aria-hidden="true"></i>${wanOpen ? 'Open' : 'On'}`, wanOpen ? 'Router accepts connections from the internet' : 'New connections from the internet are blocked'],
          ['Networks', String(zones.length), zones.map(netLabel).join(' · ') || '—'],
          ['Devices blocked', String(blocked.length), blocked.length ? 'Stopped by MAC address' : 'Nothing blocked now'],
          ['Ports open', String(redirects.length), `${redirects.length ? 'Reachable from the internet' : 'Nothing open to the internet'}${dmzOn ? ` · DMZ on (${dmzOn} host${dmzOn > 1 ? 's' : ''})` : ''}`],
        ])}
        ${panel('Zone Firewall Matrix', zoneMatrixHtml)}
        ${panel('From the internet', `
          ${row('Block connections that start on the internet', tg(!wanOpen, '', 'Block inbound', 'id="fw-wan"'), 'The router ignores requests from outside. Your devices can still go out.')}
          ${row('Share one internet address (NAT)', tg(!isOff(wan.masq), '', 'NAT', 'id="fw-masq"'), 'All devices use the one public address that your provider gives you.')}
          ${row('Answer ping from the internet', tg(ping ? on(ping) : true, '', 'Ping', 'id="fw-ping"'), 'Your provider may use ping to check the line. Turn it off to stay hidden.')}
          ${row('Flood attack protection', tg(floodOn, '', 'Flood protection', 'id="fw-flood"'), 'Limits sudden bursts of new connections that try to exhaust the router.')}
        `)}
        ${guestPanel}
        ${panel('Devices you blocked', blocked.length
          ? tbl(
              [['Device', '1.6fr'], ['IP address', '150px'], ['State', '110px']],
              blocked.map((d) => [
                `<div class="cname"><div class="devicon">${ic(deviceIcon(d.name || d.mac))}</div><div><b>${esc(d.name || d.mac)}</b><span class="mono">${esc(d.mac)}</span></div></div>`,
                `<span class="mono">${esc(d.ip || '—')}</span>`,
                bd('Blocked', 'crit'),
              ]),
              'No device is blocked.'
            )
          : `<p class="hint sx-inline">No device is blocked. You can block a device in <a href="#client-monitor">Client Monitor</a>; the firewall stops its traffic.</p>`,
          `<a class="btn sm" href="#client-monitor" title="Open Client Monitor to block or unblock devices">${ic('users')} Open Client Monitor</a>`)}
        ${panel('Port forwards, UPnP and DMZ', `
          <p class="hint sx-inline">Open ports, UPnP and the DMZ host are in <a href="#portfwd">Firewall (advanced)</a>. Both screens change the same firewall file, so they stay in one place.</p>
        `, `<a class="btn sm primary" href="#portfwd">${ic('lock')} Open Port Forwards</a>`)}
        </div>`;

      el.querySelector('#fw-reload').onclick = async () => {
        await fileExec('/etc/init.d/firewall', ['reload']).catch(() => null);
        toast('Firewall reloaded');
        load();
      };

      // From the internet
      el.querySelector('#fw-wan').onchange = async (e) => {
        const allow = !e.target.checked;
        if (allow) {
          e.target.checked = true; // stay on until the user confirms
          confirmModal('Allow connections from the internet?', 'Anyone on the internet could try to open the admin page and the open ports of this router. Keep the block on unless a support engineer asks you to change it.', 'Allow anyway', true, async () => {
            await uciSet('firewall', wan.id, { input: 'ACCEPT' });
            await apply();
            toast('Internet connections are now allowed');
            load();
          });
        } else {
          await uciSet('firewall', wan.id, { input: 'REJECT' });
          await apply();
          toast('Internet connections are blocked');
          load();
        }
      };
      el.querySelector('#fw-masq').onchange = async (e) => {
        await uciSet('firewall', wan.id, { masq: e.target.checked ? '1' : '0' });
        await apply();
        toast(e.target.checked ? 'Devices now share the router address' : 'Address sharing is off');
        load();
      };
      el.querySelector('#fw-ping').onchange = async (e) => {
        if (!ping) { toast('The ping rule is not in the firewall config'); return; }
        await uciSet('firewall', ping.id, { enabled: e.target.checked ? '1' : '0' });
        await apply();
        toast(e.target.checked ? 'The router answers ping' : 'The router stays silent to ping');
        load();
      };
      el.querySelector('#fw-flood').onchange = async (e) => {
        const defs = secs(fw, 'defaults')[0];
        if (!defs) { toast('No default firewall section found'); return; }
        await uciSet('firewall', defs.id, { synflood_protect: e.target.checked ? '1' : '0' });
        await apply();
        toast(e.target.checked ? 'Flood protection is on' : 'Flood protection is off');
        load();
      };

      // Guests
      if (guest) {
        el.querySelector('#fw-g-wan').onchange = async (e) => {
          const link = fwdOf(fw, 'guest', 'wan');
          if (e.target.checked && !link) await uciAdd('firewall', 'forwarding', undefined, { src: 'guest', dest: 'wan' });
          else if (!e.target.checked && link) await uciDelete('firewall', link.id);
          await apply();
          toast(e.target.checked ? 'Guests can use the internet' : 'Guests have no internet');
          load();
        };
        el.querySelector('#fw-g-lan').onchange = async (e) => {
          const allow = e.target.checked;
          const doIt = async () => {
            const link = fwdOf(fw, 'guest', 'lan');
            if (allow && !link) await uciAdd('firewall', 'forwarding', undefined, { src: 'guest', dest: 'lan' });
            else if (!allow && link) await uciDelete('firewall', link.id);
            await apply();
            toast(allow ? 'Guests can reach home devices' : 'Guests are separated from home devices');
            load();
          };
          if (allow) {
            e.target.checked = false; // stay off until the user confirms
            confirmModal('Let guests reach home devices?', 'A guest could then open files, printers and cameras on your home network. Only turn this on when you need it.', 'Allow guests', true, doIt);
          } else {
            await doIt();
          }
        };
      }

    };

    await load();
  });
}
