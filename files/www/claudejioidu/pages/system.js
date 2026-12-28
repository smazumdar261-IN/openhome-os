// System pages: admin, leds, firmware, software, log, processes, doctor, ping, terminal
import { ubusCall, uciGet, uciSet, uciAdd, uciCommit, fileRead, fileExec } from '../ubus.js?v=11';
import { esc, ic, head, panel, row, inp, sel, tg, tiles, kv, adv, seg, tbl, bd, fmtBytes, toast, openModal } from '../ui.js?v=9';
import { safeCall, safeUci, findWanInterface, getWirelessStatus, confirmModal, POLL_MODES, getPollingMode, setPollingMode, getPollingProfile } from './shared.js?v=19';

const EXTRA_PKG_META = {
  'https-dns-proxy': { desc: 'Encrypted DNS (DoH) helper used by DNS presets and NextDNS.', cfg: 'DNS & Ad Blocking', href: '#dns' },
  'adblock-fast': { desc: 'Blocks ad and tracker domains with local block lists.', cfg: 'Network Protection', href: '#aiprotect' },
  'luci-app-adblock-fast': { desc: 'LuCI settings page for adblock-fast block lists.', cfg: 'Open LuCI page', href: '/cgi-bin/luci/admin/services/adblock-fast', luci: true, uiOnly: true },
  'mwan3': { desc: 'Multi-WAN failover and load balancing.', cfg: 'Dual WAN', href: '#dualwan' },
  'banip': { desc: 'Blocks malicious IP addresses with nftables sets.', cfg: 'Network Protection', href: '#aiprotect' },
  'miniupnpd-nftables': { desc: 'UPnP and NAT-PMP port mapping for games and consoles.', cfg: 'UPnP settings', href: '#security' },
  'minidlna': { desc: 'DLNA media server for TVs and players.', cfg: 'USB & DLNA', href: '#usb' },
};

function getSidFromStorage() {
  try { return sessionStorage.getItem('untangled-session') || ''; } catch { return ''; }
}

// Icon buttons. Every one carries title (hover tooltip) and aria-label (screen readers).
const svg = (d) => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
const SX = {
  save: svg('<path d="M5 3h11l5 5v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z"/><path d="M7 3v5h8V3M7 21v-7h10v7"/>'),
  download: svg('<path d="M12 3v12m-5-5 5 5 5-5M5 21h14"/>'),
  restore: svg('<rect x="3" y="3" width="18" height="5" rx="1"/><path d="M5 8v11a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8"/><path d="M12 18v-7m-3 3 3-3 3 3"/>'),
  flash: svg('<path d="M13 2 4 14h7l-1 8 10-12h-7Z"/>'),
  warn: svg('<path d="M12 3 2 21h20Z"/><path d="M12 10v5M12 18h.01"/>'),
  power: svg('<path d="M12 3v9"/><path d="M6.4 6.6a8 8 0 1 0 11.2 0"/>'),
  refresh: svg('<path d="M20 12a8 8 0 1 1-2.5-5.8"/><path d="M20 4v5h-5"/>'),
  plus: svg('<path d="M12 5v14M5 12h14"/>'),
  play: svg('<path d="M7 4v16l13-8Z"/>'),
  route: svg('<circle cx="6" cy="19" r="2"/><circle cx="18" cy="5" r="2"/><path d="M8 19h8a3 3 0 0 0 0-6H8a3 3 0 0 1 0-6h8"/>'),
  trash: svg('<path d="M4 7h16"/><path d="M9 7V4.5h6V7"/><path d="M6 7l1 13a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1l1-13"/><path d="M10 11v6M14 11v6"/>'),
  kill: svg('<path d="M8 2.5h8L21.5 8v8L16 21.5H8L2.5 16V8Z"/><path d="m9 9 6 6M15 9l-6 6"/>'),
  verifyFlash: svg('<path d="M12 2.5 4 5.5v6c0 5 3.4 8.6 8 10 4.6-1.4 8-5 8-10v-6Z"/><path d="m12.9 7.5-3.4 4.8h3l-.9 4.2 3.4-4.8h-3Z"/>'),
  reset: svg('<path d="M3 12a9 9 0 1 0 2.8-6.5"/><path d="M3 4v5h5"/><path d="M12 8v4.5M12 16h.01"/>'),
  gear: svg('<circle cx="12" cy="12" r="3"/><path d="M12 2v3m0 14v3M2 12h3m14 0h3M5 5l2 2m10 10 2 2M19 5l-2 2M7 17l-2 2"/>'),
  moon: svg('<path d="M20 15A8.5 8.5 0 0 1 9 4a8.5 8.5 0 1 0 11 11Z"/>'),
  sun: svg('<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M19 5l-1.5 1.5m-11 11L5 19"/>'),
  openSettings: svg('<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/><path d="M17 13h4v4"/><path d="M21 13l-5 5"/>'),
};
const tip = (label) => `title="${esc(label)}" aria-label="${esc(label)}"`;
// Status text with a soft glow (no button-style box).
const st = (text, kind) => `<span class="sx-st sx-st-${kind}">${text}</span>`;
const ib = (icon, label, { cls = '', attrs = '', text = '' } = {}) =>
  `<button type="button" class="btn sx-ib ${cls}" ${tip(label)} ${attrs}>${SX[icon]}${text ? `<span>${text}</span>` : ''}</button>`;

