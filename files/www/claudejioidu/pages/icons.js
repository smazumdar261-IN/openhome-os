// Extra icons used by the redesigned General pages. Kept out of ui.js on purpose so the
// shared icon registry (and its ?v= cache key) used by every other page stays untouched.
import { ic } from '../ui.js?v=9';

const X = {
  trash: '<path d="M3 6h18M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6M10 11v6M14 11v6"/>',
  wake: '<path d="M13 2 4 14h7l-1 8 9-12h-7z"/>',
  reset: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5"/>',
  sort: '<path d="M7 4v16m0 0-3-3m3 3 3-3M17 20V4m0 0-3 3m3-3 3 3"/>',
  calendar: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
  ext: '<path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6M15 3h6v6M10 14 21 3"/>',
  server: '<rect x="2" y="3" width="20" height="8" rx="2"/><rect x="2" y="13" width="20" height="8" rx="2"/><path d="M6 7h.01M6 17h.01"/>',
  tunnel: '<path d="M2 12h4m12 0h4M6 12a6 6 0 0 1 12 0v6H6z"/>',
  // ---- Services tab (v37): service actions, storage, sharing. Additive; nothing above is changed. ----
  stop: '<rect x="6" y="6" width="12" height="12" rx="2"/>',
  play: '<path d="M7 4.5v15l12-7.5z"/>',
  toggleOn: '<rect x="2" y="7" width="20" height="10" rx="5"/><circle cx="16.5" cy="12" r="2.4"/>',
  toggleOff: '<rect x="2" y="7" width="20" height="10" rx="5"/><circle cx="7.5" cy="12" r="2.4"/>',
  drive: '<path d="M22 12H2M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11zM6 16h.01M10 16h.01"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  media: '<circle cx="12" cy="12" r="9"/><path d="m10 8.5 5 3.5-5 3.5z"/>',
  copy: '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/>',
  lockSm: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  cat: '<path d="M4 20V8l4 3 4-3 4 3 4-3v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2zM9 15h.01M15 15h.01"/>',
  chev: '<path d="m9 6 6 6-6 6"/>',
  filter: '<path d="M3 5h18l-7 8v6l-4 2v-8z"/>',
  alert: '<path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0zM12 9v4M12 17h.01"/>',
  pause: '<rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/>',
  up: '<path d="m6 15 6-6 6 6"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  dns: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.7 3.8 5.7 3.8 9s-1.3 6.3-3.8 9c-2.5-2.7-3.8-5.7-3.8-9S9.5 5.7 12 3z"/>',
};

export const ico = (name, cls = '') => (X[name]
  ? `<svg class="i ${cls}" viewBox="0 0 24 24" aria-hidden="true">${X[name]}</svg>`
  : ic(name));

// Icon-only button with an accessible name (aria-label + title)
export const iconBtn = (name, label, attrs = '', cls = '') =>
  `<button type="button" class="cm-ico-btn ${cls}" title="${label}" aria-label="${label}" ${attrs}>${ico(name)}</button>`;

// Quiet status indicator (dot + text): deliberately NOT a pill/button look.
// kind: on | off | warn | crit
export const statusDot = (kind, text) =>
  `<span class="st-ind ${kind}" role="status"><i class="st-dot" aria-hidden="true"></i>${text}</span>`;

