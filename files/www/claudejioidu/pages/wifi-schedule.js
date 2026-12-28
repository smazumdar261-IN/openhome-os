// Wi-Fi Schedule & Auto Reboot (v3): Scheduled Wi-Fi Off/On (/etc/config/wifi_schedule)
// and Scheduled Auto Reboot (/etc/crontabs/root), plus full multi-rule visual editor.
import { uciGet, uciSet, uciAdd, uciDelete, uciCommit, fileRead, fileWrite, fileExec } from '../ubus.js?v=11';
import { esc, ic, head, panel, row, inp, sel, tg, toast, openModal } from '../ui.js?v=9';
import { confirmModal } from './shared.js?v=19';
import { ico, iconBtn } from './icons.js?v=1';
import { loadCaps, chip } from './wifi-caps.js?v=1';

const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const SCRIPT = '/usr/bin/wifi_schedule.sh';
const CRON_PATH = '/etc/crontabs/root';
const REBOOT_MARKER = 'touch /etc/banner && reboot';

const REBOOT_FREQS = [
  ['daily', 'Every day', '*', '*'],
  ['every3', 'Every 3 days', '*/3', '*'],
  ['sun', 'Every Sunday', '*', '0'],
  ['mon', 'Every Monday', '*', '1'],
  ['sat', 'Every Saturday', '*', '6'],
  ['biweekly', '1st & 15th of month', '1,15', '*'],
];

const ipanel = (icon, title, body, right = '', cls = '') => panel(title, body, right, cls).replace('<h2>', `<h2>${ic(icon)}`);
const hhmm = (v, d) => { const m = String(v || '').match(/^(\d{1,2}):(\d{2})/); return m ? `${m[1].padStart(2, '0')}:${m[2]}` : d; };
const toMin = (t) => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
const parseDays = (v) => {
  const toks = (Array.isArray(v) ? v : String(v || '').split(/[\s,]+/)).filter(Boolean);
  const set = new Set(toks.map((t) => DAYS.find((d) => d.toLowerCase().startsWith(String(t).slice(0, 3).toLowerCase()))).filter(Boolean));
  return DAYS.filter((d) => set.has(d));
};
const daysLabel = (list) => (list.length === 7 ? 'every day' : list.length ? list.map((d) => d.slice(0, 3)).join(', ') : 'no days selected');
const track = (a, b) => {
  const s = toMin(a), e = toMin(b);
  const seg = (x, y) => `<i style="left:${(x / 14.4).toFixed(2)}%;width:${(Math.max(0, y - x) / 14.4).toFixed(2)}%"></i>`;
  const bars = s === e ? '' : s < e ? seg(s, e) : seg(s, 1440) + seg(0, e);
  return `<div class="sch-track on" role="img" aria-label="Wi-Fi on ${a} to ${b}">${bars}</div><div class="sch-ticks" aria-hidden="true"><span>00</span><span>06</span><span>12</span><span>18</span><span>24</span></div>`;
};

