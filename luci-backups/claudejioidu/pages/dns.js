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

const BRAND = {
  isp: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.7 3.8 5.7 3.8 9s-1.3 6.3-3.8 9c-2.5-2.7-3.8-5.7-3.8-9S9.5 5.7 12 3Z"/></svg>',
  nextdns: '<svg viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="5" fill="#007aff"/><path fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" d="M8.5 15.5v-7l7 7v-7"/></svg>',
  'adguard-home': '<svg viewBox="0 0 24 24"><path fill="#68bc71" d="M12 2.5 4.5 5.8v5.5c0 4.8 3.2 9.1 7.5 10.2 4.3-1.1 7.5-5.4 7.5-10.2V5.8L12 2.5Z"/><path fill="#fff" d="m10.7 15.8-3.2-3.2 1.2-1.2 2 2 4.6-4.6 1.2 1.2-5.8 5.8Z"/></svg>',
  cloudflare: '<svg viewBox="0 0 24 24" fill="#f38020"><path d="M16.6 18H7.2a4.2 4.2 0 0 1-.8-8.3A5.5 5.5 0 0 1 17 10.6a3.7 3.7 0 0 1-.4 7.4Z"/></svg>',
  quad9: '<svg viewBox="0 0 24 24"><path fill="#1e88e5" d="M12 2.5 4.5 5.8v5.7c0 4.6 3.2 8.9 7.5 10 4.3-1.1 7.5-5.4 7.5-10V5.8L12 2.5Z"/><text x="12" y="15.8" text-anchor="middle" font-size="9.5" font-weight="800" fill="#fff">9</text></svg>',
  adguard: '<svg viewBox="0 0 24 24"><path fill="#16a34a" fill-opacity=".18" stroke="#22c55e" stroke-width="1.8" d="M12 2.5 4.5 5.8v5.5c0 4.8 3.2 9.1 7.5 10.2 4.3-1.1 7.5-5.4 7.5-10.2V5.8L12 2.5Z"/><path fill="none" stroke="#22c55e" stroke-width="2" stroke-linecap="round" d="M9 12h6M12 9v6"/></svg>',
};
const isLanIp = (ip) => /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(String(ip || '').trim());