// ---- Device category icons (22 kinds) -------------------------------------------------------
// Used by Client Monitor for auto-detected and manually chosen device icons.
// Every shape stays readable at 18px (table row) and 24px (picker tile) with one 1.8 stroke.
// Keys never change: a saved key such as "iot" keeps working.
const DEV = {
  // Tall phone: top speaker notch + bottom home bar.
  mobile: '<rect x="7" y="2" width="10" height="20" rx="2.6"/><path d="M10.7 4.9h2.6"/><path d="M10.2 19.1h3.6"/>',
  // Wider slate: camera dot, no keyboard base.
  tablet: '<rect x="4.5" y="3" width="15" height="18" rx="2.2"/><path d="M11.9 5.6h.01"/>',
  // Clamshell lid over a wider keyboard base with a trackpad notch.
  laptop: '<rect x="5" y="4" width="14" height="11" rx="1.4"/><path d="M2 15.8h20l-1.4 2.6H3.4z"/><path d="M10.3 17.2h3.4"/>',
  // Monitor on a centre stand, with a slim PC tower beside it.
  desktop: '<rect x="2" y="3.5" width="12.6" height="9" rx="1.4"/><path d="M8.3 12.5v3.2"/><path d="M5.6 15.7h5.4"/><rect x="17.2" y="5" width="4.8" height="15.5" rx="1.2"/><path d="M18.4 8h2.4"/><path d="M18.4 10.2h2.4"/><path d="M19.6 18.2h.01"/>',
  // Wide slim-bezel screen on two wide-set angled feet.
  tv: '<rect x="2" y="3.5" width="20" height="11.6" rx="1.4"/><path d="M8.6 15.1 6 20.8"/><path d="M15.4 15.1 18 20.8"/>',
  // Compact HDMI dongle: body, plug tip, and a small cast wave accent.
  tv_stick: '<rect x="2.4" y="9" width="11.8" height="6.6" rx="1.8"/><rect x="14.2" y="10.9" width="5.6" height="3.2" rx="0.9"/><path d="M16.2 10.9v3.2"/><path d="M5.4 13.8a3.4 3.4 0 0 1 3.4-3.4"/>',
  // Controller: D-pad left, two action buttons right.
  console: '<path d="M8 7.5h8a5 5 0 0 1 4.9 6.1l-.5 2.6a2.7 2.7 0 0 1-4.6 1.3L14.4 16H9.6L8.2 17.5a2.7 2.7 0 0 1-4.6-1.3l-.5-2.6A5 5 0 0 1 8 7.5z"/><path d="M7.6 10.6v3.2"/><path d="M6 12.2h3.2"/><circle cx="16.2" cy="11.4" r=".9"/><circle cx="18.1" cy="13.3" r=".9"/>',
  // Tall smart speaker: tweeter dot over a woofer ring.
  speaker: '<rect x="7" y="2.5" width="10" height="19" rx="3"/><circle cx="12" cy="14.6" r="3.1"/><path d="M12 6.6h.01"/>',
  // Security camera: lens housing on a mounting bracket, barrel facing out.
  camera: '<path d="M3 4.2v5.4"/><path d="M3 9.6h3.4"/><rect x="6.4" y="5.6" width="9.6" height="8" rx="2.4"/><circle cx="11.2" cy="9.6" r="2.2"/><path d="M16 9.6h4.4"/>',
  // Printer: top paper tray, body, bottom output sheet.
  printer: '<path d="M7 8.4V3.6h10v4.8"/><rect x="3" y="8.4" width="18" height="7.6" rx="1.8"/><path d="M7 16v4.4h10V16"/><path d="M9.4 18.8h5.2"/><path d="M17.6 11.4h.01"/>',
  // Multi-bay enclosure: vertical drive slots over status LEDs.
  nas: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M7.5 6.5v9"/><path d="M12 6.5v9"/><path d="M16.5 6.5v9"/><path d="M7.5 18h.01"/><path d="M12 18h.01"/><path d="M16.5 18h.01"/>',
  // Gateway box: dual upright antennas on top, front status LEDs.
  router: '<rect x="2" y="13" width="20" height="7.4" rx="1.6"/><path d="M8 13V5.5"/><path d="M16 13V5.5"/><path d="M7.2 5.5h1.6"/><path d="M15.2 5.5h1.6"/><path d="M6 16.8h.01"/><path d="M9.6 16.8h.01"/><path d="M13.2 16.8h.01"/>',
  // Access point: dome disc on a mount line, with signal arcs above.
  ap: '<path d="M5.2 15.6h13.6"/><path d="M6.8 15.6a5.2 5.2 0 0 1 10.4 0"/><path d="M9.6 9.4a6 6 0 0 1 4.8 0"/><path d="M7.2 6.8a9.6 9.6 0 0 1 9.6 0"/>',
  // Smart bulb outline with soft glow rays.
  iot: '<path d="M9 14.4a5 5 0 1 1 6 0v2.4H9z"/><path d="M9.8 19.7h4.4"/><path d="M12 2.2v1.5"/><path d="M4.4 9.8h1.5"/><path d="M18.1 9.8h1.5"/><path d="M6.7 4.5l1 1"/><path d="M17.3 4.5l-1 1"/>',
  // Smartwatch: case with top and bottom straps, crown and hands.
  watch: '<rect x="6.3" y="6.3" width="11.4" height="11.4" rx="3"/><path d="M9.4 6.3V2.8h5.2v3.5"/><path d="M9.4 17.7v3.5h5.2v-3.5"/><path d="M17.7 10.2h1.5"/><path d="M12 10.4v2.2l1.6 1"/>',
// Wall-mounted split AC: long body, lower vent slot, cool-air waves.
  ac: '<rect x="2.6" y="5.4" width="18.8" height="7" rx="2.2"/><path d="M6.2 15.4h11.6"/><path d="M7.6 15.4c-.9 1.2-1.3 2.2-1.4 3.4"/><path d="M12 15.4c-.9 1.2-1.3 2.2-1.4 3.4"/><path d="M16.4 15.4c-.9 1.2-1.3 2.2-1.4 3.4"/>',
  // Tall fridge: freezer line, two door handles, feet.
  fridge: '<rect x="6" y="3" width="12" height="18" rx="2"/><path d="M6 10h12"/><path d="M15.4 7.6v1.4"/><path d="M15.4 12v2.4"/><path d="M8.4 21v1.4"/><path d="M15.6 21v1.4"/>',
  // Compact plug block: two pin slots over a power dot.
  smart_plug: '<rect x="5.4" y="5" width="13.2" height="13.2" rx="3.2"/><path d="M9.6 9.6h.01"/><path d="M14.4 9.6h.01"/><path d="M12 12.8v2.2a1 1 0 0 1-1 1"/>',
  // Bulb with wireless arcs, distinct from the generic bulb outline.
  smart_light: '<path d="M9.2 15.2a4.6 4.6 0 1 1 5.6 0v1.9H9.2z"/><path d="M9.8 19.5h4.4"/><path d="M10.2 21.5h3.6"/><path d="M8.8 7.4a4.6 4.6 0 0 1 6.4 0"/>',
  // Front-load washer: control bar, round drum, feet.
  washing_machine: '<rect x="4" y="3.4" width="16" height="17.2" rx="2"/><path d="M4 7.8h16"/><path d="M6.6 5.6h.01"/><path d="M9.4 5.6h2"/><circle cx="12" cy="14.4" r="4.2"/><circle cx="12" cy="14.4" r="1"/>',
  // Three-blade fan in a circle on a stand.
  smart_fan: '<circle cx="12" cy="10.6" r="7.4"/><path d="M12 10.6V5a2.4 2.4 0 0 1 4.6.8"/><path d="M12 10.6l4 3a2.4 2.4 0 0 1-3.4 3.4"/><path d="M12 10.6 7.9 13a2.4 2.4 0 1 0 4 3"/><path d="M12 18v3"/><path d="M8.6 21h6.8"/>',
  // Connected chip: pins around a centre node.
  generic: '<rect x="6.6" y="6.6" width="10.8" height="10.8" rx="2.4"/><circle cx="12" cy="12" r="2"/><path d="M9.8 3.2v3.4"/><path d="M14.2 3.2v3.4"/><path d="M9.8 17.4v3.4"/><path d="M14.2 17.4v3.4"/><path d="M3.2 9.8h3.4"/><path d="M3.2 14.2h3.4"/><path d="M17.4 9.8h3.4"/><path d="M17.4 14.2h3.4"/>',
};

