// Wi-Fi & Mesh pages: wireless, guest, mesh, extend, wifi-schedule, channel-analysis
import { ubusCall, uciGet, uciSet, uciAdd, uciDelete, uciCommit, uciApply, uciConfirm, uciRevert, fileExec } from '../ubus.js?v=11';
import { esc, ic, head, panel as basePanel, row, inp, sel, tg, acts, tiles, kv, adv, seg, tbl, btn, bd, sigHtml, toast, openModal, openKeep } from '../ui.js?v=9';
import { safeCall, safeUci, bandLabel, dbmToBars, fetchSnapshot, getWirelessStatus, confirmModal } from './shared.js?v=19';
import { ico } from './icons.js?v=1';
import { loadCaps, describeCaps, chip } from './wifi-caps.js?v=1';

async function applyUciSafe(timeout = 90) {
  try {
    await uciApply(true, timeout);
    return true;
  } catch (err) {
    if (/NO_DATA/i.test(String(err?.message || ''))) return false;
    throw err;
  }
}

// ---- Channel spectrum chart: real-pixel SVG, dBm axis, filled AP shapes, congestion strip ----
const SPEC_BANDS = {
  '2.4': { pitch: 1, segs: [[-0.5, 14.5]], ticks: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13], cand: [1, 6, 11] },
  '5': { pitch: 4, segs: [[32, 68], [145, 169]], ticks: [36, 40, 44, 48, 52, 56, 60, 64, 149, 153, 157, 161, 165], cand: [36, 40, 44, 48, 52, 56, 60, 64, 149, 153, 157, 161, 165] },
};
const specHue = (i) => `hsl(${(i * 53 + 18) % 360} 68% 58%)`;
const specClamp = (v, a, b) => Math.max(a, Math.min(b, v));
const specHalf = (n) => Math.max(0.4, (Number(n.w) || 20) / 10);
const specCenter = (n, bk) => {
  const ch = Number(n.ch) || 0, w = Number(n.w) || 20;
  if (bk === '2.4') return w >= 40 ? (ch <= 7 ? ch + 2 : ch - 2) : ch;
  if (w <= 20) return ch;
  // 5 GHz: centre of the wide block, in channel-number steps of 5 MHz.
  const base = ch >= 100 ? 100 : 36;
  const span = w === 160 ? 32 : w === 80 ? 16 : 8;
  return base + Math.floor((ch - base) / span) * span + span / 2 - 2;
};
const specCong = (nets, c, bk) => {
  let s = 0;
  for (const n of nets) {
    if (n.own) continue;
    const h = specHalf(n), ct = specCenter(n, bk);
    const lo = Math.max(c - 2, ct - h), hi = Math.min(c + 2, ct + h);
    s += Math.max(0, hi - lo) / 4 * Math.pow(specClamp((Number(n.sig) + 95) / 55, 0, 1), 2);
  }
  return Math.min(1, s);
};
const specBest = (nets, bk) => SPEC_BANDS[bk].cand
  .map((c) => [c, specCong(nets, c, bk)])
  .sort((a, b) => a[1] - b[1] || a[0] - b[0])[0][0];

function SpectrumChart(host, bk, nets) {
  const B = SPEC_BANDS[bk] || SPEC_BANDS['5'];
  let hi = -1, geo = {}, raf = 0, svgEl = null;
  host.innerHTML = '<div class="spec-svg"></div><div class="spec-tip hide"></div>';
  host.style.position = 'relative';
  const wrap = host.firstChild, tip = host.lastChild;

  function draw() {
    const w = Math.max(320, host.clientWidth || 760);
    const h = w < 560 ? 300 : 380;
    const L = w < 560 ? 34 : 46, R = 10, T = 20, PB = h - 64;
    const gap = B.segs.length > 1 ? 20 : 0;
    const tot = B.segs.reduce((a, s) => a + s[1] - s[0], 0);
    const k = (w - L - R - gap * (B.segs.length - 1)) / tot;
    const X = (c) => {
      let o = L;
      for (let i = 0; i < B.segs.length; i++) {
        const s = B.segs[i];
        if (c <= s[1] || i === B.segs.length - 1) return o + (c - s[0]) * k;
        o += (s[1] - s[0]) * k + gap;
      }
      return o;
    };
    const Y = (s) => T + (-22 - specClamp(s, -95, -22)) / 73 * (PB - T);
    geo = { X, Y, PB };
    const uid = 'sp' + Math.random().toString(36).slice(2, 8);
    let g = `<defs><clipPath id="${uid}">${B.segs.map((s) => `<rect x="${X(s[0]).toFixed(1)}" y="${T - 6}" width="${((s[1] - s[0]) * k).toFixed(1)}" height="${PB - T + 6}"/>`).join('')}</clipPath></defs>`;
    g += [-25, -50, -75, -90].map((v) => `<line x1="${L}" x2="${w - R}" y1="${Y(v).toFixed(1)}" y2="${Y(v).toFixed(1)}" stroke="var(--line-soft)"/><text x="${L - 8}" y="${(Y(v) + 4).toFixed(1)}" text-anchor="end" font-size="11" fill="var(--muted)">${v}</text>`).join('');
    g += '<text x="2" y="11" font-size="10.5" fill="var(--muted)">dBm</text>';
    g += B.ticks.map((c) => `<line x1="${X(c).toFixed(1)}" x2="${X(c).toFixed(1)}" y1="${T}" y2="${PB}" stroke="var(--line-soft)" stroke-dasharray="2 5"/>`).join('');
    g += `<g clip-path="url(#${uid})">`;
    nets.map((n, i) => i).sort((a, b) => (nets[a].sig || -95) - (nets[b].sig || -95)).forEach((i) => {
      const n = nets[i], half = specHalf(n), c = specCenter(n, bk), top = Math.max(0.3, half - 1.1);
      const x0 = X(c - half), x1 = X(c - top), x2 = X(c + top), x3 = X(c + half), t = Y(n.sig), d = x1 - x0;
      g += `<g class="net" data-i="${i}"><path d="M${x0.toFixed(1)} ${PB}C${(x0 + d * 0.55).toFixed(1)} ${PB} ${(x1 - d * 0.35).toFixed(1)} ${t.toFixed(1)} ${x1.toFixed(1)} ${t.toFixed(1)}L${x2.toFixed(1)} ${t.toFixed(1)}C${(x2 + d * 0.35).toFixed(1)} ${t.toFixed(1)} ${(x3 - d * 0.55).toFixed(1)} ${PB} ${x3.toFixed(1)} ${PB}Z" fill="${n.col}" fill-opacity="${n.own ? 0.34 : 0.2}" stroke="${n.col}" stroke-width="${n.own ? 2.4 : 1.4}" stroke-linejoin="round"/></g>`;
    });
    g += '</g>';
    const own = nets.find((n) => n.own);
    if (own) {
      const ox = X(specCenter(own, bk)).toFixed(1);
      g += `<line x1="${ox}" x2="${ox}" y1="${T}" y2="${PB}" stroke="var(--accent)" stroke-dasharray="3 4" opacity=".55"/>`;
    }
    const best = specBest(nets, bk);
    const boxes = [];
    nets.map((n, i) => i)
      .sort((a, b) => (nets[b].own ? 1 : 0) - (nets[a].own ? 1 : 0) || (nets[b].sig || -95) - (nets[a].sig || -95))
      .forEach((i) => {
        const n = nets[i];
        const txt = n.own ? `${n.ssid} · Ch ${n.ch}` : n.hidden ? 'hidden' : n.ssid;
        const tw = txt.length * 6.4 + 10;
        const cx = specClamp(X(specCenter(n, bk)), L + tw / 2, w - R - tw / 2);
        const ly = Math.max(13, Y(n.sig) - 7);
        const bx = { a: cx - tw / 2, b: cx + tw / 2, c: ly - 13, d: ly + 4 };
        if (!n.own && boxes.some((o) => bx.a < o.b && bx.b > o.a && bx.c < o.d && bx.d > o.c)) return;
        boxes.push(bx);
        g += `<text class="lb" data-i="${i}" x="${cx.toFixed(1)}" y="${ly.toFixed(1)}" text-anchor="middle" fill="${n.col}" font-weight="${n.own ? 700 : 500}"${n.hidden && !n.own ? ' font-style="italic"' : ''}>${esc(txt)}</text>`;
      });
    B.ticks.forEach((c) => {
      const cg = specCong(nets, c, bk), cw = Math.max(5, k * B.pitch * 0.78), isBest = c === best;
      g += `<rect x="${(X(c) - cw / 2).toFixed(1)}" y="${PB + 9}" width="${cw.toFixed(1)}" height="9" rx="3" fill="hsl(${Math.round(150 - cg * 140)} 62% 48%)"${isBest ? ' stroke="var(--accent)" stroke-width="2"' : ''}><title>Ch ${c}: ${Math.round(cg * 100)}% congested</title></rect>`;
      g += `<text x="${X(c).toFixed(1)}" y="${PB + 36}" text-anchor="middle" font-size="11.5" fill="${isBest ? 'var(--accent-ink)' : 'var(--muted)'}" font-weight="${isBest ? 800 : 500}">${c}</text>`;
      if (isBest) g += `<text x="${X(c).toFixed(1)}" y="${PB + 49}" text-anchor="middle" font-size="9.5" fill="var(--accent-ink)" font-weight="700">best</text>`;
    });
    wrap.innerHTML = `<svg class="spec" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(bk)} GHz spectrum: ${nets.length} networks. Best channel ${best}.">${g}</svg>`;
    svgEl = wrap.firstChild;
    apply();
    svgEl.addEventListener('pointermove', mv);
    svgEl.addEventListener('pointerdown', mv);
    svgEl.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') set(-1); });
  }

  function apply() {
    if (!svgEl) return;
    svgEl.classList.toggle('has-hi', hi >= 0);
    svgEl.querySelectorAll('[data-i]').forEach((e) => e.classList.toggle('on', Number(e.dataset.i) === hi));
  }

  function set(i, e) {
    hi = i;
    apply();
    document.querySelectorAll('.crow[data-i]').forEach((r) => r.classList.toggle('hl', Number(r.dataset.i) === i));
    if (i < 0 || !e) { tip.classList.add('hide'); return; }
    const n = nets[i], r = host.getBoundingClientRect(), px = e.clientX - r.left, py = e.clientY - r.top;
    tip.innerHTML = `<b><span class="dotc" style="background:${n.col}"></span>${esc(n.own ? `${n.ssid} (you)` : n.hidden ? 'hidden network' : n.ssid)}</b>Ch ${n.ch} · ${n.w} MHz · ${n.sig} dBm<div class="mono" style="font-size:11.5px;margin-top:2px">${esc(n.bssid)}</div>`;
    tip.classList.remove('hide');
    const tw = tip.offsetWidth;
    tip.style.left = specClamp(px + 14, 0, Math.max(0, host.clientWidth - tw)) + 'px';
    tip.style.top = Math.max(0, py - 70) + 'px';
  }

  function mv(e) {
    const r = svgEl.getBoundingClientRect(), px = e.clientX - r.left, py = e.clientY - r.top;
    let f = -1, bs = -999;
    nets.forEach((n, i) => {
      const hh = specHalf(n), ct = specCenter(n, bk);
      if (px >= geo.X(ct - hh) && px <= geo.X(ct + hh) && py >= geo.Y(n.sig) - 3 && py <= geo.PB && n.sig > bs) { bs = n.sig; f = i; }
    });
    set(f, e);
  }

  let ro = null;
  if (typeof ResizeObserver !== 'undefined') {
    ro = new ResizeObserver(() => { cancelAnimationFrame(raf); raf = requestAnimationFrame(draw); });
    ro.observe(host);
  }
  draw();
  return { highlight: (i) => set(i), destroy: () => { if (ro) ro.disconnect(); cancelAnimationFrame(raf); } };
}

