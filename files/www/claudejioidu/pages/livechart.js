// Shared live throughput chart (Overview + Client Monitor).
// Keeps OpenHome OS's original smooth monotone cubic spline ('line') as default
// AND supports a dense, right-aligned mirrored 2px vertical bar view ('bars').
//
// Rules:
//  * Only REAL samples are ever plotted. Nothing is invented.
//  * In 'bars' mode, each real sample is packed adjacently (2px bar + 1px gap, newest right)
//    so 2-3s poll intervals render as a solid, continuous histogram with zero empty filler gaps.
//  * Colors follow OpenHome OS theme tokens (--accent for download, --good for upload).

const W = 600;
const H = 150;
const PAD_T = 10;
const PAD_B = 6;
const MAX_BAR_SAMPLES = 240;
const MODE_KEY = 'oh-chart-mode';
let uid = 0;

function readSavedMode() {
  try { return localStorage.getItem(MODE_KEY) === 'bars' ? 'bars' : 'line'; } catch { return 'line'; }
}

function monoPath(pts) {
  const n = pts.length;
  if (n === 0) return '';
  const f = (v) => v.toFixed(1);
  if (n === 1) return `M${f(pts[0][0])},${f(pts[0][1])}`;
  const x = pts.map((p) => p[0]);
  const y = pts.map((p) => p[1]);
  const d = [];
  const m = new Array(n).fill(0);
  for (let i = 0; i < n - 1; i++) d[i] = (y[i + 1] - y[i]) / ((x[i + 1] - x[i]) || 1e-6);
  m[0] = d[0];
  m[n - 1] = d[n - 2];
  for (let i = 1; i < n - 1; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2;
  for (let i = 0; i < n - 1; i++) {
    if (d[i] === 0) { m[i] = 0; m[i + 1] = 0; continue; }
    const a = m[i] / d[i];
    const b = m[i + 1] / d[i];
    const s = a * a + b * b;
    if (s > 9) {
      const t = 3 / Math.sqrt(s);
      m[i] = t * a * d[i];
      m[i + 1] = t * b * d[i];
    }
  }
  let out = `M${f(x[0])},${f(y[0])}`;
  for (let i = 0; i < n - 1; i++) {
    const h = x[i + 1] - x[i];
    out += `C${f(x[i] + h / 3)},${f(y[i] + (m[i] * h) / 3)} ${f(x[i + 1] - h / 3)},${f(y[i + 1] - (m[i + 1] * h) / 3)} ${f(x[i + 1])},${f(y[i + 1])}`;
  }
  return out;
}

const fmtMax = (bytesPerSec) => {
  const bits = Math.max(0, Number(bytesPerSec) || 0) * 8;
  if (bits <= 0) return '0 Kbps';
  if (bits < 1e6) return `${Math.max(1, Math.round(bits / 1e3))} Kbps`;
  if (bits < 1e9) return `${(bits / 1e6).toFixed(bits < 1e7 ? 1 : 0)} Mbps`;
  return `${(bits / 1e9).toFixed(2)} Gbps`;
};

const fmtTime = (ts) => {
  try {
    const d = new Date(ts);
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
  } catch { return ''; }
};

export function createLiveChart({ windowMs = 60000, minMax = 8 * 1024, storeKey = '', alpha = 0.55, label = 'Live throughput', mode: initMode, onScale = null } = {}) {
  const id = `lc${++uid}`;
  let mode = initMode === 'bars' || initMode === 'line' ? initMode : readSavedMode();
  let host = null;
  let ro = null;
  let barW = W;
  let pts = []; // { t, rx, tx }
  let last = null;
  let scale = minMax;
  let raf = 0;
  let destroyed = false;
  let lastDraw = 0;
  let saveAt = 0;
  let hoverIdx = null;
  let drawnBars = [];
  const reduceMotion = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

  if (storeKey) {
    try {
      const v = JSON.parse(sessionStorage.getItem(storeKey) || 'null');
      if (Array.isArray(v)) {
        const cut = Date.now() - Math.max(windowMs, 10 * 60 * 1000);
        pts = v.filter((p) => p && Number.isFinite(+p.t) && +p.t >= cut).slice(-MAX_BAR_SAMPLES)
          .map((p) => ({ t: +p.t, rx: Math.max(0, +p.rx || 0), tx: Math.max(0, +p.tx || 0) }));
        if (pts.length) last = { rx: pts[pts.length - 1].rx, tx: pts[pts.length - 1].tx };
      }
    } catch { /* ignore */ }
  }

  const persist = (now) => {
    if (!storeKey || now - saveAt < 3000) return;
    saveAt = now;
    try {
      sessionStorage.setItem(storeKey, JSON.stringify(pts.slice(-MAX_BAR_SAMPLES).map((p) => ({ t: Math.round(p.t), rx: Math.round(p.rx), tx: Math.round(p.tx) }))));
    } catch { /* ignore */ }
  };

  const paintTip = () => {
    if (!host) return;
    const tip = host.querySelector('[data-k="tip"]');
    const cur = host.querySelector('[data-k="cur"]');
    if (mode !== 'bars' || hoverIdx === null || !drawnBars[hoverIdx]) {
      if (tip) tip.hidden = true;
      cur?.setAttribute('opacity', '0');
      return;
    }
    const b = drawnBars[hoverIdx];
    cur?.setAttribute('x1', String(b.x));
    cur?.setAttribute('x2', String(b.x));
    cur?.setAttribute('opacity', '1');
    if (tip) {
      tip.hidden = false;
      tip.style.left = b.x > barW * 0.62 ? '8px' : 'auto';
      tip.style.right = b.x > barW * 0.62 ? 'auto' : '8px';
      tip.innerHTML = `<span class="tm">${fmtTime(b.t)}</span><span class="ul">↑ ${fmtMax(b.tx)}</span><span class="dl">↓ ${fmtMax(b.rx)}</span>`;
    }
  };

  const build = () => {
    ro?.disconnect();
    ro = null;
    if (mode === 'bars') {
      const midY = Math.round(H / 2);
      host.innerHTML = `<div class="oh-lc-wrap" data-k="wrap">
        <svg viewBox="0 0 ${barW} ${H}" width="100%" height="${H}" preserveAspectRatio="none" role="img" aria-label="${label}">
          <line data-k="q1" x1="0" x2="${barW}" y1="${Math.round(midY * 0.5)}" y2="${Math.round(midY * 0.5)}" stroke="var(--line-soft)" stroke-width="1" stroke-dasharray="3 4" vector-effect="non-scaling-stroke"/>
          <line data-k="mid" x1="0" x2="${barW}" y1="${midY}" y2="${midY}" stroke="var(--line)" stroke-width="1" vector-effect="non-scaling-stroke"/>
          <line data-k="q3" x1="0" x2="${barW}" y1="${Math.round(H - midY * 0.5)}" y2="${Math.round(H - midY * 0.5)}" stroke="var(--line-soft)" stroke-width="1" stroke-dasharray="3 4" vector-effect="non-scaling-stroke"/>
          <path data-k="tx" fill="none" stroke="var(--good)" stroke-width="2" stroke-linecap="butt" shape-rendering="crispEdges" vector-effect="non-scaling-stroke"/>
          <path data-k="rx" fill="none" stroke="var(--accent)" stroke-width="2" stroke-linecap="butt" shape-rendering="crispEdges" vector-effect="non-scaling-stroke"/>
          <line data-k="cur" y1="4" y2="${H - 4}" stroke="var(--muted)" stroke-width="1" stroke-dasharray="2 3" opacity="0" vector-effect="non-scaling-stroke"/>
        </svg>
        <div class="oh-lc-tip" data-k="tip" hidden></div>
      </div>
      <div class="oh-lc-foot">
        <span data-k="t0">—</span>
        <span data-k="peak">Peak —</span>
        <span>Now</span>
      </div>`;
      const wrap = host.querySelector('[data-k="wrap"]');
      const syncW = () => {
        if (!wrap) return;
        const w = Math.round(wrap.getBoundingClientRect().width);
        if (w > 60 && w !== barW) { barW = w; draw(Date.now(), true); }
      };
      syncW();
      if (typeof ResizeObserver === 'function' && wrap) {
        ro = new ResizeObserver(syncW);
        ro.observe(wrap);
      }
      const svg = host.querySelector('svg');
      const onMove = (e) => {
        if (!drawnBars.length) return;
        const r = svg.getBoundingClientRect();
        const x = ((e.clientX - r.left) / Math.max(1, r.width)) * barW;
        let best = -1, bestD = 9999;
        for (let i = 0; i < drawnBars.length; i++) {
          const d = Math.abs(drawnBars[i].x - x);
          if (d < bestD) { bestD = d; best = i; }
        }
        hoverIdx = bestD <= 10 ? best : null;
        paintTip();
      };
      const onLeave = () => { hoverIdx = null; paintTip(); };
      svg?.addEventListener('pointermove', onMove);
      svg?.addEventListener('pointerdown', onMove);
      svg?.addEventListener('pointerleave', onLeave);
      svg?.addEventListener('pointercancel', onLeave);
    } else {
      host.innerHTML = `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="${label}">
        <defs><linearGradient id="${id}-g" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="var(--accent)" stop-opacity=".30"/><stop offset="100%" stop-color="var(--accent)" stop-opacity=".02"/></linearGradient></defs>
        ${[0.25, 0.5, 0.75].map((r) => { const y = (PAD_T + r * (H - PAD_T - PAD_B)).toFixed(1); return `<line x1="0" x2="${W}" y1="${y}" y2="${y}" stroke="var(--line-soft)" stroke-width="1" vector-effect="non-scaling-stroke"/>`; }).join('')}
        <path data-k="area" fill="url(#${id}-g)" stroke="none"/>
        <path data-k="tx" fill="none" stroke="var(--up, var(--muted))" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke"/>
        <path data-k="rx" fill="none" stroke="var(--accent)" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke"/>
      </svg><span class="cm-live-max" data-k="max"></span>`;
    }
    host.dataset.chartMode = mode;
  };

  const draw = (now, snapScale = false) => {
    if (!host || !host.isConnected) return;
    if (!host.querySelector('svg') || host.dataset.chartMode !== mode) build();

    const q = (k) => host.querySelector(`[data-k="${k}"]`);
    if (mode === 'bars') {
      // Pack every REAL sample side-by-side right-to-left (pitch 3px: 2px bar + 1px gap).
      // Zero empty slots between polls -> crisp continuous HomeLab-style bar histogram.
      const svg = host.querySelector('svg');
      svg?.setAttribute('viewBox', `0 0 ${barW} ${H}`);
      const q1 = q('q1'), mid = q('mid'), q3 = q('q3');
      if (q1) q1.setAttribute('x2', String(barW));
      if (mid) q1 && mid.setAttribute('x2', String(barW));
      if (q3) q3.setAttribute('x2', String(barW));

      const pitch = 4; // crisp 2px bar + 2px readable gap (never stretched or sparse)
      const maxSlots = Math.max(16, Math.floor(barW / pitch));
      const vis = pts.slice(-maxSlots);
      let peakRx = 0, peakTx = 0;
      for (const p of vis) {
        if (p.rx > peakRx) peakRx = p.rx;
        if (p.tx > peakTx) peakTx = p.tx;
      }
      const peakAll = Math.max(peakRx, peakTx);
      const target = Math.max(minMax, peakAll * 1.15);
      scale = snapScale ? target : scale + (target - scale) * (target > scale ? 0.55 : 0.16);
      if (Math.abs(scale - target) < 1) scale = target;

      const midY = Math.round(H / 2);
      const halfH = midY - 6;
      const barH = (v) => (v <= 0 ? 0 : Math.max(2, Math.sqrt(Math.min(1, v / scale)) * halfH));
      const startX = barW - 2 - (vis.length - 1) * pitch;
      let upD = '', dnD = '';
      const bars = new Array(vis.length);
      for (let i = 0; i < vis.length; i++) {
        const p = vis[i];
        const x = Math.round(startX + i * pitch);
        const uh = barH(p.tx), dh = barH(p.rx);
        if (uh > 0) upD += `M${x} ${midY - 2}v${(-uh).toFixed(1)}`;
        if (dh > 0) dnD += `M${x} ${midY + 2}v${dh.toFixed(1)}`;
        bars[i] = { x, rx: p.rx, tx: p.tx, t: p.t };
      }
      q('tx')?.setAttribute('d', upD);
      q('rx')?.setAttribute('d', dnD);
      const t0 = q('t0');
      if (t0) t0.textContent = vis.length ? fmtTime(vis[0].t) : '—';
      const pk = q('peak');
      if (pk) pk.textContent = vis.length ? `Peak ↑ ${fmtMax(peakTx)} / ↓ ${fmtMax(peakRx)} · ${vis.length} samples` : 'Waiting for samples…';
      drawnBars = bars;
      paintTip();
      onScale?.(scale);
      return;
    }

    const cut = now - windowMs;
    let first = 0;
    while (first < pts.length - 1 && pts[first + 1].t < cut) first++;
    const vis = pts.slice(first);
    const peak = vis.reduce((a, p) => Math.max(a, p.rx, p.tx), 0);
    const target = Math.max(minMax, peak * 1.2);
    scale = snapScale ? target : scale + (target - scale) * (target > scale ? 0.35 : 0.06);
    if (Math.abs(scale - target) < 1) scale = target;

    const X = (t) => ((t - cut) / windowMs) * W;
    const Y = (v) => H - PAD_B - (Math.min(v, scale) / scale) * (H - PAD_T - PAD_B);
    const line = (key) => {
      const arr = vis.map((p) => [Math.max(-2, X(p.t)), Y(p[key])]);
      if (vis.length) arr.push([W, Y(vis[vis.length - 1][key])]);
      return arr;
    };
    const rxPts = line('rx'), txPts = line('tx');
    if (!rxPts.length) {
      q('rx')?.setAttribute('d', '');
      q('tx')?.setAttribute('d', '');
      q('area')?.setAttribute('d', '');
    } else {
      const rxD = monoPath(rxPts);
      q('rx')?.setAttribute('d', rxD);
      q('tx')?.setAttribute('d', monoPath(txPts));
      q('area')?.setAttribute('d', `${rxD}L${W},${H - PAD_B}L${rxPts[0][0].toFixed(1)},${H - PAD_B}Z`);
    }
    const mx = q('max');
    if (mx) mx.textContent = fmtMax(scale);
    onScale?.(scale);
  };

  const loop = (ts) => {
    if (destroyed) return;
    raf = requestAnimationFrame(loop);
    if (document.hidden || !host || !host.isConnected) return;
    if (mode === 'bars') return; // bars redraw synchronously on push/resize/toggle (instant!)
    if (ts - lastDraw < 33) return;
    lastDraw = ts;
    draw(Date.now());
  };

  return {
    attach(el) {
      host = el;
      if (host) { build(); draw(Date.now(), true); }
      if (!reduceMotion && !raf && !destroyed) raf = requestAnimationFrame(loop);
    },
    getMode: () => mode,
    setMode(next) {
      mode = next === 'bars' ? 'bars' : 'line';
      try { localStorage.setItem(MODE_KEY, mode); } catch { /* ignore */ }
      hoverIdx = null;
      if (host && host.isConnected) { build(); draw(Date.now(), true); }
    },
    push(ts, rx, tx) {
      const t = Number(ts) || Date.now();
      const r = Math.max(0, Number(rx) || 0);
      const u = Math.max(0, Number(tx) || 0);
      if (pts.length && t <= pts[pts.length - 1].t) return;
      const sm = last ? { rx: last.rx + alpha * (r - last.rx), tx: last.tx + alpha * (u - last.tx) } : { rx: r, tx: u };
      if (sm.rx < 8) sm.rx = 0;
      if (sm.tx < 8) sm.tx = 0;
      last = sm;
      pts.push({ t, rx: sm.rx, tx: sm.tx });
      if (pts.length > MAX_BAR_SAMPLES) pts = pts.slice(-MAX_BAR_SAMPLES);
      persist(t);
      if (mode === 'bars' || reduceMotion) draw(Date.now());
    },
    destroy() {
      destroyed = true;
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      ro?.disconnect();
      ro = null;
      host = null;
    },
  };
}