export function registerSystemPages(register) {
  // Every System page renders inside its own .sysx box, so the styles cannot leak to other tabs.
  const add = register;
  register = (id, page) => add(id, (view, ctx) => {
    const box = document.createElement('div');
    box.className = `sysx sx-${id}`;
    view.replaceChildren(box);
    return page(box, ctx);
  });
  // 1. ADMINISTRATION
  register('admin', async (el, ctx) => {
    const load = async () => {
      const [sysCfg, dbCfg] = await Promise.all([safeUci('system'), safeUci('dropbear')]);
      if (!ctx.alive()) return;
      const sysEntry = Object.entries(sysCfg).find(([, v]) => v?.['.type'] === 'system');
      const s = sysEntry?.[1] || {};
      const ntpServers = Array.isArray(sysCfg.ntp?.server) ? sysCfg.ntp.server.join(', ') : (sysCfg.ntp?.server || '0.openwrt.pool.ntp.org');
      const dbEntry = Object.entries(dbCfg).find(([, v]) => v?.['.type'] === 'dropbear');
      const d = dbEntry?.[1] || {};

      el.innerHTML = `${head('Administration', 'Set router identity, timezone, root password, and SSH access.', 'System',
        `${ib('power', 'Reboot router', { cls: 'danger', attrs: 'id="adm-reb"', text: 'Reboot' })}`)}
        ${panel('System Identity & Time', `
          ${row('Router hostname', inp(s.hostname || 'OpenHome', 'OpenHome', 'text', 'id="ad-host"'))}
          ${row('Timezone', inp(s.zonename || 'Asia/Kolkata', 'Asia/Kolkata', 'text', 'id="ad-zn"'))}
          ${row('NTP time servers', inp(ntpServers, '0.openwrt.pool.ntp.org', 'text', 'id="ad-ntp"'))}
          <div class="form-actions">${ib('save', 'Save identity', { cls: 'sx-save js-sys-save', text: 'Save identity' })}</div>
        `)}
        ${panel('Router Password (root)', `
          ${row('New password', inp('', 'Enter new admin password', 'password', 'id="ad-p1" autocomplete="new-password"'))}
          ${row('Confirm password', inp('', 'Repeat password', 'password', 'id="ad-p2" autocomplete="new-password"'))}
          <div class="form-actions">${ib('save', 'Change password', { cls: 'sx-save', attrs: 'id="ad-pw-save"', text: 'Save password' })}</div>
        `)}
        ${panel('SSH Access (Dropbear)', !dbEntry ? `<p class="hint">Dropbear SSH section not present in UCI.</p>` : `
          <p class="hint" style="margin:0 0 10px">SSH is for advanced repairs. Most changes can be made in this app.</p>
          ${adv('Advanced SSH options', `
            ${row('Allow password authentication', tg(String(d.PasswordAuth ?? 'on') !== 'off' && String(d.PasswordAuth ?? '1') !== '0', 'Password login enabled', 'SSH Password Auth', 'id="ad-sshpw"'))}
            ${row('SSH TCP port', inp(d.Port || '22', '22', 'number', 'id="ad-port" min="1" max="65535" style="max-width:130px"'))}
          `)}
          <div class="form-actions">${ib('save', 'Save SSH settings', { cls: 'sx-save', attrs: 'id="ad-ssh-save"', text: 'Save SSH settings' })}</div>
        `)}
        ${(() => {
          const pp = getPollingProfile();
          return panel('Dashboard Polling Profile', `
            ${row('Refresh cadence', sel(POLL_MODES, pp.mode, 'id="ad-poll" style="max-width:240px"'), `Active preset: <b>${esc(pp.label)}</b> (hardware tier: <code>${esc(pp.tier)}</code>). Overview every ${pp.overviewMs / 1000}s · Client live every ${pp.clientLiveMs / 1000}s · Slow checks every ${pp.slowMs / 1000}s.`)}
          `);
        })()}`;

      el.querySelector('#ad-poll')?.addEventListener('change', (e) => {
        setPollingMode(e.target.value);
        const pp = getPollingProfile();
        toast(`Polling profile set to ${pp.label} (${pp.overviewMs / 1000}s refresh)`);
        load();
      });

      el.querySelector('#adm-reb').onclick = () => confirmModal('Reboot router?', 'Wi-Fi and internet connectivity will pause for ~60 seconds while the router restarts.', 'Reboot now', true, async () => {
        await ubusCall('system', 'reboot', {});
        toast('Router is rebooting…');
      });
      el.querySelector('.js-sys-save').onclick = async (e) => {
        const b = e.currentTarget;
        b.disabled = true;
        try {
          if (sysEntry?.[0]) {
            await uciSet('system', sysEntry[0], {
              hostname: el.querySelector('#ad-host').value.trim() || 'OpenHome',
              zonename: el.querySelector('#ad-zn').value.trim() || 'UTC',
            });
          }
          const ntp = el.querySelector('#ad-ntp').value.split(/[,\s]+/).map((x) => x.trim()).filter(Boolean);
          if (sysCfg.ntp && ntp.length) await uciSet('system', 'ntp', { server: ntp });
          await uciCommit('system');
          await fileExec('/etc/init.d/system', ['restart']).catch(() => null);
          toast('System settings saved');
          load();
        } catch (err) {
          toast(`Failed: ${err.message}`);
          b.disabled = false;
        }
      };
      el.querySelector('#ad-pw-save').onclick = async (e) => {
        const p1 = el.querySelector('#ad-p1').value;
        const p2 = el.querySelector('#ad-p2').value;
        if (p1.length < 4) { toast('Password must be at least 4 characters'); return; }
        if (p1 !== p2) { toast('Passwords do not match'); return; }
        const b = e.currentTarget;
        b.disabled = true;
        try {
          await ubusCall('luci', 'setPassword', { username: 'root', password: p1 })
            .catch(() => ubusCall('rpc-sys', 'password_set', { user: 'root', password: p1 }));
          el.querySelector('#ad-p1').value = '';
          el.querySelector('#ad-p2').value = '';
          toast('Root password updated');
        } catch (err) {
          toast(`Password update failed: ${err.message}`);
        } finally {
          b.disabled = false;
        }
      };
      el.querySelector('#ad-ssh-save')?.addEventListener('click', async (e) => {
        if (!dbEntry) return;
        const b = e.currentTarget;
        b.disabled = true;
        try {
          await uciSet('dropbear', dbEntry[0], {
            PasswordAuth: el.querySelector('#ad-sshpw').checked ? 'on' : 'off',
            Port: el.querySelector('#ad-port').value.trim() || '22',
          });
          await uciCommit('dropbear');
          await fileExec('/etc/init.d/dropbear', ['restart']).catch(() => null);
          toast('SSH settings updated');
        } catch (err) {
          toast(`Failed: ${err.message}`);
        } finally {
          b.disabled = false;
        }
      });
    };
    await load();
  });

  // 2. LED CONTROL
  register('leds', async (el, ctx) => {
    const load = async () => {
      const [ledRes, sysCfg, jioCfg] = await Promise.all([
        safeCall('openwrt.services', 'led_list'),
        safeUci('system'),
        safeUci('openhome'),
      ]);
      if (!ctx.alive()) return;
      const autoLed = (jioCfg?.led?.mode || 'auto') !== 'manual';
      const uciLeds = Object.entries(sysCfg).filter(([, v]) => v?.['.type'] === 'led').map(([id, v]) => ({ id, sysfs: v.sysfs || id, name: v.name || id, trigger: v.trigger || 'default-on' }));
      const apiLeds = Array.isArray(ledRes?.leds) ? ledRes.leds : [];
      const list = apiLeds.length ? apiLeds.map((l) => {
        const match = uciLeds.find((u) => u.sysfs === l.name || u.name === l.name);
        return {
          id: match?.id || l.name,
          name: l.name,
          sysfs: l.name,
          trigger: l.active_trigger || match?.trigger || 'none',
          triggers: Array.isArray(l.triggers) && l.triggers.length ? l.triggers.map((t) => [t, t]) : [['default-on', 'Always On'], ['none', 'Off'], ['netdev', 'Network'], ['timer', 'Blink'], ['heartbeat', 'Heartbeat']],
          hasUci: Boolean(match),
        };
      }) : uciLeds.map((u) => ({ ...u, triggers: [['default-on', 'Always On'], ['none', 'Off'], ['netdev', 'Network'], ['timer', 'Blink'], ['heartbeat', 'Heartbeat']], hasUci: true }));
      const allOff = list.length > 0 && list.every((l) => l.trigger === 'none');

      el.innerHTML = `${head('LED Indicators', 'Automatic Internet/DNS status colors by default, or customize and disable LEDs manually anytime.', 'System',
        `${ib(allOff ? 'sun' : 'moon', allOff ? 'Turn all LEDs on' : 'Night mode: all LEDs off', { cls: allOff ? 'primary' : '', attrs: 'id="led-all"' })}`)}
        ${panel('Automatic Internet & DNS Status LED', `
          ${row('Auto status LED (Internet & DNS)', tg(autoLed, autoLed ? 'Auto (Green / Yellow / Red)' : 'Manual', 'Auto Internet & DNS status LED', 'id="led-auto"'), 'Default On: Green when Internet & DNS work, Yellow when DNS has an issue (if hardware supports yellow or Red+Green), and Red when Internet is down. Changing Night Mode or triggers below switches to Manual.')}
        `)}
        ${tbl(
          [['LED', '1.4fr'], ['Sysfs / Device', '1.4fr'], ['Trigger mode', '210px']],
          list.map((l) => [
            `<b>${esc(l.name)}</b>`,
            `<span class="mono">${esc(l.sysfs || '—')}</span>`,
            sel(l.triggers, l.trigger, `data-led-id="${esc(l.id)}" data-led-sysfs="${esc(l.sysfs)}"`),
          ]),
          'No configurable LED entries exposed by this board.'
        )}`;

      const setLedMode = async (mode) => {
        if (jioCfg?.led) {
          await uciSet('openhome', 'led', { mode });
        } else {
          await uciAdd('openhome', 'led', 'led', { mode }).catch(() => uciSet('openhome', 'led', { mode }));
        }
        await uciCommit('openhome');
      };

      const setLedTrigger = async (id, sysfs, trigger) => {
        const u = uciLeds.find((x) => x.id === id || x.sysfs === sysfs);
        if (u) {
          await uciSet('system', u.id, { trigger });
        } else {
          const secName = `led_${sysfs.replace(/[^a-zA-Z0-9_]/g, '_')}`;
          await uciSet('system', secName, { sysfs, name: sysfs, trigger, default: trigger === 'none' ? '0' : '1' })
            .catch(() => uciAdd('system', 'led', secName, { sysfs, name: sysfs, trigger }));
        }
        await uciCommit('system');
      };

      const ledAutoEl = el.querySelector('#led-auto');
      if (ledAutoEl) {
        ledAutoEl.onchange = async () => {
          const nextMode = ledAutoEl.checked ? 'auto' : 'manual';
          await setLedMode(nextMode);
          await safeCall('openwrt.services', 'led_apply', {});
          toast(nextMode === 'auto' ? 'Auto Internet & DNS status LED enabled' : 'Switched to manual LED triggers');
          load();
        };
      }

      el.querySelectorAll('[data-led-id]').forEach((s) => {
        s.onchange = async () => {
          await setLedMode('manual');
          await setLedTrigger(s.dataset.ledId, s.dataset.ledSysfs, s.value);
          await safeCall('openwrt.services', 'led_apply', {});
          toast(`LED ${s.dataset.ledSysfs} set to ${s.value} (Manual mode)`);
          load();
        };
      });
      el.querySelector('#led-all').onclick = async () => {
        const nextTrig = allOff ? 'default-on' : 'none';
        await setLedMode('manual');
        for (const l of list) await setLedTrigger(l.id, l.sysfs, nextTrig);
        await safeCall('openwrt.services', 'led_apply', {});
        toast(allOff ? 'All LEDs turned on (Manual mode)' : 'Night mode enabled (LEDs off)');
        load();
      };
    };
    await load();
  });

  // 3. FIRMWARE & BACKUP
  register('firmware', async (el, ctx) => {
    let fwFile = null, bkFile = null, otaBusy = false;

    const shortSha = (s) => (!s || s === 'local' || s.length <= 10) ? (s || '—') : s.slice(0, 7);
    const fmtAgo = (ts) => {
      if (!ts) return 'Never checked';
      const d = Math.max(0, Math.round(Date.now() / 1000 - ts));
      if (d < 60) return `${d}s ago`;
      if (d < 3600) return `${Math.floor(d / 60)}m ago`;
      if (d < 86400) return `${Math.floor(d / 3600)}h ago`;
      return new Date(ts * 1000).toLocaleString();
    };

    const renderOtaSection = (ota) => {
      if (!ota || ota.ok === false) return '<div class="hint">Auto-updater backend status is unavailable on this build.</div>';
      const updBadge = ota.running
        ? st('Updating…', 'warn')
        : ota.legacy_layout
          ? st('Sync repo needed', 'warn')
          : ota.update_available
            ? st('Update available', 'warn')
            : ota.last_status === 'error'
              ? st('Check failed', 'bad')
              : ota.remote_sha
                ? st('Up to date', 'good')
                : st('Ready', 'good');
      const repoUrl = `https://github.com/${ota.repo || 'smazumdar261-IN/openhome-os'}`;
      const canInstall = !ota.running && !ota.legacy_layout && Boolean(ota.remote_sha);
      return `
        <div class="kv-grid" style="margin-bottom:14px">
          ${kv([
            ['GitHub Repository', `<a href="${esc(repoUrl)}" target="_blank" rel="noopener" class="mono">${esc(ota.repo || 'smazumdar261-IN/openhome-os')} (${esc(ota.branch || 'main')})</a>`],
            ['Status', `${updBadge}${ota.message ? ` <span class="hint" style="margin-left:8px">${esc(ota.message)}</span>` : ''}`],
            ['Installed Build', `<span class="mono">${esc(ota.installed_version || 'unknown')}</span> <span class="hint">(commit: <code>${esc(shortSha(ota.local_sha))}</code>)</span>`],
            ['GitHub Head', `<span class="mono">${esc(shortSha(ota.remote_sha))}</span> <span class="hint">· Checked ${esc(fmtAgo(ota.last_check))}</span>`],
          ])}
        </div>
        ${row('Automatic GitHub updates', tg(Boolean(ota.auto_update), ota.auto_update ? 'On' : 'Off', 'Toggle automatic GitHub updates', 'id="ota-auto"'), 'When enabled, this router checks GitHub on schedule and installs new pushes automatically while keeping your settings and credentials.')}
        ${row('Check schedule', sel([['6h', 'Every 6 hours (Recommended)'], ['12h', 'Every 12 hours'], ['daily', 'Once daily (04:00)']], ota.schedule || '6h', 'id="ota-sched"'), 'Uses a lightweight commit check; downloads an archive only when a new commit is pushed.')}
        <div class="acts2" style="margin-top:12px;gap:10px;flex-wrap:wrap">
          ${ib('refresh', 'Check GitHub for updates', { cls: '', attrs: `id="ota-check"${ota.running ? ' disabled' : ''}`, text: 'Check GitHub Now' })}
          ${ib('download', 'Install latest commit from GitHub', { cls: ota.update_available ? 'primary' : '', attrs: `id="ota-apply"${canInstall ? '' : ' disabled'}`, text: ota.update_available ? 'Update Now' : 'Re-sync Latest' })}
          ${ib('restore', 'Restore previous OpenHome OS snapshot', { cls: '', attrs: `id="ota-rollback"${ota.has_rollback && !ota.running ? '' : ' disabled'}`, text: 'Rollback Previous' })}
        </div>
        ${adv('How GitHub auto-updates work', `
          <p style="margin:0 0 8px">Every push to the <code>${esc(ota.branch || 'main')}</code> branch of <code>${esc(ota.repo || 'smazumdar261-IN/openhome-os')}</code> updates the branch commit hash. Routers check that hash cleanly via <code>git-upload-pack</code> (no API rate limits).</p>
          <p style="margin:0">When a new commit is detected, the router saves a rollback snapshot (<code>/etc/openhome/previous.tar.gz</code>), downloads the archive, runs <code>openhome-os-smazumdar261-IN.sh --no-packages</code> (preserving <code>/etc/config/*</code> and credentials), and reloads the dashboard automatically.</p>
        `)}`;
    };

    const [board, otaInit] = await Promise.all([
      safeCall('system', 'board'),
      safeCall('openhome', 'ota_status'),
    ]);
    if (!ctx.alive()) return;
    let curOta = otaInit || {};

    el.innerHTML = `${head('Firmware & Backup', 'Configure automatic GitHub OpenHome OS updates, back up router settings, or flash sysupgrade firmware.', 'System')}
      ${tiles([
        ['Hardware model', board?.model || 'OpenHome Router', board?.board_name || ''],
        ['Firmware release', board?.release?.version || 'OpenHome OS', board?.release?.target || ''],
        ['Kernel version', board?.kernel || '—', 'Linux kernel'],
      ])}
      ${panel('OpenHome OS GitHub Auto-Updates', `<div id="ota-slot">${renderOtaSection(curOta)}</div>`, bd(curOta?.auto_update ? 'Auto On' : 'Manual'))}
      ${panel('Configuration Backup & Restore', `
        <p class="hint" style="margin:0 0 14px">Save all files in <code>/etc/config</code> and router settings to a portable <code>.tar.gz</code> archive before major changes.</p>
        <div class="acts2" style="margin-bottom:16px">
          ${ib('download', 'Download backup archive', { cls: 'primary', attrs: 'id="fw-dl"' })}
        </div>
        <label class="drop" id="bk-drop">
          <input type="file" id="bk-file" accept=".tar.gz,.tgz" hidden>
          <b id="bk-lbl">Click or drop backup <code>.tar.gz</code> to restore</b>
          <span>Router will unpack config files and reboot automatically</span>
        </label>
        <div class="form-actions">${ib('restore', 'Restore backup', { cls: 'danger sx-restore', attrs: 'id="bk-go" disabled', text: 'Restore' })}</div>
      `)}
      ${panel('Flash New Firmware (Sysupgrade)', `
        <label class="drop" id="fw-drop">
          <input type="file" id="fw-file" accept=".bin,.img,.itb,.trx,.gz" hidden>
          <b id="fw-lbl">Choose or drop OpenWrt sysupgrade image</b>
          <span>Image integrity will be verified before flashing starts</span>
        </label>
        <div style="margin-top:12px">${row('Keep current settings and packages', tg(true, 'Preserve /etc/config', 'Keep settings', 'id="fw-keep"'))}</div>
        <div class="form-actions">${ib('verifyFlash', 'Verify and flash image', { cls: 'danger sx-flash', attrs: 'id="fw-go" disabled', text: 'Verify &amp; flash' })}</div>
      `)}
      ${panel('Danger Zone', `
        <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap">
          <div><b>Factory Reset</b><div class="hint" style="margin:2px 0 0">Erases all custom Wi-Fi names, passwords, and packages, restoring defaults.</div></div>
          ${ib('reset', 'Erase all and factory reset', { cls: 'danger sx-reset', attrs: 'id="fw-reset"', text: 'Factory reset' })}
        </div>
      `)}`;

    const bindOtaHandlers = () => {
      const slot = el.querySelector('#ota-slot');
      if (!slot) return;
      const refreshOta = (next) => {
        curOta = next || curOta;
        slot.innerHTML = renderOtaSection(curOta);
        bindOtaHandlers();
      };
      const pollUntilDone = async (actionLabel) => {
        if (otaBusy) return;
        otaBusy = true;
        for (let i = 0; i < 40; i++) {
          await new Promise((r) => setTimeout(r, 1500));
          if (!ctx.alive()) { otaBusy = false; return; }
          const stRes = await safeCall('openhome', 'ota_status').catch(() => null);
          if (stRes) {
            curOta = stRes;
            slot.innerHTML = renderOtaSection(curOta);
            if (!stRes.running) {
              otaBusy = false;
              bindOtaHandlers();
              toast(stRes.last_status === 'error' ? (stRes.message || `${actionLabel} failed`) : `${actionLabel} complete — reloading dashboard…`);
              if (stRes.last_status === 'updated' || actionLabel === 'Rollback') {
                setTimeout(() => location.reload(), 1200);
              }
              return;
            }
          }
        }
        otaBusy = false;
        bindOtaHandlers();
      };

      const autoEl = el.querySelector('#ota-auto');
      if (autoEl) {
        autoEl.onchange = async () => {
          autoEl.disabled = true;
          try {
            const res = await ubusCall('openhome', 'ota_config', { auto_update: autoEl.checked });
            refreshOta(res);
            toast(res.auto_update ? 'Automatic GitHub updates enabled' : 'Automatic GitHub updates paused');
          } catch (err) {
            toast(`Failed: ${err.message}`);
            autoEl.disabled = false;
          }
        };
      }
      const schedEl = el.querySelector('#ota-sched');
      if (schedEl) {
        schedEl.onchange = async () => {
          schedEl.disabled = true;
          try {
            const res = await ubusCall('openhome', 'ota_config', { schedule: schedEl.value });
            refreshOta(res);
            toast('Update check schedule saved');
          } catch (err) {
            toast(`Failed: ${err.message}`);
            schedEl.disabled = false;
          }
        };
      }
      const chkBtn = el.querySelector('#ota-check');
      if (chkBtn) {
        chkBtn.onclick = async () => {
          chkBtn.disabled = true;
          try {
            const res = await ubusCall('openhome', 'ota_check', {});
            refreshOta(res);
            toast(res.update_available ? 'New GitHub commit available!' : (res.message || 'Checked GitHub'));
          } catch (err) {
            toast(`Check failed: ${err.message}`);
            chkBtn.disabled = false;
          }
        };
      }
      const appBtn = el.querySelector('#ota-apply');
      if (appBtn) {
        appBtn.onclick = () => confirmModal(
          'Install OpenHome OS from GitHub?',
          `Download and apply commit ${shortSha(curOta.remote_sha)} from ${curOta.repo || 'smazumdar261-IN/openhome-os'} (${curOta.branch || 'main'})? Existing router configs and credentials are preserved, and a rollback snapshot is saved first.`,
          'Download & Install',
          false,
          async () => {
            await ubusCall('openhome', 'ota_apply', {});
            toast('Downloading update from GitHub…');
            pollUntilDone('GitHub update');
          }
        );
      }
      const rbBtn = el.querySelector('#ota-rollback');
      if (rbBtn) {
        rbBtn.onclick = () => confirmModal(
          'Rollback to previous OpenHome OS?',
          'Restore custom OpenHome OS UI and backend files from the saved previous snapshot?',
          'Rollback Now',
          true,
          async () => {
            await ubusCall('openhome', 'ota_rollback', {});
            toast('Restoring previous OpenHome OS snapshot…');
            pollUntilDone('Rollback');
          }
        );
      }
    };
    bindOtaHandlers();

    el.querySelector('#fw-dl').onclick = async (e) => {
      const b = e.currentTarget;
      b.disabled = true;
      try {
        const tmp = '/tmp/untangled-backup.tar.gz';
        const res = await fileExec('sysupgrade', ['-b', tmp]);
        if (res?.code && res.code !== 0) throw new Error(res.stderr || `sysupgrade exited ${res.code}`);
        const form = new URLSearchParams({ sessionid: getSidFromStorage(), path: tmp, filename: `openhome-backup-${new Date().toISOString().slice(0, 10)}.tar.gz` });
        const dl = await fetch('/cgi-bin/cgi-download', { method: 'POST', body: form });
        if (!dl.ok) throw new Error(`HTTP ${dl.status}`);
        const blob = await dl.blob();
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = form.get('filename');
        a.click();
        URL.revokeObjectURL(url);
        toast('Backup downloaded');
      } catch (err) {
        toast(`Backup failed: ${err.message}`);
      } finally { b.disabled = false; }
    };

    const uploadToTmp = async (file, path) => {
      const fd = new FormData();
      fd.append('sessionid', getSidFromStorage());
      fd.append('filename', path);
      fd.append('filedata', file);
      const r = await fetch('/cgi-bin/cgi-upload', { method: 'POST', body: fd });
      if (!r.ok) throw new Error(`Upload failed (HTTP ${r.status})`);
      return r.json();
    };

    el.querySelector('#bk-file').onchange = (e) => {
      bkFile = e.target.files?.[0] || null;
      if (bkFile) {
        el.querySelector('#bk-lbl').textContent = `${bkFile.name} (${fmtBytes(bkFile.size)})`;
        el.querySelector('#bk-go').disabled = false;
      }
    };
    el.querySelector('#bk-go').onclick = () => bkFile && confirmModal('Restore backup archive?', 'Router settings will be overwritten and the device will reboot.', 'Restore & Reboot', true, async () => {
      await uploadToTmp(bkFile, '/tmp/untangled-restore.tar.gz');
      const r = await fileExec('sysupgrade', ['-r', '/tmp/untangled-restore.tar.gz']).catch(() => null)
        || await safeCall('openwrt.services', 'term_exec', { cmd: 'sysupgrade -r /tmp/untangled-restore.tar.gz' });
      if (r?.code && r.code !== 0) throw new Error(r.stderr || r.output || 'Restore failed');
      await safeCall('system', 'reboot');
      toast('Backup restored; router rebooting…');
    });

    el.querySelector('#fw-file').onchange = (e) => {
      fwFile = e.target.files?.[0] || null;
      if (fwFile) {
        el.querySelector('#fw-lbl').textContent = `${fwFile.name} (${fmtBytes(fwFile.size)})`;
        el.querySelector('#fw-go').disabled = false;
      }
    };
    el.querySelector('#fw-go').onclick = () => fwFile && confirmModal('Flash firmware image?', `Flash "${fwFile.name}"? Do NOT unplug power during the upgrade.`, 'Start Flash', true, async () => {
      await uploadToTmp(fwFile, '/tmp/firmware.img');
      const chk = await ubusCall('rpc-sys', 'upgrade_test', {});
      if (chk?.code && chk.code !== 0) throw new Error(chk.stderr || chk.stdout || 'Invalid firmware image');
      const keep = el.querySelector('#fw-keep').checked;
      await ubusCall('rpc-sys', 'upgrade_start', { keep });
      toast('Firmware flash started — wait 2–3 minutes before reconnecting.');
    });

    el.querySelector('#fw-reset').onclick = () => confirmModal('Factory Reset Router?', 'ALL custom settings, Wi-Fi keys, and data will be permanently erased.', 'Factory Reset', true, async () => {
      await ubusCall('rpc-sys', 'factory', {}).catch(() => safeCall('openwrt.services', 'term_exec', { cmd: 'firstboot -y && reboot' }));
      toast('Factory reset initiated…');
    });
  });

  // 4. SOFTWARE PACKAGES
  register('software', async (el, ctx) => {
    let pm = 'opkg';
    let pkgs = [];
    let q = '';
    let extraPkgs = [];
    const NOTABLE = new Set(['adguardhome', 'adblock', 'banip', 'tailscale', 'sqm-scripts', 'mwan3', 'ksmbd-server', 'minidlna', 'wireguard-tools', 'watchcat']);

    const load = async () => {
      let r = await safeCall('openwrt.services', 'term_exec', { cmd: 'opkg list-installed' })
        || await fileExec('opkg', ['list-installed']).catch(() => null);
      const outOpkg = r?.output || r?.stdout || '';
      if ((r?.ok || r?.code === 0) && outOpkg.trim()) {
        pm = 'opkg';
        pkgs = outOpkg.trim().split('\n').map((l) => {
          const [name, version] = l.split(' - ');
          return { name: (name || '').trim(), version: (version || '').trim(), notable: NOTABLE.has((name || '').trim()) };
        });
      } else {
        r = await safeCall('openwrt.services', 'term_exec', { cmd: 'apk info -v' })
          || await fileExec('apk', ['info', '-v']).catch(() => null);
        const outApk = r?.output || r?.stdout || '';
        if ((r?.ok || r?.code === 0) && outApk.trim()) {
          pm = 'apk';
          pkgs = outApk.trim().split('\n').map((l) => ({ name: l.trim(), version: 'installed', notable: [...NOTABLE].some((n) => l.startsWith(n)) }));
        }
      }
      const extraRes = await safeCall('openhome', 'extra_pkgs_status');
      extraPkgs = Array.isArray(extraRes?.packages) ? extraRes.packages : [];
      if (!ctx.alive()) return;

      const paint = () => {
        const list = [...pkgs]
          .filter((p) => !q || p.name.toLowerCase().includes(q.toLowerCase()))
          .sort((a, b) => (Number(b.notable) - Number(a.notable)) || a.name.localeCompare(b.name));

        el.innerHTML = `${head('Software & Packages', `Install, update, or remove router add-on packages using ${pm}.`, 'System',
          `${ib('refresh', 'Update package lists', { attrs: 'id="sw-upd"' })}`)}
          ${panel('Install Package', `
            <div style="display:flex;gap:10px;flex-wrap:wrap">
              ${inp('', 'Package name (e.g. sqm-scripts, tailscale, mwan3)', 'text', 'id="sw-name" style="flex:1;min-width:220px"')}
              ${ib('plus', 'Install package', { cls: 'primary', attrs: 'id="sw-inst"' })}
            </div>
          `)}
          ${panel('Extra Feature Packages', `
            <p class="sx-desc" style="margin:0 0 8px">Status and quick controls for these 7 optional packages. <b>conntrack</b> is not listed because Client Monitor uses it in the background.</p>
            ${extraPkgs.length ? extraPkgs.map((pk) => {
              const meta = EXTRA_PKG_META[pk.id] || {};
              const luciReady = extraPkgs.some((p) => p.id === 'luci-app-adblock-fast' && p.installed);
              let stateBadge;
              if (!pk.installed) stateBadge = st('Not installed', 'warn');
              else if (pk.ui_only) stateBadge = st('Installed', 'good');
              else if (pk.state === 'running') stateBadge = st('Running', 'good');
              else if (pk.state === 'enabled') stateBadge = st('Enabled', 'good');
              else stateBadge = st('Installed · Off', 'warn');
              const toggle = pk.ui_only ? '' : tg(pk.enabled, pk.enabled ? 'On' : 'Off', `Toggle ${pk.id}`, `data-extra-toggle="${esc(pk.id)}"${pk.installed ? '' : ' disabled'}`);
              const cfgLink = meta.href
                ? (meta.luci && !luciReady
                    ? '<span class="hint">Install luci-app-adblock-fast to configure</span>'
                    : `<a class="btn sx-ib" ${tip(meta.luci ? 'Open LuCI settings page' : `Open ${meta.cfg || 'feature'} settings`)} href="${esc(meta.href)}"${meta.luci ? ' target="_blank" rel="noopener"' : ''}>${SX.openSettings}</a>`)
                : '';
              return `<div class="form-row sx-pkg-row">
                <div class="lbl"><b>${esc(pk.id)}</b><p class="sx-desc">${esc(meta.desc || '')}</p></div>
                <div style="display:flex;align-items:center;justify-content:flex-end;gap:10px;flex-wrap:wrap">${stateBadge}${toggle}${cfgLink}</div>
              </div>`;
            }).join('') : '<div class="empty">Extra package status is not available. Reload the page.</div>'}
          `, bd(`${extraPkgs.filter((p) => p.installed).length} / ${extraPkgs.length || 7} installed`))}
          <div class="cm-bar">
            <div class="cm-grp"><span class="badge">${pkgs.length} installed (${pm})</span></div>
            <div class="cm-grp"><input type="search" class="cm-search" id="sw-q" title="Filter packages" aria-label="Filter packages" placeholder="Filter packages…" value="${esc(q)}"></div>
          </div>
          ${tbl(
            [['Package', '1.8fr'], ['Version', '1.4fr'], ['Category', '130px'], ['', '64px']],
            list.slice(0, 120).map((p) => [
              `<b>${esc(p.name)}</b>`,
              `<span class="mono">${esc(p.version)}</span>`,
              p.notable ? st('Recommended', 'good') : '<span class="hint">System</span>',
              ib('trash', 'Remove package', { cls: 'sx-del', attrs: `data-rm="${esc(p.name)}"` }),
            ]),
            'No installed packages found.'
          )}`;

        el.querySelectorAll('[data-extra-toggle]').forEach((inpEl) => {
          inpEl.onchange = async () => {
            const id = inpEl.dataset.extraToggle;
            const on = inpEl.checked;
            inpEl.disabled = true;
            try {
              const res = await safeCall('openhome', 'extra_pkgs_toggle', { id, on });
              if (!res?.ok) throw new Error(res?.error || 'Toggle failed');
              toast(`${id} ${on ? 'enabled' : 'disabled'}`);
            } catch (err) {
              inpEl.checked = !on;
              toast(`Could not change ${id}: ${err.message}`);
            }
            load();
          };
        });
        el.querySelector('#sw-q').oninput = (e) => { q = e.target.value; paint(); };
        el.querySelector('#sw-upd').onclick = async (e) => {
          e.currentTarget.disabled = true;
          toast(`Running ${pm} update…`);
          const res = await safeCall('openwrt.services', 'term_exec', { cmd: `${pm} update` })
            || await fileExec(pm, ['update']).catch(() => null);
          toast((res?.ok || res?.code === 0) ? 'Package feeds updated' : (res?.output || res?.stderr || 'Update failed (check internet/DNS)'));
          load();
        };
        el.querySelector('#sw-inst').onclick = async (e) => {
          const name = el.querySelector('#sw-name').value.trim();
          if (!name || /[^a-zA-Z0-9._+-]/.test(name)) { toast('Enter a valid package name'); return; }
          e.currentTarget.disabled = true;
          const cmd = pm === 'opkg' ? `opkg install ${name}` : `apk add ${name}`;
          const res = await safeCall('openwrt.services', 'term_exec', { cmd })
            || await fileExec(pm, cmd.split(' ').slice(1)).catch((err) => ({ code: 1, stderr: err.message }));
          toast((res?.ok || res?.code === 0) ? `Installed ${name}` : `Failed: ${res?.output || res?.stderr || 'error'}`);
          load();
        };
        el.querySelectorAll('[data-rm]').forEach((b) => {
          b.onclick = () => confirmModal('Remove package?', `Uninstall package "${b.dataset.rm}"?`, 'Uninstall', true, async () => {
            const cmd = pm === 'opkg' ? `opkg remove ${b.dataset.rm}` : `apk del ${b.dataset.rm}`;
            await safeCall('openwrt.services', 'term_exec', { cmd }) || await fileExec(pm, cmd.split(' ').slice(1));
            toast(`Removed ${b.dataset.rm}`);
            load();
          });
        });
      };
      paint();
    };
    await load();
  });

  // 5. SYSTEM LOG
  register('log', async (el, ctx) => {
    let q = '';
    let lines = [];
    const load = async () => {
      const ubusLog = await safeCall('log', 'read', { lines: 220 });
      let nextLines = Array.isArray(ubusLog?.log)
        ? ubusLog.log.map((e) => `${e.time ? `${new Date(e.time).toLocaleTimeString()} ` : ''}${e.msg || e.text || JSON.stringify(e)}`)
        : null;
      if (!nextLines) {
        const r = await fileExec('logread', ['-l', '220']).catch(() => null);
        nextLines = String(r?.stdout || '').trim().split('\n').filter(Boolean);
      }
      if (!ctx.alive()) return;
      lines = nextLines.reverse();
      const paint = () => {
        const filtered = lines.filter((l) => !q || l.toLowerCase().includes(q.toLowerCase()));
        el.innerHTML = `${head('System Log', 'Live kernel and daemon event messages from logread.', 'System',
          `<input type="search" class="cm-search" id="lg-q" title="Filter log entries" aria-label="Filter log entries" placeholder="Filter log entries…" value="${esc(q)}"> ${ib('refresh', 'Refresh log', { cls: 'primary', attrs: 'id="lg-ref"' })}`)}
          ${panel(`Recent entries (${filtered.length})`, `
            <div class="term">${filtered.length ? filtered.map((l) => {
              const cls = /err|fail|crit|panic/i.test(l) ? 'e' : /warn|timeout/i.test(l) ? 'w' : '';
              return `<div class="${cls}">${esc(l)}</div>`;
            }).join('') : 'No matching log lines.'}</div>
          `)}`;
        el.querySelector('#lg-q').oninput = (e) => { q = e.target.value; paint(); };
        el.querySelector('#lg-ref').onclick = load;
      };
      paint();
    };
    await load();
  });

  // 6. PROCESSES
  register('processes', async (el, ctx) => {
    let q = '';
    let procs = [];
    let hw = null;

    const hwCard = (h) => {
      const cores = Number(h.cores) || 4;
      const irqOn = !!h.irqbalance_enabled;
      const psOn = String(h.packet_steering) !== '0';
      const t = Number(h.temp_c) || 0;
      const tempPill = t > 0 ? bd(`${t.toFixed(1)} °C · ${h.temp_state}`, h.temp_severity) : bd('No sensor', 'warn');
      const irqStatus = irqOn
        ? (h.irqbalance_running ? `Running across ${cores} cores` : 'Enabled, but not running')
        : 'Off';
      const wdOk = !!h.watchdog_ok;
      const seen = h.last_alert_at ? new Date(h.last_alert_at * 1000).toLocaleString() : '';
      const mon = h.monitor_running
        ? `Monitor running every 30 seconds · warn at ${h.temp_warn} °C · reboot at ${h.temp_critical} °C${h.last_alert ? ` · last alert: ${h.last_alert}${seen ? ` (${seen})` : ''}` : ' · no alerts yet'}`
        : 'The hardware monitor is not running, so no alerts are sent.';

      return panel('CPU Load & Hardware Watchdog', `
        ${row('IRQ Balance (CPU Load Sharing)',
          `<div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap">${tg(irqOn, irqOn ? 'On' : 'Off', 'IRQ balance', 'id="hw-irq"')} <span class="hint" style="margin:0">${esc(irqStatus)}</span></div>`,
          'Distributes Wi-Fi and Ethernet interrupts across CPU cores so heavy traffic does not overload a single core.')}
        ${row('Packet Steering',
          `<div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap">${tg(psOn, psOn ? 'On' : 'Off', 'Packet steering', 'id="hw-ps"')} <span class="hint" style="margin:0">${psOn ? `On, mode ${esc(h.packet_steering)}` : 'Off'}</span></div>`,
          'Spreads software packet processing across CPU cores to keep SQM and downloads smooth.')}
        ${row('Hardware Freeze Watchdog',
          `<div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap">${bd(wdOk ? 'Active' : 'Off', wdOk ? 'good' : 'warn')} <span class="hint" style="margin:0">${wdOk ? `procd keeps /dev/watchdog alive, timeout ${Number(h.watchdog_timeout) || 30} s` : 'procd watchdog is not running'}</span></div>`,
          'OpenWrt procd feeds /dev/watchdog. If the system ever locks up, the hardware restarts the router by itself.')}
        ${row('SoC Temperature',
          `<div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap">${tempPill} <span class="hint" style="margin:0">${esc(h.temp_zone || 'hottest sensor')}</span></div>`,
          'Hottest chip sensor. Normal is below 70 °C, Warm is 70 to 79 °C, Critical is 80 °C and above.')}
        ${adv('Advanced ▾', `
          ${row('Steering mode', sel([['2', 'All CPUs (2) — recommended'], ['1', 'Standard (1)']], h.steering_mode, 'id="hw-mode"'), 'All CPUs (2) spreads network work across all 4 cores. It gives the best SQM and download speed. Standard (1) is the older, lighter mode. Keep All CPUs unless you see a problem.')}
          ${row('irqbalance run interval (seconds)', inp(h.interval, '10', 'number', 'id="hw-int" min="1" max="600" style="max-width:130px"'), 'How often irqbalance checks the interrupt load. Safe default is 10 seconds. A smaller value reacts faster but uses a little more CPU. Leave it alone unless you tune by hand.')}
          ${row('Deepest cache level', inp(h.deepest_cache, '2', 'number', 'id="hw-cache" min="1" max="10" style="max-width:130px"'), 'How far inside the CPU cache irqbalance places an interrupt. Safe default is 2 and it matches this router. Higher values help big servers, not a home router.')}
          ${row('Exclude CPUs', inp(h.banned_cpulist, 'e.g. 0,1 — empty uses all cores', 'text', 'id="hw-cpus"'), 'Cores that irqbalance must not use. Empty is correct for normal use. Fill it only when one core must stay free for another job.')}
          ${row('Exclude IRQs', inp(h.banirq, 'e.g. 45,46 — empty balances all', 'text', 'id="hw-irqs"'), 'Interrupt numbers that irqbalance must not move. Empty is correct. Add a number only when a device misbehaves after its interrupt moves.')}
          ${row('Debug logging', tg(!!h.debug, 'On', 'irqbalance debug', 'id="hw-dbg"'), 'Writes irqbalance decisions to the system log. Keep it off. Turn it on only to hunt a problem, then turn it off again.')}
          ${row('Warm alert temperature (°C)', inp(h.temp_warn, '75', 'number', 'id="hw-warn" min="60" max="90" style="max-width:130px"'), 'The monitor logs a warning above this temperature. Safe default is 75 °C. Do not go below 70 °C or the log fills on a hot day.')}
          ${row('Critical reboot temperature (°C)', inp(h.temp_critical, '85', 'number', 'id="hw-crit" min="70" max="100" style="max-width:130px"'), 'At this temperature the monitor logs an emergency alert and reboots the router to protect the chips. Safe default is 85 °C. Raise it only if your cooling is better than stock.')}
          <div class="form-actions">${ib('save', 'Save advanced settings', { cls: 'sx-save', attrs: 'id="hw-save"', text: 'Save advanced settings' })}</div>
          <p class="hint" style="margin:10px 0 0">${esc(mon)}</p>
        `)}
      `);
    };

    const load = async () => {
      const [r, h] = await Promise.all([
        safeCall('openwrt.services', 'proc_list'),
        safeCall('openhome', 'hw_status'),
      ]);
      hw = h || null;
      procs = Array.isArray(r?.processes) ? r.processes : Array.isArray(r) ? r : [];
      if (!procs.length) {
        const ps = await fileExec('ps', []).catch(() => null);
        procs = String(ps?.stdout || '').split('\n').slice(1).filter(Boolean).map((l) => {
          const m = l.trim().match(/^(\d+)\s+\S+\s+(\S+)\s+\S+\s+(.+)$/);
          return m ? { pid: m[1], vsz: m[2], cmd: m[3] } : null;
        }).filter(Boolean);
      }
      if (!ctx.alive()) return;
      const paint = () => {
        const list = procs.filter((p) => !q || `${p.pid} ${p.cmd || p.name}`.toLowerCase().includes(q.toLowerCase()));
        el.innerHTML = `${head('Running Processes', 'Watch CPU load, interrupt sharing and hardware health, then inspect active daemons.', 'System',
          `<input type="search" class="cm-search" id="pr-q" title="Filter processes" aria-label="Filter processes" placeholder="Filter PID or command…" value="${esc(q)}"> ${ib('refresh', 'Refresh processes', { attrs: 'id="pr-ref"' })}`)}
          ${hw ? hwCard(hw) : panel('CPU Load & Hardware Watchdog', `<p class="hint" style="margin:0">The hardware helper is not running. Reload the page after the setup script runs.</p>`)}
          ${tbl(
            [['PID', '80px'], ['Command / Daemon', '2fr'], ['Memory / State', '140px'], ['', '64px']],
            list.slice(0, 80).map((p) => [
              `<span class="mono">${esc(p.pid)}</span>`,
              `<span class="mono">${esc(p.cmd || p.name || '')}</span>`,
              `<span class="mono">${esc(p.vsz || p.mem || p.state || '—')}</span>`,
              Number(p.pid) > 10 ? ib('kill', 'Kill process', { cls: 'sx-del', attrs: `data-kil="${esc(p.pid)}"` }) : '',
            ]),
            'No running processes.'
          )}`;
        el.querySelector('#pr-q').oninput = (e) => { q = e.target.value; paint(); };
        el.querySelector('#pr-ref').onclick = load;

        const irqTg = el.querySelector('#hw-irq');
        if (irqTg) irqTg.onchange = async (e) => {
          const on = e.target.checked;
          const res = await safeCall('openhome', 'hw_set_irqbalance', { on });
          toast(res?.ok ? (on ? 'IRQ balance on' : 'IRQ balance off') : (res?.error || 'Could not change IRQ balance'));
          load();
        };
        const psTg = el.querySelector('#hw-ps');
        if (psTg) psTg.onchange = async (e) => {
          const on = e.target.checked;
          const res = await safeCall('openhome', 'hw_set_steering', { on, mode: Number(hw?.steering_mode) || 2 });
          toast(res?.ok ? (on ? 'Packet steering on' : 'Packet steering off') : (res?.error || 'Could not change packet steering'));
          load();
        };
        const hwSave = el.querySelector('#hw-save');
        if (hwSave) hwSave.addEventListener('click', async (ev) => {
          const b = ev.currentTarget;
          b.disabled = true;
          const res = await safeCall('openhome', 'hw_apply_advanced', {
            interval: Number(el.querySelector('#hw-int').value) || 10,
            deepest_cache: Number(el.querySelector('#hw-cache').value) || 2,
            banned_cpulist: el.querySelector('#hw-cpus').value.trim(),
            banirq: el.querySelector('#hw-irqs').value.trim(),
            debug: el.querySelector('#hw-dbg').checked,
            temp_warn: Number(el.querySelector('#hw-warn').value) || 75,
            temp_critical: Number(el.querySelector('#hw-crit').value) || 85,
          });
          if (!res?.ok) { b.disabled = false; toast(res?.error || 'Could not save settings'); return; }
          const mode = el.querySelector('#hw-mode').value;
          await safeCall('openhome', 'hw_set_steering', { on: String(hw?.packet_steering) !== '0', mode: Number(mode) });
          toast('Advanced settings saved');
          load();
        });
        el.querySelectorAll('[data-kil]').forEach((b) => {
          b.onclick = () => confirmModal('Terminate process', `Send SIGTERM to PID ${b.dataset.kil}?`, 'Terminate', true, async () => {
            await safeCall('openwrt.services', 'proc_signal', { pid: Number(b.dataset.kil), sig: 'TERM' })
              || await fileExec('kill', [b.dataset.kil]);
            toast(`Signaled PID ${b.dataset.kil}`);
            load();
          });
        });
      };
      paint();
    };
    await load();
  });

  // 7. NETWORK DOCTOR
  register('doctor', async (el, ctx) => {
    const runChecks = async () => {
      el.innerHTML = `${head('Network Doctor', 'Automated health checks across WAN, DNS, routing, Wi-Fi, and router storage.', 'System')}
        ${panel('Running diagnostics…', `<div class="empty">Testing gateway connectivity, DNS resolution, radios, and flash space…</div>`)}`;

      const [dump, wireless, sysinfo, ov, pingWan, nslRes, docRep, netHist] = await Promise.all([
        safeCall('network.interface', 'dump'),
        getWirelessStatus(),
        safeCall('system', 'info'),
        safeCall('openwrt.services', 'sys_overview'),
        safeCall('openwrt.services', 'term_exec', { cmd: 'ping -c 2 -W 2 1.1.1.1' }).then((r) => r || fileExec('ping', ['-c', '2', '-W', '2', '1.1.1.1']).catch(() => null)),
        safeCall('openwrt.services', 'term_exec', { cmd: 'nslookup one.one.one.one' }).then((r) => r || fileExec('nslookup', ['one.one.one.one']).catch(() => null)),
        safeCall('openwrt.services', 'doctor_report'),
        safeCall('openhome', 'net_history'),
      ]);
      if (!ctx.alive()) return;

      const wan = findWanInterface(dump);
      const gw = wan?.route?.find((r) => r.target === '0.0.0.0')?.nexthop || '';
      const pingGw = gw ? await safeCall('openwrt.services', 'term_exec', { cmd: `ping -c 2 -W 2 ${gw}` }).then((r) => r || fileExec('ping', ['-c', '2', '-W', '2', gw]).catch(() => null)) : null;
      if (!ctx.alive()) return;

      const radios = Object.values(wireless || {});
      const radiosUp = radios.filter((r) => r.up).length;
      const mem = sysinfo?.memory || {};
      const memFreePct = mem.total ? Math.round((((mem.available ?? mem.free) || 0) / mem.total) * 100) : 0;
      const sOverlay = Array.isArray(ov?.storage) ? ov.storage.find((s) => s.mount === '/overlay') || ov.storage[0] : null;
      const flashPct = Number(sOverlay?.pct || 0);

      const checks = [
        ['WAN Interface', wan?.up ? 'Pass' : 'Fail', wan?.up ? `Connected on ${wan.l3_device || wan.interface} (${wan['ipv4-address']?.[0]?.address || ''})` : 'WAN interface is down', wan?.up ? 'good' : 'crit'],
        ['ISP Gateway Ping', (pingGw?.ok || pingGw?.code === 0) ? 'Pass' : gw ? 'Warn' : 'Fail', gw ? ((pingGw?.ok || pingGw?.code === 0) ? `Gateway ${gw} reachable` : `No reply from gateway ${gw}`) : 'No default IPv4 route', (pingGw?.ok || pingGw?.code === 0) ? 'good' : 'warn'],
        ['Internet Reachability (1.1.1.1)', (pingWan?.ok || pingWan?.code === 0) ? 'Pass' : 'Fail', (pingWan?.ok || pingWan?.code === 0) ? 'ICMP echo succeeded' : 'Cannot reach 1.1.1.1', (pingWan?.ok || pingWan?.code === 0) ? 'good' : 'crit'],
        ['DNS Resolution', (nslRes?.ok || nslRes?.code === 0) ? 'Pass' : 'Warn', (nslRes?.ok || nslRes?.code === 0) ? 'Resolved one.one.one.one cleanly' : 'nslookup timed out or failed', (nslRes?.ok || nslRes?.code === 0) ? 'good' : 'warn'],
        ['Wi-Fi Radios', radiosUp > 0 ? 'Pass' : 'Warn', `${radiosUp} of ${radios.length} radios broadcasting`, radiosUp > 0 ? 'good' : 'warn'],
        ['Memory & Flash Health', memFreePct > 10 && flashPct < 90 ? 'Pass' : 'Warn', `${memFreePct}% RAM free · ${flashPct}% flash used`, memFreePct > 10 && flashPct < 90 ? 'good' : 'warn'],
      ];
      const passCount = checks.filter((c) => c[3] === 'good').length;

      const samples = Array.isArray(netHist?.samples) ? netHist.samples : [];
      const outages = Array.isArray(netHist?.outages) ? netHist.outages : [];
      const fmtTs = (ts) => {
        const n = Number(ts) || 0;
        if (!n) return '—';
        const d = new Date(n * 1000);
        return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
      };
      const hmCls = (s) => {
        if (!s.reachable || !s.ok) return 'hm-down';
        if (!s.dns_ok) return 'hm-dns';
        const ms = Number(s.latency_ms) || 0;
        if (ms <= 40) return 'hm-good';
        if (ms <= 100) return 'hm-mid';
        if (ms <= 200) return 'hm-warn';
        return 'hm-high';
      };
      const heatmapHtml = samples.length ? `
        <div class="oh-heatmap" role="img" aria-label="Recent WAN latency heatmap">
          ${samples.slice(-96).map((s) => {
            const label = `${fmtTs(s.ts)} · ${s.reachable ? `${s.latency_ms} ms` : 'OFFLINE'} · DNS ${s.dns_ok ? `${s.dns_ms} ms` : 'FAIL'}${s.probe ? ` (${s.probe})` : ''}`;
            return `<span class="oh-hm-cell ${hmCls(s)}" title="${esc(label)}"></span>`;
          }).join('')}
        </div>
        <div class="oh-hm-legend hint">
          <span><i class="oh-hm-cell hm-good"></i>&lt;40 ms</span>
          <span><i class="oh-hm-cell hm-mid"></i>40–100 ms</span>
          <span><i class="oh-hm-cell hm-warn"></i>100–200 ms</span>
          <span><i class="oh-hm-cell hm-high"></i>&gt;200 ms</span>
          <span><i class="oh-hm-cell hm-dns"></i>DNS issue</span>
          <span><i class="oh-hm-cell hm-down"></i>Offline</span>
        </div>` : '<div class="hint">No latency samples recorded yet. Samples populate in /tmp memory as Network checks run (zero flash wear).</div>';
      const outageHtml = outages.length ? tbl(
        [['Time', '130px'], ['Event', '130px'], ['Details', '2fr']],
        outages.slice(0, 20).map((o) => {
          const isBad = o.kind === 'wan_down' || o.kind === 'dns_down';
          const lbl = { wan_down: 'WAN Offline', wan_up: 'WAN Recovered', dns_down: 'DNS Issue', dns_up: 'DNS Recovered' }[o.kind] || o.kind;
          return [esc(fmtTs(o.ts)), bd(lbl, isBad ? 'crit' : 'good'), esc(o.message || '')];
        }),
        'No outage events.'
      ) : '<div class="hint">No WAN or DNS outage transitions recorded since last reboot.</div>';

      const extraDoc = docRep?.ok ? adv('Hardware Profile, Offload & Redacted Diagnostics', `
        ${kv([
          ['Board Profile', `${esc(docRep.profile?.label || 'Generic')} (${esc(docRep.profile?.target || '—')})`],
          ['Offload / WED', `SW=${docRep.wan?.flow_offloading ? 'On' : 'Off'} · HW=${docRep.wan?.flow_offloading_hw ? 'On' : 'Off'}${docRep.profile?.wed_supported ? ` · WED=${docRep.profile?.wed_active ? 'On' : 'Off'}` : ''}`],
          ['Conntrack Byte Acct', docRep.wan?.conntrack_acct ? 'Enabled (accurate flow deltas)' : 'Disabled (using nlbwmon / offload counters)'],
          ['WAN VLAN / IPv6-PD / 464XLAT', `VLAN=${docRep.wan?.vlan ?? '—'} · PD=${esc(docRep.wan?.ipv6_pd || '—')} · 464XLAT=${docRep.wan?.clat?.present ? (docRep.wan.clat.up ? 'Up' : 'Down') : 'No'}`],
          ['Kernel Crash Logs (pstore)', Array.isArray(docRep.pstore_files) && docRep.pstore_files.length ? esc(docRep.pstore_files.join(', ')) : 'None'],
        ])}
        <div class="form-actions" style="justify-content:flex-start;margin-top:10px">
          <a class="btn sm primary" href="#compat">${ic('shield')} Open Compatibility Center &amp; Export Support Report</a>
        </div>
        ${docRep.redacted_network_preview ? `<pre class="codeblock-raw" style="margin-top:10px;max-height:200px;overflow:auto">${esc(docRep.redacted_network_preview)}</pre>` : ''}
      `) : '';
      el.innerHTML = `${head('Network Doctor', 'Automated health checks across WAN, DNS, routing, Wi-Fi, and storage.', 'System',
        `<a class="btn sm" href="#compat">${ic('shield')} Compatibility &amp; Report</a>${ib('refresh', 'Run checks again', { cls: 'primary', attrs: 'id="doc-run"' })}`)}
        ${tiles([
          ['Health score', `${passCount} / ${checks.length}`, passCount === checks.length ? 'All systems healthy' : 'Attention recommended'],
          ['WAN IPv4', wan?.['ipv4-address']?.[0]?.address || '—', gw ? `Gateway ${gw}` : 'No gateway'],
          ['DNS & Internet', pingWan?.code === 0 && nslRes?.code === 0 ? 'Online' : 'Degraded', '1.1.1.1 ICMP + DNS'],
        ])}
        ${tbl(
          [['Diagnostic Check', '1.4fr'], ['Status', '100px'], ['Details', '2fr']],
          checks.map((c) => [`<b>${esc(c[0])}</b>`, bd(c[1], c[3]), esc(c[2])]),
          ''
        )}
        ${panel('TCP Connect Latency Heatmap (Last 96 Probes)', heatmapHtml, `<span class="hint">${samples.length} sample(s) in RAM · 1-RTT TCP connect</span>`)}
        ${panel('Outage & DNS Event Log', outageHtml)}
        ${extraDoc}`;
      el.querySelector('#doc-run').onclick = runChecks;
    };
    await runChecks();
  });

  // 7b. COMPATIBILITY CENTER & REDACTED SUPPORT REPORT
  register('compat', async (el, ctx) => {
    const load = async () => {
      el.innerHTML = `${head('Compatibility Center', 'Check router hardware, feature readiness, and export a privacy-redacted support report.', 'System')}
        ${panel('Inspecting router…', '<div class="empty">Checking board profile, kernel modules, storage, firewall backend, and installed tools…</div>')}`;
      const rep = await safeCall('openwrt.services', 'compat_report');
      if (!ctx.alive()) return;
      if (!rep?.ok) {
        el.innerHTML = `${head('Compatibility Center', 'Check router hardware, feature readiness, and export a privacy-redacted support report.', 'System')}
          ${panel('Unavailable', '<div class="empty">The <code>openwrt.services compat_report</code> RPC is not responding. Re-run the installer or restart <code>rpcd</code>.</div>')}`;
        return;
      }
      const p = rep.profile || {};
      const osInfo = rep.os || {};
      const res = rep.resources || {};
      const cap = rep.capabilities || {};
      const memTotalMb = Math.round((Number(res.mem_total_kb) || 0) / 1024);
      const memAvailMb = Math.round((Number(res.mem_avail_kb) || 0) / 1024);
      const flashFreeMb = ((Number(res.overlay_free_kb) || 0) / 1024).toFixed(1);
      const flashTotalMb = ((Number(res.overlay_total_kb) || 0) / 1024).toFixed(1);
      const feats = Array.isArray(rep.features) ? rep.features : [];
      const tools = Array.isArray(rep.tools) ? rep.tools : [];
      const statusBadge = (s) => s === 'suitable' ? bd('Suitable', 'good') : s === 'partial' ? bd('Partial / Optional', 'warn') : bd('Unsupported', 'crit');
      const reportText = String(rep.support_report || '');

      const dlBlob = (content, filename, mime) => {
        const blob = new Blob([content], { type: mime });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
      };

      el.innerHTML = `${head('Compatibility Center', 'Hardware suitability checks and a privacy-redacted support report you can safely share on GitHub or forums.', 'System',
        `${ib('refresh', 'Re-run compatibility check', { cls: 'primary', attrs: 'id="cp-ref"' })}`)}
        ${tiles([
          ['Hardware Tier', esc(p.tier || 'core-node'), esc(p.label || p.board_name || 'Generic')],
          ['Memory (RAM)', `${memAvailMb} / ${memTotalMb} MB`, 'Available / Total'],
          ['Flash Free', `${flashFreeMb} MB`, `of ${flashTotalMb} MB (${esc(res.overlay_pct || '?')} used)`],
          ['Stack', `${esc(cap.pkg_mgr || '?')} · ${esc(String(cap.fw_backend || '?').split(' ')[0])}`, `Kernel ${esc(osInfo.kernel || '—')}`],
        ])}
        ${panel('System Profile', kv([
          ['Model', esc(p.model || '—')],
          ['Board / Target', `<span class="mono">${esc(p.board_name || '—')} · ${esc(p.target || '—')}</span>`],
          ['OpenWrt', esc(osInfo.description || `${osInfo.release || ''} ${osInfo.revision || ''}`.trim() || '—')],
          ['Architecture / Cores', `${esc(osInfo.arch || '—')} · ${esc(p.cpu_cores || 1)} core(s)`],
          ['Offloading / WED', `SW=${cap.flow_offloading ? 'On' : 'Off'} · HW=${cap.flow_offloading_hw ? 'On' : 'Off'}${p.wed_supported ? ` · WED=${p.wed_active ? 'On' : 'Off'}` : ''}`],
          ['Kernel Flags', `TUN=${cap.tun ? 'Yes' : 'No'} · WireGuard=${cap.wireguard ? 'Yes' : 'No'} · CAKE=${cap.cake ? 'Yes' : 'No'} · Conntrack acct=${cap.conntrack_acct ? 'On' : 'Off'}`],
        ]))}
        ${panel('Feature Suitability', tbl(
          [['Feature', '1.4fr'], ['Status', '145px'], ['Check Details', '2fr']],
          feats.map((f) => [
            `<b>${esc(f.name)}</b>`,
            statusBadge(f.status),
            `${esc(f.reason)}${f.hint ? `<div class="hint">${esc(f.hint)}</div>` : ''}`,
          ]),
          'No feature checks available.'
        ))}
        ${panel('Installed Tools & Packages', `<div class="oh-tool-grid">
          ${tools.map((t) => `<div class="oh-tool-item ${t.ok ? 'is-ok' : 'is-miss'}">
            <b>${esc(t.name)}</b>${bd(t.ok ? 'OK' : 'Missing', t.ok ? 'good' : 'warn')}
            <span class="hint">${esc(t.note)}</span>
          </div>`).join('')}
        </div>`)}
        ${panel('Redacted Support Report', `
          <p class="hint" style="margin:0 0 10px">Automatically masks passwords, Wi-Fi keys, WireGuard keys, SSIDs (<code>SSID-1</code>), hostnames (<code>Host-1</code>), public/CGNAT IPs (<code>198.18.0.x</code>), and MAC tails before preview or download. Always skim the preview before posting publicly.</p>
          ${!rep.redactor_active ? `<div class="nw-note warn" role="alert"><div><b>Redactor unavailable:</b> Report content was withheld for safety.</div></div>` : ''}
          <div class="form-actions" style="justify-content:flex-start;margin-bottom:10px;flex-wrap:wrap">
            <button type="button" class="btn primary" id="cp-copy" ${rep.redactor_active ? '' : 'disabled'}>Copy Report</button>
            <button type="button" class="btn" id="cp-dl-txt" ${rep.redactor_active ? '' : 'disabled'}>${SX.download} Download .txt</button>
            <button type="button" class="btn" id="cp-dl-json" ${rep.redactor_active ? '' : 'disabled'}>${SX.download} Download .json</button>
          </div>
          <pre class="term" style="max-height:320px;overflow:auto">${esc(reportText)}</pre>
        `, rep.redactor_active ? bd('Privacy-Redacted', 'good') : bd('Withheld', 'warn'))}`;

      el.querySelector('#cp-ref')?.addEventListener('click', load);
      el.querySelector('#cp-copy')?.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(reportText);
          toast('Redacted support report copied');
        } catch {
          toast('Clipboard blocked — use Download .txt instead');
        }
      });
      el.querySelector('#cp-dl-txt')?.addEventListener('click', () => {
        dlBlob(reportText, `openhome-support-report-${new Date().toISOString().slice(0, 10)}.txt`, 'text/plain;charset=utf-8');
        toast('Downloaded support report (.txt)');
      });
      el.querySelector('#cp-dl-json')?.addEventListener('click', () => {
        dlBlob(JSON.stringify(rep, null, 2), `openhome-compat-${new Date().toISOString().slice(0, 10)}.json`, 'application/json;charset=utf-8');
        toast('Downloaded compatibility JSON');
      });
    };
    await load();
  });

  // 8. NETWORK TOOLKIT (Ping/Traceroute, DNS Lookup, MTU Path Test, Active Connections, Subnet Calc)
  register('ping', async (el, ctx) => {
    let tab = 'probe';
    let probeOut = 'Enter a host or IP address and tap Run ping or Run traceroute.';
    let dnsOut = 'Pick a resolver and run a lookup to compare router DNS (AdGuard/NextDNS) vs public DNS.';
    let mtuOut = 'Run an MTU path test to find the largest unfragmented packet size (useful for PPPoE/WireGuard).';
    let connList = [];
    let connFilter = '';
    let connLoaded = false;

    const validHost = (h) => Boolean(h) && !/[^a-zA-Z0-9.:-]/.test(h);

    const calcV4 = (input) => {
      const m = String(input || '').trim().match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})\/(\d{1,2})$/);
      if (!m) return null;
      const o = [1, 2, 3, 4].map((i) => Number(m[i]));
      const pfx = Number(m[5]);
      if (o.some((x) => x > 255) || pfx < 0 || pfx > 32) return null;
      const ip = (((o[0] << 24) | (o[1] << 16) | (o[2] << 8) | o[3]) >>> 0);
      const mask = pfx === 0 ? 0 : ((0xFFFFFFFF << (32 - pfx)) >>> 0);
      const wild = (~mask) >>> 0;
      const net = (ip & mask) >>> 0;
      const bcast = (net | wild) >>> 0;
      const fmt = (n) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.');
      const total = Math.pow(2, 32 - pfx);
      const usable = pfx >= 31 ? total : Math.max(0, total - 2);
      const first = pfx >= 31 ? net : (net + 1) >>> 0;
      const last = pfx >= 31 ? bcast : (bcast - 1) >>> 0;
      const isPriv = (o[0] === 10) || (o[0] === 192 && o[1] === 168) || (o[0] === 172 && o[1] >= 16 && o[1] <= 31);
      const isCgnat = o[0] === 100 && o[1] >= 64 && o[1] <= 127;
      return {
        network: `${fmt(net)}/${pfx}`,
        mask: fmt(mask),
        wildcard: fmt(wild),
        broadcast: fmt(bcast),
        first: fmt(first),
        last: fmt(last),
        total: total.toLocaleString(),
        usable: usable.toLocaleString(),
        kind: isPriv ? 'Private (RFC 1918)' : isCgnat ? 'CGNAT (RFC 6598)' : (o[0] === 127 ? 'Loopback' : 'Public'),
      };
    };

    const runShell = async (cmd, args) => {
      const r = await safeCall('openwrt.services', 'term_exec', { cmd: `${cmd} ${args.join(' ')}` })
        || await fileExec(cmd, args).catch((e) => ({ stdout: '', stderr: e.message }));
      return (r?.output || r?.stdout || r?.stderr || '').trim();
    };

    const loadConns = async () => {
      const ct = await safeCall('luci', 'getConntrackList');
      if (Array.isArray(ct?.result) && ct.result.length) {
        connList = ct.result.slice(0, 200).map((c) => ({
          proto: c.layer4 || c.proto || '?',
          src: `${c.src || ''}:${c.sport || ''}`,
          dst: `${c.dst || ''}:${c.dport || ''}`,
          bytes: Number(c.bytes || 0),
          state: c.state || '',
        }));
      } else {
        const raw = await runShell('netstat', ['-tuln']);
        connList = raw.split('\n').filter((ln) => /^(tcp|udp)/.test(ln)).map((ln) => {
          const p = ln.trim().split(/\s+/);
          return { proto: p[0], src: p[3] || '', dst: p[4] || '', bytes: 0, state: p[5] || '' };
        });
      }
      connLoaded = true;
    };

    const render = (state = {}) => {
      if (!ctx.alive()) return;
      const busy = Boolean(state.busy);
      const host = state.host || '1.1.1.1';
      const count = state.count || '4';
      const dnsHost = state.dnsHost || 'openwrt.org';
      const dnsSrv = state.dnsSrv || '127.0.0.1';
      const mtuHost = state.mtuHost || '1.1.1.1';
      const cidrIn = state.cidrIn || '192.168.1.0/24';

      const tabsHtml = `<div class="seg oh-itab" role="tablist" aria-label="Network Toolkit tools">${[
        ['probe', 'pulse', 'Ping & Traceroute'],
        ['dns', 'globe', 'DNS Lookup'],
        ['mtu', 'sliders', 'MTU Test'],
        ['conns', 'users', 'Connections'],
        ['calc', 'grid', 'Subnet Calc'],
      ].map(([id, icon, lbl]) => `<button type="button" role="tab" data-tk-tab="${id}" aria-pressed="${tab === id}" aria-selected="${tab === id}" aria-label="${esc(lbl)}" title="${esc(lbl)}">${ic(icon)}<span>${esc(lbl)}</span></button>`).join('')}</div>`;

      let bodyHtml = '';
      if (tab === 'probe') {
        bodyHtml = panel('Network Probe', `
          ${row('Target host or IP', inp(host, '1.1.1.1', 'text', 'id="pg-h"'))}
          ${row('Packet count', sel([['2', '2'], ['4', '4'], ['8', '8']], count, 'id="pg-c" style="max-width:120px"'))}
          <div class="form-actions">
            ${ib('route', 'Run traceroute', { attrs: `id="pg-tr" ${busy ? 'disabled' : ''}` })}
            ${ib('play', busy ? 'Probing…' : 'Run ping', { cls: busy ? 'primary sx-busy' : 'primary', attrs: `id="pg-go" ${busy ? 'disabled' : ''}` })}
          </div>
          <div class="term" style="margin-top:14px">${esc(probeOut)}</div>
        `);
      } else if (tab === 'dns') {
        bodyHtml = panel('DNS Lookup', `
          ${row('Domain', inp(dnsHost, 'openwrt.org', 'text', 'id="dn-h"'))}
          ${row('DNS server', sel([['127.0.0.1', 'Router (127.0.0.1)'], ['1.1.1.1', 'Cloudflare (1.1.1.1)'], ['9.9.9.9', 'Quad9 (9.9.9.9)'], ['8.8.8.8', 'Google (8.8.8.8)'], ['94.140.14.14', 'AdGuard DNS (94.140.14.14)']], dnsSrv, 'id="dn-s" style="max-width:260px"'), 'Compare router answers (AdGuard/NextDNS) with public resolvers.')}
          <div class="form-actions">
            ${ib('play', busy ? 'Looking up…' : 'Run nslookup', { cls: busy ? 'primary sx-busy' : 'primary', attrs: `id="dn-go" ${busy ? 'disabled' : ''}` })}
          </div>
          <div class="term" style="margin-top:14px">${esc(dnsOut)}</div>
        `);
      } else if (tab === 'mtu') {
        bodyHtml = panel('MTU Path Test', `
          ${row('Target host or IP', inp(mtuHost, '1.1.1.1', 'text', 'id="mt-h"'), 'Probes DF payloads from 1472 down to 1280 bytes (adds 28 bytes IP+ICMP header).')}
          <div class="form-actions">
            ${ib('play', busy ? 'Probing MTU…' : 'Find Max MTU', { cls: busy ? 'primary sx-busy' : 'primary', attrs: `id="mt-go" ${busy ? 'disabled' : ''}` })}
          </div>
          <div class="term" style="margin-top:14px">${esc(mtuOut)}</div>
        `);
      } else if (tab === 'conns') {
        const q = connFilter.trim().toLowerCase();
        const shown = q ? connList.filter((c) => `${c.proto} ${c.src} ${c.dst} ${c.state}`.toLowerCase().includes(q)) : connList;
        bodyHtml = panel('Active Connections & Sockets', `
          <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:10px;align-items:center">
            <input class="ctl" id="cn-q" value="${esc(connFilter)}" placeholder="Filter by IP, port, or protocol…" style="max-width:300px">
            <button type="button" class="btn sm primary" id="cn-ref">${ic('refresh')} Refresh</button>
            <span class="hint" style="margin:0">${shown.length} shown (up to 200)</span>
          </div>
          ${tbl(
            [['Proto', '70px'], ['Source', '1.4fr'], ['Destination', '1.4fr'], ['State', '110px'], ['Bytes', '95px']],
            shown.slice(0, 120).map((c) => [
              bd(String(c.proto).toUpperCase(), ''),
              `<span class="mono">${esc(c.src)}</span>`,
              `<span class="mono">${esc(c.dst)}</span>`,
              esc(c.state || '—'),
              c.bytes ? fmtBytes(c.bytes) : '—',
            ]),
            connLoaded ? 'No matching connections.' : 'Loading connections…'
          )}
        `);
      } else {
        const v4 = calcV4(cidrIn);
        bodyHtml = panel('IPv4 Subnet Calculator (Local, Zero Router Load)', `
          ${row('CIDR address', inp(cidrIn, '192.168.1.0/24', 'text', 'id="sc-in" style="max-width:240px"'), 'Example: 192.168.1.0/24, 10.66.66.0/24, 172.16.0.10/16')}
          ${v4 ? kv([
            ['Network Address', `<span class="mono">${esc(v4.network)}</span>`],
            ['Subnet Mask', `<span class="mono">${esc(v4.mask)}</span>`],
            ['Wildcard Mask', `<span class="mono">${esc(v4.wildcard)}</span>`],
            ['Broadcast', `<span class="mono">${esc(v4.broadcast)}</span>`],
            ['Usable Host Range', `<span class="mono">${esc(v4.first)} – ${esc(v4.last)}</span>`],
            ['Usable / Total Hosts', `${esc(v4.usable)} / ${esc(v4.total)}`],
            ['Address Type', bd(v4.kind, 'good')],
          ]) : '<div class="hint">Enter a valid IPv4 CIDR (e.g. 192.168.1.0/24).</div>'}
        `);
      }

      el.innerHTML = `${head('Network Toolkit', 'Ping, traceroute, DNS comparison, MTU discovery, live connections, and subnet calculator.', 'System')}
        <div style="margin-bottom:4px">${tabsHtml}</div>
        ${bodyHtml}`;

      el.querySelectorAll('[data-tk-tab]').forEach((b) => {
        b.onclick = async () => {
          tab = b.dataset.tkTab;
          render(state);
          if (tab === 'conns' && !connLoaded) {
            await loadConns();
            if (ctx.alive() && tab === 'conns') render(state);
          }
        };
      });

      if (tab === 'probe') {
        const execProbe = async (cmd, args) => {
          const h = el.querySelector('#pg-h').value.trim();
          const c = el.querySelector('#pg-c').value;
          if (!validHost(h)) { toast('Enter a valid hostname or IP'); return; }
          probeOut = `Running ${cmd} ${args.join(' ')}…`;
          render({ ...state, host: h, count: c, busy: true });
          probeOut = (await runShell(cmd, args)) || 'No output received.';
          render({ ...state, host: h, count: c, busy: false });
        };
        el.querySelector('#pg-go').onclick = () => execProbe('ping', ['-c', el.querySelector('#pg-c').value, '-W', '2', el.querySelector('#pg-h').value.trim()]);
        el.querySelector('#pg-tr').onclick = () => execProbe('traceroute', ['-w', '2', '-m', '15', el.querySelector('#pg-h').value.trim()]);
      } else if (tab === 'dns') {
        el.querySelector('#dn-go').onclick = async () => {
          const h = el.querySelector('#dn-h').value.trim();
          const s = el.querySelector('#dn-s').value;
          if (!validHost(h) || !validHost(s)) { toast('Enter a valid domain and DNS server'); return; }
          dnsOut = `Running nslookup ${h} ${s}…`;
          render({ ...state, dnsHost: h, dnsSrv: s, busy: true });
          dnsOut = (await runShell('nslookup', [h, s])) || 'No output received.';
          render({ ...state, dnsHost: h, dnsSrv: s, busy: false });
        };
      } else if (tab === 'mtu') {
        el.querySelector('#mt-go').onclick = async () => {
          const h = el.querySelector('#mt-h').value.trim();
          if (!validHost(h)) { toast('Enter a valid hostname or IP'); return; }
          mtuOut = `Probing unfragmented DF payloads to ${h}…`;
          render({ ...state, mtuHost: h, busy: true });
          const sizes = [1472, 1464, 1452, 1420, 1392, 1360, 1280];
          const lines = [];
          let best = 0;
          let unsupported = false;
          for (const sz of sizes) {
            const out = await runShell('ping', ['-M', 'do', '-c', '1', '-W', '2', '-s', String(sz), h]);
            if (/invalid option|unrecognized|not supported/i.test(out)) {
              unsupported = true;
              lines.push('BusyBox ping on this build does not support "-M do". Install iputils-ping for DF MTU probing.');
              break;
            }
            const ok = /1 (packets )?received|bytes from/i.test(out) && !/100% packet loss|frag needed|message too long/i.test(out);
            lines.push(`Payload ${sz} (MTU ${sz + 28}): ${ok ? 'PASS' : 'FAIL / Fragmented'}`);
            if (ok && !best) best = sz + 28;
          }
          if (!unsupported) lines.push('', best ? `Largest working MTU: ${best}` : 'No DF payload succeeded (host may block ICMP).');
          mtuOut = lines.join('\n');
          render({ ...state, mtuHost: h, busy: false });
        };
      } else if (tab === 'conns') {
        el.querySelector('#cn-q')?.addEventListener('input', (e) => {
          connFilter = e.target.value;
          const pos = e.target.selectionStart;
          render(state);
          const inpEl = el.querySelector('#cn-q');
          if (inpEl) { inpEl.focus(); inpEl.setSelectionRange(pos, pos); }
        });
        el.querySelector('#cn-ref')?.addEventListener('click', async () => {
          await loadConns();
          render(state);
          toast('Connections refreshed');
        });
      } else if (tab === 'calc') {
        el.querySelector('#sc-in')?.addEventListener('input', (e) => {
          const val = e.target.value;
          const pos = e.target.selectionStart;
          render({ ...state, cidrIn: val });
          const inpEl = el.querySelector('#sc-in');
          if (inpEl) { inpEl.focus(); inpEl.setSelectionRange(pos, pos); }
        });
      }
    };
    render();
  });

  // 9. TERMINAL
  register('terminal', async (el, ctx) => {
    const history = [{ type: 'p', text: 'OpenHome OS Root Shell ready. Run commands directly via router ubus.' }];
    const cmdHist = [];
    let histPos = -1;

    const runCmd = async (cmd) => {
      if (!cmd.trim()) return;
      cmdHist.unshift(cmd);
      histPos = -1;
      history.push({ type: 'p', text: `root@openhome:~# ${cmd}` });
      paint();
      const r = await safeCall('openwrt.services', 'term_exec', { cmd })
        || await fileExec('sh', ['-c', cmd]).catch((e) => ({ stderr: e.message }));
      if (!ctx.alive()) return;
      const outTxt = r?.output ?? r?.stdout ?? '';
      if (outTxt) history.push({ type: r?.ok === false && !r?.stderr ? 'e' : 'o', text: String(outTxt).replace(/\n$/, '') });
      if (r?.stderr) history.push({ type: 'e', text: String(r.stderr).replace(/\n$/, '') });
      if (!outTxt && !r?.stderr) history.push({ type: 'o', text: `(exit ${r?.code ?? 0})` });
      paint();
    };

    const paint = () => {
      if (!ctx.alive()) return;
      const quicks = ['uptime', 'df -h', 'free -h', 'ip route', 'iwinfo', 'logread -l 25'];
      el.innerHTML = `${head('Router Terminal', 'Execute shell diagnostics directly on OpenWrt without opening SSH.', 'System',
        `${ib('trash', 'Clear output', { attrs: 'id="tm-clr"' })}`)}
        ${panel('Console', `
          <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px">
            ${quicks.map((q) => `<button type="button" class="ov-pill" data-qcmd="${esc(q)}" ${tip(`Run ${q}`)}>${esc(q)}</button>`).join('')}
          </div>
          <div class="term" id="tm-out">${history.map((h) => `<div class="${h.type === 'p' ? 'p' : h.type === 'e' ? 'e' : ''}">${esc(h.text)}</div>`).join('')}</div>
          <div class="termin">
            <input class="ctl" id="tm-in" title="Shell command" aria-label="Shell command" placeholder="Type command and press Enter (e.g. ip addr show)" autocomplete="off">
            ${ib('play', 'Run command', { cls: 'primary', attrs: 'id="tm-run"' })}
          </div>
        `)}`;

      const outBox = el.querySelector('#tm-out');
      outBox.scrollTop = outBox.scrollHeight;
      const input = el.querySelector('#tm-in');
      input.focus();
      el.querySelector('#tm-clr').onclick = () => { history.length = 0; paint(); };
      el.querySelector('#tm-run').onclick = () => { const v = input.value; input.value = ''; runCmd(v); };
      el.querySelectorAll('[data-qcmd]').forEach((b) => { b.onclick = () => runCmd(b.dataset.qcmd); });
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { const v = input.value; input.value = ''; runCmd(v); }
        else if (e.key === 'ArrowUp' && cmdHist.length) { e.preventDefault(); histPos = Math.min(cmdHist.length - 1, histPos + 1); input.value = cmdHist[histPos]; }
        else if (e.key === 'ArrowDown') { e.preventDefault(); histPos = Math.max(-1, histPos - 1); input.value = histPos < 0 ? '' : cmdHist[histPos]; }
      });
    };
    paint();
  });
}
