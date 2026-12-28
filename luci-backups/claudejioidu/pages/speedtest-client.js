// Shared Speed Test runner client used by both QoS (#qos) and standalone Speed Test (#speedtest).
// All measurements run via the single detached backend job + atomic lock in openhome-backend.lua.
import { ubusCall } from '../ubus.js?v=11';
import { esc, bd } from '../ui.js?v=9';

export function finitePos(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
}

export function finiteNonNeg(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

export function fmtMbps(v) {
  const n = finitePos(v);
  return n !== null ? `${n.toFixed(1)} Mbps` : '—';
}

export function fmtMs(v) {
  const n = finiteNonNeg(v);
  return n !== null ? `${n.toFixed(1)} ms` : '—';
}

export function fmtAt(ts) {
  const n = Number(ts) || 0;
  if (!n) return '—';
  const d = new Date(n * 1000);
  return `${d.toLocaleDateString()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export const speedtestStart = ({ iface = 'auto', streams = 4 } = {}) =>
  ubusCall('openhome', 'speedtest_start', {
    iface: String(iface || 'auto'),
    streams: Math.max(1, Math.min(4, Math.floor(Number(streams) || 4))),
  });

export const speedtestStatus = () => ubusCall('openhome', 'speedtest_status', {}).catch(() => null);
export const speedtestCancel = () => ubusCall('openhome', 'speedtest_cancel', {}).catch(() => null);
export const speedtestHistory = () => ubusCall('openhome', 'speedtest_history', {}).catch(() => null);
export const speedtestClearHistory = () => ubusCall('openhome', 'speedtest_clear_history', {}).catch(() => null);

// Safe QoS ~89% auto-fill values. Returns null when invalid/0/NaN so existing QoS inputs are never overwritten.
export function safeRecommendedMbps(res) {
  const dlRaw = finitePos(res?.down_mbps);
  const ulRaw = finitePos(res?.up_mbps);
  const recDl = finitePos(res?.recommended_down) ?? (dlRaw !== null ? Math.max(1, Math.round(dlRaw * 0.89)) : null);
  const recUl = finitePos(res?.recommended_up) ?? (ulRaw !== null ? Math.max(1, Math.round(ulRaw * 0.89)) : null);
  return { down: recDl, up: recUl };
}

export function pollSpeedtestJob({ onUpdate, onDone, isAlive = () => true, intervalMs = 1200 } = {}) {
  let timer = null;
  let stopped = false;

  const stop = () => {
    stopped = true;
    if (timer) { clearTimeout(timer); timer = null; }
  };

  const tick = async () => {
    if (stopped || !isAlive()) { stop(); return; }
    const st = await speedtestStatus();
    if (stopped || !isAlive()) { stop(); return; }
    if (!st) {
      timer = setTimeout(tick, intervalMs + 800);
      return;
    }
    const job = st.job || null;
    if (st.running) {
      onUpdate?.(job, st);
      timer = setTimeout(tick, intervalMs);
    } else {
      stop();
      onDone?.(job, st);
    }
  };

  timer = setTimeout(tick, 400);
  return { stop };
}

const PHASE_BADGE = {
  starting: ['Starting', 'warn'],
  pausing_sqm: ['Pausing SQM', 'warn'],
  ping: ['Ping / Jitter', 'warn'],
  download: ['Downloading', 'warn'],
  upload: ['Uploading', 'warn'],
  restoring: ['Restoring SQM', 'warn'],
  done: ['Done', 'good'],
  partial: ['Partial', 'warn'],
  cancelled: ['Cancelled', 'warn'],
  error: ['Failed', 'crit'],
};

// Compact inline live readout embedded inside QoS "Your Line Speed" panel.
export function renderInlineSpeedBox(job, last, running) {
  const src = running ? job : (job && job.phase && job.phase !== 'done' && job.phase !== 'partial' ? job : (last || job));
  if (!src && !running) {
    return `<div class="oh-qos-st-last hint">No speed test recorded in this boot yet (/tmp RAM history). <a href="#speedtest">Open Speed Test &amp; History</a></div>`;
  }
  const phase = running ? (job?.phase || 'starting') : (src?.phase || (src?.status === 'partial' ? 'partial' : 'done'));
  const [pTxt, pKind] = PHASE_BADGE[phase] || [running ? 'Testing' : 'Last test', running ? 'warn' : 'good'];
  const pct = running ? Math.max(5, Math.min(99, Number(job?.progress_pct) || 10)) : 100;
  const dl = running ? (job?.down_mbps) : src?.down_mbps;
  const ul = running ? (job?.up_mbps) : src?.up_mbps;
  const ping = running ? (job?.ping_ms) : src?.ping_ms;
  const jit = running ? (job?.jitter_ms) : src?.jitter_ms;
  const loss = running ? (job?.loss_pct) : src?.loss_pct;
  const iface = src?.iface || job?.iface || 'auto';
  const atTxt = (!running && src?.at) ? ` · ${fmtAt(src.at)}` : '';
  const msg = running ? (job?.message || 'Running test…') : (src?.phase === 'cancelled' ? (src?.message || 'Test cancelled.') : src?.phase === 'error' ? (src?.error || src?.message || 'Test failed.') : '');

  return `<div class="oh-qos-st-box${running ? ' is-running' : ''}" role="status" aria-live="polite">
    <div class="oh-qos-st-top">
      <div class="oh-qos-st-title">${bd(pTxt, pKind)} <span class="mono">${esc(iface)}</span>${esc(atTxt)}</div>
      <a class="oh-qos-st-link" href="#speedtest">Full Speed Test &amp; History →</a>
    </div>
    ${running ? `<div class="oh-st-bar"><i style="width:${pct}%"></i></div>` : ''}
    ${msg ? `<div class="hint" style="margin:4px 0 6px">${esc(msg)}</div>` : ''}
    <div class="oh-qos-st-grid">
      <div><span>Download</span><b>${esc(fmtMbps(dl))}</b></div>
      <div><span>Upload</span><b>${esc(fmtMbps(ul))}</b></div>
      <div><span>Ping / Jitter</span><b>${esc(fmtMs(ping))}${finiteNonNeg(jit) !== null ? ` / ${esc(fmtMs(jit))}` : ''}</b></div>
      <div><span>Packet Loss</span><b>${finiteNonNeg(loss) !== null ? `${esc(loss)}%` : '—'}</b></div>
    </div>
    ${!running && last?.down_mbps && (src?.phase === 'cancelled' || src?.phase === 'error')
      ? `<div class="hint" style="margin-top:6px">Last valid result kept: <b>${esc(fmtMbps(last.down_mbps))}</b> ↓ / <b>${esc(fmtMbps(last.up_mbps))}</b> ↑ (${esc(fmtAt(last.at))})</div>`
      : ''}
  </div>`;
}