function parseAutoReboot(cronText) {
  const lines = String(cronText || '').split('\n');
  for (const raw of lines) {
    const trimmed = raw.trim();
    if (!trimmed.includes(REBOOT_MARKER)) continue;
    const disabled = trimmed.startsWith('#');
    const clean = trimmed.replace(/^#+\s*/, '');
    const m = clean.match(/^(\d{1,2})\s+(\d{1,2})\s+(\S+)\s+\S+\s+(\S+)\s+/);
    if (!m) continue;
    const [, mi, hr, dom, dow] = m;
    const time = `${hr.padStart(2, '0')}:${mi.padStart(2, '0')}`;
    const match = REBOOT_FREQS.find(([, , fd, fw]) => fd === dom && fw === dow);
    return { found: true, enabled: !disabled, freq: match ? match[0] : 'daily', time };
  }
  return { found: false, enabled: false, freq: 'daily', time: '04:00' };
}

function buildAutoRebootLine(enabled, freqId, timeStr) {
  const [hh, mm] = hhmm(timeStr, '04:00').split(':').map((n) => String(Number(n)));
  const spec = REBOOT_FREQS.find(([id]) => id === freqId) || REBOOT_FREQS[0];
  return `${enabled ? '' : '# '}${mm} ${hh} ${spec[2]} * ${spec[3]} sleep 70 && ${REBOOT_MARKER} # openhome-auto-reboot`;
}

function describeAutoReboot(enabled, freqId, timeStr) {
  if (!enabled) return 'Automatic reboot is off. The router stays running unless you reboot it manually.';
  const spec = REBOOT_FREQS.find(([id]) => id === freqId) || REBOOT_FREQS[0];
  return `Router will reboot <b>${esc(spec[1].toLowerCase())}</b> at <b>${esc(hhmm(timeStr, '04:00'))}</b> (uses boot-loop guard).`;
}

export function registerSchedulePage(register) {
  register('wifi-schedule', async (el, ctx) => {
    el.classList.add('ov2', 'wf2');
    ctx.onCleanup(() => el.classList.remove('ov2', 'wf2'));

    const load = async () => {
      const [uciRes, capsRes, cronRes] = await Promise.allSettled([
        uciGet('wifi_schedule'),
        loadCaps(true),
        fileRead(CRON_PATH),
      ]);
      if (!ctx.alive()) return;

      const cfg = uciRes.status === 'fulfilled' ? (uciRes.value?.values ?? uciRes.value ?? {}) : null;
      const raw = capsRes.status === 'fulfilled' ? capsRes.value : null;
      const cronText = cronRes.status === 'fulfilled' ? String(cronRes.value?.data || '') : '';
      const rb = parseAutoReboot(cronText);

      const ws = raw?.wifi_schedule || null;
      const g = Object.entries(cfg || {}).find(([, v]) => v?.['.type'] === 'global');
      const G = g?.[1] || {};
      const entries = Object.entries(cfg || {}).filter(([, v]) => v?.['.type'] === 'entry').map(([id, v]) => ({
        id,
        enabled: String(v.enabled ?? '0') === '1',
        days: parseDays(v.daysofweek),
        start: hhmm(v.starttime, '06:00'),
        stop: hhmm(v.stoptime, '22:00'),
        force: String(v.forcewifidown ?? '0') === '1',
      }));
      const globalOn = String(G.enabled ?? '0') === '1';
      const canApply = Boolean(ws?.script);
      const activeRules = entries.filter((e) => e.enabled).length;

      // Primary quick rule for "Scheduled Wi-Fi Off / On"
      const quickRule = entries.find((e) => e.id === 'NightOff') || entries.find((e) => e.enabled) || entries[0] || null;
      const qOff = quickRule ? quickRule.stop : '23:00';
      const qOn = quickRule ? quickRule.start : '06:00';
      const qDays = new Set(quickRule && quickRule.days.length ? quickRule.days : DAYS);
      const qForce = quickRule ? quickRule.force : false;

      const state = !cfg ? 'missing' : !raw ? 'unknown' : ws.script ? 'active' : 'limited';
      const rbSpec = REBOOT_FREQS.find(([id]) => id === rb.freq) || REBOOT_FREQS[0];

      const top = `<div class="ov-top4 oh-ws-tiles">
        <div class="ov-tile" title="Wi-Fi Off / On"><div class="k">${ic('clock')}<span>Wi-Fi Off / On</span></div><div class="v">${esc(globalOn ? 'On' : 'Off')}</div><div class="m">${globalOn ? `Off ${qOff}, back on ${qOn}` : 'Schedule paused'}</div></div>
        <div class="ov-tile" title="Auto Reboot"><div class="k">${ic('power')}<span>Auto Reboot</span></div><div class="v">${esc(rb.enabled ? 'On' : 'Off')}</div><div class="m">${rb.enabled ? `${esc(rbSpec[1])} at ${esc(rb.time)}` : 'Disabled'}</div></div>
        <div class="ov-tile" title="Wi-Fi Rules"><div class="k">${ic('list')}<span>Wi-Fi Rules</span></div><div class="v">${entries.length}</div><div class="m">${activeRules} enabled</div></div>
        <div class="ov-tile" title="Scheduler"><div class="k">${ic('shield')}<span>Scheduler</span></div><div class="v">${chip(state)}</div><div class="m">${state === 'active' ? 'Backend and config ready' : state === 'limited' ? 'Config only, script missing' : state === 'unknown' ? 'Check router backend' : 'Config missing'}</div></div>
      </div>`;

      const warn = !cfg ? `<section class="ms-note warn" role="alert">${ico('alert')}<div><b>Wi-Fi scheduler config is missing</b><span>There is no <code>/etc/config/wifi_schedule</code>. Scheduled Auto Reboot still works normally below.</span></div></section>`
        : raw && !ws.script ? `<section class="ms-note warn" role="alert">${ico('alert')}<div><b>Wi-Fi scheduler script missing</b><span>Settings can be saved, but <code>${SCRIPT}</code> is absent so Wi-Fi Off / On timing will not run until reinstalled.</span></div></section>` : '';

      const quickWifiCard = cfg ? ipanel('wifi', 'Scheduled Wi-Fi Off / On', `
        <p class="hint">Automatically switch Wi-Fi off overnight or while you are away, then turn it back on automatically.</p>
        ${row('Enable Wi-Fi Off / On schedule', tg(globalOn, globalOn ? 'On' : 'Off', 'Scheduled Wi-Fi Off/On', 'id="qws-en"'), canApply ? 'Applies the active Wi-Fi window automatically via cron.' : 'Requires /usr/bin/wifi_schedule.sh.')}
        ${row('Turn Wi-Fi OFF / ON', `<div class="time-pair"><input class="ctl" type="time" id="qws-off" value="${esc(qOff)}" aria-label="Turn Wi-Fi OFF at"><span>to</span><input class="ctl" type="time" id="qws-on" value="${esc(qOn)}" aria-label="Turn Wi-Fi ON at"></div>`, 'First time turns Wi-Fi OFF; second time turns Wi-Fi back ON.')}
        ${row('Days', `<div class="day-chips" id="qws-days" role="group" aria-label="Wi-Fi schedule days">${DAYS.map((d) => `<button type="button" class="day-chip ${qDays.has(d) ? 'on' : ''}" data-qday="${d}" aria-pressed="${qDays.has(d)}">${d.slice(0, 3)}</button>`).join('')}</div><div class="chip-presets"><button type="button" class="btn sm" data-qpreset="all">Every day</button><button type="button" class="btn sm" data-qpreset="wk">Weekdays</button><button type="button" class="btn sm" data-qpreset="we">Weekends</button></div>`)}
        ${row('Force off with connected devices', tg(qForce, '', 'Force Wi-Fi off', 'id="qws-force"'), 'Turn Wi-Fi off at the scheduled time even if phones or laptops are still connected.')}
        <div class="sch-preview" id="qws-preview"></div>
        <div class="form-actions"><button type="button" class="btn primary" id="qws-save">${ic('check')} Save Wi-Fi Off / On</button></div>`)
        : ipanel('wifi', 'Scheduled Wi-Fi Off / On', `<div class="empty sch-empty">${ico('wifi')}<b>Wi-Fi Schedule not configured</b><span>Enable the Scheduled Wi-Fi Off / On feature when installing to configure radio timers.</span></div>`);

      const autoRebootCard = ipanel('power', 'Scheduled Auto Reboot', `
        <p class="hint">Restart the router automatically during quiet hours to keep memory and connections fresh.</p>
        ${row('Enable Auto Reboot', tg(rb.enabled, rb.enabled ? 'On' : 'Off', 'Scheduled Auto Reboot', 'id="rb-en"'), 'Managed safely in /etc/crontabs/root.')}
        ${row('Repeat frequency', sel(REBOOT_FREQS.map(([id, label]) => [id, label]), rb.freq, 'id="rb-freq"'))}
        ${row('Reboot time', inp(rb.time, '04:00', 'time', 'id="rb-time" aria-label="Reboot time"'), 'Pick a quiet time such as 04:00 AM. Connections pause for ~1-2 minutes while restarting.')}
        <div class="sch-preview" id="rb-preview">${describeAutoReboot(rb.enabled, rb.freq, rb.time)}</div>
        <div class="form-actions"><button type="button" class="btn primary" id="rb-save">${ic('check')} Save Auto Reboot</button></div>`);

      const card = (r) => `<article class="sch-card ${r.enabled ? '' : 'off'}" data-rule="${esc(r.id)}">
        <header><div class="devicon">${ic('clock')}</div><div class="sch-t"><b>${esc(r.id)}</b><span>${r.force ? 'Forces Wi-Fi off even with clients' : 'Waits for clients to leave'}</span></div>${tg(r.enabled, '', `Rule ${r.id}`, `data-ws-e="${esc(r.id)}"`)}</header>
        <div class="sch-when"><b>On ${r.start} – ${r.stop}</b><span>${r.days.length === 7 ? 'Every day' : r.days.length ? r.days.map((d) => d.slice(0, 3)).join(' ') : 'No days selected'}</span></div>
        ${track(r.start, r.stop)}
        <div class="day-row" role="list" aria-label="Days">${DAYS.map((d) => `<span role="listitem" class="day ${r.days.includes(d) ? 'on ok' : ''}">${d.slice(0, 3)}</span>`).join('')}</div>
        <footer>${iconBtn('edit', `Edit rule ${esc(r.id)}`, `data-ws-edit="${esc(r.id)}"`)}${iconBtn('trash', `Delete rule ${esc(r.id)}`, `data-ws-del="${esc(r.id)}"`, 'danger')}</footer>
      </article>`;

      el.innerHTML = `${head('Wi-Fi Schedule & Auto Reboot', 'Turn Wi-Fi off on a schedule and set automatic router reboots under Wi-Fi & Mesh.', 'Wi-Fi & Mesh')}
        ${warn}
        ${top}
        <div class="grid12 eq">
          <div class="s6">${quickWifiCard}</div>
          <div class="s6">${autoRebootCard}</div>
        </div>
        ${cfg ? `<div class="grid12 eq">
          <div class="s5">${ipanel('gear', 'Scheduler Settings', `
            ${row('Re-check interval (min)', inp(String(G.recheck_interval ?? '10'), '10', 'number', 'id="ws-rc" min="1" max="120" style="max-width:120px"'), 'How often to retry turning Wi-Fi off when devices are still active.')}
            ${row('Module retries', inp(String(G.modules_retries ?? '10'), '10', 'number', 'id="ws-mr" min="1" max="100" style="max-width:120px"'), 'Attempts to reload Wi-Fi driver modules if needed.')}
            ${row('Log activity', tg(String(G.logging ?? '0') === '1', '', 'Logging', 'id="ws-lg"'), 'Writes Wi-Fi schedule actions to the system log.')}
            <div class="form-actions"><button type="button" class="btn primary" id="ws-save-g">${ic('check')} Save Settings</button></div>`)}</div>
          <div class="s7">${ipanel('clock', 'All Wi-Fi Rules', `<div class="tab-intro"><span class="hint">Visual timeline shows when Wi-Fi stays ON; outside that window Wi-Fi is OFF.</span><button type="button" class="btn sm primary" id="ws-add">${ic('plus')} Add rule</button></div>
            ${entries.length ? `<div class="sch-grid sch-grid-2">${entries.map(card).join('')}</div>` : `<div class="empty sch-empty">${ico('calendar')}<b>No rules yet</b><span>Save the card above or click Add rule to create one.</span></div>`}`)}</div>
        </div>` : ''}`;

      // Live previews
      const updateRbPreview = () => {
        const box = el.querySelector('#rb-preview');
        if (!box) return;
        box.innerHTML = describeAutoReboot(
          Boolean(el.querySelector('#rb-en')?.checked),
          el.querySelector('#rb-freq')?.value || 'daily',
          el.querySelector('#rb-time')?.value || '04:00',
        );
      };
      el.querySelector('#rb-en')?.addEventListener('change', updateRbPreview);
      el.querySelector('#rb-freq')?.addEventListener('change', updateRbPreview);
      el.querySelector('#rb-time')?.addEventListener('input', updateRbPreview);

      el.querySelector('#rb-save')?.addEventListener('click', async (e) => {
        const b = e.currentTarget;
        const enabled = Boolean(el.querySelector('#rb-en')?.checked);
        const freq = el.querySelector('#rb-freq')?.value || 'daily';
        const time = hhmm(el.querySelector('#rb-time')?.value, '');
        if (!/^\d{2}:\d{2}$/.test(time)) {
          toast('Choose a valid reboot time.');
          return;
        }
        b.disabled = true;
        try {
          const curRes = await fileRead(CRON_PATH).catch(() => ({ data: '' }));
          const kept = String(curRes?.data || '')
            .split('\n')
            .filter((ln) => ln.trim().length > 0 && !ln.includes(REBOOT_MARKER));
          kept.push(buildAutoRebootLine(enabled, freq, time));
          await fileWrite(CRON_PATH, `${kept.join('\n')}\n`, 384);
          await fileExec('/etc/init.d/cron', ['enable']).catch(() => null);
          const cr = await fileExec('/etc/init.d/cron', ['reload']).catch(() => null);
          const ok = !cr || cr.code === undefined || cr.code === 0;
          toast(ok ? (enabled ? `Auto Reboot scheduled at ${time}` : 'Auto Reboot disabled') : 'Saved crontab, but cron reload returned an error.');
        } catch (err) {
          toast(`Could not save Auto Reboot: ${err.message}`);
        }
        load();
      });

      if (!cfg) return;

      const updateQwsPreview = () => {
        const box = el.querySelector('#qws-preview');
        if (!box) return;
        const on = Boolean(el.querySelector('#qws-en')?.checked);
        const offT = hhmm(el.querySelector('#qws-off')?.value, '23:00');
        const onT = hhmm(el.querySelector('#qws-on')?.value, '06:00');
        const selDays = DAYS.filter((d) => qDays.has(d));
        box.innerHTML = on
          ? `Wi-Fi will turn <b>OFF at ${esc(offT)}</b> and back <b>ON at ${esc(onT)}</b> (${esc(daysLabel(selDays))}).`
          : 'Scheduled Wi-Fi Off / On is paused. Turn the switch On and save to activate.';
      };
      el.querySelectorAll('[data-qday]').forEach((b) => {
        b.onclick = () => {
          const d = b.dataset.qday;
          if (qDays.has(d)) qDays.delete(d); else qDays.add(d);
          b.classList.toggle('on', qDays.has(d));
          b.setAttribute('aria-pressed', String(qDays.has(d)));
          updateQwsPreview();
        };
      });
      el.querySelectorAll('[data-qpreset]').forEach((b) => {
        b.onclick = () => {
          qDays.clear();
          const p = b.dataset.qpreset;
          const set = p === 'all' ? DAYS : p === 'wk' ? DAYS.slice(0, 5) : DAYS.slice(5);
          set.forEach((d) => qDays.add(d));
          el.querySelectorAll('[data-qday]').forEach((btnDay) => {
            const on = qDays.has(btnDay.dataset.qday);
            btnDay.classList.toggle('on', on);
            btnDay.setAttribute('aria-pressed', String(on));
          });
          updateQwsPreview();
        };
      });
      el.querySelector('#qws-en')?.addEventListener('change', updateQwsPreview);
      el.querySelector('#qws-off')?.addEventListener('input', updateQwsPreview);
      el.querySelector('#qws-on')?.addEventListener('input', updateQwsPreview);
      updateQwsPreview();

      const apply = async (action) => {
        if (!canApply) return { ok: false, note: 'wifi_schedule.sh is not installed' };
        try { const r = await fileExec(SCRIPT, [action]); return { ok: !r || r.code === undefined || r.code === 0 }; } catch (e) { return { ok: false, note: e.message }; }
      };

      el.querySelector('#qws-save')?.addEventListener('click', async (e) => {
        const b = e.currentTarget;
        const enabled = Boolean(el.querySelector('#qws-en')?.checked);
        const offT = hhmm(el.querySelector('#qws-off')?.value, '');
        const onT = hhmm(el.querySelector('#qws-on')?.value, '');
        if (!/^\d{2}:\d{2}$/.test(offT) || !/^\d{2}:\d{2}$/.test(onT)) {
          toast('Choose valid OFF and ON times.');
          return;
        }
        if (offT === onT) {
          toast('OFF and ON times cannot be the same.');
          return;
        }
        if (!qDays.size) {
          toast('Select at least one day.');
          return;
        }
        b.disabled = true;
        try {
          const ruleId = quickRule ? quickRule.id : 'NightOff';
          const ruleVals = {
            enabled: '1',
            daysofweek: DAYS.filter((d) => qDays.has(d)).join(' '),
            starttime: onT,
            stoptime: offT,
            forcewifidown: el.querySelector('#qws-force')?.checked ? '1' : '0',
          };
          if (quickRule) await uciSet('wifi_schedule', ruleId, ruleVals);
          else await uciAdd('wifi_schedule', 'entry', ruleId, ruleVals);

          const gVals = {
            enabled: enabled ? '1' : '0',
            recheck_interval: String(G.recheck_interval ?? '10'),
            modules_retries: String(G.modules_retries ?? '10'),
            logging: String(G.logging ?? '0'),
          };
          if (g?.[0]) await uciSet('wifi_schedule', g[0], gVals);
          else await uciAdd('wifi_schedule', 'global', undefined, gVals);

          await uciCommit('wifi_schedule');
          const r = await apply(enabled ? 'enable' : 'disable');
          toast(r.ok ? (enabled ? `Wi-Fi scheduled OFF ${offT} – ON ${onT}` : 'Scheduled Wi-Fi Off disabled') : `Saved, but scheduler script returned: ${r.note || 'error'}`);
        } catch (err) {
          toast(`Could not save Wi-Fi Off / On: ${err.message}`);
        }
        load();
      });

      el.querySelector('#ws-save-g')?.addEventListener('click', async (e) => {
        const b = e.currentTarget; b.disabled = true;
        try {
          const secName = g?.[0];
          const vals = {
            recheck_interval: String(Math.min(120, Math.max(1, Number(el.querySelector('#ws-rc').value) || 10))),
            modules_retries: String(Math.min(100, Math.max(1, Number(el.querySelector('#ws-mr').value) || 10))),
            logging: el.querySelector('#ws-lg').checked ? '1' : '0',
            enabled: globalOn ? '1' : '0',
          };
          if (secName) await uciSet('wifi_schedule', secName, vals); else await uciAdd('wifi_schedule', 'global', undefined, vals);
          await uciCommit('wifi_schedule');
          const r = await apply(globalOn ? 'cron' : 'disable');
          toast(r.ok ? 'Scheduler settings saved' : `Saved, but scheduler did not reload${r.note ? `: ${r.note}` : ''}`);
        } catch (err) { toast(`Could not save: ${err.message}`); }
        load();
      });

      el.querySelectorAll('[data-ws-e]').forEach((c) => {
        c.onchange = async () => {
          c.disabled = true;
          try {
            await uciSet('wifi_schedule', c.dataset.wsE, { enabled: c.checked ? '1' : '0' });
            await uciCommit('wifi_schedule');
            const r = await apply('cron');
            toast(r.ok ? `Rule ${c.dataset.wsE} ${c.checked ? 'enabled' : 'disabled'}` : `Saved, but cron was not updated${r.note ? `: ${r.note}` : ''}`);
          } catch (err) { c.checked = !c.checked; toast(`Could not change rule: ${err.message}`); }
          load();
        };
      });

      el.querySelectorAll('[data-ws-del]').forEach((b) => {
        b.onclick = () => confirmModal('Delete rule', `Delete the Wi-Fi schedule rule "${b.dataset.wsDel}"?`, 'Delete', true, async () => {
          await uciDelete('wifi_schedule', b.dataset.wsDel);
          await uciCommit('wifi_schedule');
          const r = await apply('cron');
          toast(r.ok ? 'Rule deleted' : 'Deleted, but cron was not updated');
          load();
        });
      });

      const editor = (rule) => {
        const days = new Set(rule ? rule.days : DAYS.slice(0, 5));
        openModal(rule ? `Edit rule ${rule.id}` : 'Add Wi-Fi schedule rule',
          `${row('Rule name', rule ? `<b>${esc(rule.id)}</b>` : inp('', 'Nights', 'text', 'id="wr-name" maxlength="24"'), rule ? '' : 'Letters, numbers and underscore.')}
           ${row('Wi-Fi on from / until', `<div class="time-pair"><input class="ctl" type="time" id="wr-st" value="${rule?.start || '06:00'}" aria-label="Start"><span>to</span><input class="ctl" type="time" id="wr-sp" value="${rule?.stop || '22:00'}" aria-label="Stop"></div>`, 'If the stop time is earlier than the start time, Wi-Fi stays off in between.')}
           ${row('Days', `<div class="day-chips" role="group" aria-label="Days">${DAYS.map((d) => `<button type="button" class="day-chip ${days.has(d) ? 'on' : ''}" data-day="${d}" aria-pressed="${days.has(d)}">${d.slice(0, 3)}</button>`).join('')}</div>`)}
           ${row('Force Wi-Fi off', tg(rule?.force, '', 'Force down', 'id="wr-force"'), 'Turn Wi-Fi off even while devices are connected.')}
           <div class="login-err hide" id="wr-err" role="alert"></div>`,
          `<button type="button" class="btn m-close">Cancel</button><button type="button" class="btn primary m-save">${rule ? 'Save changes' : 'Add rule'}</button>`,
          (host, close) => {
            const err = (m) => { const x = host.querySelector('#wr-err'); x.textContent = m; x.classList.toggle('hide', !m); };
            host.querySelectorAll('[data-day]').forEach((b) => { b.onclick = () => { const d = b.dataset.day; if (days.has(d)) days.delete(d); else days.add(d); b.classList.toggle('on', days.has(d)); b.setAttribute('aria-pressed', String(days.has(d))); }; });
            host.querySelector('.m-save').onclick = async () => {
              const name = rule ? rule.id : host.querySelector('#wr-name').value.trim();
              const st = host.querySelector('#wr-st').value, sp = host.querySelector('#wr-sp').value;
              if (!/^[A-Za-z0-9_]{1,24}$/.test(name)) return err('Use 1 to 24 letters, numbers or underscore for the name.');
              if (!rule && entries.some((e) => e.id === name)) return err('A rule with this name already exists.');
              if (!/^\d{2}:\d{2}$/.test(st) || !/^\d{2}:\d{2}$/.test(sp)) return err('Choose a start and a stop time.');
              if (!days.size) return err('Select at least one day.');
              const vals = { enabled: rule ? (rule.enabled ? '1' : '0') : '1', daysofweek: DAYS.filter((d) => days.has(d)).join(' '), starttime: st, stoptime: sp, forcewifidown: host.querySelector('#wr-force').checked ? '1' : '0' };
              const b = host.querySelector('.m-save'); b.disabled = true;
              try {
                if (rule) await uciSet('wifi_schedule', rule.id, vals); else await uciAdd('wifi_schedule', 'entry', name, vals);
                await uciCommit('wifi_schedule');
                const r = await apply('cron');
                toast(r.ok ? (rule ? 'Rule updated' : 'Rule added') : `Saved, but cron was not updated${r.note ? `: ${r.note}` : ''}`);
                close(); load();
              } catch (e2) { b.disabled = false; err(`Could not save: ${e2.message}`); }
            };
          });
      };
      el.querySelector('#ws-add')?.addEventListener('click', () => editor(null));
      el.querySelectorAll('[data-ws-edit]').forEach((b) => { b.onclick = () => editor(entries.find((x) => x.id === b.dataset.wsEdit)); });
    };
    await load();
  });
}
