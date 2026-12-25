// Security: DNS & Ad Blocking — one-click presets, guarded so the VPS AdGuard
// setup is never changed from this page.
// v10: icon-first controls (round icon buttons with tooltips + aria-labels), a dedicated .dnsx layout
//      scoped in styles.css (DNS-V43), spinner busy states, no wrapping action buttons.
//      All RPC calls, element ids and data-* hooks are unchanged from v9.
// v11: mobile-first layout rebuild (DNS-V44 in styles.css). Markup-only changes: added layout/utility classes
//      (dx-half, dx-stat, dx-mode, dx-admin, dx-linkcell, is-stack), Local-vs-VPS explanations, and the
//      AdGuard footer buttons now stack instead of overflowing. No ids, data-* hooks or RPC calls changed.
import { ubusCall } from '../ubus.js?v=11';
import { esc, ic, head, panel, bd, adv, toast, seg } from '../ui.js?v=9';
import { safeCall, confirmModal } from './shared.js?v=19';

const PRESETS = [
  { id: 'isp', name: 'ISP Default', desc: 'Use the DNS servers your internet provider sends. No filtering.', icon: 'globe' },
  { id: 'nextdns', name: 'NextDNS', desc: 'Cloud DNS with ad blocking. No VPS needed.', icon: 'shield' },
  { id: 'adguard-home', name: 'AdGuard Home', desc: 'AdGuard Home on this router or over WireGuard.', icon: 'lock' },
  { id: 'cloudflare', name: 'Cloudflare Fast', desc: 'Encrypted 1.1.1.1 DNS. Fast and private, no ad blocking.', icon: 'pulse' },
  { id: 'quad9', name: 'Quad9 Security', desc: 'Blocks known malware and phishing domains at DNS level.', icon: 'shield' },
  { id: 'adguard', name: 'AdGuard Ad-Blocking', desc: 'Blocks ads and trackers for the network with local lists.', icon: 'block' },
];