const PRESETS = [
  { id: 'isp', name: 'ISP Default', desc: 'Your provider’s standard DNS. No filtering.' },
  { id: 'nextdns', name: 'NextDNS', desc: 'Cloud ad & tracker blocking. No extra hardware needed.' },
  { id: 'adguard-home', name: 'AdGuard Home', desc: 'Local router, LAN device, or VPN-hosted AdGuard.' },
  { id: 'cloudflare', name: 'Cloudflare Fast', desc: 'Encrypted 1.1.1.1 DNS. Fast and private.' },
  { id: 'quad9', name: 'Quad9 Security', desc: 'Blocks known malware and phishing domains.' },
  { id: 'adguard', name: 'AdGuard Lists', desc: 'Network-wide ad blocking using local lists.' },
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
      const rawSt = await safeCall('openhome', 'dns_status');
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
            <div class="dx-ico oh-dx-brand">${BRAND[p.id] || ic('globe')}</div>
            <div class="dx-meta"><div class="dx-title"><b>${on ? '<i class="oh-led up" aria-hidden="true"></i>' : ''}${esc(p.name)}</b>${on ? bd('In use', 'good') : ''}</div><div class="hint">${esc(p.desc)}</div></div>
            <div class="dx-act">${action}</div>
          </div>`;
      }).join('');

      // ---- NextDNS slots (all 5 preserved; saved accounts start compact, unsaved draft auto-dismisses on outside click) ----
      const configuredSlots = nd.slots.filter((s) => s.configured);
      const emptySlots = nd.slots.filter((s) => !s.configured);
      const renderSlot = (s, hiddenExtra = false) => {
        const isActive = s.slot === nd.active_slot && s.configured;
        return `<details class="dx-slot${s.configured ? ' has-acct' : ' is-draft'}${isActive ? ' is-active' : ''}${hiddenExtra ? ' oh-nd-extra' : ''}" data-slot="${s.slot}"${hiddenExtra ? ' hidden' : ''}>
            <summary class="dx-sum">
              <span class="dx-pick"><input type="radio" name="nd-active" value="${s.slot}" aria-label="Make account ${s.slot} the active slot"${isActive ? ' checked' : ''}${s.configured ? '' : ' disabled'}></span>
              <span class="dx-sum-main">
                <span class="dx-sum-name"><b>${esc(s.label || `Account ${s.slot}`)}</b>${isActive ? bd('Active', 'good') : ''}${s.configured && s.profile ? ` <code class="oh-nd-pid">${esc(s.profile)}</code>` : ''}</span>
                <span class="hint dx-sub">${s.configured
                  ? (s.has_key ? `API key saved (${esc(s.key_hint)}) · click to edit` : 'Analytics key not set · click to edit')
                  : 'New backup account · fill Profile ID & Save, or click outside to cancel'}</span>
              </span>
              <span class="dx-chev" aria-hidden="true">${I.chev}</span>
            </summary>
            <div class="dx-form">
              <label class="dx-field"><span>Label</span><input class="ctl" data-f="label" type="text" maxlength="40" value="${esc(s.label || '')}" placeholder="e.g. Home / Family" autocomplete="off" spellcheck="false"></label>
              <label class="dx-field"><span>Profile ID</span><input class="ctl mono" data-f="profile" type="text" maxlength="20" value="${esc(s.profile || '')}" placeholder="6-char ID" autocomplete="off" spellcheck="false"></label>
              <label class="dx-field wide"><span>API key <span class="hint">(optional, for stats)</span></span><input class="ctl mono" data-f="api_key" type="password" value="" placeholder="${s.has_key ? `Saved ${esc(s.key_hint)} — type to replace` : 'From my.nextdns.io/account'}" autocomplete="off" spellcheck="false"></label>
              <div class="dx-form-act">
                ${tbtn(I.check, 'Save', { cls: 'dx-primary', attrs: 'data-act="save" aria-label="Save account"' })}
                ${s.configured
                  ? ibtn(I.trash, 'Delete account', { cls: 'dx-danger', attrs: 'data-act="clear"' })
                  : tbtn('', 'Cancel', { cls: 'oh-nd-cancel', attrs: 'data-act="cancel" aria-label="Discard unsaved slot"' })}
              </div>
            </div>
          </details>`;
      };
      const showFirstEmpty = !configuredSlots.length;
      const slotHtml = [
        ...configuredSlots.map((s) => renderSlot(s, false)),
        ...emptySlots.map((s, i) => renderSlot(s, !(showFirstEmpty && i === 0))),
      ].join('');
      const freeStart = emptySlots.length - (showFirstEmpty ? 1 : 0);
      const addBackupBtn = emptySlots.length
        ? `<button type="button" class="btn sm oh-nd-add" id="nd-add-slot"${freeStart <= 0 ? ' hidden' : ''}>${ic('plus')} Add backup account (${freeStart} slot${freeStart === 1 ? '' : 's'} free)</button>`
        : '';

      const activeLine = nd.configured
        ? `<span>Active: <b>${esc(nd.active_label)}</b></span><code class="dx-chip">https://dns.nextdns.io/${esc(nd.active_profile)}</code>`
        : '<span>Not configured yet. Add a Profile ID, then click Apply NextDNS.</span>';

      const ndBody = `
          <p class="dx-lead">Cloud ad &amp; tracker blocking with no extra hardware. Save up to 5 free-tier accounts and choose which one is active.</p>
          <div class="dx-slots">${slotHtml}${addBackupBtn}</div>
          <div class="dx-foot">
            <div class="dx-foot-act">
              ${tbtn(I.shieldCheck, 'Apply NextDNS', { cls: 'dx-primary', attrs: 'id="nd-apply"', disabled: guard || !nd.configured })}
              ${active !== 'isp' ? ibtn(I.stop, 'Disable / Stop', { cls: 'dx-danger', attrs: 'id="nd-disable"', disabled: guard, tip: guard ? lockTip : 'Disable / Stop' }) : ''}
            </div>
            <div class="dx-active">${activeLine}</div>
            <p class="dx-foot-hint">${st.doh_installed ? 'Local DNS caching turns on automatically with NextDNS to save your monthly quota.' : 'Encrypted DNS helper will be installed when you apply NextDNS.'}</p>
          </div>`;

      const advBody = `<div class="dx-kvs">
          ${kv('Active preset', `<b>${esc(presetName)}</b>`)}
          ${kv('Router upstream', `<code class="dx-code">${esc(st.upstream || 'Automatic from ISP')}</code>`)}
          ${kv('Encrypted DNS (DoH)', st.doh_url ? `${bd('Encrypted', 'good')} <code class="dx-chip">${esc(st.doh_url)}</code>` : bd('Plain DNS'))}
          ${kv('Encrypted DNS proxy', st.doh_installed ? bd('Installed', 'good') : bd('Not installed'))}
          ${kv('Local block lists', st.adblock_installed ? bd('Installed', 'good') : bd('Not installed'))}
          ${kv('dnsmasq noresolv', `<code class="dx-code">${esc(st.noresolv ?? '0')}</code>`)}
          ${kv('Servers file', `<code class="dx-code">${esc(st.serversfile || 'not set')}</code>`)}
          ${kv('AdGuard DNS watchdog', `${st.wg_watchdog ? bd('Running', 'good') : bd('Stopped')}<span class="dx-grow"></span>${ibtn(I.reset, 'Restart AdGuard DNS watchdog', { cls: 'dx-quiet', attrs: 'id="dns-resume"' })}`)}
        </div>`;

      // ---- AdGuard Home: honest auto-detected label (This Router / LAN Node / VPS over VPN) ----
      const adgRaw = st.adguard && typeof st.adguard === 'object' ? st.adguard : {};
      const adgMode = adgRaw.mode === 'vps' ? 'vps' : 'local';
      const adgLocalHost = adgRaw.local_host || (adgMode === 'local' ? adgRaw.host : '') || '127.0.0.1';
      const adgHost = adgRaw.vps_host || (adgMode === 'vps' ? adgRaw.host : '') || '';
      const adgPort = Number(adgRaw.port) || ((adgMode === 'vps' || (adgLocalHost && adgLocalHost !== '127.0.0.1')) ? 53 : 5335);
      const adgAdmin = adgRaw.admin_url || '';
      const adgActive = Boolean(adgRaw.active || st.adguard_active);
      const activeAdgHost = (adgMode === 'vps' ? adgHost : adgLocalHost) || '127.0.0.1';
      const hostKindLabel = activeAdgHost === '127.0.0.1' ? 'This Router' : (isLanIp(activeAdgHost) ? 'LAN Node' : 'VPS / WireGuard');
      const adgLocalIsLan = Boolean(adgRaw.local_lan || (adgLocalHost && adgLocalHost !== '127.0.0.1'));
      const adgLocalBadge = adgLocalIsLan
        ? (adgRaw.reachable ? bd('Reachable', 'good') : bd('Unreachable', 'warn'))
        : (adgRaw.local_running ? bd('Running', 'good')
          : adgRaw.local_installed ? bd('Installed, stopped', 'warn')
            : adgMode === 'vps' ? bd('Optional') : bd('Not installed', 'warn'));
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
          <p class="dx-lead">Run AdGuard Home on this router, another home device, or a remote VPS over WireGuard.</p>
          ${seg('data-adg-mode', [['local', 'Local / LAN node'], ['vps', 'Remote / VPN']], adgMode)}
          <div data-adg-pane="local"${adgMode === 'local' ? '' : ' hidden'}>
            <div class="oh-adg-inline-stat">${adgLocalBadge}<span class="hint">127.0.0.1 for this router, or a LAN IP (port 53). Manage devices in <a href="#adguard-lan">Device DNS Filter</a>.</span></div>
            <div class="oh-adg-row2">
              <label class="dx-field"><span>AdGuard IP</span><input class="ctl mono" data-adg="local_host" type="text" value="${esc(adgLocalHost)}" placeholder="127.0.0.1" autocomplete="off" spellcheck="false"></label>
              <label class="dx-field oh-port-f"><span>Port</span><input class="ctl mono" data-adg="port" type="number" min="1" max="65535" value="${esc(String(adgPort))}"></label>
            </div>
          </div>
          <div data-adg-pane="vps"${adgMode === 'vps' ? '' : ' hidden'}>
            <div class="oh-adg-inline-stat">${adgVpsBadge}<span class="hint">${isLanIp(adgHost) ? 'LAN node detected' : `Via ${esc(adgRaw.wg_iface || 'wg_vps')} (${`<a href="#vpn">VPN</a>`})`} · auto-failover enabled.</span></div>
            <div class="oh-adg-row2">
              <label class="dx-field"><span>AdGuard IP or hostname</span><input class="ctl mono" data-adg="host" type="text" value="${esc(adgHost)}" placeholder="10.x.x.x or LAN IP" autocomplete="off" spellcheck="false"></label>
              <label class="dx-field oh-port-f"><span>Port</span><input class="ctl mono" data-adg="port" type="number" min="1" max="65535" value="${esc(String(adgPort))}"></label>
            </div>
          </div>
          <label class="dx-field" style="margin-top:12px"><span>Admin dashboard URL <span class="hint">(optional)</span></span>
            <div class="oh-adg-admin-row">
              <input class="ctl" data-adg="admin" type="url" value="${esc(adgAdmin)}" placeholder="http://router-ip:3000" autocomplete="off" spellcheck="false">
              ${/^https?:\/\//i.test(adgAdmin) ? adgAdminLink : ''}
            </div>
          </label>
          <div class="dx-foot">
            <div class="dx-foot-act is-stack">
              ${tbtn(I.check, 'Save settings', { attrs: 'data-adg-save' })}
              ${tbtn(I.shieldCheck, adgActive ? 'Re-apply AdGuard' : 'Save & Apply', { cls: 'dx-primary', attrs: 'data-adg-apply' })}
            </div>
          </div>`;

      // ---- Single crisp top live status card (merges active AdGuard banner + Current DNS) ----
      const statusSummary = `<div class="oh-dns-hero">
          <div class="oh-dns-hero-l">
            <div class="dx-ico oh-dx-brand">${BRAND[active] || ic('globe')}</div>
            <div>
              <div class="oh-dns-hero-t"><b>${esc(presetName)}</b>${active === 'adguard-home' ? ` ${bd(hostKindLabel, 'acc')}` : ''} ${bd(st.doh_url ? 'Encrypted (DoH)' : (active === 'isp' ? 'Unfiltered' : 'Active'), active === 'isp' ? '' : 'good')}</div>
              <div class="hint" style="margin:2px 0 0">${adgActiveNow ? `Server <span class="mono">${esc(activeAdgHost)}:${esc(String(adgPort))}</span> · ` : ''}Failover: <b>AdGuard → NextDNS → ISP</b></div>
            </div>
          </div>
          <div class="oh-dns-hero-r">
            ${adgActiveNow ? `<a class="btn sm" href="#adguard-lan">${ic('users')} Device DNS Filter</a><button type="button" class="btn sm" id="dns-pause" title="Pause AdGuard DNS watchdog">${I.pause} Pause</button>` : `<a class="btn sm" href="#adguard-lan">${ic('users')} Device DNS Filter</a>`}
          </div>
        </div>`;

      el.innerHTML = `<div class="secwrap wf2 dnsx">${head('DNS & Ad Blocking', 'One-click ad blocking and private DNS. Switch providers anytime — works on any OpenWrt router.', 'Security')}
        ${!hasHelper ? panel('DNS status fallback', '<p class="hint sx-inline">Live openhome.dns_status helper was unavailable; showing current configuration state and controls.</p>') : ''}
        ${panel('Active DNS', statusSummary)}
        ${panel('Choose a DNS preset', `<div class="dx-list oh-dx-grid3">${presetRows}</div>`, bd('One-click switch', 'good'))}
        ${panel('AdGuard Home', adgBody, adgActive ? bd(`Active · ${hostKindLabel}`, 'good') : bd('Setup'), 'dx-half dx-adg')}
        ${panel('NextDNS', ndBody, nd.configured ? bd(`${configuredSlots.length} / 5 saved`, 'good') : bd('Optional'), 'dx-half dx-nd')}
        ${adv('Advanced details (upstream, DoH, dnsmasq, watchdog)', advBody)}</div>`;

      const syncAddBtn = () => {
        const addBtn = el.querySelector('#nd-add-slot');
        if (!addBtn) return;
        const left = el.querySelectorAll('.oh-nd-extra[hidden]').length;
        addBtn.hidden = left <= 0;
        if (left > 0) addBtn.innerHTML = `${ic('plus')} Add backup account (${left} slot${left === 1 ? '' : 's'} free)`;
      };
      const discardDraft = (slotEl) => {
        if (!slotEl || !slotEl.classList.contains('is-draft') || !slotEl.classList.contains('oh-nd-extra')) return;
        slotEl.querySelectorAll('input[data-f]').forEach((inp) => { inp.value = ''; });
        slotEl.open = false;
        slotEl.hidden = true;
        syncAddBtn();
      };
      el.querySelector('#nd-add-slot')?.addEventListener('click', (e) => {
        e.stopPropagation();
        const next = el.querySelector('.oh-nd-extra[hidden]');
        if (next) {
          next.hidden = false;
          next.open = true;
          next.querySelector('[data-f="profile"]')?.focus();
        }
        syncAddBtn();
      });
      // Auto-remove empty unsaved draft slot when user clicks outside it
      const onDocClick = (ev) => {
        if (!ctx.alive()) { document.removeEventListener('click', onDocClick); return; }
        if (ev.target.closest?.('#nd-add-slot')) return;
        el.querySelectorAll('.oh-nd-extra.is-draft:not([hidden])').forEach((slotEl) => {
          if (slotEl.contains(ev.target)) return;
          const hasAny = [...slotEl.querySelectorAll('input[data-f]')].some((inp) => inp.value.trim() !== '');
          if (!hasAny) discardDraft(slotEl);
        });
      };
      document.addEventListener('click', onDocClick);
      ctx.onCleanup(() => document.removeEventListener('click', onDocClick));

      el.querySelector('#dns-pause')?.addEventListener('click', async (e) => {
        const b = e.currentTarget;
        busyOn(b);
        try {
          await ubusCall('openhome', 'dns_pause_adguard', {});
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
          await ubusCall('openhome', 'dns_resume_adguard', {});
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
          const r = await ubusCall('openhome', 'dns_apply', { preset: 'nextdns' });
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
          const r = await ubusCall('openhome', 'dns_disable', {});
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
            const res = await ubusCall('openhome', 'nextdns_set_active', { slot });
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
            const res = await ubusCall('openhome', 'nextdns_save_account', {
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
        box.querySelector('[data-act="cancel"]')?.addEventListener('click', () => {
          if (box.classList.contains('oh-nd-extra')) discardDraft(box);
          else { box.querySelectorAll('input[data-f]').forEach((inp) => { inp.value = ''; }); box.open = false; }
        });
        box.querySelector('[data-act="clear"]')?.addEventListener('click', () => {
          confirmModal(`Clear NextDNS account ${slot}?`, 'The saved Profile ID and API key for this slot are removed from the router. Other slots stay as they are.', 'Clear slot', true, async () => {
            try {
              const res = await ubusCall('openhome', 'nextdns_delete_account', { slot });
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
        const r = await ubusCall('openhome', 'adguard_home_save', adgRead());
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
            const r = await ubusCall('openhome', 'dns_apply', { preset: 'adguard-home' });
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
              const r = await ubusCall('openhome', 'dns_apply', { preset: preset.id });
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
              const r = await ubusCall('openhome', 'dns_disable', {});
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