export const DEVICE_ICONS = ['mobile', 'tablet', 'laptop', 'desktop', 'tv', 'tv_stick', 'console', 'speaker', 'camera', 'printer', 'nas', 'router', 'ap', 'iot', 'watch', 'generic', 'ac', 'fridge', 'smart_plug', 'smart_light', 'washing_machine', 'smart_fan'];
// 'smart_device' is an alias for the saved 'iot' key.
export const DEVICE_ICON_ALIASES = { smart_device: 'iot' };

export const DEVICE_ICON_LABELS = {
  mobile: 'Mobile', tablet: 'Tablet', laptop: 'Laptop', desktop: 'Desktop', tv: 'TV',
  tv_stick: 'TV Stick', console: 'Console', speaker: 'Speaker', camera: 'Camera',
  printer: 'Printer', nas: 'NAS', router: 'Router', ap: 'Access Point',
  iot: 'Smart device', watch: 'Watch', generic: 'Generic',
  ac: 'AC', fridge: 'Fridge', smart_plug: 'Smart Plug', smart_light: 'Smart Light',
  washing_machine: 'Washing Machine', smart_fan: 'Smart Fan',
};

// Returns a 24x24 stroked SVG for one of the device categories. Unknown kinds fall back to generic.
export const deviceIconSvg = (kind, cls = '') => {
  const k = DEV[kind] ? kind : (DEV[DEVICE_ICON_ALIASES[kind]] ? DEVICE_ICON_ALIASES[kind] : 'generic');
  return `<svg class="i ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${DEV[k]}</svg>`;
};