// Local inline icons (Lucide-style, 24px grid) so this page never depends on icon names missing from icons.js.
const svg = (d) => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${d}</svg>`;
const I = {
  play: svg('<path d="M7 4.5v15a.8.8 0 0 0 1.2.7l12-7.5a.8.8 0 0 0 0-1.4l-12-7.5A.8.8 0 0 0 7 4.5Z"/>'),
  stop: svg('<rect x="6" y="6" width="12" height="12" rx="2.5"/>'),
  pause: svg('<rect x="6" y="5" width="4" height="14" rx="1.2"/><rect x="14" y="5" width="4" height="14" rx="1.2"/>'),
  check: svg('<path d="M20 6 9 17l-5-5"/>'),
  shieldCheck: svg('<path d="M12 3 4.5 6v5.5c0 4.4 3 8.2 7.5 9.5 4.5-1.3 7.5-5.1 7.5-9.5V6L12 3Z"/><path d="m9 12 2.2 2.2L15.5 10"/>'),
  trash: svg('<path d="M4 7h16"/><path d="M9 7V4.5h6V7"/><path d="M6.5 7l.9 12.5h9.2L17.5 7"/><path d="M10 11v5M14 11v5"/>'),
  chev: svg('<path d="m6 9 6 6 6-6"/>'),
  reset: svg('<path d="M20 12a8 8 0 1 1-2.5-5.8"/><path d="M20 4v5h-5"/>'),
  lock: svg('<rect x="5" y="11" width="14" height="9" rx="2.5"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>'),
  open: svg('<path d="M9 6l6 6-6 6"/>'),
};

// busy helpers: keep the button's markup intact, show a spinner via CSS
const busyOn = (b) => { b.disabled = true; b.classList.add('is-busy'); b.setAttribute('aria-busy', 'true'); };
const busyOff = (b) => { b.disabled = false; b.classList.remove('is-busy'); b.removeAttribute('aria-busy'); };

// icon-only round button
const ibtn = (icon, label, { cls = '', attrs = '', disabled = false, tip } = {}) =>
  `<button type="button" class="dx-ibtn ${cls}" aria-label="${esc(label)}" data-tip="${esc(tip || label)}" ${attrs} ${disabled ? 'disabled' : ''}>${icon}</button>`;
// compact text pill (kept only where a visible label matters: Save, Apply)
const tbtn = (icon, label, { cls = '', attrs = '', disabled = false } = {}) =>
  `<button type="button" class="dx-btn ${cls}" ${attrs} ${disabled ? 'disabled' : ''}>${icon}<span>${esc(label)}</span></button>`;

const kv = (k, v, hint = '') =>
  `<div class="dx-kv"><div class="dx-k">${esc(k)}${hint ? `<span class="hint">${hint}</span>` : ''}</div><div class="dx-v">${v}</div></div>`;

export function registerDnsPages(register) {
  register('dns', async (el, ctx) => {
    let busy = false;
    const load = async () => {
      const rawSt = await safeCall('jiohome', 'dns_status');
      if (!ctx.alive()) return;
      const st = rawSt && typeof rawSt === 'object' ? rawSt : {};
      const hasHelper = Boolean(rawSt && typeof rawSt === 'object');
      const guard = false; // Allow direct one-click switching between any configured DNS providers
      const adgActiveNow = Boolean(st.adguard_active);
      const lockTip = '';
      const ndRaw = st.nextdns && typeof st.nextdns === 'object' ? st.nextdns : {};
      const blankSlots = Array.from({ length: 5 }, (_, i) => ({ slot: i + 1, label: '', profile: '', configured: false, has_key: false, key_hint: '' }));
      const nd = {
        slots: Array.isArray(ndRaw.slots) && ndRaw.slots.length ? ndRaw.slots : blankSlots,
        active_slot: Number(ndRaw.active_slot) || 1,
        active_profile: ndRaw.active_profile || '',
        active_label: ndRaw.active_label || 'Account 1',
        configured: Boolean(ndRaw.configured),
      };
      let active = 'isp';
      if (st.adguard_active) active = 'adguard-home';
      else if (st.nextdns_active) active = 'nextdns';
      else if (st.preset && PRESETS.some((p) => p.id === st.preset)) active = st.preset;
      const presetName = PRESETS.find((p) => p.id === active)?.name || active;

      // ---- preset rows: icon | name + badge + description | one round action button ----
      const presetRows = PRESETS.map((p) => {
        const on = active === p.id;
        let action = '';
        if (on) {
          if (p.id !== 'isp') action = ibtn(I.stop, 'Disable / Stop', { cls: 'dx-danger', attrs: 'data-disable="1"', disabled: guard, tip: guard ? lockTip : 'Disable / Stop' });
        } else {
          const adgSt = st.adguard && typeof st.adguard === 'object' ? st.adguard : {};
          const adgReady = adgSt.mode === 'vps' ? Boolean(adgSt.vps_host || adgSt.host) : Boolean(adgSt.local_installed);
          action = ibtn(I.play, 'Enable / Use', { cls: 'dx-primary', attrs: `data-dns="${esc(p.id)}"`, disabled: guard, tip: guard ? lockTip : p.id === 'adguard-home' && !adgReady ? 'Set up AdGuard Home below' : `Enable / Use ${p.name}` });
        }
        return `<div class="dx-row${on ? ' is-on' : ''}">
            <div class="dx-ico">${ic(p.icon)}</div>
            <div class="dx-meta"><div class="dx-title"><b>${esc(p.name)}</b>${on ? bd('In use', 'good') : ''}</div><div class="hint">${esc(p.desc)}</div></div>
            <div class="dx-act">${action}</div>
          </div>`;
      }).join('');

      // ---- NextDNS slots ----
      const slotHtml = nd.slots.map((s) => {
        const isActive = s.slot === nd.active_slot && s.configured;
        return `<details class="dx-slot${s.configured ? ' has-acct' : ''}${isActive ? ' is-active' : ''}" data-slot="${s.slot}"${isActive ? ' open' : ''}>
            <summary class="dx-sum">
              <span class="dx-pick"><input type="radio" name="nd-active" value="${s.slot}" aria-label="Make account ${s.slot} the active slot"${isActive ? ' checked' : ''}${s.configured ? '' : ' disabled'}></span>
              <span class="dx-sum-main">
                <span class="dx-sum-name"><b>${esc(s.label || `Account ${s.slot}`)}</b>${isActive ? bd('Active', 'good') : ''}</span>
                <span class="hint dx-sub">${s.configured
                  ? `Profile <span class="mono">${esc(s.profile)}</span> · ${s.has_key ? `API key saved <span class="mono">${esc(s.key_hint)}</span>` : 'No API key (analytics off)'}`
                  : 'Not configured · Add a Profile ID to use this slot.'}</span>
              </span>
              <span class="dx-chev" aria-hidden="true">${I.chev}</span>
            </summary>
            <div class="dx-form">
              <label class="dx-field"><span>Label</span><input class="ctl" data-f="label" type="text" maxlength="40" value="${esc(s.label || '')}" placeholder="Account ${s.slot}" autocomplete="off" spellcheck="false"></label>
              <label class="dx-field"><span>Profile ID</span><input class="ctl mono" data-f="profile" type="text" maxlength="20" value="${esc(s.profile || '')}" placeholder="6-character ID" autocomplete="off" spellcheck="false"></label>
              <label class="dx-field wide"><span>API key <span class="hint">(optional, for analytics)</span></span><input class="ctl mono" data-f="api_key" type="password" value="" placeholder="${s.has_key ? `Saved ${esc(s.key_hint)} — type a new key to replace` : 'From my.nextdns.io/account'}" autocomplete="off" spellcheck="false"></label>
              <div class="dx-form-act">
                ${tbtn(I.check, 'Save', { cls: 'dx-primary', attrs: 'data-act="save" aria-label="Save account"' })}
                ${ibtn(I.trash, 'Clear slot', { cls: 'dx-danger', attrs: 'data-act="clear"', disabled: !s.configured })}
              </div>
            </div>
          </details>`;
      }).join('');

      const activeLine = nd.configured
        ? `<span>Active: <b>${esc(nd.active_label)}</b></span><code class="dx-chip">https://dns.nextdns.io/${esc(nd.active_profile)}</code>`
        : '<span>Not configured. Add a Profile ID, then apply.</span>';

      const ndBody = `
          <p class="dx-lead">NextDNS filters ads and trackers in the cloud, so no VPS is needed. Save up to 5 free-tier accounts and pick the one the router uses. Each Profile ID has 6 characters and comes from your NextDNS dashboard.</p>
          ${guard ? `<div class="dx-note">${I.lock}<div>Your VPS AdGuard is in control, so <b>Apply NextDNS</b> stays locked. Saving accounts and choosing an active slot do not touch AdGuard or DNS caching. Once NextDNS is turned on by a user without AdGuard, local DNS caching turns on automatically to reduce repeated queries against the 300,000/month free limit.</div></div>` : ''}
          <div class="dx-slots">${slotHtml}</div>
          <div class="dx-foot">
            <div class="dx-foot-act">
              ${tbtn(I.shieldCheck, 'Apply NextDNS', { cls: 'dx-primary', attrs: 'id="nd-apply"', disabled: guard || !nd.configured })}
              ${active !== 'isp' ? ibtn(I.stop, 'Disable / Stop', { cls: 'dx-danger', attrs: 'id="nd-disable"', disabled: guard, tip: guard ? lockTip : 'Disable / Stop' }) : ''}
            </div>
            <div class="dx-active">${activeLine}</div>
            <p class="dx-foot-hint">${st.doh_installed ? 'The encrypted DNS helper is installed. Local dnsmasq caching turns on only when you apply NextDNS, so repeated lookups do not spend your free quota.' : 'The encrypted DNS helper is not installed. Apply tries to install it; if that fails, your current DNS stays unchanged.'}</p>
          </div>`;

      // ---- Current DNS: stacked value so the upstream never crowds the label ----
      const upstreamVal = `<div class="dx-v stack">
            <div class="dx-v-line"><code class="dx-code">${esc(st.upstream || 'Automatic from ISP')}</code></div>
            <div class="dx-v-line">${st.doh_url ? `${bd('Encrypted', 'good')}<code class="dx-chip">${esc(st.doh_url)}</code>` : bd('Plain DNS')}</div>
          </div>`;
      const currentBody = `<div class="dx-kvs">
          ${kv('Active preset', `<b>${esc(presetName)}</b>`)}
          <div class="dx-kv"><div class="dx-k">Router upstream</div>${upstreamVal}</div>
        </div>`;

      const advBody = `<div class="dx-kvs">
          ${kv('Encrypted DNS proxy', st.doh_installed ? bd('Installed', 'good') : bd('Not installed'))}
          ${kv('Local block lists', st.adblock_installed ? bd('Installed', 'good') : bd('Not installed'))}
          ${kv('dnsmasq noresolv', `<code class="dx-code">${esc(st.noresolv ?? '0')}</code>`)}
          ${kv('Servers file', `<code class="dx-code">${esc(st.serversfile || 'not set')}</code>`)}
          ${kv('AdGuard DNS watchdog', `${st.wg_watchdog ? bd('Running', 'good') : bd('Stopped')}<span class="dx-grow"></span>${ibtn(I.reset, 'Restart AdGuard DNS watchdog', { cls: 'dx-quiet', attrs: 'id="dns-resume"' })}`)}
        </div>`;

      // ---- AdGuard Home: Local on router vs VPS / WireGuard ----
      const adgRaw = st.adguard && typeof st.adguard === 'object' ? st.adguard : {};
      const adgMode = adgRaw.mode === 'vps' ? 'vps' : 'local';
      const adgLocalHost = adgRaw.local_host || (adgMode === 'local' ? adgRaw.host : '') || '127.0.0.1';
      const adgHost = adgRaw.vps_host || (adgMode === 'vps' ? adgRaw.host : '') || '';
      const adgPort = Number(adgRaw.port) || ((adgMode === 'vps' || (adgLocalHost && adgLocalHost !== '127.0.0.1')) ? 53 : 5335);
      const adgAdmin = adgRaw.admin_url || '';
      const adgActive = Boolean(adgRaw.active || st.adguard_active);
      const adgLocalIsLan = Boolean(adgRaw.local_lan || (adgLocalHost && adgLocalHost !== '127.0.0.1'));
      const adgLocalBadge = adgLocalIsLan
        ? (adgRaw.reachable ? bd('Reachable', 'good') : bd('Unreachable', 'warn'))
        : (adgRaw.local_running ? bd('Running', 'good')
          : adgRaw.local_installed ? bd('Installed, stopped', 'warn')
            : adgMode === 'vps' ? bd('Optional (VPS active)') : bd('Not installed', 'warn'));
      const vpsCfg = Boolean(adgHost || adgRaw.vps_configured);
      const adgVpsBadge = !vpsCfg
        ? bd('Not configured', 'warn')
        : adgActive && adgMode === 'vps'
          ? `${bd('In use', 'good')} ${adgRaw.reachable ? bd('Reachable', 'good') : bd('Unreachable', 'warn')}`
          : (adgRaw.reachable ? bd('Reachable', 'good') : bd('Not reachable', 'warn'));
      const adgAdminLink = /^https?:\/\//i.test(adgAdmin)
        ? `<a class="dx-btn" href="${esc(adgAdmin)}" target="_blank" rel="noopener">${I.open}<span>Open admin</span></a>`
        : '<span class="hint">Set the admin address to get a link.</span>';

      const adgBody = `
          <p class="dx-lead">Use AdGuard Home on this router, on a local LAN node (e.g. <code>192.168.1.2</code>), or on your VPS over WireGuard. Pick one mode, fill in the fields, then save.</p>
          ${adgActive ? `<div class="dx-note">${I.lock}<div>AdGuard Home is active. You can still switch directly to any other DNS provider above at any time.</div></div>` : ''}
          ${seg('data-adg-mode', [['local', 'Local / LAN node'], ['vps', 'VPS / WireGuard']], adgMode)}
          <div data-adg-pane="local"${adgMode === 'local' ? '' : ' hidden'}>
            <p class="dx-mode"><b>Local / LAN node.</b> Enter <code>127.0.0.1</code> if AdGuard Home runs on this router, or your LAN node IP (like <code>192.168.1.2</code>) if it runs on another router/device. Per-device LAN access is controlled from <a href="#adguard-lan">Device DNS Filter</a>.</p>
            <div class="dx-form">
              <label class="dx-field wide"><span>Local AdGuard IP <span class="hint">127.0.0.1 or LAN node (e.g. 192.168.1.2)</span></span><input class="ctl mono" data-adg="local_host" type="text" value="${esc(adgLocalHost)}" placeholder="192.168.1.2" autocomplete="off" spellcheck="false"></label>
              <label class="dx-field"><span>AdGuard DNS port <span class="hint">53 for LAN node, 5335 on-router</span></span><input class="ctl mono" data-adg="port" type="number" min="1" max="65535" value="${esc(String(adgPort))}"></label>
              <div class="dx-field dx-stat"><span>Local status</span><div class="dx-v">${adgLocalBadge}</div></div>
            </div>
          </div>
          <div data-adg-pane="vps"${adgMode === 'vps' ? '' : ' hidden'}>
            <p class="dx-mode"><b>VPS / WireGuard.</b> The router uses an AdGuard Home that runs on your VPS, reached through the WireGuard tunnel (<code>wg_vps</code>). Configure the tunnel in <a href="#vpn">VPN &amp; Tailscale</a>. Nothing is installed on the router, and the WireGuard failover stays on.</p>
            <div class="dx-form">
              <label class="dx-field wide"><span>AdGuard DNS IP or hostname <span class="hint">the AdGuard Home address inside WireGuard</span></span><input class="ctl mono" data-adg="host" type="text" value="${esc(adgHost)}" placeholder="10.x.x.x" autocomplete="off" spellcheck="false"></label>
              <label class="dx-field"><span>DNS port</span><input class="ctl mono" data-adg="port" type="number" min="1" max="65535" value="${esc(String(adgPort))}"></label>
              <div class="dx-field dx-stat"><span>VPS status</span><div class="dx-v">${adgVpsBadge}<span class="hint">${esc(adgRaw.wg_iface || 'wg_vps')}</span></div></div>
            </div>
          </div>
          <div class="dx-form dx-admin">
            <label class="dx-field"><span>Admin address <span class="hint">optional, both modes — used for the Open admin link</span></span><input class="ctl" data-adg="admin" type="url" value="${esc(adgAdmin)}" placeholder="http://192.168.1.1:3000" autocomplete="off" spellcheck="false"></label>
            <div class="dx-field dx-linkcell"><div class="dx-v">${/^https?:\/\//i.test(adgAdmin) ? adgAdminLink : '<span class="hint">Enter the AdGuard Home admin address to get an Open admin link.</span>'}</div></div>
          </div>
          <div class="dx-foot">
            <div class="dx-foot-act is-stack">
              ${tbtn(I.check, 'Save AdGuard setup', { attrs: 'data-adg-save' })}
              ${tbtn(I.shieldCheck, 'Use this AdGuard', { cls: 'dx-primary', attrs: 'data-adg-apply' })}
            </div>
            <p class="dx-foot-hint">Local mode expects AdGuard Home installed on this router. VPS mode installs nothing; it points dnsmasq at the address you enter and keeps the WireGuard failover. Apply switches the router DNS to it.</p>
          </div>`;

      el.innerHTML = `<div class="secwrap wf2 dnsx">${head('DNS & Ad Blocking', 'Switch directly between any DNS provider anytime. AdGuard Home works locally, on a LAN node (192.168.1.2), or over WireGuard.', 'Security')}
        ${!hasHelper ? panel('DNS status fallback', '<p class="hint sx-inline">Live jiohome.dns_status helper was unavailable; showing current configuration state and controls.</p>') : ''}
        ${adgActiveNow ? panel(adgMode === 'local' ? 'AdGuard Home (Local / LAN node) is active' : 'AdGuard Home (VPS) is active', `
          <p class="dx-lead">Click any preset below (or <b>Apply NextDNS</b>) to switch DNS right away. Your per-device LAN list stays saved in Device DNS Filter.</p>
          ${kv('Active server', `<code class="dx-code">${esc((adgMode === 'local' ? adgLocalHost : adgHost) || '127.0.0.1')}:${esc(String(adgPort))}</code>`)}
          ${kv('Controls', `<div class="dx-pause-row"><a class="dx-btn" href="#adguard-lan">${I.open}<span>Open Device DNS Filter</span></a>${ibtn(I.pause, 'Pause AdGuard DNS watchdog', { attrs: 'id="dns-pause"', tip: 'Pause AdGuard DNS watchdog' })}</div>`)}
        `) : ''}
        ${panel('Choose a DNS preset', `<div class="dx-list">${presetRows}</div>`, bd('Ready', 'good'))}
        ${panel('AdGuard Home', adgBody, adgActive ? bd('Active', 'good') : adgMode === 'vps' ? bd('VPS / WireGuard') : bd('Local / LAN node'), 'dx-half dx-adg')}
        ${panel('NextDNS (No VPS Needed)', ndBody, nd.configured ? bd('Configured', 'good') : bd('Not configured'), 'dx-half dx-nd')}
        ${panel('Current DNS', currentBody, '', 'dx-half dx-cur')}
        ${adv('Advanced', advBody, 'dx-half')}</div>`;

      el.querySelector('#dns-pause')?.addEventListener('click', async (e) => {
        const b = e.currentTarget;
        busyOn(b);
        try {
          await ubusCall('jiohome', 'dns_pause_adguard', {});
          toast('AdGuard DNS watchdog paused');
          load();
        } catch (err) {
          busyOff(b);
          toast(`Failed: ${err.message}`);
        }
      });
      el.querySelector('#dns-resume')?.addEventListener('click', async (e) => {
        const b = e.currentTarget;
        busyOn(b);
        try {
          await ubusCall('jiohome', 'dns_resume_adguard', {});
          toast('AdGuard DNS watchdog restarted');
          load();
        } catch (err) {
          busyOff(b);
          toast(`Failed: ${err.message}`);
        }
      });
      el.querySelector('#nd-apply')?.addEventListener('click', async (e) => {
        const b = e.currentTarget;
        busyOn(b);
        try {
          const r = await ubusCall('jiohome', 'dns_apply', { preset: 'nextdns' });
          if (!r?.ok) throw new Error(r?.error || 'Apply failed');
          toast(`NextDNS applied: ${r.active_label || r.profile || 'active account'}`);
          load();
        } catch (err) {
          busyOff(b);
          toast(`Failed: ${err.message}`);
        }
      });
      el.querySelector('#nd-disable')?.addEventListener('click', async (e) => {
        const b = e.currentTarget;
        busyOn(b);
        try {
          const r = await ubusCall('jiohome', 'dns_disable', {});
          if (!r?.ok) throw new Error(r?.error || 'Disable failed');
          toast('DNS disabled; ISP Default is active');
          load();
        } catch (err) {
          busyOff(b);
          toast(`Failed: ${err.message}`);
        }
      });
      el.querySelectorAll('input[name="nd-active"]').forEach((r) => {
        r.addEventListener('change', async () => {
          const slot = Number(r.value) || 0;
          if (!slot) return;
          r.disabled = true;
          try {
            const res = await ubusCall('jiohome', 'nextdns_set_active', { slot });
            if (!res?.ok) throw new Error(res?.error || 'Could not set the active slot');
            toast(`Active NextDNS account: ${res.active_label || `Account ${slot}`}`);
            load();
          } catch (err) {
            r.disabled = false;
            r.checked = false;
            toast(`Failed: ${err.message}`);
          }
        });
      });
      el.querySelectorAll('.dx-slot').forEach((box) => {
        const slot = Number(box.dataset.slot) || 0;
        const field = (name) => box.querySelector(`[data-f="${name}"]`);
        box.querySelector('[data-act="save"]')?.addEventListener('click', async (e) => {
          const b = e.currentTarget;
          const profile = (field('profile')?.value || '').trim();
          if (!profile) {
            toast('Enter the 6-character NextDNS Profile ID');
            field('profile')?.focus();
            return;
          }
          busyOn(b);
          try {
            const res = await ubusCall('jiohome', 'nextdns_save_account', {
              slot,
              label: (field('label')?.value || '').trim(),
              profile,
              api_key: (field('api_key')?.value || '').trim(),
            });
            if (!res?.ok) throw new Error(res?.error || 'Save failed');
            toast(`Account ${slot} saved`);
            load();
          } catch (err) {
            busyOff(b);
            toast(`Failed: ${err.message}`);
          }
        });
        box.querySelector('[data-act="clear"]')?.addEventListener('click', () => {
          confirmModal(`Clear NextDNS account ${slot}?`, 'The saved Profile ID and API key for this slot are removed from the router. Other slots stay as they are.', 'Clear slot', true, async () => {
            try {
              const res = await ubusCall('jiohome', 'nextdns_delete_account', { slot });
              if (!res?.ok) throw new Error(res?.error || 'Clear failed');
              toast(`Account ${slot} cleared`);
              load();
            } catch (err) {
              toast(`Failed: ${err.message}`);
              throw err;
            }
          });
        });
      });
      const adgRead = () => {
        const mode = el.querySelector('[data-adg-mode][aria-pressed="true"]')?.dataset.adgMode === 'vps' ? 'vps' : 'local';
        const pane = el.querySelector(`[data-adg-pane="${mode}"]`);
        const admin = (el.querySelector('[data-adg="admin"]')?.value || '').trim();
        const host = (el.querySelector('[data-adg-pane="vps"] [data-adg="host"]')?.value || '').trim();
        const local_host = (el.querySelector('[data-adg-pane="local"] [data-adg="local_host"]')?.value || '').trim() || '127.0.0.1';
        const defPort = (mode === 'vps' || local_host !== '127.0.0.1') ? 53 : 5335;
        const port = Number(pane?.querySelector('[data-adg="port"]')?.value || 0) || defPort;
        return { mode, host, local_host, port, admin_url: admin };
      };
      const adgSave = async () => {
        const r = await ubusCall('jiohome', 'adguard_home_save', adgRead());
        if (!r?.ok) throw new Error(r?.error || 'Could not save the AdGuard Home setup');
        return r;
      };
      el.querySelectorAll('[data-adg-mode]').forEach((b) => {
        b.addEventListener('click', () => {
          const mode = b.dataset.adgMode;
          el.querySelectorAll('[data-adg-mode]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
          el.querySelectorAll('[data-adg-pane]').forEach((p) => { p.hidden = p.dataset.adgPane !== mode; });
        });
      });
      el.querySelector('[data-adg-save]')?.addEventListener('click', async (e) => {
        const b = e.currentTarget;
        busyOn(b);
        try {
          const r = await adgSave();
          toast(r?.adguard?.mode === 'vps' ? 'AdGuard Home VPS / WireGuard setup saved' : 'AdGuard Home local setup saved');
          load();
        } catch (err) {
          busyOff(b);
          toast(`Failed: ${err.message}`);
        }
      });
      el.querySelector('[data-adg-apply]')?.addEventListener('click', (e) => {
        const cfg = adgRead();
        const target = cfg.mode === 'vps' ? cfg.host : 'AdGuard Home on this router';
        confirmModal('Use this AdGuard Home?', `The router DNS will switch to ${target}. Other DNS presets are stopped first.`, 'Use AdGuard', false, async () => {
          const b = e.currentTarget;
          busyOn(b);
          try {
            await adgSave();
            const r = await ubusCall('jiohome', 'dns_apply', { preset: 'adguard-home' });
            if (!r?.ok) throw new Error(r?.error || 'Apply failed');
            toast(r.mode === 'vps' ? 'Router DNS now uses AdGuard Home on the VPS' : 'Router DNS now uses local AdGuard Home');
            load();
          } catch (err) {
            busyOff(b);
            toast(`Failed: ${err.message}`);
            throw err;
          }
        });
      });
      el.querySelectorAll('[data-dns]').forEach((b) => {
        b.onclick = () => {
          if (busy) return;
          const preset = PRESETS.find((p) => p.id === b.dataset.dns);
          if (!preset) return;
          if (preset.id === 'adguard-home') {
            const a = st.adguard && typeof st.adguard === 'object' ? st.adguard : {};
            const usable = a.mode === 'vps' ? Boolean(a.vps_host || a.host) : Boolean(a.local_installed);
            if (!usable) {
              const segBtn = el.querySelector('[data-adg-mode][aria-pressed="true"]');
              segBtn?.closest('.panel')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
              segBtn?.focus({ preventScroll: true });
              toast('Choose Local on router or VPS / WireGuard below, fill it in, then choose Use this AdGuard');
              return;
            }
          }
          confirmModal(`Switch DNS to ${preset.name}? The current DNS provider will be stopped first, so only one DNS provider runs at a time.`, 'The router will use this preset for DNS. Devices on your AdGuard list are not touched.', 'Apply preset', false, async () => {
            busy = true;
            try {
              const r = await ubusCall('jiohome', 'dns_apply', { preset: preset.id });
              if (!r?.ok) throw new Error(r?.error || 'Apply failed');
              toast(`DNS preset set to ${preset.name}`);
              busy = false;
              load();
            } catch (err) {
              busy = false;
              toast(`Failed: ${err.message}`);
              throw err;
            }
          });
        };
      });
      el.querySelectorAll('[data-disable]').forEach((b) => {
        b.onclick = () => {
          if (busy) return;
          const preset = PRESETS.find((p) => p.id === active);
          if (!preset || preset.id === 'isp') return;
          confirmModal(`Disable ${preset.name}?`, 'The router will stop the active provider and revert to ISP Default.', 'Disable', false, async () => {
            busy = true;
            try {
              const r = await ubusCall('jiohome', 'dns_disable', {});
              if (!r?.ok) throw new Error(r?.error || 'Disable failed');
              toast('DNS disabled; ISP Default is active');
              busy = false;
              load();
            } catch (err) {
              busy = false;
              toast(`Failed: ${err.message}`);
              throw err;
            }
          });
        };
      });
    };
    await load();
  });
}
