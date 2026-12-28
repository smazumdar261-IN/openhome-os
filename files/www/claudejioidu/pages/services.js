// Services pages (v2): usb, wol, cron, startup, watchcat.
// Same visual language as the redesigned Client Monitor: dot + lowercase status, icon-only row
// actions with tooltips, .cm-tiles summary cards, .cm-bar filter pills. Backend contracts are
// unchanged: openwrt.services init_list / init_action / watchcat_apply / wol_wake / term_exec,
// UCI (ksmbd, samba4, minidlna, watchcat, dhcp), /etc/crontabs/root and /etc/init.d/* scripts.
import { ubusCall, uciGet, uciSet, uciAdd, uciCommit, fileRead, fileWrite, fileExec } from '../ubus.js?v=11';
import { esc, ic, head, panel, row, inp, sel, tg, acts, tbl, bd, toast, openModal } from '../ui.js?v=9';
import { safeCall, safeUci, fetchSnapshot, confirmModal } from './shared.js?v=19';
import { ico, iconBtn, statusDot, deviceIconSvg } from './icons.js?v=svc1';

// ------------------------------------------------------------------------------------------------
// helpers
// ------------------------------------------------------------------------------------------------
const MAC_FULL = /^([0-9A-F]{2}:){5}[0-9A-F]{2}$/;
const fmtMacInput = (v) => {
  const h = String(v || '').replace(/[^0-9a-fA-F]/g, '').toUpperCase().slice(0, 12);
  return (h.match(/.{1,2}/g) || []).join(':');
};
const ipanel = (icon, title, body, right = '', cls = '') => panel(title, body, right, cls).replace('<h2>', `<h2>${ic(icon)}`);
const tile = (icon, label, value, meta) => `<div class="cm-tile"><div class="k">${ico(icon)}${esc(label)}</div><div class="cm-v">${value}</div><div class="cm-m">${meta}</div></div>`;
const note = (kind, icon, title, body) => `<div class="sv-note ${kind}">${ico(icon)}<div><b>${title}</b><span>${body}</span></div></div>`;
const scoped = (fn) => async (el, ctx) => {
  el.classList.add('svc');
  ctx.onCleanup(() => el.classList.remove('svc'));
  return fn(el, ctx);
};

async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* fall through */ }
  try {
    const t = document.createElement('textarea');
    t.value = text; t.style.position = 'fixed'; t.style.opacity = '0';
    document.body.appendChild(t); t.select();
    const ok = document.execCommand('copy');
    t.remove();
    return ok;
  } catch { return false; }
}

// Run a shell command through openwrt.services term_exec; fall back to file.exec when that object is missing.
async function shell(cmd) {
  const r = await safeCall('openwrt.services', 'term_exec', { cmd });
  if (r) return r;
  const x = await fileExec('/bin/sh', ['-c', cmd]).catch(() => null);
  return x ? { ok: x.code === 0, code: x.code, output: x.stdout || '' } : null;
}
const outOf = (r) => String(r?.output ?? r?.stdout ?? '');

// Run an init script action and report whether it really worked (exit code), never just "done".
async function initRun(initPath, action) {
  try { const r = await fileExec(initPath, [action]); return !r || r.code === undefined || r.code === 0; } catch { return false; }
}

function bindCopy(root) {
  root.querySelectorAll('[data-copy]').forEach((b) => {
    b.onclick = async () => toast((await copyText(b.dataset.copy)) ? 'Copied to clipboard' : 'Copy failed. Select the text and copy it manually.');
  });
}

// "I need to install a package" call-out. This firmware uses apk, so the command is apk (never opkg).
const installCallout = ({ icon, title, text, cmd }) => `<div class="sv-install">
  <div class="sv-install-h">${ico(icon)}<div><b>${esc(title)}</b><span>${text}</span></div></div>
  <div class="codeblock"><div class="cb-bar"><span class="mono">Run on the router (SSH)</span><button type="button" class="btn sm" data-copy="${esc(cmd)}">${ico('copy')} Copy</button></div><pre><code>${esc(cmd)}</code></pre></div>
  <div class="sv-install-a"><a class="btn sm" href="#software">${ic('plus')} Open Software</a><button type="button" class="btn sm" data-recheck>${ic('refresh')} I installed it, check again</button></div>
</div>`;

