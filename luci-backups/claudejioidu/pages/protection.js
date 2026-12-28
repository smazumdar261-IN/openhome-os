// Network Protection (General > aiprotect): AdGuard Home on this router (On Local)
// or on a VPS over WireGuard (Via VPS), plus local DNS/IP filters.
// v3: dual-method left card + router/firewall Protection & Bypass Summary.
import { uciGet, uciSet, uciCommit, fileExec, fileRead } from '../ubus.js?v=11';
import { esc, ic, head, tg, adv, toast } from '../ui.js?v=9';
import { safeCall } from './shared.js?v=19';
import { ico, statusDot } from './icons.js?v=1';

const nw = (t) => `<span class="nw">${esc(String(t))}</span>`;
const num = (n) => Number(n || 0).toLocaleString();
const LOCAL_ICON = { adblock: 'block', banip: 'lock' };
const POLL_MS = 20000;

export function registerProtectionPage(register) {
  register('aiprotect', async (el, ctx) => {
    const LOCAL_DEFS = [
      { id: 'adblock', label: 'Ads & trackers (local)', desc: 'Blocks ad and tracker domains on the router itself using dnsmasq (adblock-fast or adblock package).',
        variants: [
          { pkg: 'adblock-fast', config: 'adblock-fast', type: 'adblock-fast', option: 'enabled', init: '/etc/init.d/adblock-fast', sec: 'config' },
          { pkg: 'adblock', config: 'adblock', type: 'adblock', option: 'adb_enabled', init: '/etc/init.d/adblock', sec: 'global' },
        ] },
      { id: 'banip', label: 'Dangerous sites (BanIP)', desc: 'Drops traffic to known malicious, phishing and abuse IP addresses in nftables (banip package).',
        variants: [
          { pkg: 'banip', config: 'banip', type: 'banip', option: 'ban_enabled', init: '/etc/init.d/banip', sec: 'global' },
        ] },
    ];
    let busy = new Set();
    let timer = null;

    // Package status comes from the apk/opkg check in the backend. Config and
    // init script are still read to pick the right section for toggles.
    const probeLocal = async (d, pkgMap) => {
      let pick = null;
      for (const v of d.variants) {
        let cfg = null;
        try {
          const r = await uciGet(v.config);
          const vals = r?.values ?? r ?? {};
          const entry = Object.entries(vals).find(([, x]) => x?.['.type'] === v.type);
          if (entry) cfg = { sec: entry[0] || v.sec, enabled: String(entry[1]?.[v.option] || '0') === '1' };
        } catch { cfg = null; }
        let hasInit = false;
        try { await fileRead(v.init); hasInit = true; } catch { hasInit = false; }
        const pkg = pkgMap[v.pkg];
        if (pkg?.installed || cfg || hasInit) {
          pick = { ...v, hasConfig: Boolean(cfg), hasInit, installed: true,
            sec: cfg?.sec || v.sec, enabled: cfg ? cfg.enabled : Boolean(pkg?.enabled) };
          break;
        }
      }
      if (!pick) {
        const v = d.variants[0];
        pick = { ...v, hasConfig: false, hasInit: false, installed: false, sec: v.sec, enabled: false };
      }
      return { ...d, ...pick };
    };

    const load = async () => {
      const [adgOv, adgLan, adgHome, extraRes, dnsSt, profRaw] = await Promise.all([
        safeCall('adguard-overview', 'get'),
        safeCall('luci.adguard_lan', 'getStatus'),
        safeCall('openhome', 'adguard_home_status'),
        safeCall('openhome', 'extra_pkgs_status'),
        safeCall('openhome', 'dns_status'),
        fileRead('/etc/openhome/profile').catch(() => ''),
      ]);
      const pkgMap = Object.fromEntries((extraRes?.packages || []).map((p) => [p.id, p]));
      const local = await Promise.all(LOCAL_DEFS.map((d) => probeLocal(d, pkgMap)));
      if (!ctx.alive()) return;

      const profile = String(profRaw || '').trim().toLowerCase();
      const isCoreNode = profile === 'core-node';
      const isMicroNode = profile === 'micro-node';
      const isLiteTier = isCoreNode || isMicroNode;
      const tierLabel = isCoreNode ? 'Core-Node' : isMicroNode ? 'Micro-Node' : '';

      const adgReach = Boolean(adgOv && !adgOv.error && adgOv.protection_enabled !== undefined);
      const adgOn = adgReach && Boolean(adgOv.protection_enabled);
      const lanKnown = Boolean(adgLan);
      const homeKnown = Boolean(adgHome);
      // adguard_home_status is the source of the configured method; if it is
      // unavailable, fall back to the VPS host flag from the LAN plugin.
      const mode = String(adgHome?.mode || adgLan?.adguard_mode || '').toLowerCase() === 'vps'
        || (!homeKnown && Boolean(adgLan?.adguard_configured)) ? 'vps' : 'local';
      const isLocalLan = mode === 'local' && Boolean(adgHome?.local_lan);
      const methodLabel = mode === 'vps' ? 'Via VPS' : isLocalLan ? 'On Local (LAN)' : 'On Local';
      const localInstalled = Boolean(adgHome?.local_installed);
      const localRunning = Boolean(adgHome?.local_running);
      const localHost = String(adgHome?.host || '127.0.0.1').trim() || '127.0.0.1';
      const localPort = Number(adgHome?.port || adgLan?.adguard_port || 53);
      const localLabel = `${localHost}:${localPort}`;
      const lanAdgRunning = Boolean(isLocalLan && ((adgReach && adgOv.running !== false) || adgHome?.reachable || localRunning));
      const vpsHost = String(adgHome?.vps_host || adgLan?.adguard_host || '').trim();
      const vpsPort = Number(adgHome?.port || adgLan?.adguard_port || 53);
      const vpsConfigured = vpsHost !== '' || Boolean(adgHome?.vps_configured) || Boolean(adgLan?.adguard_configured);
      const vpsLabel = vpsHost
        ? (vpsPort && vpsPort !== 53 ? `${vpsHost}#${vpsPort}` : vpsHost)
        : 'Address not set';
      const tunnelUp = Boolean(adgLan?.wg_up ?? adgHome?.wg_up);
      const nftActive = Boolean(adgLan?.nft_rules_active ?? adgHome?.nft_rules_active);
      const dnsOk = Boolean(adgLan?.adguard_dns_ok || (mode === 'vps' && adgHome?.reachable) || (isLocalLan && adgReach));
      const hs = adgLan?.handshake_age_sec;
      const devs = Array.isArray(adgLan?.devices) ? adgLan.devices : [];
      const filtered = devs.filter((d) => d.adguard_enabled).length;
      const bypassed = Math.max(0, devs.length - filtered);
      const queries = Number(adgOv?.num_dns_queries || 0);
      const blockedN = Number(adgOv?.num_blocked_filtering || 0);
      const rate = queries > 0 ? Math.round((blockedN / queries) * 1000) / 10 : 0;
      const vpsRunning = vpsConfigured && (lanKnown ? (tunnelUp && dnsOk) : Boolean(adgHome?.reachable));
      const running = mode === 'vps' ? vpsRunning : (isLocalLan ? lanAdgRunning : localRunning);
      const activeLabel = mode === 'vps' ? vpsLabel : localLabel;
      const deviceText = `${filtered} of ${devs.length} LAN device${devs.length === 1 ? '' : 's'}`;

      // Overall verdict, strongest failing link first. Local and VPS methods
      // have different failure chains, so never call a local install "VPS".
      let verdict;
      if (!lanKnown && !homeKnown && !adgReach) {
        verdict = { k: 'warn', t: 'Status unavailable', d: 'The router did not answer the protection status calls. Try refreshing.' };
      } else if (mode === 'local') {
        if (!homeKnown) verdict = { k: 'warn', t: 'Local AdGuard status unavailable', d: 'The router did not answer the AdGuard Home status call. Try refreshing.' };
        else if (isLocalLan && lanAdgRunning) {
          if (!adgReach) verdict = { k: 'warn', t: `AdGuard Home (LAN · ${localHost}) is reachable, statistics unavailable`, d: 'DNS filtering is active on LAN, but the AdGuard Home API did not respond.' };
          else if (!adgOn) verdict = { k: 'warn', t: `AdGuard protection is paused (${localHost})`, d: 'The LAN AdGuard Home service is running, but filtering is switched off inside AdGuard Home.' };
          else verdict = { k: 'ok', t: `Protected by AdGuard Home (LAN · ${localHost})`, d: `DNS is filtered via your LAN AdGuard Home server (${localHost}). ${deviceText} use the per-device filter.` };
        }
        else if (!localInstalled) verdict = { k: 'warn', t: 'AdGuard Home (local) is not installed', d: 'Install it from Software Packages, or switch to Via VPS in DNS & Ad Blocking.' };
        else if (!localRunning && !isLocalLan) verdict = { k: 'crit', t: 'AdGuard Home (local) is not running', d: 'The local service is stopped, so router DNS is not being filtered by AdGuard.' };
        else if (isLocalLan && !lanAdgRunning) verdict = { k: 'crit', t: `AdGuard Home (LAN · ${localHost}) is unreachable`, d: `Check that AdGuard Home is running on ${localHost} and allows API access from this router.` };
        else if (!adgReach) verdict = { k: 'warn', t: 'Local AdGuard is running, statistics unavailable', d: 'DNS filtering is active, but the AdGuard Home API did not respond.' };
        else if (!adgOn) verdict = { k: 'warn', t: 'AdGuard protection is paused', d: 'The local service is running, but filtering is switched off inside AdGuard Home.' };
        else verdict = { k: 'ok', t: 'Protected by AdGuard Home (local)', d: `DNS is filtered on this router. ${deviceText} use the per-device filter.` };
      } else {
        if (!vpsConfigured) verdict = { k: 'warn', t: 'AdGuard Home (VPS) is not configured', d: 'No VPS AdGuard DNS address is set. Enter it in DNS & Ad Blocking and configure the wg_vps tunnel in VPN & Tailscale.' };
        else if (!tunnelUp) verdict = { k: 'crit', t: 'VPS AdGuard is not protecting this network', d: 'The WireGuard tunnel (wg_vps) is down, so DNS cannot reach AdGuard Home and falls back to other resolvers.' };
        else if (!dnsOk) verdict = { k: 'warn', t: 'Tunnel is up, but AdGuard DNS is not answering', d: `WireGuard is connected, yet ${vpsLabel} did not answer a test lookup. Check the AdGuard Home service on the VPS.` };
        else if (!adgReach) verdict = { k: 'warn', t: 'DNS works, AdGuard statistics unavailable', d: 'Lookups succeed over the tunnel, but the AdGuard Home API did not respond, so counters may be missing.' };
        else if (!adgOn) verdict = { k: 'warn', t: 'AdGuard protection is paused', d: 'The tunnel and DNS are fine, but filtering is switched off inside AdGuard Home.' };
        else verdict = { k: 'ok', t: 'Protected by AdGuard Home (VPS)', d: `DNS is filtered through WireGuard. ${deviceText} use the per-device filter.` };
      }

      const step = (kind, icon, title, line) => `<li class="np-step ${kind}"><span class="np-step-ic">${ico(icon)}</span><div><b>${title}</b><small>${line}</small></div>${statusDot(kind === 'ok' ? 'on' : kind === 'crit' ? 'crit' : kind === 'warn' ? 'warn' : 'off', kind === 'ok' ? 'OK' : kind === 'crit' ? 'Down' : kind === 'warn' ? 'Check' : 'Unknown')}</li>`;

      const localState = !homeKnown ? 'No data'
        : mode === 'vps'
          ? (localInstalled ? (localRunning ? 'Running (standby)' : 'Installed (VPS active)') : 'Standby (using VPS)')
          : isLocalLan
            ? (lanAdgRunning ? `Running on LAN (${localHost})` : `Unreachable (${localHost})`)
            : (!localInstalled ? 'Not installed' : localRunning ? 'Running' : 'Not running');
      const localStepKind = !homeKnown ? 'na' : running ? 'ok' : (localInstalled || isLocalLan) ? 'crit' : 'na';
      const localFilterKind = !homeKnown || !running ? 'na' : !adgReach ? 'na' : adgOn ? 'ok' : 'warn';
      const chain = mode === 'vps'
        ? `<ol class="np-chain" aria-label="DNS path">
            ${step('ok', 'chip', 'Router', vpsConfigured ? `Forwards LAN DNS to ${esc(vpsLabel)}${nftActive ? ' · nftables active' : ''}` : 'Waiting for a VPS AdGuard address')}
            ${step(!lanKnown && !homeKnown ? 'na' : tunnelUp ? 'ok' : 'crit', 'tunnel', 'WireGuard · wg_vps', !lanKnown && !homeKnown ? 'No data' : tunnelUp ? `Handshake ${hs != null ? `${esc(hs)} s ago` : 'active'}` : 'Tunnel disconnected')}
            ${step(!lanKnown && !homeKnown ? 'na' : !vpsConfigured ? 'warn' : dnsOk ? 'ok' : 'warn', 'dns', `AdGuard DNS · ${esc(vpsLabel)}`, !lanKnown && !homeKnown ? 'No data' : !vpsConfigured ? 'VPS DNS address not set' : dnsOk ? 'Answering lookups' : 'Configured, not answering')}
            ${step(!adgReach ? 'na' : adgOn ? 'ok' : 'warn', 'shield', 'Filtering', !adgReach ? 'API unreachable' : adgOn ? `Protection on${adgOv.version ? ` · ${esc(adgOv.version)}` : ''}` : 'Paused')}
          </ol>`
        : `<ol class="np-chain" aria-label="DNS path">
            ${step('ok', 'chip', 'Router', isLocalLan ? `Uses LAN AdGuard Home (${esc(localHost)}) for DNS filtering` : 'LAN DNS is handled by dnsmasq on this router')}
            ${step(localStepKind, 'shield', `AdGuard Home · ${esc(localLabel)}`, localState)}
            ${step(localFilterKind, 'block', 'Filtering', !homeKnown ? 'No data' : !running ? 'Unavailable while stopped' : !adgReach ? 'API unreachable' : adgOn ? 'Protection on' : 'Paused')}
          </ol>`;

      const showStats = running && adgReach;
      const stats = showStats ? `<div class="np-stats">
          <div><small>Queries (24h)</small><b>${num(queries)}</b></div>
          <div><small>Blocked (24h)</small><b>${num(blockedN)}</b></div>
          <div><small>Block rate</small><b>${rate}%</b></div>
          <div><small>Devices filtered</small><b>${filtered}<i> / ${devs.length}</i></b></div>
        </div>
        ${devs.length ? `<div class="ov-track np-cover" role="img" aria-label="${filtered} of ${devs.length} devices filtered"><div class="ov-fill" style="width:${Math.round((filtered / devs.length) * 100)}%"></div></div>` : ''}` : '';

      const nextStep = !lanKnown && !homeKnown ? 'Refresh to read the protection status again.'
        : mode === 'local'
          ? !homeKnown ? 'Refresh to read the local AdGuard status again.'
            : isLocalLan && !lanAdgRunning ? `Check that AdGuard Home is running on ${localHost} and allows API access from this router.`
              : !isLocalLan && !localInstalled ? 'Install AdGuard Home from Software Packages, or choose Via VPS in DNS & Ad Blocking.'
                : !isLocalLan && !localRunning ? 'Start AdGuard Home on this router, then refresh.'
                  : !adgReach ? 'Check the AdGuard Home API address and login.'
                    : !adgOn ? 'Turn protection back on in AdGuard Home.'
                      : 'No action needed.'
          : !vpsConfigured ? 'Set the VPS AdGuard DNS IP or hostname in DNS & Ad Blocking, and configure wg_vps in VPN & Tailscale.'
            : !tunnelUp ? 'Check the wg_vps tunnel and the VPS, or pick another DNS preset for now.'
              : !dnsOk ? 'Restart AdGuard Home on the VPS, then refresh.'
                : !adgReach ? 'Check the AdGuard Home API address and login.'
                  : !adgOn ? 'Turn protection back on in AdGuard Home.'
                    : 'No action needed.';

      const adgCard = `<section class="panel gcard np-main">
        <div class="gc-top"><div class="devicon">${ic('shield')}</div><b>AdGuard Home on VPS / On Local</b></div>
        <div class="np-method"><span class="np-method-k">Configured method</span><span class="badge ${mode === 'vps' ? 'acc' : ''}">${methodLabel}</span><span class="statechip np-st ${running ? 'on' : 'off'}">${ic(running ? 'check' : 'x')}${running ? 'Running' : 'Not running'}</span></div>
        <p class="gc-desc">${mode === 'vps' ? 'AdGuard Home runs on your VPS and is reached privately through <code>wg_vps</code>.' : isLocalLan ? `AdGuard Home runs on your LAN host (<code>${esc(localHost)}</code>); DNS stays on your local network.` : 'AdGuard Home runs on this router; LAN DNS stays local and does not depend on the VPS tunnel.'}</p>
        ${chain}
        ${stats}
        ${verdict.k === 'ok' ? '' : `<p class="np-note">${ico('alert')}${esc(nextStep)}</p>`}
        <div class="np-actions">
          <a class="btn sm primary" href="#device-dns">${ic('users')} Device DNS Filter</a>
          <a class="btn sm" href="#dns">${ic('globe')} DNS &amp; Ad Blocking</a>
          <button type="button" class="btn sm" id="np-sync">${ico('reset')} Sync rules</button>
          ${running && adgHome?.admin_url ? `<a class="btn sm" href="${esc(adgHome.admin_url)}" target="_blank" rel="noopener">${ico('ext')} Open AdGuard</a>` : ''}
        </div>
      </section>`;

      const presetNames = { isp: 'ISP Default', nextdns: 'NextDNS', 'adguard-home': 'AdGuard Home', cloudflare: 'Cloudflare Fast', quad9: 'Quad9 Security', adguard: 'AdGuard Ad-Blocking' };
      const presetLabel = presetNames[dnsSt?.preset] || dnsSt?.preset || 'Unknown';
      const upstreamValue = dnsSt?.adguard_active ? 'AdGuard Home' : dnsSt?.nextdns_active ? 'NextDNS' : dnsSt?.doh_url ? 'Encrypted DNS' : presetLabel;
      const upstreamSub = dnsSt?.adguard_active ? ` · ${activeLabel}` : dnsSt?.nextdns_active ? ' · Encrypted DoH' : dnsSt?.doh_url ? ' · Encrypted DoH' : ' · Plain DNS';
      const fallbackValue = dnsSt?.upstream
        ? dnsSt.upstream.replace(/nameserver\s+/gi, '').replace(/\s+/g, ' ').trim()
        : 'System resolver';
      const layerState = (id) => {
        const s = local.find((x) => x.id === id);
        if (!s) return { label: 'Unknown', cls: '' };
        if (!s.installed) return { label: isLiteTier ? `Not installed (${tierLabel})` : 'Not installed', cls: '' };
        return s.enabled ? { label: 'Active', cls: 'good' } : { label: 'Off', cls: '' };
      };
      const adblockState = layerState('adblock');
      const banipState = layerState('banip');
      const activeLocalLayers = [adblockState, banipState].filter((s) => s.label === 'Active').length;
      const sumRow = (label, value, sub = '') => `<div class="np-sum-row"><span class="k">${esc(label)}</span><span class="v">${value}${sub ? `<small>${esc(sub)}</small>` : ''}</span></div>`;
      const wgText = !lanKnown && !homeKnown ? 'No data' : tunnelUp ? 'Connected' : mode === 'vps' ? 'Down' : 'Not in use';
      const localText = !homeKnown ? 'No data'
        : mode === 'vps'
          ? (localInstalled ? (localRunning ? 'Running' : 'Standby') : 'VPS active')
          : isLocalLan
            ? (lanAdgRunning ? 'Running (LAN)' : 'Unreachable')
            : (!localInstalled ? 'Not installed' : localRunning ? 'Running' : 'Not running');
      const localSub = mode === 'vps' && !localInstalled ? ' · local binary not needed' : isLocalLan ? ` · ${localHost}:${localPort}` : ` · port ${localPort}`;
      const localChipClass = running && mode === 'local' ? 'on' : localRunning ? 'on' : (mode === 'vps' && !localInstalled ? 'na' : 'off');
      const summaryCard = `<section class="panel gcard np-summary">
        <div class="gc-top"><div class="devicon">${ic('block')}</div><b>Protection &amp; Bypass Summary</b></div>
        <p class="gc-desc">Router, firewall and device-filter state — readable even when AdGuard or NextDNS analytics are unavailable.</p>
        <div class="np-sum-rows">
          ${sumRow('Method / state', `<span class="badge ${mode === 'vps' ? 'acc' : ''}">${methodLabel}</span> <span class="statechip np-st ${running ? 'on' : 'off'}">${ic(running ? 'check' : 'x')}${running ? 'Running' : 'Not running'}</span>`)}
          ${sumRow('WireGuard · wg_vps', `<span class="statechip np-st ${tunnelUp ? 'on' : 'off'}">${ic(tunnelUp ? 'check' : 'x')}${wgText}</span>`, mode === 'vps' && hs != null ? ` · Handshake ${hs}s ago` : '')}
          ${sumRow('Local AdGuard', `<span class="statechip np-st ${localChipClass}">${ic((running && mode === 'local') || localRunning ? 'check' : mode === 'vps' && !localInstalled ? 'shield' : 'x')}${localText}</span>`, localSub)}
          ${sumRow('Devices filtered', `<b>${filtered}</b> of ${devs.length}`, ` · ${bypassed} bypassed${nftActive ? ' · nftables active' : ''}`)}
          ${sumRow('Local layers', `<span class="np-badge-row"><span class="badge ${adblockState.cls}">Adblock ${adblockState.label}</span><span class="np-sep">·</span><span class="badge ${banipState.cls}">BanIP ${banipState.label}</span></span>`, ` · ${activeLocalLayers} of 2 active`)}
          ${sumRow('Upstream', esc(upstreamValue), upstreamSub)}
          ${sumRow('Fallback', esc(fallbackValue))}
        </div>
        <div class="np-actions">
          <a class="btn sm primary" href="#device-dns">${ic('users')} Device DNS Filter</a>
          <a class="btn sm" href="#vpn">${ic('lock')} VPN &amp; Tailscale</a>
        </div>
      </section>`;

      const localCard = (s) => {
        const st = !s.installed ? (s.hasConfig || s.hasInit ? 'partial' : 'na') : s.enabled ? 'on' : 'off';
        const label = { na: isLiteTier ? `Not installed (${tierLabel} edition)` : 'Not installed', partial: 'Incomplete install', on: 'Active', off: 'Off' }[st];
        const liteNote = st === 'na' && isLiteTier ? `<p class="np-note info">Package not installed due to ${esc(tierLabel)} edition (kept out to protect RAM and flash).</p>` : '';
        const note = st === 'partial' ? `<p class="np-note">${ico('alert')}${s.hasConfig ? 'Settings exist but the service script is missing.' : 'The service script exists but there are no settings.'} Reinstall the package.</p>` : '';
        const overlap = s.id === 'adblock' && s.enabled && verdict.k === 'ok' ? '<p class="np-note info">AdGuard Home already filters DNS. Running both is allowed but usually unnecessary.</p>' : '';
        return `<section class="panel gcard">
          <div class="gc-top"><div class="devicon">${ic(LOCAL_ICON[s.id] || 'shield')}</div><b>${esc(s.label)}</b>${s.installed ? tg(s.enabled, '', s.label, `data-aid="${esc(s.id)}" ${busy.has(s.id) ? 'disabled' : ''}`) : ''}</div>
          <p class="gc-desc">${esc(s.desc)}</p>${liteNote}${note}${overlap}
          <div class="gc-meta"><span class="statechip np-st ${st === 'on' ? 'on' : st === 'off' ? 'off' : 'na'}">${ic(st === 'on' ? 'check' : st === 'off' ? 'x' : 'down')}${label}</span>
            ${(st === 'na' && !isLiteTier) || st === 'partial' ? `<a class="btn sm" href="#software">${ic('plus')} ${st === 'na' ? 'Install package' : 'Manage package'}</a>` : ''}</div>
        </section>`;
      };

      const localOn = local.filter((s) => s.installed && s.enabled).length;
      const activeCount = (verdict.k === 'ok' ? 1 : 0) + localOn;
      el.innerHTML = `<div class="np">${head('Network Protection', 'AdGuard Home on this router or a VPS, plus local DNS and IP threat filtering.', 'General', `<button type="button" class="btn sm" id="np-ref">${ic('refresh')} Refresh</button>`)}
        <section class="np-banner ${verdict.k}" role="status">
          <span class="np-banner-ic">${ic(verdict.k === 'ok' ? 'shield' : 'lock')}</span>
          <div class="np-banner-t"><b>${esc(verdict.t)}</b><span>${esc(verdict.d)}</span></div>
          <div class="np-banner-n"><b>${activeCount}</b><small>active layer${activeCount === 1 ? '' : 's'}</small></div>
        </section>
        <div class="np-layout">
          ${adgCard}
          ${summaryCard}
        </div>
        <section class="np-locals">
          <h2 class="sec-h np-sec">${ic('block')}Local filters</h2>
          <div class="np-local-grid">${local.map(localCard).join('')}</div>
        </section>
        ${adv('How the layers fit together', `<b>AdGuard Home</b> filters DNS either on this router (<b>On Local</b>) or on your VPS over <code>wg_vps</code> (<b>Via VPS</b>). Toggle devices in <a href="#device-dns">Device DNS Filter</a> and configure the tunnel in <a href="#vpn">VPN &amp; Tailscale</a>. <b>Adblock</b> and <b>BanIP</b> are optional local layers: adblock works on DNS names, BanIP blocks IP addresses.`, 'narrow np-adv')}
      </div>`;

      el.querySelector('#np-ref')?.addEventListener('click', () => { toast('Refreshing…'); load(); });
      el.querySelector('#np-sync')?.addEventListener('click', async (e) => {
        const b = e.currentTarget;
        b.disabled = true;
        const r = await safeCall('luci.adguard_lan', 'sync');
        toast(r ? 'AdGuard LAN rules synced' : 'Sync failed: no response from the router');
        b.disabled = false;
        load();
      });
      el.querySelectorAll('[data-aid]').forEach((inpEl) => {
        inpEl.onchange = async () => {
          const item = local.find((x) => x.id === inpEl.dataset.aid);
          if (!item) return;
          const next = inpEl.checked;
          busy.add(item.id);
          inpEl.disabled = true;
          try {
            await uciSet(item.config, item.sec, { [item.option]: next ? '1' : '0' });
            await uciCommit(item.config);
            const r = await fileExec(item.init, [next ? 'restart' : 'stop']);
            if (r && r.code !== undefined && r.code !== 0) throw new Error(`service ${next ? 'restart' : 'stop'} failed (exit ${r.code})`);
            toast(`${item.label} ${next ? 'enabled' : 'disabled'}`);
          } catch (err) {
            // roll the saved option back so the UI never claims a state the service does not have
            try { await uciSet(item.config, item.sec, { [item.option]: next ? '0' : '1' }); await uciCommit(item.config); } catch { /* ignore */ }
            toast(`Could not ${next ? 'enable' : 'disable'} ${item.label}: ${err.message}`);
          }
          busy.delete(item.id);
          load();
        };
      });
    };

    await load();
    const poll = () => {
      if (!ctx.alive()) return;
      timer = setTimeout(async () => { try { if (!document.hidden && busy.size === 0) await load(); } finally { poll(); } }, POLL_MS);
    };
    poll();
    ctx.onCleanup(() => clearTimeout(timer));
  });
}
