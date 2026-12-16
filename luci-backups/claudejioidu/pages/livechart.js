// Shared live throughput chart (Overview + Client Monitor).
//
// Design rules:
//  * Only REAL samples are ever plotted. Nothing is invented: when the network is idle the
//    samples are ~0 and the wave is a flat line on the baseline.
//  * The X axis is TIME (not sample index), so uneven poll intervals do not distort the wave
//    and the graph scrolls continuously (requestAnimationFrame) between samples.
//  * Curves use monotone cubic interpolation (Fritsch-Carlson): smooth, but it can never
//    overshoot below zero or draw a bump that does not exist in the data.
//  * A light EMA is applied to the plotted values only (numeric read-outs stay raw), which
//    removes the single-sample jitter that came from uneven request latency.
//  * The Y scale eases toward its target and never zooms below `minMax`, so idle traffic
//    cannot be blown up into fake-looking spikes.

const W = 600;
const H = 150;
const PAD_T = 10;
const PAD_B = 6;
let uid = 0;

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

/**
 * createLiveChart({ windowMs, minMax, storeKey, alpha, label, onScale })
 *   .attach(hostElement)   draw into a host (can be called again after the host is re-rendered)
 *   .push(ts, rx, tx)      add a real sample (bytes/second), ts in ms since epoch
 *   .destroy()
 */
export function createLiveChart({ windowMs = 60000, minMax = 8 * 1024, storeKey = '', alpha = 0.55, label = 'Live throughput', onScale = null } = {}) {
  const id = `lc${++uid}`;
  let host = null;
  let pts = []; // { t, rx, tx } plotted (smoothed) values
  let last = null; // last smoothed value
  let scale = minMax;
  let raf = 0;
  let destroyed = false;
  let lastDraw = 0;
  let saveAt = 0;
  const reduceMotion = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

  if (storeKey) {
    try {
      const v = JSON.parse(sessionStorage.getItem(storeKey) || 'null');
      if (Array.isArray(v)) {
        const cut = Date.now() - windowMs;
        pts = v.filter((p) => p && p.t >= cut).map((p) => ({ t: +p.t, rx: +p.rx || 0, tx: +p.tx || 0 }));
        if (pts.length) last = { rx: pts[pts.length - 1].rx, tx: pts[pts.length - 1].tx };
      }
    } catch { /* ignore */ }
  }

  const persist = (now) => {
    if (!storeKey || now - saveAt < 4000) return;
    saveAt = now;
    try { sessionStorage.setItem(storeKey, JSON.stringify(pts.map((p) => ({ t: Math.round(p.t), rx: Math.round(p.rx), tx: Math.round(p.tx) })))); } catch { /* ignore */ }
  };

  const build = () => {
    host.innerHTML = `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="${label}">
      <defs><linearGradient id="${id}-g" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="var(--accent)" stop-opacity=".30"/><stop offset="100%" stop-color="var(--accent)" stop-opacity=".02"/></linearGradient></defs>
      ${[0.25, 0.5, 0.75].map((r) => { const y = (PAD_T + r * (H - PAD_T - PAD_B)).toFixed(1); return `<line x1="0" x2="${W}" y1="${y}" y2="${y}" stroke="var(--line-soft)" stroke-width="1" vector-effect="non-scaling-stroke"/>`; }).join('')}
      <path data-k="area" fill="url(#${id}-g)" stroke="none"/>
      <path data-k="tx" fill="none" stroke="var(--up, var(--muted))" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke"/>
      <path data-k="rx" fill="none" stroke="var(--accent)" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke"/>
    </svg><span class="cm-live-max" data-k="max"></span>`;
  };

  const fmtMax = (bytesPerSec) => {
    const bits = bytesPerSec * 8;
    if (bits < 1e6) return `${Math.max(1, Math.round(bits / 1e3))} Kbps`;
    if (bits < 1e9) return `${(bits / 1e6).toFixed(bits < 1e7 ? 1 : 0)} Mbps`;
    return `${(bits / 1e9).toFixed(1)} Gbps`;
  };

  const draw = (now) => {
    if (!host || !host.isConnected) return;
    if (!host.querySelector('svg')) build();
    const cut = now - windowMs;
    // keep one point left of the window so the curve enters from the edge
    let first = 0;
    while (first < pts.length - 1 && pts[first + 1].t < cut) first++;
    const vis = pts.slice(first);
    const peak = vis.reduce((a, p) => Math.max(a, p.rx, p.tx), 0);
    const target = Math.max(minMax, peak * 1.2);
    // ease the scale: grow quickly, shrink slowly -> no visual jumps
    scale += (target - scale) * (target > scale ? 0.35 : 0.06);
    if (Math.abs(scale - target) < 1) scale = target;
    const X = (t) => ((t - cut) / windowMs) * W;
    const Y = (v) => H - PAD_B - (Math.min(v, scale) / scale) * (H - PAD_T - PAD_B);
    const line = (key) => {
      const arr = vis.map((p) => [Math.max(-2, X(p.t)), Y(p[key])]);
      if (vis.length) arr.push([W, Y(vis[vis.length - 1][key])]); // hold the last real value up to "now"
      return arr;
    };
    const rxPts = line('rx');
    const txPts = line('tx');
    const q = (k) => host.querySelector(`[data-k="${k}"]`);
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
    if (ts - lastDraw < 33) return; // ~30 fps is plenty for a 60 s window
    lastDraw = ts;
    draw(Date.now());
  };

  return {
    attach(el) {
      host = el;
      if (host) { build(); draw(Date.now()); }
      if (!reduceMotion && !raf && !destroyed) raf = requestAnimationFrame(loop);
    },
    push(ts, rx, tx) {
      const t = Number(ts) || Date.now();
      const r = Math.max(0, Number(rx) || 0);
      const u = Math.max(0, Number(tx) || 0);
      if (pts.length && t <= pts[pts.length - 1].t) return; // out-of-order sample
      const sm = last ? { rx: last.rx + alpha * (r - last.rx), tx: last.tx + alpha * (u - last.tx) } : { rx: r, tx: u };
      // snap tiny residue to exactly zero so an idle line sits on the baseline
      if (sm.rx < 8) sm.rx = 0;
      if (sm.tx < 8) sm.tx = 0;
      last = sm;
      pts.push({ t, rx: sm.rx, tx: sm.tx });
      const cut = t - windowMs - 10000;
      while (pts.length > 2 && pts[1].t < cut) pts.shift();
      persist(t);
      if (reduceMotion) draw(Date.now());
    },
    destroy() {
      destroyed = true;
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      host = null;
    },
  };
}