// ---- cron helpers ----------------------------------------------------------------------------
const CRON_BOUNDS = [[0, 59], [0, 23], [1, 31], [1, 12], [0, 7]];
function validCronField(f, [lo, hi]) {
  if (!f || !/^[0-9*/,\-A-Za-z]+$/.test(f)) return false;
  return f.split(',').every((part) => {
    const m = part.match(/^(\*|[0-9]+(?:-[0-9]+)?|[A-Za-z]{3}(?:-[A-Za-z]{3})?)(?:\/([0-9]+))?$/);
    if (!m) return false;
    if (m[2] !== undefined && Number(m[2]) < 1) return false;
    return m[1].split('-').every((n) => /^[A-Za-z]/.test(n) || n === '*' || (Number(n) >= lo && Number(n) <= hi));
  });
}
const validCron = (s) => { const f = String(s).trim().split(/\s+/); return f.length === 5 && f.every((x, i) => validCronField(x, CRON_BOUNDS[i])); };
function describeCron(s) {
  const f = String(s).trim().split(/\s+/);
  if (f.length !== 5 || !validCron(s)) return '';
  const [mi, h, d, mo, w] = f;
  const pad = (n) => String(n).padStart(2, '0');
  const isN = (x) => /^\d+$/.test(x);
  const step = (x) => { const m = x.match(/^\*\/(\d+)$/); return m ? Number(m[1]) : 0; };
  const DOW = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  const at = isN(mi) && isN(h) ? `${pad(h)}:${pad(mi)}` : '';
  if (mi === '*' && h === '*' && d === '*' && mo === '*' && w === '*') return 'Every minute';
  if (step(mi) && h === '*' && d === '*' && mo === '*' && w === '*') return `Every ${step(mi)} minutes`;
  if (isN(mi) && h === '*' && d === '*' && mo === '*' && w === '*') return mi === '0' ? 'Every hour' : `Every hour at minute ${mi}`;
  if (isN(mi) && step(h) && d === '*' && mo === '*' && w === '*') return `Every ${step(h)} hours${mi === '0' ? '' : ` at minute ${mi}`}`;
  if (at && d === '*' && mo === '*' && w === '*') return `Every day at ${at}`;
  if (at && d === '*' && mo === '*' && w === '1-5') return `Weekdays at ${at}`;
  if (at && d === '*' && mo === '*' && isN(w)) return `Every ${DOW[Number(w)]} at ${at}`;
  if (at && isN(d) && mo === '*' && w === '*') return `Day ${d} of every month at ${at}`;
  return 'Custom schedule';
}
function parseCronLine(raw) {
  const t = raw.trim();
  const disabled = t.startsWith('#');
  const clean = t.replace(/^#+\s*/, '');
  const m = clean.match(/^(\S+\s+\S+\s+\S+\s+\S+\s+\S+)\s+(.+)$/);
  if (!m || !validCron(m[1])) return null; // comments, PATH=... lines and prose are kept untouched, never shown as jobs
  return { disabled, sched: m[1].replace(/\s+/g, ' '), cmd: m[2] };
}

const SVC_PURPOSE = {
  'openhome-sysopt': 'Low-CPU RAM, cache & thermal optimizer daemon',
  'openhome-monitor': 'Monitors router CPU & temperature every 30s',
  'openhome-perf': 'Applies kernel and network buffer tuning at boot',
  'openhome-qos': 'Applies per-device QoS bandwidth limits & DSCP priority',
  'restore_luci_mods': 'Preserves custom OpenHome OS UI, RPCD & ACL files across updates',
  'wifi_schedule': 'Turns Wi-Fi radios off and on according to your saved schedule',
  'wg-dns-init': 'Seeds /tmp/dnsmasq.servers early at boot for protected DNS',
  'wg-watchdog': 'Auto DNS failover to ISP DNS when NextDNS/AdGuard fails & loop-free recovery',
  'adblock-fast': 'Network-wide DNS ad & tracker blocker',
  'banip': 'Blocks malicious and unwanted IP ranges in the firewall',
  'cron': 'Runs scheduled tasks (channel optimizer, backups, ZRAM, auto reboot)',
  'ddns': 'Updates Dynamic DNS hostnames when your WAN IP changes',
  'dnsmasq': 'Local DNS forwarder and DHCP lease server',
  'dropbear': 'SSH server for remote router terminal access',
  'etherwake': 'Sends Wake-on-LAN magic packets to wake LAN devices',
  'firewall': 'Enforces nftables firewall, NAT & port-forwarding rules',
  'fstab': 'Mounts external USB drives and swap partitions at boot',
  'https-dns-proxy': 'Encrypted DNS-over-HTTPS proxy (NextDNS / Cloudflare / Quad9)',
  'irqbalance': 'Balances hardware network interrupts across CPU cores',
  'minidlna': 'Shares USB media files to smart TVs and players over DLNA',
  'miniupnpd': 'Automatic UPnP / NAT-PMP port mapping for apps and games',
  'mwan3': 'Multi-WAN / dual-internet failover and load balancing',
  'network': 'Manages LAN, WAN, bridge and VPN tunnel interfaces',
  'nlbwmon': 'Records per-device daily and monthly bandwidth usage',
  'odhcpd': 'IPv6 DHCPv6 server and router advertisements',
  'packet_steering': 'Spreads packet processing across multiple CPU cores',
  'rpcd': 'Handles ubus RPC API calls for the OpenHome OS web UI',
  'sqm': 'CAKE Smart Queue Management to reduce lag and bufferbloat',
  'sysntpd': 'Synchronizes router clock with NTP time servers',
  'tinyproxy': 'Lightweight HTTP/HTTPS proxy helper',
  'ttyd': 'Web terminal service for System > Terminal',
  'uhttpd': 'Web server serving /openhomeos, root / redirect & /cgi-bin/luci/',
  'usteer': 'Smart Connect band steering between 2.4 GHz and 5 GHz Wi-Fi',
  'wan-led': 'Monitors WAN connectivity and drives router status LEDs',
  'watchcat': 'Auto-restarts WAN or reboots router if internet drops',
  'wpad': 'Wi-Fi access point (hostapd) & WPA2/WPA3 security daemon',
  'zram': 'Compressed RAM swap to prevent out-of-memory crashes',
  'ksmbd': 'Fast kernel SMB file sharing for USB drives',
  'samba4': 'Windows SMB/CIFS file sharing for USB drives',
};

function describeCronCmd(cmd) {
  const c = String(cmd || '');
  if (c.includes('wifi-channel-optimizer')) return 'Scans 2.4/5 GHz interference and switches channel only if >=25% cleaner (works with Smart Connect on or off).';
  if (c.includes('restore_luci_mods start')) return 'Verifies and restores custom OpenHome OS UI, RPCD and ACL files if overwritten.';
  if (c.includes('restore_luci_mods backup')) return 'Saves a daily backup snapshot of custom OpenHome OS UI files and configs.';
  if (c.includes('zram compact')) return 'Compacts compressed ZRAM swap memory to free RAM.';
  if (c.includes('openhome-daily-update') || c.includes('jiohome-daily-update')) return 'Checks GitHub every 6h for OpenHome OS dashboard updates (when auto-update is enabled).';
  if (c.includes('touch /etc/banner && reboot')) return 'Scheduled Auto Reboot (uses 70s boot-loop guard).';
  if (c.includes('wifi_schedule.sh')) return 'Applies Scheduled Wi-Fi Off / On radio state.';
  return '';
}

// ---- storage parsing -------------------------------------------------------------------------
function parseDf(txt) {
  const rows = [];
  let pending = '';
  for (const line of String(txt).split('\n')) {
    if (!line.trim() || /^Filesystem/i.test(line)) continue;
    let tok = line.trim().split(/\s+/);
    if (pending) { tok = [pending, ...tok]; pending = ''; }
    if (tok.length === 1) { pending = tok[0]; continue; } // BusyBox wraps very long device names
    if (tok.length >= 6 && tok[5].startsWith('/mnt/')) rows.push({ dev: tok[0], total: tok[1], used: tok[2], avail: tok[3], pct: parseInt(tok[4], 10) || 0, mount: tok.slice(5).join(' ') });
  }
  return rows;
}
function parseBlock(txt) {
  const out = [];
  for (const line of String(txt).split('\n')) {
    const m = line.match(/^(\/dev\/(?:sd[a-z]+\d*|nvme\d+n\d+(?:p\d+)?)):\s*(.*)$/);
    if (!m) continue; // only real external disks; overlay, rom and ubi volumes are not USB drives
    const attrs = {};
    for (const a of m[2].matchAll(/(\w+)="([^"]*)"/g)) attrs[a[1]] = a[2];
    out.push({ dev: m[1], label: attrs.LABEL || '', type: attrs.TYPE || '', uuid: attrs.UUID || '', mount: attrs.MOUNT || '' });
  }
  return out;
}
const diskOf = (dev) => dev.replace(/p?\d+$/, '').replace(/(nvme\d+n\d+)$/, '$1');

// ================================================================================================
export function registerServicePages(registerRoute) {
  const register = (id, fn) => registerRoute(id, scoped(fn));

  // ----------------------------------------------------------------------------------------------
  // 1. USB STORAGE & FILE SHARING
  // ----------------------------------------------------------------------------------------------
  register('usb', async (el, ctx) => {
    const load = async () => {
      const probeCmd = 'for s in ksmbd samba4 minidlna; do if [ -x /etc/init.d/$s ]; then l="$s installed"; /etc/init.d/$s enabled >/dev/null 2>&1 && l="$l enabled"; /etc/init.d/$s running >/dev/null 2>&1 && l="$l running"; echo "$l"; fi; done';
      const [dfRes, blkRes, probeRes, ksmbdCfg, sambaCfg, dlnaCfg] = await Promise.all([
        shell('df -h'), shell('block info'), shell(probeCmd),
        uciGet('ksmbd').then((r) => r?.values ?? r ?? {}).catch(() => null),
        uciGet('samba4').then((r) => r?.values ?? r ?? {}).catch(() => null),
        uciGet('minidlna').then((r) => r?.values ?? r ?? {}).catch(() => null),
      ]);
      if (!ctx.alive()) return;

      const mounts = parseDf(outOf(dfRes));
      const blocks = parseBlock(outOf(blkRes));
      const svc = {};
      for (const l of outOf(probeRes).split('\n')) { const w = l.trim().split(/\s+/); if (w[0]) svc[w[0]] = { installed: true, enabled: w.includes('enabled'), running: w.includes('running') }; }

      // one row per partition: block info (all partitions, mounted or not) joined with df (sizes, usage)
      const parts = blocks.map((b) => {
        const m = mounts.find((x) => x.dev === b.dev || (b.mount && x.mount === b.mount));
        return { dev: b.dev, label: b.label, type: b.type, mount: m?.mount || b.mount || '', mounted: Boolean(m || b.mount), df: m || null };
      });
      for (const m of mounts) if (!parts.some((p) => p.df === m)) parts.push({ dev: m.dev, label: '', type: '', mount: m.mount, mounted: true, df: m });
      const disks = new Set(parts.map((p) => diskOf(p.dev)));

      const smb = ksmbdCfg ? { cfg: 'ksmbd', type: 'share', init: '/etc/init.d/ksmbd', data: ksmbdCfg, key: 'ksmbd' }
        : sambaCfg ? { cfg: 'samba4', type: 'sambashare', init: '/etc/init.d/samba4', data: sambaCfg, key: 'samba4' } : null;
      const smbShares = smb ? Object.entries(smb.data).filter(([, v]) => v?.['.type'] === smb.type) : [];
      const smbEntry = smbShares[0] || null;
      const smbProbe = svc.ksmbd || svc.samba4 || null;
      const dlnaEntry = dlnaCfg ? Object.entries(dlnaCfg).find(([, v]) => v?.['.type'] === 'minidlna') : null;
      const dlnaProbe = svc.minidlna || null;

      // ---- tiles ----
      const smbState = !smb ? { v: 'Not installed', m: bd('install ksmbd-server', 'warn') }
        : smbProbe?.running ? { v: 'Running', m: statusDot('on', 'running') }
          : { v: smbEntry ? 'Configured' : 'Installed', m: statusDot('off', 'stopped') };
      const dlnaOn = dlnaEntry && String(dlnaEntry[1].enabled || '0') === '1';
      const dlnaState = !dlnaCfg ? { v: 'Not installed', m: bd('install minidlna', 'warn') }
        : dlnaProbe?.running ? { v: 'Streaming', m: statusDot('on', 'running') }
          : { v: dlnaOn ? 'Enabled' : 'Stopped', m: statusDot('off', dlnaOn ? 'not running' : 'stopped') };
      const tiles = `<div class="cm-tiles">
        ${tile('drive', 'USB drives', String(disks.size), parts.length ? `${parts.length} partition${parts.length === 1 ? '' : 's'} detected` : 'No external USB drive connected')}
        ${tile('folder', 'Mounted partitions', String(mounts.length), mounts.length ? esc(mounts.map((m) => m.mount).join(', ')) : 'Nothing mounted in /mnt')}
        ${tile('server', 'Windows / macOS SMB', smbState.v, smbState.m)}
        ${tile('media', 'Media DLNA', dlnaState.v, dlnaState.m)}
      </div>`;

      // ---- partitions table with usage meter ----
      const meter = (pct) => `<div class="sv-usage"><div class="sv-meter ${pct >= 90 ? 'crit' : pct >= 75 ? 'warn' : ''}" role="img" aria-label="${pct}% used"><i style="width:${Math.min(100, pct)}%"></i></div><span>${pct}%</span></div>`;
      const partsTable = parts.length
        ? tbl(
          [['Device', 'minmax(170px,1.5fr)'], ['Mount point', 'minmax(120px,1fr)'], ['Usage', 'minmax(150px,1.2fr)'], ['Used', '82px'], ['Available', '92px'], ['Total', '82px']],
          parts.map((p) => [
            `<div class="cname"><div class="devicon">${ico('drive')}</div><div class="cn-t"><b class="mono">${esc(p.dev)}</b><span>${esc([p.label, p.type].filter(Boolean).join(' · ') || 'USB partition')}</span></div></div>`,
            p.mounted ? `<span class="mono">${esc(p.mount)}</span>` : statusDot('off', 'not mounted'),
            p.df ? meter(p.df.pct) : '<span class="sv-dim">—</span>',
            p.df ? esc(p.df.used) : '—', p.df ? esc(p.df.avail) : '—', p.df ? esc(p.df.total) : '—',
          ]),
          'No partitions.')
        : `<section class="panel"><div class="panel-b"><div class="empty">Plug a USB flash drive or SSD into the router USB port to see partitions here.</div></div></section>`;

      // ---- SMB card ----
      const g = smbEntry?.[1] || {};
      const mountOpts = [...new Set([...mounts.map((m) => m.mount), g.path || '/mnt/sda1'])];
      const host = location.hostname || '';
      const smbBody = !smb
        ? installCallout({ icon: 'server', title: 'SMB file sharing is not installed', text: 'Share a USB drive with Windows, macOS, Linux and phones on your LAN. Package: <code>ksmbd-server</code> (the in-kernel SMB server).', cmd: 'apk update && apk add ksmbd-server' })
        : `${smbProbe ? '' : note('warn', 'alert', 'Config found, service missing', `<code>${esc(smb.init)}</code> was not found. Reinstall the package.`)}
           <div class="sv-statrow">${smbProbe?.running ? statusDot('on', 'running') : statusDot('off', 'stopped')}<span class="sv-dim">${smbProbe?.enabled ? 'starts at boot' : 'does not start at boot'}</span></div>
           ${row('Share name', inp(g.name || 'OpenHomeShare', 'OpenHomeShare', 'text', 'id="u-sname" maxlength="32"'), 'Shown to other devices.')}
           ${row('Shared directory', `<input class="ctl" id="u-spath" list="u-mounts" value="${esc(g.path || '/mnt/sda1')}" placeholder="/mnt/sda1" spellcheck="false" autocapitalize="off"><datalist id="u-mounts">${mountOpts.map((m) => `<option value="${esc(m)}"></option>`).join('')}</datalist>`, 'A folder on a mounted drive.')}
           ${row('Allow guest read/write', tg(String(g.guest_ok || 'yes') === 'yes', 'Anonymous LAN access', 'Guest access', 'id="u-sg"'), 'Anyone on your network can open the share without a password.')}
           ${row('Read-only', tg(String(g.read_only || 'no') === 'yes', 'Nobody can change files', 'Read only', 'id="u-sro"'))}
           <div class="login-err hide" id="u-smb-err" role="alert"></div>
           <p class="hint" style="margin:6px 0 0">${host ? `Open it from a computer: <span class="mono">\\\\${esc(host)}\\${esc(g.name || 'OpenHomeShare')}</span>` : `Share name: <span class="mono">${esc(g.name || 'OpenHomeShare')}</span>`}${smbShares.length > 1 ? ` · ${smbShares.length - 1} more share${smbShares.length > 2 ? 's' : ''} exist and are not edited here` : ''}</p>
           <div class="form-actions"><button type="button" class="btn primary" id="u-smb-save">${ic('check')} Save SMB share</button></div>`;
      const smbCard = ipanel('folder', 'SMB Network File Sharing', smbBody, smb ? (smbProbe?.running ? bd('Running', 'good') : bd('Stopped')) : bd('Not installed', 'warn'));

      // ---- DLNA card ----
      const d = dlnaEntry?.[1] || {};
      const dirs = Array.isArray(d.media_dir) ? d.media_dir : (d.media_dir ? [d.media_dir] : ['/mnt/sda1']);
      const dlnaBody = !dlnaCfg
        ? installCallout({ icon: 'media', title: 'DLNA streaming is not installed', text: 'Stream movies, music and photos from a USB drive to smart TVs, game consoles and media players. Package: <code>minidlna</code>.', cmd: 'apk update && apk add minidlna' })
        : `${dlnaProbe ? '' : note('warn', 'alert', 'Config found, service missing', '<code>/etc/init.d/minidlna</code> was not found. Reinstall the package.')}
           <div class="sv-statrow">${dlnaProbe?.running ? statusDot('on', 'running') : statusDot('off', 'stopped')}<span class="sv-dim">${dlnaProbe?.enabled ? 'starts at boot' : 'does not start at boot'}</span></div>
           ${row('Enable MiniDLNA', tg(dlnaOn, 'DLNA Media Server', 'MiniDLNA', 'id="u-dl-en"'))}
           ${row('Server name', inp(d.friendly_name || 'OpenHome Media', 'OpenHome Media', 'text', 'id="u-dl-name" maxlength="40"'), 'How the server appears on your TV.')}
           ${row('Media folders', inp(dirs.join(', '), '/mnt/sda1', 'text', 'id="u-dl-dir" spellcheck="false" autocapitalize="off"'), 'One or more absolute paths, separated by commas. Prefix a path with A, V or P (for example <code>V,/mnt/sda1/Movies</code>) to scan only audio, video or pictures.')}
           <div class="login-err hide" id="u-dl-err" role="alert"></div>
           <div class="form-actions"><button type="button" class="btn primary" id="u-dl-save">${ic('check')} Save DLNA</button></div>`;
      const dlnaCard = ipanel('media', 'DLNA Media Streaming', dlnaBody, dlnaCfg ? (dlnaProbe?.running ? bd('Running', 'good') : bd('Stopped')) : bd('Not installed', 'warn'));

      el.innerHTML = `${head('USB Storage & File Sharing', 'Inspect mounted USB drives and configure SMB network shares or DLNA streaming.', 'Services')}
        ${tiles}
        <h2 class="sec-h sv-sec">${ico('drive')}Mounted Storage Partitions</h2>
        ${partsTable}
        ${smbCard}
        ${dlnaCard}`;

      bindCopy(el);
      el.querySelectorAll('[data-recheck]').forEach((b) => { b.onclick = () => { toast('Checking…'); load(); }; });

      const showErr = (id, m) => { const e = el.querySelector(id); if (!e) return; e.textContent = m; e.classList.toggle('hide', !m); };
      const absPath = (p) => /^\/[^\0]*$/.test(p) && !p.split('/').includes('..');

      el.querySelector('#u-smb-save')?.addEventListener('click', async (e) => {
        const name = el.querySelector('#u-sname').value.trim() || 'OpenHomeShare';
        const path = el.querySelector('#u-spath').value.trim() || '/mnt/sda1';
        if (!/^[\w .-]{1,32}$/.test(name)) return showErr('#u-smb-err', 'The share name may use letters, numbers, spaces, dot, dash and underscore (max 32).');
        if (!absPath(path)) return showErr('#u-smb-err', 'The directory must be an absolute path such as /mnt/sda1.');
        showErr('#u-smb-err', '');
        const btn = e.currentTarget; btn.disabled = true;
        const vals = {
          name, path,
          read_only: el.querySelector('#u-sro').checked ? 'yes' : 'no',
          guest_ok: el.querySelector('#u-sg').checked ? 'yes' : 'no',
          create_mask: '0664', dir_mask: '0775',
        };
        try {
          if (smbEntry?.[0]) await uciSet(smb.cfg, smbEntry[0], vals);
          else await uciAdd(smb.cfg, smb.type, undefined, vals);
          await uciCommit(smb.cfg);
          const ok = await initRun(smb.init, 'restart');
          toast(ok ? 'SMB share updated' : 'Saved, but the SMB service did not restart. Check it under Startup services.');
        } catch (err) { toast(`Could not save: ${err.message}`); }
        load();
      });

      el.querySelector('#u-dl-save')?.addEventListener('click', async (e) => {
        const enabled = el.querySelector('#u-dl-en').checked ? '1' : '0';
        const raw = el.querySelector('#u-dl-dir').value.split(',').map((x) => x.trim()).filter(Boolean);
        // "V,/mnt/x" splits on the comma, so re-join a type prefix (A, V, P) with the path that follows it
        const merged = [];
        for (let i = 0; i < raw.length; i++) { if (/^[AVPapv]+$/.test(raw[i]) && raw[i + 1]) { merged.push(`${raw[i]},${raw[i + 1]}`); i++; } else merged.push(raw[i]); }
        const bad = merged.find((x) => !absPath(x.replace(/^[AVPapv]+,/, '')));
        if (enabled === '1' && !merged.length) return showErr('#u-dl-err', 'Enter at least one media folder.');
        if (bad) return showErr('#u-dl-err', `"${bad}" is not an absolute path.`);
        showErr('#u-dl-err', '');
        const btn = e.currentTarget; btn.disabled = true;
        const vals = { enabled, ...(merged.length ? { media_dir: merged } : {}), friendly_name: el.querySelector('#u-dl-name').value.trim() || 'OpenHome Media' };
        try {
          if (dlnaEntry?.[0]) await uciSet('minidlna', dlnaEntry[0], vals);
          else await uciAdd('minidlna', 'minidlna', 'config', vals);
          await uciCommit('minidlna');
          const ok = await initRun('/etc/init.d/minidlna', enabled === '1' ? 'restart' : 'stop');
          toast(ok ? 'DLNA settings saved' : 'Saved, but the DLNA service did not change state. Check it under Startup services.');
        } catch (err) { toast(`Could not save: ${err.message}`); }
        load();
      });
    };
    await load();
  });

  // ----------------------------------------------------------------------------------------------
  // 2. WAKE-ON-LAN
  // ----------------------------------------------------------------------------------------------
  register('wol', async (el, ctx) => {
    const [snap, dhcpCfg, dump, ew] = await Promise.all([
      fetchSnapshot({ period: 'current' }),
      safeUci('dhcp'),
      safeCall('network.interface', 'dump'),
      shell('command -v etherwake || command -v ether-wake'),
    ]);
    if (!ctx.alive()) return;

    // known devices: everything the router has seen, plus fixed-IP reservations never seen online
    const known = new Map();
    for (const c of snap.clients) known.set(c.mac, { mac: c.mac, name: c.name, ip: c.ip, online: c.online, seen: true, icon: c.icon, conn: c.conn, band: c.band, ssid: c.ssid });
    for (const v of Object.values(dhcpCfg || {})) {
      if (v?.['.type'] === 'host' && v.mac) {
        const mac = String(v.mac).toUpperCase();
        if (!known.has(mac)) known.set(mac, { mac, name: v.name || mac, ip: v.ip || '', online: false, seen: false, icon: 'generic' });
      }
    }
    const list = [...known.values()].sort((a, b) => (Number(a.online) - Number(b.online)) || a.name.localeCompare(b.name)); // sleeping devices first
    const ifs = new Map([['br-lan', 'br-lan · LAN']]);
    for (const i of dump?.interface || []) {
      const dev = i.l3_device || i.device;
      if (dev && /^br-/.test(dev) && i.up !== false && !ifs.has(dev)) ifs.set(dev, `${dev} · ${i.interface}`);
    }
    const noEtherwake = ew && !outOf(ew).trim(); // probe answered and found nothing

    let filter = 'all';
    let q = '';
    const status = (d) => (d.online ? statusDot('on', 'online') : d.seen ? statusDot('warn', 'asleep') : statusDot('off', 'offline'));
    const sub = (d) => (d.online ? (d.conn === 'wifi' ? `Wi-Fi${d.band && d.band !== 'Wi-Fi' ? ` · ${d.band}` : ''}${d.ssid ? ` · ${d.ssid}` : ''}` : 'Wired · Ethernet') : d.seen ? 'Not connected right now' : 'Fixed-IP reservation');
    const counts = () => ({ all: list.length, online: list.filter((d) => d.online).length, asleep: list.filter((d) => !d.online).length });
    const match = (d) => (filter === 'all' || (filter === 'online' && d.online) || (filter === 'asleep' && !d.online))
      && (!q || `${d.name} ${d.mac} ${d.ip}`.toLowerCase().includes(q));

    const listHtml = () => {
      const rows = list.filter(match);
      return tbl(
        [['Device', 'minmax(200px,1.6fr)'], ['MAC address', '160px'], ['IP address', '130px'], ['Status', '110px'], ['', '56px']],
        rows.map((d) => [
          `<div class="cname"><div class="devicon">${deviceIconSvg(d.icon)}</div><div class="cn-t"><b>${esc(d.name)}</b><span>${esc(sub(d))}</span></div></div>`,
          `<span class="mono">${esc(d.mac)}</span>`,
          `<span class="mono">${esc(d.ip || '—')}</span>`,
          status(d),
          iconBtn('wake', 'Wake device', `data-wmac="${esc(d.mac)}" data-wname="${esc(d.name)}"`),
        ]),
        'No devices match.');
    };

    el.innerHTML = `${head('Wake-on-LAN', 'Send magic WoL packets to power on sleeping LAN computers remotely.', 'Services')}
      ${noEtherwake ? note('warn', 'alert', 'etherwake is not installed', 'The router cannot send magic packets yet. Run <code>apk update &amp;&amp; apk add etherwake</code> on the router, then try again.') : ''}
      ${ipanel('wake', 'Send Magic Packet', `
        ${row('Known device', sel([['', '— Custom MAC —'], ...list.map((d) => [d.mac, `${d.name} (${d.mac})`])], '', 'id="wol-pick"'))}
        ${row('Target MAC address', `<input class="ctl" id="wol-mac" inputmode="text" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="17" placeholder="AA:BB:CC:DD:EE:FF"><div class="sv-valid" id="wol-valid" aria-live="polite"></div>`, 'Separators are added for you. Colons, dashes or none all work.')}
        ${row('Network interface', sel([...ifs].map(([v, l]) => [v, l]), 'br-lan', 'id="wol-if"'), 'The LAN bridge the sleeping device is connected to.')}
        <div class="sv-result" id="wol-result" role="status" aria-live="polite"></div>
        <div class="form-actions"><button type="button" class="btn primary" id="wol-go">${ico('wake')} Wake Device</button></div>`)}
      <div class="cm-bar sv-bar">
        <div class="cm-grp"><div class="seg cm-filters oh-wol-filters" role="group" aria-label="Filter devices">${[
          ['all', 'All', ic('grid')],
          ['online', 'Online', '<i class="oh-led up" style="margin:0" aria-hidden="true"></i>'],
          ['asleep', 'Asleep', '<svg class="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="color:var(--warn-ink)"><path d="M18.36 6.64a9 9 0 1 1-12.73 0"/><line x1="12" y1="2" x2="12" y2="12"/></svg>'],
        ].map(([id, l, icon]) => `<button type="button" data-wf="${id}" title="${esc(l)}" aria-label="${esc(l)}" aria-pressed="${filter === id}">${icon}<span class="lbl">${l}</span><span class="n">${counts()[id]}</span></button>`).join('')}</div></div>
        <div class="cm-grp cm-grp-find"><input type="search" class="cm-search" id="wol-q" placeholder="Filter name, IP, MAC…" aria-label="Filter devices"></div>
      </div>
      <div id="wol-list" class="sv-list">${listHtml()}</div>`;

    const result = el.querySelector('#wol-result');
    const setResult = (kind, text) => { result.className = `sv-result ${kind}`; result.textContent = text; };
    const macEl = el.querySelector('#wol-mac');
    const validEl = el.querySelector('#wol-valid');
    const checkMac = () => {
      macEl.value = fmtMacInput(macEl.value);
      const n = macEl.value.replace(/:/g, '').length;
      validEl.className = `sv-valid ${n === 12 ? 'ok' : n ? 'warn' : ''}`;
      validEl.textContent = n === 12 ? 'Valid MAC address' : n ? `${12 - n} more hex digit${12 - n === 1 ? '' : 's'} needed` : '';
    };

    const wake = async (macRaw, iface, label, btn) => {
      const mac = fmtMacInput(macRaw);
      if (!MAC_FULL.test(mac)) { setResult('err', 'Enter a valid MAC address (12 hex digits).'); toast('Enter a valid MAC address'); return; }
      if (btn) { btn.disabled = true; btn.classList.add('busy'); }
      let ok = false;
      let msg = '';
      const r = await safeCall('openwrt.services', 'wol_wake', { mac, iface });
      if (r) { ok = r.ok !== false; msg = String(r.error || r.output || '').trim(); }
      else {
        const x = await fileExec('etherwake', ['-i', iface, mac]).catch(() => null);
        ok = Boolean(x) && x.code === 0;
        msg = x ? String(x.stderr || '').trim() : 'etherwake is not available on this router';
      }
      if (btn) { btn.disabled = false; btn.classList.remove('busy'); }
      const when = new Date().toLocaleTimeString();
      if (ok) { setResult('ok', `Magic packet sent to ${label || mac} (${mac}) via ${iface} at ${when}. A device usually needs 10 to 60 seconds to start.`); toast(`Magic packet sent to ${label || mac}`); }
      else { setResult('err', `Could not send the packet: ${msg || 'unknown error'}${/not installed/i.test(msg) ? '. Run apk add etherwake on the router.' : ''}`); toast('Wake-on-LAN failed'); }
    };

    const bindRows = () => {
      el.querySelectorAll('[data-wmac]').forEach((b) => {
        b.onclick = () => { macEl.value = b.dataset.wmac; checkMac(); wake(b.dataset.wmac, el.querySelector('#wol-if').value, b.dataset.wname, b); };
      });
    };
    const repaintList = () => {
      el.querySelector('#wol-list').innerHTML = listHtml();
      el.querySelectorAll('[data-wf]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.wf === filter)));
      bindRows();
    };
    el.querySelector('#wol-pick').onchange = (e) => { if (e.target.value) { macEl.value = e.target.value; checkMac(); } };
    macEl.addEventListener('input', checkMac);
    macEl.addEventListener('keydown', (e) => { if (e.key === 'Enter') el.querySelector('#wol-go').click(); });
    el.querySelector('#wol-go').onclick = (e) => wake(macEl.value, el.querySelector('#wol-if').value || 'br-lan', '', e.currentTarget);
    el.querySelectorAll('[data-wf]').forEach((b) => { b.onclick = () => { filter = b.dataset.wf; repaintList(); }; });
    el.querySelector('#wol-q').addEventListener('input', (e) => { q = e.target.value.trim().toLowerCase(); repaintList(); });
    bindRows();
  });

  // ----------------------------------------------------------------------------------------------
  // 3. SCHEDULED TASKS (CRON)
  // ----------------------------------------------------------------------------------------------
  register('cron', async (el, ctx) => {
    const CRON_PATH = '/etc/crontabs/root';
    let lines = [];
    const PRESETS = [['Every 15 min', '*/15 * * * *'], ['Hourly', '0 * * * *'], ['Every 6 hours', '0 */6 * * *'], ['Daily 03:00', '0 3 * * *'], ['Weekly Sun 03:00', '0 3 * * 0'], ['Monthly', '0 3 1 * *']];

    const load = async () => {
      const res = await fileRead(CRON_PATH).catch(() => ({ data: '' }));
      if (!ctx.alive()) return;
      lines = String(res?.data || '').split('\n').filter((l) => l.trim().length > 0);
      const parsed = lines.map((raw, idx) => ({ idx, job: parseCronLine(raw) }));
      const jobs = parsed.filter((p) => p.job).map((p) => ({ idx: p.idx, ...p.job }));
      const kept = lines.length - jobs.length;

      el.innerHTML = `${head('Scheduled Tasks (Cron)', 'Manage automated scripts and recurring router maintenance tasks.', 'Services',
        `<button type="button" class="btn sm primary" id="cr-add">${ic('plus')} Add Cron Job</button>`)}
        ${tbl(
          [['Schedule', 'minmax(190px,.9fr)'], ['Command & Purpose', 'minmax(220px,2fr)'], ['Active', '70px'], ['', '56px']],
          jobs.map((j) => {
            const cdesc = describeCronCmd(j.cmd);
            return [
              `<div class="sv-sched"><code class="sv-cron">${esc(j.sched)}</code><span class="sv-dim">${esc(describeCron(j.sched))}</span></div>`,
              `<div class="sv-cmd"><span class="mono sv-cmdtxt">${esc(j.cmd)}</span>${cdesc ? `<small class="sv-desc">${esc(cdesc)}</small>` : ''}</div>`,
              tg(!j.disabled, '', j.cmd, `data-cr-tg="${j.idx}"`),
              iconBtn('trash', 'Delete job', `data-cr-del="${j.idx}"`, 'danger'),
            ];
          }),
          'Crontab is currently empty.')}
        ${kept ? `<p class="hint">${kept} other line${kept === 1 ? '' : 's'} (comments or settings) in the crontab are kept exactly as they are.</p>` : ''}`;

      const saveLines = async (next, msg = 'Crontab updated') => {
        try {
          await fileWrite(CRON_PATH, `${next.join('\n')}\n`, 384);
          const ok = await initRun('/etc/init.d/cron', 'reload');
          toast(ok ? msg : 'Saved, but cron did not reload. Restart it under Startup services.');
        } catch (err) { toast(`Could not save the crontab: ${err.message}`); }
        load();
      };
      el.querySelectorAll('[data-cr-tg]').forEach((c) => {
        c.onchange = () => {
          const i = Number(c.dataset.crTg);
          const cur = lines[i];
          lines[i] = c.checked ? cur.replace(/^#+\s*/, '') : `# ${cur.replace(/^#+\s*/, '')}`;
          saveLines(lines, c.checked ? 'Job enabled' : 'Job disabled');
        };
      });
      el.querySelectorAll('[data-cr-del]').forEach((b) => {
        b.onclick = () => {
          const j = jobs.find((x) => x.idx === Number(b.dataset.crDel));
          confirmModal('Delete cron job', `Remove "${j?.cmd || 'this job'}" from /etc/crontabs/root?`, 'Delete', true, async () => {
            lines.splice(Number(b.dataset.crDel), 1);
            await saveLines(lines, 'Job deleted');
          });
        };
      });
      el.querySelector('#cr-add').onclick = () => {
        openModal(
          'Add Scheduled Task',
          `${row('Schedule (cron)', `<input class="ctl mono" id="cr-s" value="0 4 * * *" spellcheck="false" autocapitalize="off" autocomplete="off"><div class="sv-chips" role="group" aria-label="Schedule presets">${PRESETS.map(([l, v]) => `<button type="button" class="sv-chip" data-preset="${esc(v)}">${esc(l)}</button>`).join('')}</div><div class="sv-valid" id="cr-d" aria-live="polite"></div>`, 'Five fields: minute, hour, day of month, month, weekday.')}
           ${row('Shell command', inp('', '/sbin/wifi reload', 'text', 'id="cr-c" spellcheck="false" autocapitalize="off"'), 'Runs as root. Use full paths. Add <code>&gt; /dev/null 2&gt;&amp;1</code> to silence output.')}
           <div class="login-err hide" id="cr-err" role="alert"></div>`,
          `<button type="button" class="btn m-close">Cancel</button><button type="button" class="btn primary m-save">Save task</button>`,
          (host, close) => {
            const s = host.querySelector('#cr-s');
            const d = host.querySelector('#cr-d');
            const err = (m) => { const e = host.querySelector('#cr-err'); e.textContent = m; e.classList.toggle('hide', !m); };
            const hint = () => {
              const ok = validCron(s.value);
              d.className = `sv-valid ${ok ? 'ok' : 'warn'}`;
              d.textContent = ok ? describeCron(s.value) : 'Not a valid 5-field schedule yet';
            };
            s.addEventListener('input', hint);
            host.querySelectorAll('[data-preset]').forEach((b) => { b.onclick = () => { s.value = b.dataset.preset; hint(); }; });
            hint();
            host.querySelector('.m-save').onclick = async () => {
              const sch = s.value.trim().replace(/\s+/g, ' ');
              const cmd = host.querySelector('#cr-c').value.trim();
              if (!validCron(sch)) return err('Enter a valid 5-field schedule, for example 0 4 * * *.');
              if (!cmd) return err('Enter the command to run.');
              if (/[\r\n]/.test(cmd)) return err('The command must be a single line.');
              await saveLines([...lines, `${sch} ${cmd}`], 'Task added');
              close();
            };
          }
        );
      };
    };
    await load();
  });

  // ----------------------------------------------------------------------------------------------
  // 4. STARTUP & INIT SERVICES
  // ----------------------------------------------------------------------------------------------
  register('startup', async (el, ctx) => {
    const KEY = 'jio-sv-startup-v1';
    let st = { q: '', f: 'all' };
    try { const v = JSON.parse(sessionStorage.getItem(KEY) || 'null'); if (v) st = { q: String(v.q || '').slice(0, 60), f: ['all', 'enabled', 'disabled'].includes(v.f) ? v.f : 'all' }; } catch { /* ignore */ }
    const save = () => { try { sessionStorage.setItem(KEY, JSON.stringify(st)); } catch { /* ignore */ } };
    let list = [];
    let available = true;
    const busy = new Set();

    const fetchList = async () => {
      const res = await safeCall('openwrt.services', 'init_list');
      available = Boolean(res);
      list = Array.isArray(res?.services) ? res.services : Array.isArray(res?.init) ? res.init : Array.isArray(res) ? res : [];
    };
    const PAST = { restart: 'restarted', stop: 'stopped', start: 'started', enable: 'enabled at boot', disable: 'disabled at boot', reload: 'reloaded' };

    const action = async (name, act) => {
      const key = `${act}:${name}`;
      busy.add(key); paint();
      let ok = false;
      let msg = '';
      try {
        const r = await ubusCall('openwrt.services', 'init_action', { name, action: act });
        ok = r?.ok !== false; msg = String(r?.error || '').trim();
      } catch {
        const x = await fileExec(`/etc/init.d/${name}`, [act]).catch(() => null); // backend object missing: run the script directly
        ok = Boolean(x) && (x.code === undefined || x.code === 0); msg = ok ? '' : 'the init script could not be run';
      }
      busy.delete(key);
      toast(ok ? `${name}: ${PAST[act] || 'done'}` : `${name}: ${act} failed${msg ? ` (${msg})` : ''}`);
      await fetchList();
      if (ctx.alive()) paint();
    };

    const paint = () => {
      const qv = st.q.trim().toLowerCase();
      const total = { all: list.length, enabled: list.filter((s) => s.enabled).length, disabled: list.filter((s) => !s.enabled).length };
      const rows = list.filter((s) => {
        const nm = String(s.name || s);
        const desc = SVC_PURPOSE[nm] || '';
        return (st.f === 'all' || (st.f === 'enabled' ? s.enabled : !s.enabled))
          && (!qv || nm.toLowerCase().includes(qv) || desc.toLowerCase().includes(qv));
      });
      const scrollEl = el.closest('.main');
      const y = scrollEl?.scrollTop;
      const hadFocus = document.activeElement?.id === 'st-q';
      const caret = hadFocus ? document.activeElement.selectionStart : null;
      const btnFor = (s, icon, label, act, cls = '', locked = false) => {
        const key = `${act}:${s.name}`;
        const isBusy = busy.has(key);
        return iconBtn(icon, locked ? `${label} (blocked: this keeps management access alive)` : label, `data-in="${act}:${esc(s.name)}" ${isBusy || locked || busy.size ? 'disabled' : ''}`, `${cls}${isBusy ? ' busy' : ''}`);
      };
      el.innerHTML = `${head('Startup & Init Services', 'Enable, disable, start, or restart OpenWrt boot services and background daemons.', 'Services',
        `<input type="search" class="cm-search" id="st-q" placeholder="Filter services or purpose…" aria-label="Filter services" value="${esc(st.q)}">`)}
        <div class="cm-bar sv-bar"><div class="cm-grp"><div class="seg cm-filters" role="group" aria-label="Filter by boot state">${[['all', 'All'], ['enabled', 'Enabled'], ['disabled', 'Disabled']].map(([id, l]) => `<button type="button" data-sf="${id}" aria-pressed="${st.f === id}">${l} <span class="n">${total[id]}</span></button>`).join('')}</div></div></div>
        ${tbl(
          [['Service & Purpose', 'minmax(220px,1.6fr)'], ['Status', 'minmax(180px,1fr)'], ['Boot priority', '110px'], ['Actions', '150px']],
          rows.map((s) => {
            const name = s.name || String(s);
            const desc = SVC_PURPOSE[name] || '';
            const lock = Boolean(s.protected);
            const running = Boolean(s.running);
            return [
              `<div class="sv-name"><div class="sv-nhead"><b class="mono">${esc(name)}</b>${lock ? `<span class="sv-lock" title="Protected: stopping or disabling it would cut off management access">${ico('lockSm')}</span>` : ''}</div>${desc ? `<small class="sv-desc">${esc(desc)}</small>` : ''}</div>`,
              `<div class="sv-stat">${bd(s.enabled ? 'Enabled' : 'Disabled', s.enabled ? 'good' : '')}${statusDot(running ? 'on' : 'off', running ? 'running' : 'stopped')}</div>`,
              `<span class="sv-prio" title="Start order at boot (lower runs first)">${esc(s.start ?? s.priority ?? '—')}</span>`,
              `<div class="sv-actions">${btnFor({ ...s, name }, 'refresh', 'Restart service', 'restart')}${running ? btnFor({ ...s, name }, 'stop', 'Stop service', 'stop', '', lock) : btnFor({ ...s, name }, 'play', 'Start service', 'start', 'ok')}${s.enabled ? btnFor({ ...s, name }, 'toggleOn', 'Disable at boot', 'disable', '', lock) : btnFor({ ...s, name }, 'toggleOff', 'Enable at boot', 'enable', 'ok')}</div>`,
            ];
          }),
          available ? 'No init scripts matched.' : 'openwrt.services init_list is not available.')}`;
      const q = el.querySelector('#st-q');
      q.oninput = (e) => { st.q = e.target.value; save(); paint(); };
      if (hadFocus) { q.focus(); try { q.setSelectionRange(caret, caret); } catch { /* ignore */ } }
      el.querySelectorAll('[data-sf]').forEach((b) => { b.onclick = () => { st.f = b.dataset.sf; save(); paint(); }; });
      el.querySelectorAll('[data-in]').forEach((b) => {
        b.onclick = () => {
          const v = b.dataset.in; const i = v.indexOf(':');
          action(v.slice(i + 1), v.slice(0, i));
        };
      });
      if (scrollEl && y != null) scrollEl.scrollTop = y;
    };
    await fetchList();
    if (ctx.alive()) paint();
  });

  // ----------------------------------------------------------------------------------------------
  // 5. WATCHCAT
  // ----------------------------------------------------------------------------------------------
  register('watchcat', async (el, ctx) => {
    const load = async () => {
      const [cfg, probe] = await Promise.all([
        uciGet('watchcat').then((r) => r?.values ?? r ?? {}).catch(() => null),
        shell('[ -x /etc/init.d/watchcat ] && echo INSTALLED; /etc/init.d/watchcat enabled >/dev/null 2>&1 && echo ENABLED; /etc/init.d/watchcat running >/dev/null 2>&1 && echo RUNNING'),
      ]);
      if (!ctx.alive()) return;
      const entry = cfg ? Object.entries(cfg).find(([, v]) => v?.['.type'] === 'watchcat') : null;
      const w = entry?.[1] || {};
      const pt = outOf(probe);
      const known = Boolean(probe);
      const svc = { installed: pt.includes('INSTALLED'), enabled: pt.includes('ENABLED'), running: pt.includes('RUNNING') };
      // the service state is the truth; the UCI "enabled" flag is only a fallback when it cannot be read
      const en = known && svc.installed ? svc.enabled : Boolean(entry && String(w.enabled ?? '1') !== '0');
      const mode0 = ['ping_reboot', 'restart_iface', 'periodic_reboot'].includes(w.mode) ? w.mode : (w.mode || 'ping_reboot');

      const modeOpts = [['ping_reboot', 'Ping host → Reboot router'], ['restart_iface', 'Ping host → Restart WAN interface'], ['periodic_reboot', 'Scheduled periodic reboot']];
      if (w.mode && !modeOpts.some(([v]) => v === w.mode)) modeOpts.push([w.mode, `${w.mode} (set in config)`]); // never silently rewrite a mode the UI does not know

      const body = !cfg
        ? installCallout({ icon: 'cat', title: 'Watchcat is not installed', text: 'Watchcat watches your internet connection and restarts the WAN or reboots the router when it stays down. Package: <code>watchcat</code>.', cmd: 'apk update && apk add watchcat' })
        : `<div class="sv-statrow">${known && svc.installed ? `${statusDot(svc.running ? 'on' : 'off', svc.running ? 'running' : 'stopped')}<span class="sv-dim">${svc.enabled ? 'starts at boot' : 'does not start at boot'}</span>` : `<span class="sv-dim">Service state unavailable</span>`}</div>
           ${row('Enable Watchcat', tg(en, en ? 'Monitoring internet health' : 'Disabled', 'Watchcat', 'id="wc-en"'), 'Off also stops it from starting at boot.')}
           ${row('Recovery action', sel(modeOpts, mode0, 'id="wc-mode"'), '<span id="wc-mode-hint"></span>')}
           <div data-for="ping">${row('Target ping host', inp(w.pinghosts || '1.1.1.1', '1.1.1.1', 'text', 'id="wc-host" spellcheck="false" autocapitalize="off"'), 'One or more hosts, separated by spaces. Recovery starts when none answers.')}</div>
           <div data-for="iface">${row('Interface to restart', inp(w.interface || 'wan', 'wan', 'text', 'id="wc-if" style="max-width:180px" spellcheck="false" autocapitalize="off"'), 'The logical interface name, usually <code>wan</code>.')}</div>
           <div class="form-row"><div class="lbl"><span id="wc-per-l">Check period</span><div class="hint"><span id="wc-per-h"></span></div></div><div>${inp(w.period || '6h', '6h', 'text', 'id="wc-per" style="max-width:140px" spellcheck="false"')}</div></div>
           <div data-for="ping">${row('Ping interval', inp(w.pingperiod || '60s', '60s', 'text', 'id="wc-int" style="max-width:140px" spellcheck="false"'), 'Time between connectivity checks (for example 30s, 1m).')}</div>
           <div class="login-err hide" id="wc-err" role="alert"></div>
           ${acts('js-save', 'Save Watchcat')}`;

      el.innerHTML = `${head('Watchcat (Auto Recovery)', 'Automatically restart the WAN interface or reboot if internet connectivity drops.', 'Services')}
        ${ipanel('cat', 'Connectivity Watchdog', body, cfg ? (known && svc.installed ? (svc.running ? bd('Active', 'good') : bd('Idle')) : '') : bd('Not installed', 'warn'))}`;

      bindCopy(el);
      el.querySelectorAll('[data-recheck]').forEach((b) => { b.onclick = () => { toast('Checking…'); load(); }; });
      if (!cfg) return;

      const err = (m) => { const e = el.querySelector('#wc-err'); e.textContent = m; e.classList.toggle('hide', !m); };
      const syncMode = () => {
        const m = el.querySelector('#wc-mode').value;
        const ping = m !== 'periodic_reboot';
        el.querySelectorAll('[data-for="ping"]').forEach((n) => n.classList.toggle('hide', !ping));
        el.querySelectorAll('[data-for="iface"]').forEach((n) => n.classList.toggle('hide', m !== 'restart_iface'));
        el.querySelector('#wc-per-l').textContent = ping ? 'Check period' : 'Reboot every';
        el.querySelector('#wc-per-h').textContent = ping ? 'How long the connection must stay down before the action runs (for example 15m, 1h, 6h).' : 'Time between scheduled reboots (for example 12h, 1d).';
        el.querySelector('#wc-mode-hint').textContent = { ping_reboot: 'Reboots the whole router when the internet stays down.', restart_iface: 'Restarts only the chosen interface, which is gentler than a reboot.', periodic_reboot: 'Reboots on a fixed interval, no ping needed.' }[m] || '';
      };
      el.querySelector('#wc-mode').addEventListener('change', syncMode);
      el.querySelector('#wc-en').addEventListener('change', (e) => {
        const t = e.target.closest('label')?.parentElement?.querySelector('span:last-child'); if (t) t.textContent = e.target.checked ? 'Monitoring internet health' : 'Disabled';
      });
      syncMode();
      el.querySelector('.js-discard').onclick = load;

      el.querySelector('.js-save').onclick = async (e) => {
        const mode = el.querySelector('#wc-mode').value;
        const ping = mode !== 'periodic_reboot';
        const dur = /^\d+[smhd]?$/;
        const host = el.querySelector('#wc-host').value.trim() || '1.1.1.1';
        const period = el.querySelector('#wc-per').value.trim() || '6h';
        const pingperiod = el.querySelector('#wc-int').value.trim() || '60s';
        const iface = el.querySelector('#wc-if').value.trim() || 'wan';
        if (!dur.test(period)) return err('Check period must look like 15m, 1h or 6h.');
        if (ping && !dur.test(pingperiod)) return err('Ping interval must look like 30s or 1m.');
        if (ping && !host.split(/\s+/).every((h) => /^[A-Za-z0-9.:_-]+$/.test(h))) return err('Ping hosts may only contain letters, numbers, dots, colons, dashes and underscores.');
        if (mode === 'restart_iface' && !/^[A-Za-z0-9_.-]+$/.test(iface)) return err('Enter a valid interface name such as wan.');
        err('');
        const btn = e.currentTarget; btn.disabled = true;
        const enabled = el.querySelector('#wc-en').checked;
        const vals = {
          enabled: enabled ? '1' : '0',
          mode,
          pinghosts: ping ? host : (w.pinghosts || host),
          period,
          pingperiod: ping ? pingperiod : (w.pingperiod || pingperiod),
          forcedelay: w.forcedelay || '30',
          ...(mode === 'restart_iface' ? { interface: iface } : {}),
        };
        try {
          if (entry?.[0]) await uciSet('watchcat', entry[0], vals);
          else await uciAdd('watchcat', 'watchcat', undefined, vals);
          await uciCommit('watchcat');
          await safeCall('openwrt.services', 'watchcat_apply', vals);
          if (enabled) {
            const ok = await initRun('/etc/init.d/watchcat', 'restart');
            toast(ok ? 'Watchcat settings applied' : 'Saved, but the Watchcat service did not restart.');
          } else {
            // persist "off": disable at boot as well as stopping it
            await ubusCall('openwrt.services', 'init_action', { name: 'watchcat', action: 'disable' }).catch(() => initRun('/etc/init.d/watchcat', 'disable'));
            await initRun('/etc/init.d/watchcat', 'stop');
            toast('Watchcat disabled');
          }
        } catch (error) { toast(`Could not save: ${error.message}`); }
        load();
      };
    };
    await load();
  });
}