export function registerWifiPages(registerRoute) {
  // Every Wi-Fi & Mesh page renders inside the Overview's visual scope (.ov2) plus .wf2 for the
  // few Wi-Fi-only extras. The classes are added on mount and removed on route change.
  const register = (id, fn) => registerRoute(id, async (el, ctx) => {
    el.classList.add('ov2', 'wf2');
    ctx.onCleanup(() => el.classList.remove('ov2', 'wf2'));
    return fn(el, ctx);
  });
  const PANEL_ICONS = [[/smart|mesh|roam/i, 'mesh'], [/schedule|time/i, 'clock'], [/optimi|spectrum|neighbo|analysis/i, 'sliders'], [/upstream|connect|extend/i, 'repeat'], [/ssid|slot|network/i, 'wifi'], [/radio|channel|power/i, 'wifi']];
  const panel = (title, body, right = '', cls = '') => {
    const icon = (PANEL_ICONS.find(([re]) => re.test(String(title))) || [0, 'wifi'])[1];
    return basePanel(title, body, right, cls).replace('<h2>', `<h2>${ic(icon)}`);
  };
  const ovTiles = (list) => `<div class="ov-top4 oh-wf-tiles">${list.map(([icon, k, v, m2]) => `<div class="ov-tile" title="${esc(k)}"><div class="k" title="${esc(k)}">${ic(icon)}<span>${esc(k)}</span></div><div class="v">${v}</div><div class="m">${m2}</div></div>`).join('')}</div>`;
  // ---------- Wi-Fi Settings group: 2.4 GHz / 5 GHz / Smart Connect ----------
  // OpenWrt model: one wifi-iface per SSID per radio; usteer steers a list of SSID names.
  const SLOT_COUNT = 3;
  const TX_MW = [[30,1000],[29,794],[28,630],[27,501],[26,398],[25,316],[24,251],[23,199],[22,158],[21,125],[20,100],[19,79],[18,63],[17,50],[16,39],[15,31],[14,25],[13,19],[12,15],[10,10],[8,6],[5,3],[0,1]];
  const TX_OPTS = [['', 'Auto (Driver Maximum)'], ...TX_MW.map(([d, m]) => [String(d), `${d} dBm (${m} mW)`])];
  const CC_OPTS = [['IN', 'IN - India'], ['US', 'US - United States'], ['GB', 'GB - United Kingdom'], ['DE', 'DE - Germany'], ['SG', 'SG - Singapore'], ['AU', 'AU - Australia'], ['JP', 'JP - Japan'], ['CN', 'CN - China'], ['00', '00 - World']];
  const HT_OPTS = [['HT20', '20 MHz (N)'], ['HT40', '40 MHz (N)'], ['VHT20', '20 MHz (AC)'], ['VHT40', '40 MHz (AC)'], ['VHT80', '80 MHz (AC)'], ['VHT160', '160 MHz (AC)'], ['HE20', '20 MHz (Wi-Fi 6 / AX)'], ['HE40', '40 MHz (Wi-Fi 6 / AX)'], ['HE80', '80 MHz (Wi-Fi 6 / AX)'], ['HE160', '160 MHz (Wi-Fi 6 / AX)']];
  const ENC_OPTS = [['psk2', 'WPA2-PSK (CCMP / AES)'], ['sae-mixed', 'WPA2/WPA3 Mixed (SAE + PSK)'], ['sae', 'WPA3-SAE Only'], ['psk-mixed', 'WPA/WPA2 Mixed'], ['none', 'Open (No password)']];
  const PMF_OPTS = [['0', 'Disabled'], ['1', 'Optional (Recommended for WPA2/3)'], ['2', 'Required (WPA3)']];
  const CELL_OPTS = [['0', 'Disabled (Default)'], ['1', 'Normal'], ['2', 'High'], ['3', 'Very High']];
  const TIMEADV_OPTS = [['0', 'Disabled'], ['2', 'UTC time at frame transmission']];
  const MACF_OPTS = [['', 'Disable (Allow all)'], ['allow', 'Allow listed only'], ['deny', 'Allow all except listed']];
  const NET_LABEL = (n) => n === 'lan' ? 'Home LAN (lan)' : n === 'guest' ? 'Guest Network (guest)' : n;

  const boolVal = (obj, k, def = false) => obj[k] === undefined ? def : String(obj[k]) === '1' || obj[k] === true;
  const radioBand = (r) => bandLabel(0, r?.band || (Number(r?.channel) > 14 ? '5g' : '2g'));
  const bandKey = (r) => radioBand(r) === '5 GHz' ? '5g' : radioBand(r) === '6 GHz' ? '6g' : '2g';
  const slotRank = (i) => (/^default_radio/.test(i.id) ? 0 : 1);
  const orderSlots = (list) => list.slice().sort((a, b) => slotRank(a) - slotRank(b));

  // One load for every Wi-Fi Settings view: radios, per-radio SSID slots, and usteer state.
  async function loadWifi() {
    const [uciW, statusW, uciN, uciU, caps] = await Promise.all([safeUci('wireless'), getWirelessStatus(), safeUci('network'), safeUci('usteer'), loadCaps().catch(() => null)]);
    const isUpstream = (id, v) => /^(loopback|wan|wan6|wwan|wg)/i.test(id) || /^(dhcp|dhcpv6|pppoe|wireguard)$/i.test(v?.proto || '');
    const lanNets = Object.entries(uciN).filter(([id, v]) => v?.['.type'] === 'interface' && !isUpstream(id, v)).map(([id]) => id);
    const hasGuestNet = Boolean(uciN.guest);
    // Always offer the guest network so every slot can be attached to it. If the
    // network does not exist yet, the view says so instead of silently failing.
    const netNames = [...new Set(['lan', 'guest', ...lanNets])];
    const radios = Object.entries(uciW)
      .filter(([, v]) => v?.['.type'] === 'wifi-device')
      .map(([id, v]) => ({ id, ...v, live: statusW?.[id], bandName: radioBand(v) }));
    const ifaces = Object.entries(uciW)
      .filter(([, v]) => v?.['.type'] === 'wifi-iface' && v.mode !== 'sta')
      .map(([id, v]) => ({ id, ...v }));
    const byRadio = {};
    for (const r of radios) {
      byRadio[r.id] = orderSlots(ifaces.filter((i) => i.device === r.id));
      for (const i of byRadio[r.id]) i.bandName = r.bandName;
    }
    const usteerEntry = Object.entries(uciU || {}).find(([, v]) => v?.['.type'] === 'usteer');
    const usteerSec = usteerEntry ? usteerEntry[0] : '';
    // Installed and running state comes from wifi_caps. UCI only says if a section exists.
    const capU = caps?.usteer || {};
    const usteerInstalled = Boolean(usteerEntry || capU.binary || capU.init || capU.config || caps?.packages?.usteer);
    const usteerConfigured = Boolean(usteerEntry && String(usteerEntry[1].enabled ?? '1') !== '0');
    const usteerRunning = caps ? Boolean(capU.running) : usteerConfigured;
    const usteerOn = usteerInstalled && (usteerEntry ? usteerConfigured : false);
    const rawList = usteerEntry?.[1]?.ssid_list;
    const ssidList = Array.isArray(rawList) ? rawList.slice() : String(rawList || '').split(/\s+/).filter(Boolean);

    // A logical network is one SSID name. It can have one member per band.
    const groups = [];
    for (const i of ifaces) {
      if (!i.ssid) continue;
      let g = groups.find((x) => x.ssid === i.ssid);
      if (!g) { g = { ssid: i.ssid, members: [], bands: [] }; groups.push(g); }
      g.members.push(i);
      if (!g.bands.includes(i.bandName)) g.bands.push(i.bandName);
    }
    for (const g of groups) {
      g.enabled = g.members.some((m) => String(m.disabled || '0') !== '1');
      g.smart = Boolean(usteerOn && ssidList.includes(g.ssid));
      g.canSmart = g.bands.length >= 2;
      g.locked = g.smart;
    }
    return { radios, ifaces, byRadio, netNames, hasGuestNet, usteerSec, usteerInstalled, usteerConfigured, usteerRunning, usteerOn, ssidList, groups };
  }

  const isGuestIface = (x) => (Array.isArray(x.network) ? x.network[0] : x.network) === 'guest';
  const slotTitleOf = (n, ssid, { empty = false, off = false } = {}) => {
    if (empty) return `SSID ${n} (Empty slot)`;
    if (!ssid) return `SSID ${n} (Unnamed${off ? ', Off' : ''})`;
    return `SSID ${n} · ${ssid}${off ? ' (Off)' : ''}`;
  };
  // Three logical SSID slots. A slot is the nth interface (ordered the same way on every
  // radio), so SSID 1..3 appear once even when a slot runs on both 2.4 GHz and 5 GHz.
  const orderedOn = (data, radioId) => orderSlots((data?.byRadio || {})[radioId] || []);
  const logicalSlots = (data) => {
    const slots = [];
    for (let n = 1; n <= SLOT_COUNT; n++) {
      const members = [];
      for (const r of (data?.radios || [])) {
        const ifc = orderedOn(data, r.id)[n - 1];
        if (ifc) members.push(ifc);
      }
      const ssid = members[0]?.ssid || '';
      const empty = members.length === 0;
      const off = !empty && members.every((m) => boolVal(m, 'disabled', false));
      slots.push({ key: `slot-${n}`, n, ssid, members, title: slotTitleOf(n, ssid, { empty, off }) });
    }
    return slots;
  };
  // Create a missing slot on one radio. Any lower empty slots are created as disabled
  // placeholders so SSID numbering stays stable (SSID 3 is always the third interface).
  const ensureSlotOnRadio = async (data, radioId, n, opts) => {
    const have = orderedOn(data, radioId);
    if (have[n - 1]) return;
    for (let k = have.length + 1; k < n; k++) {
      await uciAdd('wireless', 'wifi-iface', undefined, {
        device: radioId, mode: 'ap', ssid: `SSID ${k}`, network: 'lan', encryption: 'none', disabled: '1',
      });
    }
    await uciAdd('wireless', 'wifi-iface', undefined, {
      device: radioId, mode: 'ap', ssid: opts.ssid, network: opts.network || 'lan',
      encryption: opts.encryption || 'psk2', ...(opts.key ? { key: opts.key } : {}),
      hidden: opts.hidden === '1' ? '1' : '0', disabled: opts.disabled === '1' ? '1' : '0',
      ieee80211k: '1', ieee80211v: '1', bss_transition: '1',
    });
  };
  // Channel options for the channel pickers, per band label.
  const chListFor = (label) => label === '2.4 GHz'
    ? [['auto', 'Auto'], ...[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13].map((c) => [String(c), `Channel ${c}`])]
    : [['auto', 'Auto'], ...[36, 40, 44, 48, 52, 56, 60, 64, 100, 104, 108, 112, 116, 132, 136, 140, 149, 153, 157, 161, 165].map((c) => [String(c), `Channel ${c}`])];
  const lockedNote = `This SSID is managed by Smart Connect. Change it in the Smart Connect view.`;

  const draftRadio = (r) => ({
    disabled: boolVal(r, 'disabled', false) ? '1' : '0',
    country: r.country || 'IN',
    channel: String(r.channel || 'auto'),
    htmode: r.htmode || (r.band === '2g' ? 'HE20' : 'HE80'),
    txpower: r.txpower !== undefined ? String(r.txpower) : '',
    legacy_rates: boolVal(r, 'legacy_rates', false) ? '1' : '0',
    acs_exclude_dfs: boolVal(r, 'acs_exclude_dfs', false) ? '1' : '0',
    cell_density: String(r.cell_density ?? '0'),
    distance: r.distance !== undefined ? String(r.distance) : '',
    frag: r.frag !== undefined ? String(r.frag) : '',
    rts: r.rts !== undefined ? String(r.rts) : '',
    noscan: boolVal(r, 'noscan', false) ? '1' : '0',
    beacon_int: r.beacon_int !== undefined ? String(r.beacon_int) : '100',
    rxldpc: boolVal(r, 'rxldpc', true) ? '1' : '0',
  });

  const draftIface = (i) => ({
    disabled: boolVal(i, 'disabled', false) ? '1' : '0',
    ssid: i.ssid || '',
    network: Array.isArray(i.network) ? i.network[0] : (i.network || 'lan'),
    encryption: i.encryption || 'psk2',
    ieee80211w: String(i.ieee80211w ?? '0'),
    key: i.key || '',
    hidden: boolVal(i, 'hidden', false) ? '1' : '0',
    wmm: boolVal(i, 'wmm', true) ? '1' : '0',
    ieee80211r: boolVal(i, 'ieee80211r', false) ? '1' : '0',
    mobility_domain: i.mobility_domain || '',
    ieee80211k: boolVal(i, 'ieee80211k', false) ? '1' : '0',
    rrm_neighbor_report: boolVal(i, 'rrm_neighbor_report', i.ieee80211k === '1') ? '1' : '0',
    rrm_beacon_report: boolVal(i, 'rrm_beacon_report', i.ieee80211k === '1') ? '1' : '0',
    bss_transition: boolVal(i, 'bss_transition', false) ? '1' : '0',
    ieee80211v: boolVal(i, 'ieee80211v', i.bss_transition === '1') ? '1' : '0',
    time_advertisement: String(i.time_advertisement ?? '0'),
    wnm_sleep_mode: boolVal(i, 'wnm_sleep_mode', false) ? '1' : '0',
    wnm_sleep_mode_fixes: boolVal(i, 'wnm_sleep_mode_fixes', false) ? '1' : '0',
    proxy_arp: boolVal(i, 'proxy_arp', false) ? '1' : '0',
    macfilter: (i.macfilter === 'allow' || i.macfilter === 'deny') ? i.macfilter : '',
    maclist: Array.isArray(i.maclist) ? i.maclist.join('\n') : String(i.maclist || '').replace(/\s+/g, '\n'),
    multicast_to_unicast: boolVal(i, 'multicast_to_unicast', false) ? '1' : '0',
    isolate: boolVal(i, 'isolate', false) ? '1' : '0',
    bridge_isolate: boolVal(i, 'bridge_isolate', false) ? '1' : '0',
    short_preamble: boolVal(i, 'short_preamble', true) ? '1' : '0',
    dtim_period: String(i.dtim_period ?? '2'),
    wpa_group_rekey: String(i.wpa_group_rekey ?? '600'),
    skip_inactivity_poll: boolVal(i, 'skip_inactivity_poll', false) ? '1' : '0',
    max_inactivity: String(i.max_inactivity ?? '300'),
    max_listen_interval: String(i.max_listen_interval ?? '65535'),
    disassoc_low_ack: boolVal(i, 'disassoc_low_ack', true) ? '1' : '0',
    ifname: i.ifname || '',
    macaddr: i.macaddr || '',
  });

  // ---------- 2.4 GHz / 5 GHz view: radio tuning plus SSID slots 1..4 ----------
  const mountBand = (which) => async (el, ctx) => {
    const label = which === '5g' ? '5 GHz' : which === '6g' ? '6 GHz' : '2.4 GHz';
    let data = null;
    let radio = null;
    let iw = {};
    let tab = 'gen';
    let slotSel = '';
    let pendingSel = '';
    const ifaceTab = {};
    let draftR = {};
    let draftI = {};

    const load = async () => {
      data = await loadWifi();
      if (!ctx.alive()) return;
      radio = data.radios.find((r) => bandKey(r) === which) || null;
      if (!radio) { render(); return; }
      draftR = draftRadio(radio);
      draftI = {};
      for (const i of (data.byRadio[radio.id] || [])) draftI[i.id] = draftIface(i);
      if (pendingSel) {
        const ordered = orderSlots(data.byRadio[radio.id] || []);
        const idx = ordered.findIndex((i) => i.ssid === pendingSel);
        if (idx >= 0) slotSel = `slot-${idx + 1}`;
        pendingSel = '';
      }
      const ifn = radio.live?.interfaces?.[0]?.ifname;
      iw = ifn ? (await safeCall('iwinfo', 'info', { device: ifn }).catch(() => null)) || {} : {};
      if (!ctx.alive()) return;
      render();
    };

    const syncDraft = () => {
      el.querySelectorAll('[data-rk]').forEach((c) => {
        const k = c.dataset.rk;
        if (draftR[k] === undefined) return;
        draftR[k] = c.type === 'checkbox' ? (k === 'disabled' ? (c.checked ? '0' : '1') : (c.checked ? '1' : '0')) : c.value;
      });
      el.querySelectorAll('[data-ik]').forEach((c) => {
        const [id, k] = c.dataset.ik.split(':');
        if (!draftI[id]) return;
        draftI[id][k] = c.type === 'checkbox' ? (k === 'disabled' ? (c.checked ? '0' : '1') : (c.checked ? '1' : '0')) : c.value;
      });
    };

    const render = () => {
      if (!ctx.alive()) return;
      if (!radio) {
        el.innerHTML = `${head(`${label} Wi-Fi`, 'This router has no radio on this band.', 'Wi-Fi & Mesh · Wi-Fi Settings')}
          ${panel(`${label} radio`, `<p class="hint" style="margin:0">No ${label} radio was found in the wireless configuration.</p>`)}`;
        return;
      }
      const list = data.byRadio[radio.id] || [];
      const locked = new Set(data.groups.filter((g) => g.locked).map((g) => g.ssid));
      const d = draftR;
      const live = radio.live || {};
      // Only one SSID on this radio may use the guest network.
      const guestTaken = (exceptId) => list.some((i) => i.id !== exceptId && isGuestIface(draftI[i.id] || i));
      const netOptsFor = (cur, exceptId) => data.netNames
        .filter((n) => n !== 'guest' || cur === 'guest' || !guestTaken(exceptId))
        .map((n) => [n, NET_LABEL(n)]);
      const chList = label === '2.4 GHz'
        ? [['auto', 'Auto'], ...[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13].map((c) => [String(c), `Channel ${c}`])]
        : [['auto', 'Auto'], ...[36, 40, 44, 48, 52, 56, 60, 64, 100, 104, 108, 112, 116, 132, 136, 140, 149, 153, 157, 161, 165].map((c) => [String(c), `Channel ${c}${c >= 52 && c <= 144 ? ' (DFS)' : ''}`])];

      const radioBody = tab === 'gen' ? `
        ${row('Radio enabled', tg(d.disabled !== '1', live.up ? `Broadcasting${iw.channel ? ` · Ch ${iw.channel} · ${iw.txpower ?? '—'} dBm` : ''}` : 'Off', `Enable ${radio.id}`, 'data-rk="disabled"'), 'Turns the whole radio on or off.')}
        ${row('Channel', sel(chList, d.channel, 'data-rk="channel"'), iw.channel ? `Current live channel: Ch ${iw.channel}` : 'Auto picks the cleanest channel at boot.')}
        ${row('Channel width', sel(HT_OPTS, d.htmode, 'data-rk="htmode"'), 'Wider is faster but easier to disturb.')}
        ${row('Maximum transmit power', sel(TX_OPTS, d.txpower, 'data-rk="txpower"'), iw.txpower != null ? `Current driver power: ${iw.txpower} dBm` : 'Auto uses the country maximum.')}
        ${row('Country code', sel(CC_OPTS.some((x) => x[0] === d.country) ? CC_OPTS : [[d.country, d.country], ...CC_OPTS], d.country, 'data-rk="country"'))}
        ${row('Allow legacy 802.11b rates', tg(d.legacy_rates === '1', '', 'Legacy rates', 'data-rk="legacy_rates"'), 'Keep this off for more airtime.')}
        ${label !== '2.4 GHz' ? row('Exclude DFS channels (Auto)', tg(d.acs_exclude_dfs === '1', '', 'Exclude DFS', 'data-rk="acs_exclude_dfs"'), 'Stops Auto from using radar-wait channels.') : ''}
      ` : `
        ${row('Coverage cell density', sel(CELL_OPTS, d.cell_density, 'data-rk="cell_density"'), 'Sets the minimum basic rate for cleaner handoff.')}
        ${adv('Advanced RF tuning', `
          ${row('Distance optimization (m)', inp(d.distance, 'auto', 'text', 'data-rk="distance" style="max-width:160px"'), 'Distance to the farthest client. Empty means auto.')}
          ${row('Fragmentation threshold', inp(d.frag, 'off', 'text', 'data-rk="frag" style="max-width:160px"'), '256 to 2346 bytes, or empty for off.')}
          ${row('RTS/CTS threshold', inp(d.rts, 'off', 'text', 'data-rk="rts" style="max-width:160px"'), '0 to 2347 bytes, or empty for off.')}
          ${row('Force 40 MHz mode', tg(d.noscan === '1', '', 'Force 40 MHz', 'data-rk="noscan"'), 'Use 40 MHz even when neighbors overlap.')}
          ${row('Beacon interval (ms)', inp(d.beacon_int, '100', 'number', 'data-rk="beacon_int" min="15" max="1000" style="max-width:140px"'))}
          ${row('Rx LDPC', tg(d.rxldpc === '1', '', 'Rx LDPC', 'data-rk="rxldpc"'), 'Low-Density Parity-Check error correction.')}
        `)}
      `;

      // Three logical SSID slots on this radio. An empty slot shows its own setup fields.
      const ordered = orderSlots(list);
      const slots = [];
      for (let n = 1; n <= SLOT_COUNT; n++) slots.push({ key: `slot-${n}`, n, ifc: ordered[n - 1] || null });
      if (!slots.some((s) => s.key === slotSel)) slotSel = slots[0]?.key || '';
      const titleOf = (s) => slotTitleOf(s.n, s.ifc?.ssid || '', {
        empty: !s.ifc,
        off: Boolean(s.ifc && boolVal(s.ifc, 'disabled', false)),
      });

      const emptySlotCard = (s, title) => {
        const ns = `n-${s.key}`;
        return panel(title, `
          <p class="hint" style="margin:0 0 12px">This SSID slot is free. Fill in the details, then create it on the ${esc(label)} radio.</p>
          ${row('Network name (SSID)', inp('', 'My-WiFi', 'text', `id="${ns}-s"`))}
          ${row('Attached network', sel(netOptsFor('lan', null), 'lan', `id="${ns}-n"`), 'Use Home LAN for home devices, Guest Network for visitors. Only one SSID per radio can use guest.')}
          ${row('Wi-Fi password', `<div class="pwrow">${inp('', '8 or more characters (blank = open)', 'password', `id="${ns}-k"`)}<button type="button" class="btn sm js-eye">${ic('eye')}<span>Show</span></button></div>`, 'Blank makes an open network.')}
          <div class="form-actions" style="margin-top:0"><button type="button" class="btn sm primary" data-new-slot="${esc(s.key)}">${ic('plus')} Create ${esc(title)}</button></div>`,
          bd('Empty slot', 'warn'));
      };

      const slotCards = slots.map((s) => {
        const ifc = s.ifc;
        const title = titleOf(s);
        if (!ifc) return emptySlotCard(s, title);
        const x = draftI[ifc.id] || draftIface(ifc);
        const it = ifaceTab[ifc.id] || 'gen';
        const liveIface = (live.interfaces || []).find((li) => li.section === ifc.id);
        const isLocked = locked.has(ifc.ssid);
        if (isLocked) {
          return panel(title, `
            <div class="hint" style="margin:0 0 10px">${esc(lockedNote)}</div>
            <div class="form-actions" style="margin-top:0">
              <a class="btn sm primary" href="#wifi-smart">Open Smart Connect</a>
            </div>`, `${bd('Smart Connect', 'good')} ${bd(x.disabled === '1' ? 'Off' : 'On', x.disabled === '1' ? '' : 'good')}`);
        }
        let ifaceBody = '';
        if (it === 'gen') {
          ifaceBody = `
            ${row('Enable SSID', tg(x.disabled !== '1', '', 'Enable SSID', `data-ik="${esc(ifc.id)}:disabled"`), liveIface?.ifname ? `Interface ${liveIface.ifname}` : 'Currently off')}
            ${row('Network name (SSID)', inp(x.ssid, 'OpenWRT', 'text', `data-ik="${esc(ifc.id)}:ssid"`))}
            ${row('Attached network', sel(netOptsFor(x.network, ifc.id), x.network, `data-ik="${esc(ifc.id)}:network"`), 'Use lan for home devices, guest for visitors. Only one SSID can use guest.')}
            ${row('Security', sel(ENC_OPTS, x.encryption, `data-ik="${esc(ifc.id)}:encryption"`))}
            ${row('802.11w MFP', sel(PMF_OPTS, x.ieee80211w, `data-ik="${esc(ifc.id)}:ieee80211w"`))}
            ${row('Wi-Fi password', `<div class="pwrow">${inp(x.key, 'Minimum 8 characters', 'password', `data-ik="${esc(ifc.id)}:key"`)}<button type="button" class="btn sm js-eye">${ic('eye')}<span>Show</span></button></div>`, 'Leave blank to keep the current key.')}
            ${row('Hide SSID', tg(x.hidden === '1', '', 'Hide SSID', `data-ik="${esc(ifc.id)}:hidden"`), 'Stops the router from broadcasting this name.')}
            ${row('WMM mode', tg(x.wmm === '1', '', 'WMM', `data-ik="${esc(ifc.id)}:wmm"`), 'Needed for Wi-Fi 4/5/6 high rates.')}
          `;
        } else if (it === 'roam') {
          ifaceBody = `
            ${row('802.11r Fast Transition', tg(x.ieee80211r === '1', '', '802.11r', `data-ik="${esc(ifc.id)}:ieee80211r"`), 'Fast roaming between APs in the same mobility domain.')}
            ${row('Mobility Domain ID', inp(x.mobility_domain, '4f57', 'text', `data-ik="${esc(ifc.id)}:mobility_domain" maxlength="4" style="max-width:120px"`), 'Four hex digits, the same on every AP.')}
            ${row('802.11k RRM', tg(x.ieee80211k === '1', '', '802.11k', `data-ik="${esc(ifc.id)}:ieee80211k"`), 'Radio Resource Measurement reports.')}
            ${row('Neighbour Report', tg(x.rrm_neighbor_report === '1', '', 'Neighbour report', `data-ik="${esc(ifc.id)}:rrm_neighbor_report"`))}
            ${row('Beacon Report', tg(x.rrm_beacon_report === '1', '', 'Beacon report', `data-ik="${esc(ifc.id)}:rrm_beacon_report"`))}
            ${row('BSS Transition (802.11v)', tg(x.bss_transition === '1', '', '802.11v', `data-ik="${esc(ifc.id)}:bss_transition"`), 'Lets the AP ask a device to move band cleanly.')}
            ${row('Time Advertisement (802.11v)', sel(TIMEADV_OPTS, x.time_advertisement, `data-ik="${esc(ifc.id)}:time_advertisement"`))}
            ${row('WNM Sleep Mode', tg(x.wnm_sleep_mode === '1', '', 'WNM sleep', `data-ik="${esc(ifc.id)}:wnm_sleep_mode"`))}
            ${row('WNM Sleep Mode Fixes', tg(x.wnm_sleep_mode_fixes === '1', '', 'WNM fixes', `data-ik="${esc(ifc.id)}:wnm_sleep_mode_fixes"`))}
            ${row('ProxyARP', tg(x.proxy_arp === '1', '', 'ProxyARP', `data-ik="${esc(ifc.id)}:proxy_arp"`))}
          `;
        } else if (it === 'mac') {
          ifaceBody = `
            ${row('MAC address filter', sel(MACF_OPTS, x.macfilter, `data-ik="${esc(ifc.id)}:macfilter"`))}
            ${row('MAC address list', `<textarea class="ctl" placeholder="AA:BB:CC:DD:EE:FF&#10;11:22:33:44:55:66" data-ik="${esc(ifc.id)}:maclist">${esc(x.maclist)}</textarea>`, 'One MAC address per line.')}
          `;
        } else {
          ifaceBody = `
            ${row('Multi To Unicast', tg(x.multicast_to_unicast === '1', '', 'Multi to unicast', `data-ik="${esc(ifc.id)}:multicast_to_unicast"`), 'Sends multicast and ARP as unicast.')}
            ${row('Isolate clients', tg(x.isolate === '1', '', 'Isolate clients', `data-ik="${esc(ifc.id)}:isolate"`), 'Stops Wi-Fi clients on this SSID from talking to each other.')}
            ${row('Isolate bridge port', tg(x.bridge_isolate === '1', '', 'Isolate bridge port', `data-ik="${esc(ifc.id)}:bridge_isolate"`))}
            ${row('Short preamble', tg(x.short_preamble === '1', '', 'Short preamble', `data-ik="${esc(ifc.id)}:short_preamble"`))}
            ${row('DTIM interval', inp(x.dtim_period, '2', 'number', `data-ik="${esc(ifc.id)}:dtim_period" min="1" max="255" style="max-width:120px"`))}
            ${row('GTK rekey interval (sec)', inp(x.wpa_group_rekey, '600', 'number', `data-ik="${esc(ifc.id)}:wpa_group_rekey" min="0" style="max-width:140px"`))}
            ${row('Disable inactivity polling', tg(x.skip_inactivity_poll === '1', '', 'No inactivity poll', `data-ik="${esc(ifc.id)}:skip_inactivity_poll"`))}
            ${row('Station inactivity limit (sec)', inp(x.max_inactivity, '300', 'number', `data-ik="${esc(ifc.id)}:max_inactivity" min="1" style="max-width:140px"`))}
            ${row('Max allowed listen interval', inp(x.max_listen_interval, '65535', 'number', `data-ik="${esc(ifc.id)}:max_listen_interval" min="1" style="max-width:140px"`))}
            ${row('Disassociate on low ACK', tg(x.disassoc_low_ack === '1', '', 'Disassociate low ACK', `data-ik="${esc(ifc.id)}:disassoc_low_ack"`), 'Drops weak clients quickly.')}
            ${row('Override interface name', inp(x.ifname, liveIface?.ifname || 'auto', 'text', `data-ik="${esc(ifc.id)}:ifname" style="max-width:200px"`))}
            ${row('Override MAC address', inp(x.macaddr, 'driver default', 'text', `data-ik="${esc(ifc.id)}:macaddr" style="max-width:200px"`))}
          `;
        }
        const ssidTabSvgs = {
          gen: '<svg class="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.55a11 11 0 0 1 14.08 0"/><path d="M1.42 9a16 16 0 0 1 21.16 0"/><path d="M8.53 16.11a6 6 0 0 1 6.95 0"/><circle cx="12" cy="20" r="1"/></svg>',
          roam: '<svg class="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 2l4 4-4 4"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><path d="M7 22l-4-4 4-4"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/></svg>',
          mac: '<svg class="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/></svg>',
          adv: '<svg class="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="4" y1="21" x2="4" y2="14"/><line x1="4" y1="10" x2="4" y2="3"/><line x1="12" y1="21" x2="12" y2="12"/><line x1="12" y1="8" x2="12" y2="3"/><line x1="20" y1="21" x2="20" y2="16"/><line x1="20" y1="12" x2="20" y2="3"/><line x1="1" y1="14" x2="7" y2="14"/><line x1="9" y1="8" x2="15" y2="8"/><line x1="17" y1="16" x2="23" y2="16"/></svg>',
        };
        const trashSvg = '<svg class="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>';
        return panel(title, ifaceBody, `<div class="oh-ssid-acts">
          <div class="seg oh-itab oh-itab-ssid" role="tablist" aria-label="SSID settings">${[
            ['gen', 'General'],
            ['roam', 'Roaming (802.11k/v/r)'],
            ['mac', 'MAC Filter'],
            ['adv', 'Advanced Settings'],
          ].map(([id, lbl]) => `<button type="button" role="tab" data-itab="${esc(ifc.id)}" data-val="${id}" aria-pressed="${it === id}" aria-selected="${it === id}" aria-label="${esc(lbl)}" title="${esc(lbl)}">${ssidTabSvgs[id]}<span>${esc(lbl.split(' ')[0])}</span></button>`).join('')}</div>
          <button type="button" class="btn sm danger oh-ssid-rm" data-del-if="${esc(ifc.id)}" title="Remove ${esc(title)}" aria-label="Remove ${esc(title)}">${trashSvg}<span>Remove</span></button>
        </div>`, 'oh-ssid-panel');
      });

      el.innerHTML = `${head(`${label} Wi-Fi`, `Radio settings and ${SLOT_COUNT} SSIDs on the ${label} radio.`, 'Wi-Fi & Mesh · Wi-Fi Settings',
        `<button type="button" class="btn sm primary js-save">${ic('check')} Save &amp; Apply</button>`)}
        ${ovTiles([
          ['wifi', 'Radio', esc(live.up ? 'Broadcasting' : 'Off'), `${esc(radio.id)} · ${esc(label)}`],
          ['sliders', 'Channel', esc(iw.channel ? `Ch ${iw.channel}` : (d.channel === 'auto' ? 'Auto' : `Ch ${d.channel}`)), `${esc(d.htmode)} · ${esc(d.country)}`],
          ['pulse', 'Transmit power', esc(iw.txpower != null ? `${iw.txpower} dBm` : (d.txpower ? `${d.txpower} dBm` : 'Auto')), 'Driver power limit'],
          ['list', 'SSIDs on this radio', `${list.filter((i) => String(i.disabled || '0') !== '1').length} of ${list.length}`, `${list.filter(isGuestIface).length ? 'Includes guest SSID' : 'All on Home LAN'}`],
        ])}
        ${panel(`${radio.id.toUpperCase()} · ${label}`, radioBody, `<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
          ${seg('data-rtab', [['gen', 'General & Power'], ['rf', 'RF & Performance']], tab).replace('margin-bottom:16px', 'margin-bottom:0')}
          ${bd(live.up ? 'Up' : 'Off', live.up ? 'good' : '')}
        </div>`)}
        ${panel('SSID slots', row('Select SSID', sel(slots.map((s) => [s.key, titleOf(s)]), slotSel, 'id="slot-sel"'), `Each radio has ${SLOT_COUNT} SSIDs. Each SSID can use Home LAN or the Guest Network; only one per radio can use guest.`))}
        ${slotCards[Math.max(0, slots.findIndex((s) => s.key === slotSel))] || ''}
        ${acts('js-save', `Save & Apply ${label}`)}`;

      const slotEl = el.querySelector('#slot-sel');
      if (slotEl) slotEl.onchange = () => { syncDraft(); slotSel = slotEl.value; render(); };
      el.querySelectorAll('[data-ik$=":network"]').forEach((c) => {
        c.onchange = () => { syncDraft(); render(); };
      });
      el.querySelectorAll('[data-rtab]').forEach((b) => {
        b.onclick = () => { syncDraft(); tab = b.dataset.rtab; render(); };
      });
      el.querySelectorAll('[data-itab]').forEach((b) => {
        b.onclick = () => {
          syncDraft();
          const id = b.dataset.itab;
          ifaceTab[id] = ['gen', 'roam', 'mac', 'adv'][Array.from(b.parentElement.children).indexOf(b)] || 'gen';
          render();
        };
      });
      el.querySelectorAll('.js-eye').forEach((b) => {
        b.onclick = () => {
          const i = b.previousElementSibling;
          const show = i.type === 'password';
          i.type = show ? 'text' : 'password';
          b.querySelector('span').textContent = show ? 'Hide' : 'Show';
        };
      });
      el.querySelectorAll('[data-new-slot]').forEach((b) => { b.onclick = () => createSlot(b.dataset.newSlot, b); });
      el.querySelectorAll('[data-del-if]').forEach((b) => {
        b.onclick = () => confirmModal('Delete Wi-Fi SSID', `Remove wireless interface "${b.dataset.delIf}" from the ${label} radio?`, 'Delete', true, async () => {
          try {
            await uciDelete('wireless', b.dataset.delIf).catch((err) => {
              if (!/NOT_FOUND|NO_DATA/i.test(String(err?.message || ''))) throw err;
            });
            await uciCommit('wireless').catch((err) => {
              if (!/NO_DATA/i.test(String(err?.message || ''))) throw err;
            });
            await safeCall('openwrt.services', 'wifi_apply');
            toast('SSID removed');
            slotSel = '';
            await load();
          } catch (err) {
            toast(`Failed to remove SSID: ${err.message}`);
          }
        });
      });
      el.querySelectorAll('.js-discard').forEach((b) => { b.onclick = () => load(); });
      el.querySelectorAll('.js-save').forEach((b) => { b.onclick = save; });
    };

    // Create the SSID of an empty slot, from the fields shown under the SSID dropdown.
    const createSlot = async (slotKey, btn) => {
      const n = Number(slotKey.split('-').pop()) || 1;
      const pick = (suffix) => el.querySelector(`[id="n-${slotKey}-${suffix}"]`);
      const ssid = (pick('s')?.value || '').trim();
      const pw = pick('k')?.value || '';
      const net = pick('n')?.value || 'lan';
      const title = slotTitleOf(n, '');
      if (!ssid) { toast('Enter a network name'); return; }
      if (data.groups.some((g) => g.ssid === ssid)) { toast('That network name is already in use'); return; }
      if (pw && pw.length < 8) { toast('The password must have 8 or more characters'); return; }
      if (net === 'guest' && !data.hasGuestNet) { toast('Create the guest network in Network settings first'); return; }
      if (net === 'guest' && (data.byRadio[radio.id] || []).some(isGuestIface)) { toast('Only one SSID per radio can use the guest network'); return; }
      btn.disabled = true;
      try {
        await ensureSlotOnRadio(data, radio.id, n, {
          ssid, network: net, encryption: pw ? 'psk2' : 'none', key: pw, disabled: '0',
        });
        await uciCommit('wireless');
        await safeCall('openwrt.services', 'wifi_apply');
        toast(`Created ${title} · ${ssid}`);
        pendingSel = ssid;
        await load();
      } catch (err) {
        btn.disabled = false;
        toast(`Failed: ${err.message}`);
      }
    };

    const save = async () => {
      if (!radio) return;
      syncDraft();
      const locked = new Set(data.groups.filter((g) => g.locked).map((g) => g.ssid));
      for (const i of (data.byRadio[radio.id] || [])) {
        const x = draftI[i.id];
        if (!x || locked.has(i.ssid)) continue;
        if (x.disabled !== '1' && !String(x.ssid || '').trim()) {
          toast(`Enter a network name (SSID) for ${i.id} or turn off Enable SSID`);
          return;
        }
        if (x.encryption !== 'none' && x.key && x.key.length < 8) { toast(`The password for ${x.ssid || i.id} must have 8 or more characters`); return; }
      }
      const guestUse = (data.byRadio[radio.id] || []).filter((i) => isGuestIface(draftI[i.id] || i));
      if (guestUse.length > 1) { toast('Only one SSID per radio can use the guest network'); return; }
      if (guestUse.length && !data.hasGuestNet) { toast('Create the guest network in Network settings first'); return; }
      const btn = el.querySelector('.js-save');
      if (btn) btn.disabled = true;
      try {
        const d = draftR;
        const setVals = {
          disabled: d.disabled, country: d.country, channel: d.channel, htmode: d.htmode,
          legacy_rates: d.legacy_rates, acs_exclude_dfs: d.acs_exclude_dfs,
          cell_density: d.cell_density, noscan: d.noscan, rxldpc: d.rxldpc,
        };
        const optDel = [];
        for (const k of ['txpower', 'distance', 'frag', 'rts', 'beacon_int']) {
          const v = String(d[k] || '').trim();
          if (v && v !== 'auto' && v !== 'off') setVals[k] = v;
          else optDel.push(k);
        }
        await uciSet('wireless', radio.id, setVals);
        for (const dk of optDel) await uciDelete('wireless', radio.id, dk).catch(() => null);

        for (const i of (data.byRadio[radio.id] || [])) {
          const x = draftI[i.id];
          if (!x || locked.has(i.ssid)) continue;
          const vals = {
            disabled: x.disabled, ssid: String(x.ssid || '').trim(), network: x.network, encryption: x.encryption,
            ieee80211w: x.ieee80211w, hidden: x.hidden, wmm: x.wmm,
            ieee80211r: x.ieee80211r, ieee80211k: x.ieee80211k,
            rrm_neighbor_report: x.rrm_neighbor_report, rrm_beacon_report: x.rrm_beacon_report,
            bss_transition: x.bss_transition, ieee80211v: x.bss_transition,
            time_advertisement: x.time_advertisement, wnm_sleep_mode: x.wnm_sleep_mode,
            wnm_sleep_mode_fixes: x.wnm_sleep_mode_fixes, proxy_arp: x.proxy_arp,
            multicast_to_unicast: x.multicast_to_unicast,
            isolate: x.isolate, bridge_isolate: x.bridge_isolate,
            short_preamble: x.short_preamble, dtim_period: x.dtim_period || '2',
            wpa_group_rekey: x.wpa_group_rekey || '600',
            skip_inactivity_poll: x.skip_inactivity_poll,
            max_inactivity: x.max_inactivity || '300',
            max_listen_interval: x.max_listen_interval || '65535',
            disassoc_low_ack: x.disassoc_low_ack,
          };
          const macs = String(x.maclist || '').split(/[\n,\s]+/).map((m) => m.trim()).filter(Boolean);
          if ((x.macfilter === 'allow' || x.macfilter === 'deny') && macs.length) {
            vals.macfilter = x.macfilter;
            vals.maclist = macs;
          } else if (x.macfilter === 'allow' || x.macfilter === 'deny') {
            vals.macfilter = x.macfilter;
            await uciDelete('wireless', i.id, 'maclist').catch(() => null);
          } else {
            // No UCI option means allow-all on this firmware. Never write 'disable':
            // wifi-scripts rejects it and both radios fail to come up.
            await uciDelete('wireless', i.id, 'macfilter').catch(() => null);
            await uciDelete('wireless', i.id, 'maclist').catch(() => null);
          }
          if (x.encryption !== 'none' && x.key) vals.key = x.key;
          if (x.mobility_domain.trim()) vals.mobility_domain = x.mobility_domain.trim();
          else await uciDelete('wireless', i.id, 'mobility_domain').catch(() => null);
          if (x.ifname.trim()) vals.ifname = x.ifname.trim();
          else await uciDelete('wireless', i.id, 'ifname').catch(() => null);
          if (x.macaddr.trim()) vals.macaddr = x.macaddr.trim();
          else await uciDelete('wireless', i.id, 'macaddr').catch(() => null);
          await uciSet('wireless', i.id, vals);
        }
        const needsConfirm = await applyUciSafe(90);
        await safeCall('openwrt.services', 'wifi_apply');
        if (needsConfirm) {
          openKeep({
            seconds: 90,
            onKeep: async () => { await uciConfirm(); toast(`${label} Wi-Fi settings saved`); await load(); },
            onRevert: async () => { await uciRevert().catch(() => null); toast('Reverted Wi-Fi changes'); await load(); },
          });
        } else {
          toast(`${label} Wi-Fi settings applied`);
          await load();
        }
      } catch (err) {
        toast(`Failed to apply: ${err.message}`);
      } finally {
        const b = el.querySelector('.js-save');
        if (b) b.disabled = false;
      }
    };

    await load();
  };

  register('wifi-24', mountBand('2g'));
  register('wifi-5', mountBand('5g'));

  // ---------- Smart Connect view: one logical SSID slot, merged across bands, steered by usteer ----------
  register('wifi-smart', async (el, ctx) => {
    let data = null;
    let slotSel = 'slot-1';
    let masterOn = false;
    let edits = {};
    let radioDrafts = {};
    let scRadioId = '';
    let scTab = 'gen';

    const load = async () => {
      data = await loadWifi();
      if (!ctx.alive()) return;
      masterOn = data.usteerOn && data.ssidList.length > 0;
      const initial = data.ssidList[0] || null;
      const all = logicalSlots(data);
      slotSel = (all.find((s) => s.members.some((m) => m.ssid === initial)) || all[0])?.key || 'slot-1';
      const chosen = all.find((s) => s.key === slotSel);
      scRadioId = chosen?.members[0]?.device || data.radios[0]?.id || '';
      scTab = 'gen';
      edits = {};
      radioDrafts = {};
      render();
    };

    const slots = () => logicalSlots(data || { radios: [] });
    const chosenSlot = () => slots().find((s) => s.key === slotSel) || null;
    const isMaster = () => masterOn;
    const memberIds = (s) => new Set((s?.members || []).map((m) => m.id));

    const radioDraftOf = (r) => ({
      disabled: boolVal(r, 'disabled', false) ? '1' : '0',
      channel: r.channel || 'auto',
      htmode: r.htmode || (r.bandName === '2.4 GHz' ? 'HE20' : 'HE80'),
      txpower: r.txpower !== undefined ? String(r.txpower) : '',
      legacy_rates: boolVal(r, 'legacy_rates', false) ? '1' : '0',
      country: r.country || 'IN',
      acs_exclude_dfs: boolVal(r, 'acs_exclude_dfs', false) ? '1' : '0',
      cell_density: String(r.cell_density ?? '0'),
      distance: r.distance !== undefined ? String(r.distance) : '',
      frag: r.frag !== undefined ? String(r.frag) : '',
      rts: r.rts !== undefined ? String(r.rts) : '',
      noscan: boolVal(r, 'noscan', false) ? '1' : '0',
      beacon_int: r.beacon_int !== undefined ? String(r.beacon_int) : '100',
      rxldpc: boolVal(r, 'rxldpc', true) ? '1' : '0',
    });

    // Keep radio drafts for every radio, including ones not currently on screen.
    const syncRadioDrafts = () => {
      el.querySelectorAll('[data-rr-id]').forEach((c) => {
        const rid = c.dataset.rrId;
        if (!radioDrafts[rid]) {
          const r = (data?.radios || []).find((x) => x.id === rid);
          radioDrafts[rid] = r ? radioDraftOf(r) : null;
        }
        if (!radioDrafts[rid]) return;
        const k = c.dataset.rr;
        radioDrafts[rid][k] = c.type === 'checkbox' ? (c.checked ? '1' : '0') : c.value;
      });
    };

    const cardDefaults = (s) => {
      const m = s.members[0];
      return {
        ssid: s.ssid || '',
        key: m?.key || '',
        encryption: m?.encryption || 'psk2',
        hidden: String(m?.hidden || '0') === '1' ? '1' : '0',
        network: Array.isArray(m?.network) ? m.network[0] : (m?.network || 'lan'),
      };
    };

    const readCard = () => {
      const s = chosenSlot();
      const card = el.querySelector('.smart-card');
      if (!s || !card) return;
      const val = (f) => card.querySelector(`[data-scf="${f}"]`);
      const cur = edits[s.key] || cardDefaults(s);
      edits[s.key] = {
        ssid: val('ssid')?.value ?? cur.ssid,
        key: val('key')?.value ?? cur.key,
        encryption: val('encryption')?.value ?? cur.encryption,
        hidden: val('hidden')?.checked ? '1' : '0',
        network: val('network')?.value ?? cur.network,
      };
    };

    // Same rows and the same two pill tabs as the 2.4 GHz / 5 GHz views.
    const genRows = (r) => {
      const d = radioDrafts[r.id] || radioDraftOf(r);
      const chOpts = chListFor(r.bandName);
      return [
        row('Channel', sel(chOpts.some((x) => x[0] === d.channel) ? chOpts : [[d.channel, d.channel], ...chOpts], d.channel, `data-rr-id="${esc(r.id)}" data-rr="channel"`), 'Auto picks the cleanest channel at boot.'),
        row('Channel width', sel(HT_OPTS, d.htmode, `data-rr-id="${esc(r.id)}" data-rr="htmode"`), 'Wider is faster but easier to disturb.'),
        row('Maximum transmit power', sel(TX_OPTS, d.txpower, `data-rr-id="${esc(r.id)}" data-rr="txpower"`), 'Auto uses the country maximum.'),
        row('Country code', sel(CC_OPTS.some((x) => x[0] === d.country) ? CC_OPTS : [[d.country, d.country], ...CC_OPTS], d.country, `data-rr-id="${esc(r.id)}" data-rr="country"`)),
        row('Allow legacy 802.11b rates', tg(d.legacy_rates === '1', '', 'Legacy rates', `data-rr-id="${esc(r.id)}" data-rr="legacy_rates"`), 'Keep this off for more airtime.'),
        r.bandName !== '2.4 GHz' ? row('Exclude DFS channels (Auto)', tg(d.acs_exclude_dfs === '1', '', 'Exclude DFS', `data-rr-id="${esc(r.id)}" data-rr="acs_exclude_dfs"`), 'Stops Auto from using radar-wait channels.') : '',
      ].join('');
    };
    const rfRows = (r) => {
      const d = radioDrafts[r.id] || radioDraftOf(r);
      return [
        row('Coverage cell density', sel(CELL_OPTS, d.cell_density, `data-rr-id="${esc(r.id)}" data-rr="cell_density"`), 'Sets the minimum basic rate for cleaner handoff.'),
        row('Distance optimization (m)', inp(d.distance, 'auto', 'text', `data-rr-id="${esc(r.id)}" data-rr="distance" style="max-width:160px"`), 'Distance to the farthest client. Empty means auto.'),
        row('Fragmentation threshold', inp(d.frag, 'off', 'text', `data-rr-id="${esc(r.id)}" data-rr="frag" style="max-width:160px"`), '256 to 2346 bytes, or empty for off.'),
        row('RTS/CTS threshold', inp(d.rts, 'off', 'text', `data-rr-id="${esc(r.id)}" data-rr="rts" style="max-width:160px"`), '0 to 2347 bytes, or empty for off.'),
        row('Force 40 MHz mode', tg(d.noscan === '1', '', 'Force 40 MHz', `data-rr-id="${esc(r.id)}" data-rr="noscan"`), 'Use 40 MHz even when neighbors overlap.'),
        row('Beacon interval (ms)', inp(d.beacon_int, '100', 'number', `data-rr-id="${esc(r.id)}" data-rr="beacon_int" min="15" max="1000" style="max-width:140px"`)),
        row('Rx LDPC', tg(d.rxldpc === '1', '', 'Rx LDPC', `data-rr-id="${esc(r.id)}" data-rr="rxldpc"`), 'Low-Density Parity-Check error correction.'),
      ].join('');
    };

    const cardHtml = (s) => {
      const v = edits[s.key] || cardDefaults(s);
      const radios = (data.radios || []).filter((r) => ['2g', '5g'].includes(bandKey(r)));
      const shown = radios.find((r) => r.id === scRadioId) || radios[0] || null;
      if (shown && scRadioId !== shown.id) scRadioId = shown.id;
      if (shown && !radioDrafts[shown.id]) radioDrafts[shown.id] = radioDraftOf(shown);
      const bandSeg = radios.length > 1
        ? seg('data-scr', radios.map((r) => [r.id, r.bandName]), scRadioId).replace('margin-bottom:16px', 'margin-bottom:0')
        : bd(shown?.bandName || '—');
      const tabSeg = seg('data-sctab', [['gen', 'General & Power'], ['rf', 'RF & Performance']], scTab).replace('margin-bottom:16px', 'margin-bottom:0');
      const missing = isMaster() ? radios.filter((r) => !s.members.some((m) => m.device === r.id)) : [];
      return `<div class="smart-card" data-scard="0">
        <div class="smart-card-h"><b>${esc(s.ssid || `SSID ${s.n}`)}</b><span>${s.members.map((m) => bd(m.bandName)).join(' ')}${s.members.length ? '' : bd('New slot', 'warn')}</span></div>
        ${row('Network name (SSID)', inp(v.ssid, 'My-WiFi', 'text', 'data-scf="ssid"'), 'This one name goes to every band in the slot.')}
        ${row('Security', sel(ENC_OPTS, v.encryption, 'data-scf="encryption"'))}
        ${row('Wi-Fi password', `<div class="pwrow">${inp(v.key, 'Leave blank to keep the current key', 'password', 'data-scf="key"')}<button type="button" class="btn sm js-eye">${ic('eye')}<span>Show</span></button></div>`, 'The same key goes to every band in the slot.')}
        ${row('Attached network', sel(data.netNames.map((n) => [n, NET_LABEL(n)]), v.network, 'data-scf="network"'), data.hasGuestNet ? 'Use Home LAN for home devices, Guest Network for visitors.' : 'Use Home LAN for home devices. The guest network (guest) does not exist yet.')}
        ${row('Hide SSID', tg(v.hidden === '1', '', 'Hide SSID', 'data-scf="hidden"'), 'Stops the router from broadcasting this name.')}
        ${shown ? panel(`Radio · ${shown.bandName} (${shown.id})`, scTab === 'gen' ? genRows(shown) : rfRows(shown), `<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">${bandSeg}${tabSeg}</div>`) : ''}
        ${missing.length ? `<p class="hint" style="margin:8px 0 0">Smart Connect will create this slot on ${missing.map((r) => esc(r.bandName)).join(' and ')} when you save.</p>` : ''}
      </div>`;
    };

    const render = () => {
      if (!ctx.alive() || !data) return;
      const master = isMaster();
      const s = chosenSlot();
      const slotOpts = slots().map((x) => [x.key, x.title]);
      const mergedBands = s ? [...new Set(s.members.map((m) => m.bandName))] : [];
      el.innerHTML = `${head('Smart Connect', 'Use one network name on 2.4 GHz and 5 GHz. The router moves each device to the best band.', 'Wi-Fi & Mesh · Wi-Fi Settings',
        `<button type="button" class="btn sm primary js-sc-save">${ic('check')} Save Smart Connect</button>`)}
        ${ovTiles([
          ['mesh', 'Smart Connect', esc(master ? 'On' : 'Off'), master ? 'One SSID on both bands' : 'Bands are separate'],
          ['wifi', 'Bands merged', esc(mergedBands.length ? mergedBands.join(' + ') : '—'), 'One name, one password'],
          ['shield', 'Band steering', esc(!data.usteerInstalled ? 'Not installed' : data.usteerRunning ? 'usteer running' : data.usteerConfigured ? 'usteer stopped' : 'usteer disabled'), data.usteerInstalled ? (data.usteerRunning ? 'Moves devices to the better band' : 'Installed on this router. Not running now.') : 'Install usteer to enable steering'],
          ['list', 'SSID slots', String(SLOT_COUNT), 'SSID 1 · SSID 2 · SSID 3'],
        ])}
        ${panel('Smart Connect', `
          ${row('Smart Connect', tg(master, master ? 'On' : 'Off', 'Smart Connect', 'id="sc-master"'), 'On is like TP-Link Smart Connect. Off keeps every band separate.')}
          ${row('Band steering', data.usteerInstalled ? bd(data.usteerRunning ? 'Running (usteer)' : data.usteerConfigured ? 'Stopped (usteer)' : 'Disabled (usteer)', data.usteerRunning ? 'good' : 'warn') : bd('usteer not installed', 'warn'), data.usteerInstalled ? (data.usteerRunning ? 'usteer moves a device to 5 GHz when that band is better.' : 'usteer is installed. Start it or save Smart Connect to start it.') : 'Install usteer to enable steering')}
          ${row('SSID managed', master ? (s ? `<b>${esc(s.ssid || `SSID ${s.n}`)}</b>` : 'None') : bd('None'))}
        `)}
        ${panel('Select SSID', row('Select SSID', sel(slotOpts, slotSel, 'id="sc-slot-sel"'), 'Choose which SSID slot Smart Connect manages.'), `Three logical slots: ${slotOpts.map((x) => esc(x[1].split(' · ')[0])).join(', ')}.`)}
        ${s ? panel('Smart Connect network', cardHtml(s), bd(master ? 'Managed' : 'Not managed', master ? 'good' : '')) : `<p class="hint" style="margin:0">Select an SSID slot on the dropdown to edit its Smart Connect settings.</p>`}
        <p class="hint" style="margin:0 0 6px">While Smart Connect is on, the chosen slot is locked on the 2.4 GHz and 5 GHz pages. Change it here.</p>
        ${acts('js-sc-save', 'Save Smart Connect')}`;

      el.querySelectorAll('.js-eye').forEach((b) => {
        b.onclick = () => {
          const i = b.previousElementSibling;
          const show = i.type === 'password';
          i.type = show ? 'text' : 'password';
          b.querySelector('span').textContent = show ? 'Hide' : 'Show';
        };
      });
      el.querySelectorAll('[data-scf="network"]').forEach((c) => { c.onchange = () => { readCard(); render(); }; });
      const masterEl = el.querySelector('#sc-master');
      if (masterEl) masterEl.onchange = () => { readCard(); syncRadioDrafts(); masterOn = masterEl.checked; render(); };
      const slotEl = el.querySelector('#sc-slot-sel');
      if (slotEl) slotEl.onchange = () => {
        readCard(); syncRadioDrafts(); slotSel = slotEl.value;
        const c = chosenSlot();
        scRadioId = c?.members[0]?.device || data.radios[0]?.id || '';
        render();
      };
      el.querySelectorAll('[data-scr]').forEach((b) => {
        b.onclick = () => { readCard(); syncRadioDrafts(); scRadioId = b.dataset.scr; render(); };
      });
      el.querySelectorAll('[data-sctab]').forEach((b) => {
        b.onclick = () => { readCard(); syncRadioDrafts(); scTab = b.dataset.sctab; render(); };
      });
      el.querySelectorAll('.js-sc-save').forEach((b) => { b.onclick = save; });
      el.querySelectorAll('.js-discard').forEach((b) => { b.onclick = load; });
    };

    const save = async () => {
      if (!data) return;
      if (!data.usteerInstalled) { toast('usteer is not installed on this router'); return; }
      readCard();
      syncRadioDrafts();
      const master = isMaster();
      const s = chosenSlot();
      if (!s) { toast('Select an SSID slot'); return; }
      const v = edits[s.key] || cardDefaults(s);
      const name = String(v.ssid || '').trim();
      if (!name) { toast('Enter a network name for this SSID slot'); return; }
      const ids = memberIds(s);
      if (data.ifaces.some((i) => i.ssid === name && !ids.has(i.id))) { toast(`The name ${name} is already used by another SSID`); return; }
      if (v.encryption !== 'none' && v.key && v.key.length < 8) { toast(`The password for ${name} must have 8 or more characters`); return; }
      if ((v.network || 'lan') === 'guest' && data.ifaces.some((i) => !ids.has(i.id) && isGuestIface(i))) {
        toast('Only one SSID can use the guest network'); return;
      }
      if ((v.network || 'lan') === 'guest' && !data.hasGuestNet) {
        toast('Create the guest network in Network settings first'); return;
      }
      const btn = el.querySelector('.js-sc-save');
      if (btn) btn.disabled = true;
      // One key for every band. If the first member has no key but another does,
      // reuse that key so the merged SSID really is the same network everywhere.
      const sharedKey = v.key || s.members.map((m) => m.key).find(Boolean) || '';
      try {
        for (const m of s.members) {
          const vals = {
            ssid: name, network: v.network || 'lan', encryption: v.encryption || 'psk2',
            hidden: v.hidden === '1' ? '1' : '0',
            disabled: master ? '0' : (String(m.disabled || '0') === '1' ? '1' : '0'),
          };
          if (v.encryption === 'none') await uciDelete('wireless', m.id, 'key').catch(() => null);
          else if (sharedKey) vals.key = sharedKey;
          await uciSet('wireless', m.id, vals);
        }
        // Enabling Smart Connect merges the slot onto both 2.4 GHz and 5 GHz.
        if (master) {
          for (const r of data.radios.filter((x) => ['2g', '5g'].includes(bandKey(x)))) {
            if (!s.members.some((m) => m.device === r.id)) {
              await ensureSlotOnRadio(data, r.id, s.n, {
                ssid: name, network: v.network || 'lan', encryption: v.encryption || 'psk2',
                key: v.encryption === 'none' ? '' : sharedKey, hidden: v.hidden, disabled: '0',
              });
            }
          }
        }
        // Radio tuning uses the same UCI radio device writes as the band views.
        for (const r of data.radios.filter((x) => ['2g', '5g'].includes(bandKey(x)))) {
          const d = radioDrafts[r.id] || radioDraftOf(r);
          const setVals = {
            disabled: master ? '0' : d.disabled,
            country: d.country, channel: d.channel, htmode: d.htmode,
            legacy_rates: d.legacy_rates, acs_exclude_dfs: d.acs_exclude_dfs,
            cell_density: d.cell_density, noscan: d.noscan, rxldpc: d.rxldpc,
          };
          const optDel = [];
          for (const k of ['txpower', 'distance', 'frag', 'rts', 'beacon_int']) {
            const val = String(d[k] || '').trim();
            if (val && val !== 'auto' && val !== 'off') setVals[k] = val;
            else optDel.push(k);
          }
          await uciSet('wireless', r.id, setVals);
          for (const k of optDel) await uciDelete('wireless', r.id, k).catch(() => null);
        }
        if (master) {
          const vals = { enabled: '1', ssid_list: [name], band_steering_interval: '10000', assoc_steering: '1' };
          if (data.usteerSec) await uciSet('usteer', data.usteerSec, vals);
          else await uciAdd('usteer', 'usteer', 'openhome', vals);
        } else if (data.usteerSec) {
          await uciSet('usteer', data.usteerSec, { enabled: '0' });
          await uciDelete('usteer', data.usteerSec, 'ssid_list').catch(() => null);
        }
        const needsConfirm = await applyUciSafe(90);
        await safeCall('openwrt.services', 'wifi_apply');
        await fileExec('/etc/init.d/usteer', [master ? 'restart' : 'stop']).catch(() => null);
        if (needsConfirm) {
          openKeep({
            seconds: 90,
            onKeep: async () => {
              await uciConfirm();
              toast(master ? `Smart Connect on · ${name}` : 'Smart Connect off');
              await load();
            },
            onRevert: async () => {
              await uciRevert().catch(() => null);
              await fileExec('/etc/init.d/usteer', ['restart']).catch(() => null);
              toast('Reverted Smart Connect changes');
              await load();
            },
          });
        } else {
          toast(master ? `Smart Connect on · ${name}` : 'Smart Connect off');
          await load();
        }
      } catch (err) {
        toast(`Failed: ${err.message}`);
      } finally {
        const b = el.querySelector('.js-sc-save');
        if (b) b.disabled = false;
      }
    };

    await load();
  });

  // 3. MESH NETWORK
  // 4. EXTEND WI-FI (3-step wizard from Extend Wi-Fi.html)
  register('extend', async (el, ctx) => {
    let step = 1; // 1 = scan/pick, 2 = credentials, 3 = connected
    let networks = [];
    let scanning = false;
    let picked = null;
    let selectedBand = '5g';
    let capsRaw = null;

    const scanAirwaves = async () => {
      scanning = true;
      render();
      capsRaw = await loadCaps().catch(() => null);
      const found = [];
      const svcScan = await safeCall('openwrt.services', 'wifi_scan', {});
      if (Array.isArray(svcScan?.radios) && svcScan.radios.length) {
        for (const rad of svcScan.radios) {
          for (const ap of rad.results || []) {
            if (!ap?.ssid) continue;
            const auths = Array.isArray(ap.encryption?.authentication) ? ap.encryption.authentication : [];
            const isSaeOnly = ap.encryption?.enabled && auths.includes('sae') && !auths.includes('psk');
            const encLabel = ap.encryption?.enabled ? (isSaeOnly ? 'WPA3' : ap.encryption?.wpa ? 'WPA2/3' : 'WEP') : 'Open';
            found.push({
              ssid: ap.ssid,
              bssid: ap.bssid || '',
              channel: ap.channel || 0,
              signal: ap.signal ?? -75,
              encryption: encLabel,
              encUci: ap.encryption?.enabled ? (isSaeOnly ? 'sae' : 'psk2') : 'none',
              band: Number(ap.channel) > 165 ? '6 GHz' : Number(ap.channel) > 14 ? '5 GHz' : '2.4 GHz',
              radio: rad.radio_name || 'radio0',
            });
          }
        }
      } else {
        const statusW = await getWirelessStatus();
        const radios = statusW ? Object.entries(statusW) : [['radio0', {}], ['radio1', {}]];
        for (const [rName, rData] of radios) {
          const ifn = rData?.interfaces?.[0]?.ifname || rName;
          const r = await safeCall('iwinfo', 'scan', { device: ifn });
          for (const ap of Array.isArray(r?.results) ? r.results : []) {
            if (!ap?.ssid) continue;
            const auths = Array.isArray(ap.encryption?.authentication) ? ap.encryption.authentication : [];
            const isSaeOnly = ap.encryption?.enabled && auths.includes('sae') && !auths.includes('psk');
            const encLabel = ap.encryption?.enabled ? (isSaeOnly ? 'WPA3' : ap.encryption?.wpa ? 'WPA2/3' : 'WEP') : 'Open';
            found.push({
              ssid: ap.ssid,
              bssid: ap.bssid || '',
              channel: ap.channel || 0,
              signal: ap.signal ?? -75,
              encryption: encLabel,
              encUci: ap.encryption?.enabled ? (isSaeOnly ? 'sae' : 'psk2') : 'none',
              band: Number(ap.channel) > 165 ? '6 GHz' : Number(ap.channel) > 14 ? '5 GHz' : '2.4 GHz',
              radio: rName,
            });
          }
        }
      }
      // Deduplicate strongest signal per SSID+band
      const dedup = new Map();
      for (const ap of found.sort((a, b) => b.signal - a.signal)) {
        const k = `${ap.ssid}__${ap.band}`;
        if (!dedup.has(k)) dedup.set(k, ap);
      }
      networks = [...dedup.values()];
      scanning = false;
      if (ctx.alive()) render();
    };

    const render = () => {
      if (!ctx.alive()) return;
      if (step === 1) {
        el.innerHTML = `${head('Extend Wi-Fi', 'Join an existing Wi-Fi router wirelessly as your WAN uplink (STA Repeater Bridge).', 'Wi-Fi & Mesh', `<button type="button" class="btn sm" id="ext-rescan" ${scanning ? 'disabled' : ''}>${ic('refresh')} ${scanning ? 'Scanning…' : 'Scan nearby Wi-Fi'}</button>`)}
          <section class="ms-note">${ico('mesh')}<div><b>Have an Ethernet cable? Use it instead.</b><span>A second OpenWrt router on a LAN cable keeps full speed and gives real roaming (see <a href="#mesh">True Mesh &amp; Roaming</a>). A wireless repeater shares one radio's airtime and the router may have to move your Wi-Fi channel to match the upstream network.</span></div></section>
          ${(() => { const sc = describeCaps(capsRaw, []).find((r) => r.id === 'scan'); return sc && sc.state !== 'active' && capsRaw ? `<section class="ms-note warn" role="alert">${ico('alert')}<div><b>Wi-Fi scanning is ${esc(sc.state)}</b><span>${esc(sc.detail)}</span></div></section>` : ''; })()}
          ${panel('1. Choose upstream Wi-Fi network', `
            <p class="hint" style="margin:0 0 12px">Select the router network you want OpenHome Router to repeat.</p>
            ${scanning && !networks.length ? `<div class="empty">Scanning 2.4 GHz and 5 GHz airwaves…</div>` :
              networks.length ? `<div class="devlist">${networks.map((ap, i) => `
                <button type="button" class="devrow2 devlist-row" data-ap="${i}">
                  <div class="devicon">${ic('wifi')}</div>
                  <div class="dn"><b>${esc(ap.ssid)}</b><small>${esc(ap.band)} · Ch ${esc(ap.channel)} · ${esc(ap.encryption)} · ${esc(ap.bssid)}</small></div>
                  <div class="rt">${sigHtml(dbmToBars(ap.signal))}<small class="mono">${ap.signal} dBm</small></div>
                </button>`).join('')}</div>`
                : `<div class="empty">No Wi-Fi networks found. Tap <b>Scan nearby Wi-Fi</b> to search again.</div>`}
          `)}`;
        el.querySelector('#ext-rescan').onclick = scanAirwaves;
        el.querySelectorAll('[data-ap]').forEach((b) => {
          b.onclick = () => { picked = networks[Number(b.dataset.ap)]; step = 2; render(); };
        });
      } else if (step === 2 && picked) {
        el.innerHTML = `${head('Extend Wi-Fi', 'Enter credentials to link this router to your upstream Wi-Fi.', 'Wi-Fi & Mesh')}
          ${panel('2. Connect to upstream network', `
            <div class="ext-head">
              <div class="devicon">${ic('wifi')}</div>
              <div><b>${esc(picked.ssid)}</b><div class="hint" style="margin:2px 0 0">${esc(picked.band)} · Channel ${esc(picked.channel)} · ${esc(picked.encryption)}</div></div>
              <button type="button" class="btn sm" id="ext-chg">Change network</button>
            </div>
            ${picked.encryption !== 'Open' ? row('Wi-Fi password', `<div class="pwrow">${inp('', 'Enter upstream Wi-Fi password', 'password', 'id="ext-pw"')}<button type="button" class="btn sm js-eye">${ic('eye')}<span>Show</span></button></div>`) : row('Security', bd('Open network', 'warn'))}
            ${row('Uplink radio', `<span class="mono">${esc(picked.radio.toUpperCase())} (${esc(picked.band)})</span>`)}
            <div class="form-actions">
              <button type="button" class="btn" id="ext-back">Back</button>
              <button type="button" class="btn primary" id="ext-go">Connect &amp; Extend</button>
            </div>
          `)}`;
        el.querySelector('#ext-chg').onclick = () => { step = 1; render(); };
        el.querySelector('#ext-back').onclick = () => { step = 1; render(); };
        el.querySelector('.js-eye')?.addEventListener('click', (e) => {
          const b = e.currentTarget, i = b.previousElementSibling;
          i.type = i.type === 'password' ? 'text' : 'password';
          b.querySelector('span').textContent = i.type === 'text' ? 'Hide' : 'Show';
        });
        const showWrongPwModal = (title, msg, detail = '') => {
          openModal(title,
            `<section class="ms-note warn" role="alert" style="margin:0">${ico('alert')}<div><b>${esc(msg)}</b>${detail ? `<span class="mono" style="font-size:12px;margin-top:6px;word-break:break-word">${esc(detail)}</span>` : ''}</div></section>`,
            `<button type="button" class="btn primary" id="wp-ok">Try Again</button>`,
            (host, close) => {
              host.querySelector('#wp-ok')?.addEventListener('click', () => {
                close();
                const pwEl = el.querySelector('#ext-pw');
                if (pwEl) { pwEl.focus(); pwEl.select?.(); }
              });
            });
        };

        el.querySelector('#ext-pw')?.addEventListener('keydown', (ev) => {
          if (ev.key === 'Enter') el.querySelector('#ext-go')?.click();
        });

        el.querySelector('#ext-go').onclick = async (e) => {
          const btn = e.currentTarget;
          const pw = el.querySelector('#ext-pw')?.value || '';
          if (picked.encryption !== 'Open' && pw.length < 8) {
            showWrongPwModal('Wrong Wi-Fi Password', `Enter the correct password for "${picked.ssid}" (minimum 8 characters for ${picked.encryption}).`);
            return;
          }
          btn.disabled = true;
          btn.textContent = 'Connecting…';
          try {
            const preCheck = await safeCall('openwrt.services', 'wifi_link_check', { mode: 'sta', ssid: picked.ssid });
            const sinceTs = Number(preCheck?.server_ts) || 0;

            // Configure network.wwan + firewall wan zone + wireless STA iface
            const netCfg = await safeUci('network');
            if (netCfg.wwan) await uciSet('network', 'wwan', { proto: 'dhcp' });
            else await uciAdd('network', 'interface', 'wwan', { proto: 'dhcp' });

            const fwCfg = await safeUci('firewall');
            const wanZone = Object.entries(fwCfg).find(([, v]) => v?.['.type'] === 'zone' && v.name === 'wan');
            if (wanZone) {
              const curNets = Array.isArray(wanZone[1].network) ? wanZone[1].network : String(wanZone[1].network || '').split(/\s+/).filter(Boolean);
              if (!curNets.includes('wwan')) await uciSet('firewall', wanZone[0], { network: [...curNets, 'wwan'] });
            }

            const wCfg = await safeUci('wireless');
            const radioCfg = wCfg[picked.radio] || {};
            const radioPatch = { disabled: '0' };
            const chNum = Number(picked.channel) || 0;
            if (chNum > 0) radioPatch.channel = String(chNum);
            if (!radioCfg.country || radioCfg.country === '00') radioPatch.country = 'IN';
            if (chNum >= 52 && chNum <= 144) radioPatch.acs_exclude_dfs = '0';
            if (radioCfg.chanlist && chNum > 0) {
              const allowed = String(radioCfg.chanlist).split(/\s+/).filter(Boolean);
              if (!allowed.includes(String(chNum))) await uciDelete('wireless', picked.radio, 'chanlist').catch(() => null);
            }
            await uciSet('wireless', picked.radio, radioPatch);

            const oldSta = Object.entries(wCfg).find(([, v]) => v?.['.type'] === 'wifi-iface' && v.mode === 'sta');
            const staVals = {
              device: picked.radio,
              mode: 'sta',
              network: 'wwan',
              ssid: picked.ssid,
              encryption: picked.encUci || (picked.encryption === 'Open' ? 'none' : 'psk2'),
              disabled: '0',
              ...(picked.encryption !== 'Open' ? { key: pw } : {}),
            };
            if (oldSta?.[0]) await uciSet('wireless', oldSta[0], staVals);
            else await uciAdd('wireless', 'wifi-iface', 'wwan_sta', staVals);

            const needsConfirm = await applyUciSafe(90);
            if (!ctx.alive()) return;

            let authState = 'pending';
            let authReason = '';
            if (picked.encryption !== 'Open') {
              btn.textContent = 'Verifying password…';
              for (let i = 0; i < 8; i++) {
                await new Promise((r) => setTimeout(r, 1500));
                if (!ctx.alive()) return;
                const chk = await safeCall('openwrt.services', 'wifi_link_check', { mode: 'sta', ssid: picked.ssid, since: sinceTs });
                if (chk?.status === 'wrong_key') {
                  authState = 'wrong_key';
                  authReason = chk.reason || '';
                  break;
                }
                if (chk?.status === 'connected') {
                  authState = 'connected';
                  break;
                }
              }
            }

            if (authState === 'wrong_key') {
              if (needsConfirm) await uciRevert().catch(() => null);
              btn.disabled = false;
              btn.textContent = 'Connect & Extend';
              showWrongPwModal(
                'Wrong Wi-Fi Password',
                `The password for "${picked.ssid}" is incorrect. Please check for typos or Caps Lock and try again.`,
                authReason
              );
              return;
            }

            step = 3;
            render();
            if (needsConfirm) {
              openKeep({
                seconds: 90,
                onKeep: async () => { await uciConfirm(); toast('Wi-Fi Extender connected and saved!'); },
                onRevert: async () => { await uciRevert().catch(() => null); step = 1; toast('Settings reverted to previous state'); render(); },
              });
            } else {
              toast(authState === 'connected' ? `Connected to "${picked.ssid}"!` : 'Wi-Fi Extender settings applied');
            }
          } catch (err) {
            toast(`Failed: ${err.message}`);
            btn.disabled = false;
            btn.textContent = 'Connect & Extend';
          }
        };
      } else {
        el.innerHTML = `${head('Extend Wi-Fi', 'Upstream Wi-Fi uplink configured.', 'Wi-Fi & Mesh')}
          ${panel('3. Connected', `
            <div class="ext-head">
              <div class="big-ic">${ic('check')}</div>
              <div><b>Extending "${esc(picked?.ssid || 'Upstream Wi-Fi')}"</b><div class="hint" style="margin:2px 0 0">WAN repeater interface <code>wwan</code> is active via ${esc(picked?.radio || 'radio')}.</div></div>
            </div>
            <div class="form-actions"><button type="button" class="btn" id="ext-again">Extend a different network</button><a class="btn primary" href="#overview">Return to Overview</a></div>
          `)}`;
        el.querySelector('#ext-again').onclick = () => { step = 1; render(); };
      }
    };

    await scanAirwaves();
  });

  // 6. CHANNEL ANALYSIS (Claude Bell-Curve Spectrum + Optimizer + Live Neighbors)
  register('channel-analysis', async (el, ctx) => {
    let band = '5 GHz';
    let capsRaw2 = null;
    let scanResults = { '2.4 GHz': [], '5 GHz': [], '6 GHz': [] };
    let radioByBand = {};
    let wifiClients = [];
    let chart = null;

    const parseWidth = (ap) => ap.ht_operation?.channel_width || ap.vht_operation?.channel_width || (ap.band === 5 ? 80 : 20);

    const doScan = async () => {
      const next = { '2.4 GHz': [], '5 GHz': [], '6 GHz': [] };
      const nextRadios = {};
      const seenAp = new Set();

      const [svcScan, statusW, capsNow, snapNow] = await Promise.all([
        safeCall('openwrt.services', 'wifi_scan', {}),
        getWirelessStatus(),
        loadCaps().catch(() => null),
        fetchSnapshot({ period: 'current' }).catch(() => null),
      ]);
      wifiClients = (snapNow?.clients || []).filter((c) => c.online && c.conn === 'wifi' && Number(c.signal) < 0);
      capsRaw2 = capsNow;
      for (const [, rData] of Object.entries(statusW || {})) {
        const cfg = rData?.config || {};
        const b = bandLabel(0, cfg.band || (Number(cfg.channel) > 14 ? '5g' : '2g'));
        const ht = String(cfg.htmode || '');
        const wNum = ht.includes('160') ? 160 : ht.includes('80') ? 80 : ht.includes('40') ? 40 : 20;
        const ap0 = (rData?.interfaces || []).find((i) => i.config?.mode !== 'sta');
        if (!nextRadios[b]) nextRadios[b] = { radio: ap0?.config?.device?.[0] || '', channel: cfg.channel || 'auto', htmode: cfg.htmode || 'HE80', width: wNum, essid: ap0?.config?.ssid || '' };
      }

      if (Array.isArray(svcScan?.radios) && svcScan.radios.length) {
        for (const rad of svcScan.radios) {
          const b = rad.band === 6 ? '6 GHz' : rad.band === 5 ? '5 GHz' : '2.4 GHz';
          const ht = String(rad.local_info?.htmode || nextRadios[b]?.htmode || (b === '2.4 GHz' ? 'HE20' : 'HE80'));
          const wNum = ht.includes('160') ? 160 : ht.includes('80') ? 80 : ht.includes('40') ? 40 : 20;
          nextRadios[b] = {
            radio: rad.radio_name || nextRadios[b]?.radio || 'radio0',
            ifname: rad.dev || '',
            channel: rad.local_info?.channel || nextRadios[b]?.channel || 'auto',
            htmode: ht,
            width: wNum,
            essid: rad.local_info?.essid || nextRadios[b]?.essid || '',
          };
          for (const ap of rad.results || []) {
            const apBand = Number(ap.channel) > 165 ? '6 GHz' : Number(ap.channel) > 14 ? '5 GHz' : '2.4 GHz';
            const key = `${ap.bssid || ''}_${ap.channel || 0}_${ap.ssid || ''}`;
            if (seenAp.has(key)) continue;
            seenAp.add(key);
            next[apBand].push({ ssid: ap.ssid || '(hidden)', bssid: ap.bssid || '', channel: ap.channel || 0, signal: ap.signal ?? -85, width: parseWidth(ap) });
          }
        }
      } else {
        for (const [rName, rData] of Object.entries(statusW || {})) {
          const b = bandLabel(0, rData?.config?.band || (Number(rData?.config?.channel) > 14 ? '5g' : '2g'));
          const ifn = rData?.interfaces?.[0]?.ifname || rName;
          const res = await safeCall('iwinfo', 'scan', { device: ifn });
          for (const ap of Array.isArray(res?.results) ? res.results : []) {
            const apBand = Number(ap.channel) > 165 ? '6 GHz' : Number(ap.channel) > 14 ? '5 GHz' : '2.4 GHz';
            const key = `${ap.bssid || ''}_${ap.channel || 0}_${ap.ssid || ''}`;
            if (seenAp.has(key)) continue;
            seenAp.add(key);
            next[apBand].push({ ssid: ap.ssid || '(hidden)', bssid: ap.bssid || '', channel: ap.channel || 0, signal: ap.signal ?? -85, width: parseWidth(ap) });
          }
        }
      }
      if (!ctx.alive()) return;
      scanResults = next;
      radioByBand = nextRadios;
      render();
    };

    const render = () => {
      const capsOpt = capsRaw2?.channel_optimizer;
      if (!ctx.alive()) return;
      const list = scanResults[band] || [];
      const curInfo = radioByBand[band] || {};
      const cur = curInfo.channel || (band === '2.4 GHz' ? '6' : '36');
      const bk = band === '2.4 GHz' ? '2.4' : '5';
      const neigh = [...list].sort((a, b) => (Number(b.signal) || -95) - (Number(a.signal) || -95));
      const ownCh = cur === 'auto' ? 0 : Number(cur);
      const nets = [
        { ssid: curInfo.essid || 'This router', bssid: '', ch: ownCh, w: curInfo.width || (bk === '2.4' ? 20 : 80), sig: -30, col: 'var(--accent)', own: true },
        ...neigh.map((n, i) => ({
          ssid: n.ssid === '(hidden)' ? '' : (n.ssid || ''),
          bssid: n.bssid || '',
          ch: Number(n.channel) || 0,
          w: Number(n.width) || 20,
          sig: Number(n.signal) || -85,
          col: specHue(i + 1),
          hidden: !n.ssid || n.ssid === '(hidden)',
        })),
      ];
      const best = specBest(nets, bk);
      const curNum = cur === 'auto' ? best : ownCh;
      nets[0].ch = curNum;
      const congPct = Math.min(100, Math.round(specCong(nets, curNum, bk) * 100));

      const weakList = wifiClients.filter((c) => Number(c.signal) < -65).sort((a, b) => Number(a.signal) - Number(b.signal));
      const radioRows = Object.entries(radioByBand).map(([b, r]) => {
        const ch = Number(r.channel) || 0;
        const nList = scanResults[b] || [];
        const coCh = ch ? nList.filter((n) => Number(n.channel) === ch).length : 0;
        const rating = coCh === 0 ? bd('Clear', 'good') : coCh <= 2 ? bd('Moderate', 'warn') : bd('Busy', 'crit');
        const rLed = coCh === 0 ? 'up' : coCh <= 2 ? 'warn' : 'crit';
        return [
          `<i class="oh-led ${rLed}" aria-hidden="true"></i><b>${esc(r.essid || b)}</b> <span class="hint mono">${esc(r.ifname || r.radio)}</span>`,
          esc(b),
          `<span class="mono">${ch ? `Ch ${ch}` : 'Auto'} · ${r.width || 20} MHz</span>`,
          `<span class="mono">${coCh} neighbor${coCh === 1 ? '' : 's'}</span>`,
          rating,
        ];
      });
      const weakPanel = panel('Weak Wi-Fi Clients (< -65 dBm)', weakList.length
        ? tbl(
            [['Device', '1.4fr'], ['Band', '90px'], ['IP', '120px'], ['Signal', '130px']],
            weakList.map((c) => [
              `<b>${esc(c.name || c.mac)}</b>`,
              esc(c.band || 'Wi-Fi'),
              `<span class="mono">${esc(c.ip || '—')}</span>`,
              `${sigHtml(dbmToBars(c.signal))} <span class="mono" style="color:${Number(c.signal) < -72 ? 'var(--crit-ink)' : 'var(--warn-ink)'}">${c.signal} dBm</span>`,
            ]),
            'No weak clients.'
          )
        : `<p class="hint sx-inline">All ${wifiClients.length} sampled Wi-Fi client${wifiClients.length === 1 ? '' : 's'} have strong signal (&ge; -65 dBm).</p>`,
        weakList.length ? bd(`${weakList.length} weak`, 'warn') : bd('Healthy', 'good'));

      el.innerHTML = `${head('Channel Analysis', 'AP radios, interference spectrum, and weak Wi-Fi clients.', 'Wi-Fi & Mesh',
        `<button type="button" class="btn sm" id="ca-scan">${ic('refresh')} Rescan</button>`)}
        ${seg('data-b', [['2.4 GHz', '2.4 GHz'], ['5 GHz', '5 GHz']], band)}
        <div class="stack">
          ${radioRows.length ? panel('AP Radios & Co-Channel Interference', tbl([['SSID / Radio', '1.6fr'], ['Band', '90px'], ['Channel / Width', '150px'], ['Co-channel', '120px'], ['Rating', '100px']], radioRows, 'No radios reported.')) : ''}
          ${weakPanel}
          ${panel('Spectrum', `<div id="spec"></div><p class="hint" style="margin:10px 0 0">Hover or tap a network to isolate it. Taller means a stronger signal, and wider means a wider channel (40 MHz takes twice the space). The strip under the axis shows how crowded each channel is.</p>`, '<span class="spec-scale">Clear <i></i> Busy</span>')}
          ${panel('Optimizer', `
            ${tiles([
              ['Best channel', `Ch ${best}`, Number(curNum) === best ? 'Already on cleanest channel' : 'Least overlap with neighbors'],
              ['Congestion', `${congPct}%`, `${list.length} nearby APs on ${band}`, congPct],
            ])}
            <div class="form-actions" style="margin-top:0">
              <button type="button" class="btn primary" id="ca-opt" ${Number(curNum) === best ? 'disabled' : ''}>${ic('sliders')} ${Number(curNum) === best ? `On the best channel (Ch ${best})` : `Apply best channel (Ch ${best})`}</button>
              ${capsOpt?.script ? `<button type="button" class="btn" id="ca-auto">${ic('refresh')} Run auto optimizer</button>` : ''}
            </div>
            <p class="hint" style="margin:10px 0 0">${!capsRaw2 ? 'Optimizer status unknown (router backend not updated).' : capsOpt?.script ? (capsOpt.cron ? `Automatic optimizer is scheduled: <code>${esc(capsOpt.cron)}</code>. It can change channels without asking.` : 'Optimizer script installed. It only runs when you start it.') : 'No automatic optimizer is installed.'}</p>
          `)}
          ${tbl(
            [['SSID', 'minmax(180px,2fr)'], ['BSSID', '160px'], ['Channel', '90px'], ['Width', '95px'], ['Signal', '130px']],
            neigh.slice(0, 40).map((n) => [
              `<b>${esc(n.ssid)}</b>`,
              `<span class="mono">${esc(n.bssid)}</span>`,
              bd(`Ch ${n.channel}`, Number(n.channel) === curNum ? 'good' : ''),
              `${n.width || 20} MHz`,
              `${sigHtml(dbmToBars(n.signal))} <span class="mono">${n.signal} dBm</span>`,
            ]),
            `No neighboring ${band} APs detected.`
          )}
        </div>`;

      if (chart) { chart.destroy(); chart = null; }
      const host = el.querySelector('#spec');
      if (host) chart = SpectrumChart(host, bk, nets);
      el.querySelectorAll('.crow:not(.head)').forEach((r, i) => {
        r.dataset.i = String(i + 1);
        r.addEventListener('mouseenter', () => chart && chart.highlight(i + 1));
        r.addEventListener('mouseleave', () => chart && chart.highlight(-1));
      });
      el.querySelectorAll('[data-b]').forEach((b) => { b.onclick = () => { band = b.dataset.b; render(); }; });
      el.querySelector('#ca-scan').onclick = doScan;
      el.querySelector('#ca-opt').onclick = async () => {
        const target = curInfo.radio || (band === '2.4 GHz' ? 'radio0' : 'radio1');
        if (Number(curNum) === best) { toast(`Already on channel ${best}`); return; }
        try {
          await uciSet('wireless', target, { channel: String(best) });
          const needsConfirm = await applyUciSafe(90);
          await safeCall('openwrt.services', 'wifi_apply');
          if (needsConfirm) {
            openKeep({
              seconds: 90,
              onKeep: async () => { await uciConfirm(); toast(`Channel ${best} saved on ${target}`); doScan(); },
              onRevert: async () => { await uciRevert().catch(() => null); toast('Reverted the channel change'); doScan(); },
            });
          } else {
            toast(`Channel ${best} active on ${target}`);
            doScan();
          }
        } catch (err) {
          toast(`Error: ${err.message}`);
        }
      };
      el.querySelector('#ca-auto')?.addEventListener('click', () => {
        confirmModal('Run the channel optimizer now?', 'This runs wifi-channel-optimizer, which chooses channels on its own and may restart Wi-Fi. Devices reconnect within a minute.', 'Run optimizer', false, async () => {
          const optRes = await safeCall('openwrt.services', 'wifi_optimize', {});
          toast(optRes?.ok ? 'Channel optimizer finished' : `Optimizer failed${optRes?.error ? `: ${optRes.error}` : ''}`);
          doScan();
        });
      });
    };

    await doScan();
  });
}
