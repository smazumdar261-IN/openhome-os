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

// Modern duotone device category icons (22 kinds — all saved keys preserved).
const DEV = {
  mobile: '<rect x="6.5" y="2" width="11" height="20" rx="3" fill="currentColor" fill-opacity=".16"/><rect x="6.5" y="2" width="11" height="20" rx="3"/><path d="M10.5 4.8h3"/><path d="M10 19h4"/>',
  tablet: '<rect x="4" y="2.8" width="16" height="18.4" rx="2.6" fill="currentColor" fill-opacity=".16"/><rect x="4" y="2.8" width="16" height="18.4" rx="2.6"/><circle cx="12" cy="18.2" r=".7" fill="currentColor" stroke="none"/>',
  laptop: '<rect x="4.5" y="4" width="15" height="11" rx="2" fill="currentColor" fill-opacity=".16"/><rect x="4.5" y="4" width="15" height="11" rx="2"/><path d="M2 16h20l-1.5 2.8H3.5z" fill="currentColor" fill-opacity=".22"/><path d="M10 17.4h4"/>',
  desktop: '<rect x="2" y="3.5" width="13" height="9.2" rx="1.8" fill="currentColor" fill-opacity=".16"/><rect x="2" y="3.5" width="13" height="9.2" rx="1.8"/><path d="M8.5 12.7v3.2M5.5 15.9h6"/><rect x="17.2" y="4.8" width="4.8" height="15.7" rx="1.4" fill="currentColor" fill-opacity=".22"/><rect x="17.2" y="4.8" width="4.8" height="15.7" rx="1.4"/><circle cx="19.6" cy="17.6" r=".8" fill="currentColor" stroke="none"/>',
  tv: '<rect x="2" y="3.5" width="20" height="12" rx="2" fill="currentColor" fill-opacity=".16"/><rect x="2" y="3.5" width="20" height="12" rx="2"/><path d="M8.5 15.5 6 20.5M15.5 15.5 18 20.5M7 20.5h10"/>',
  tv_stick: '<rect x="2.5" y="8.6" width="12.2" height="7" rx="2.2" fill="currentColor" fill-opacity=".18"/><rect x="2.5" y="8.6" width="12.2" height="7" rx="2.2"/><rect x="14.7" y="10.4" width="5.8" height="3.4" rx="1"/><path d="M5.8 13.8a3.2 3.2 0 0 1 3.2-3.2"/>',
  console: '<path d="M7.8 7.5h8.4a5 5 0 0 1 4.9 6.1l-.5 2.7a2.8 2.8 0 0 1-4.7 1.3L14.4 16H9.6l-1.5 1.6a2.8 2.8 0 0 1-4.7-1.3l-.5-2.7A5 5 0 0 1 7.8 7.5z" fill="currentColor" fill-opacity=".16"/><path d="M7.8 10.6v3.2M6.2 12.2h3.2"/><circle cx="16.2" cy="11.3" r="1" fill="currentColor" stroke="none"/><circle cx="18.2" cy="13.2" r="1" fill="currentColor" stroke="none"/>',
  speaker: '<rect x="6.5" y="2.5" width="11" height="19" rx="3.4" fill="currentColor" fill-opacity=".16"/><rect x="6.5" y="2.5" width="11" height="19" rx="3.4"/><circle cx="12" cy="14.6" r="3.4" fill="currentColor" fill-opacity=".22"/><circle cx="12" cy="14.6" r="3.4"/><circle cx="12" cy="6.9" r="1.2" fill="currentColor" stroke="none"/>',
  camera: '<path d="M3 4.2v5.4M3 9.6h3.4"/><rect x="6.4" y="5.6" width="9.8" height="8.2" rx="2.6" fill="currentColor" fill-opacity=".16"/><rect x="6.4" y="5.6" width="9.8" height="8.2" rx="2.6"/><circle cx="11.3" cy="9.7" r="2.3" fill="currentColor" fill-opacity=".24"/><circle cx="11.3" cy="9.7" r="2.3"/><path d="M16.2 9.7h4.6"/>',
  printer: '<path d="M7 8.4V3.6h10v4.8"/><rect x="3" y="8.4" width="18" height="7.8" rx="2" fill="currentColor" fill-opacity=".16"/><rect x="3" y="8.4" width="18" height="7.8" rx="2"/><path d="M7 15.8v4.6h10v-4.6" fill="currentColor" fill-opacity=".22"/><path d="M9.4 18.4h5.2"/><circle cx="17.5" cy="11.4" r=".9" fill="currentColor" stroke="none"/>',
  nas: '<rect x="3" y="3" width="18" height="18" rx="2.6" fill="currentColor" fill-opacity=".16"/><rect x="3" y="3" width="18" height="18" rx="2.6"/><path d="M7.5 6.8v8.4M12 6.8v8.4M16.5 6.8v8.4"/><circle cx="7.5" cy="18" r=".9" fill="currentColor" stroke="none"/><circle cx="12" cy="18" r=".9" fill="currentColor" stroke="none"/><circle cx="16.5" cy="18" r=".9" fill="currentColor" stroke="none"/>',
  router: '<rect x="2" y="13" width="20" height="7.4" rx="2" fill="currentColor" fill-opacity=".18"/><rect x="2" y="13" width="20" height="7.4" rx="2"/><path d="M8 13V5.5M16 13V5.5M5.5 3.6a9.2 9.2 0 0 1 13 0"/><circle cx="6.2" cy="16.7" r=".9" fill="currentColor" stroke="none"/><circle cx="9.8" cy="16.7" r=".9" fill="currentColor" stroke="none"/><circle cx="13.4" cy="16.7" r=".9" fill="currentColor" stroke="none"/>',
  ap: '<rect x="4.5" y="15.2" width="15" height="3.2" rx="1.6" fill="currentColor" fill-opacity=".2"/><path d="M5 15.2a7 7 0 0 1 14 0M8.2 11.8a5.4 5.4 0 0 1 7.6 0M6.2 7.5a8.6 8.6 0 0 1 11.6 0"/><circle cx="12" cy="13.5" r=".9" fill="currentColor" stroke="none"/>',
  iot: '<path d="M9 14.4a5 5 0 1 1 6 0v2.4H9z" fill="currentColor" fill-opacity=".18"/><path d="M9 14.4a5 5 0 1 1 6 0v2.4H9z"/><path d="M9.8 19.7h4.4M12 2.2v1.5M4.4 9.8h1.5M18.1 9.8h1.5M6.7 4.5l1 1M17.3 4.5l-1 1"/>',
  watch: '<path d="M9.2 6.3V2.8h5.6v3.5M9.2 17.7v3.5h5.6v-3.5"/><rect x="6" y="6.3" width="12" height="11.4" rx="3.4" fill="currentColor" fill-opacity=".18"/><rect x="6" y="6.3" width="12" height="11.4" rx="3.4"/><path d="M18 10.2h1.4M12 10.4v2.3l1.7 1"/>',
  ac: '<rect x="2.5" y="5" width="19" height="7.4" rx="2.4" fill="currentColor" fill-opacity=".16"/><rect x="2.5" y="5" width="19" height="7.4" rx="2.4"/><path d="M6.2 15.2h11.6M7.8 15.6c-.9 1.2-1.3 2.1-1.4 3.4M12 15.6c-.9 1.2-1.3 2.1-1.4 3.4M16.2 15.6c-.9 1.2-1.3 2.1-1.4 3.4"/>',
  fridge: '<rect x="6" y="2.8" width="12" height="18.4" rx="2.4" fill="currentColor" fill-opacity=".16"/><rect x="6" y="2.8" width="12" height="18.4" rx="2.4"/><path d="M6 10h12M15.4 7.4v1.4M15.4 12v2.6M8.4 21.2v1M15.6 21.2v1"/>',
  smart_plug: '<rect x="5" y="5" width="14" height="14" rx="3.6" fill="currentColor" fill-opacity=".18"/><rect x="5" y="5" width="14" height="14" rx="3.6"/><circle cx="9.6" cy="10" r="1" fill="currentColor" stroke="none"/><circle cx="14.4" cy="10" r="1" fill="currentColor" stroke="none"/><path d="M12 13v2.3a1 1 0 0 1-1 1"/>',
  smart_light: '<path d="M9.2 15.2a4.6 4.6 0 1 1 5.6 0v1.9H9.2z" fill="currentColor" fill-opacity=".18"/><path d="M9.2 15.2a4.6 4.6 0 1 1 5.6 0v1.9H9.2z"/><path d="M9.8 19.5h4.4M10.4 21.4h3.2M8.4 6.8a5 5 0 0 1 7.2 0"/>',
  washing_machine: '<rect x="4" y="3.2" width="16" height="17.6" rx="2.4" fill="currentColor" fill-opacity=".16"/><rect x="4" y="3.2" width="16" height="17.6" rx="2.4"/><path d="M4 7.8h16M9.4 5.5h2"/><circle cx="6.6" cy="5.5" r=".7" fill="currentColor" stroke="none"/><circle cx="12" cy="14.4" r="4.2" fill="currentColor" fill-opacity=".22"/><circle cx="12" cy="14.4" r="4.2"/>',
  smart_fan: '<circle cx="12" cy="10.6" r="7.4" fill="currentColor" fill-opacity=".14"/><circle cx="12" cy="10.6" r="7.4"/><path d="M12 10.6V5a2.4 2.4 0 0 1 4.6.8M12 10.6l4 3a2.4 2.4 0 0 1-3.4 3.4M12 10.6 7.9 13a2.4 2.4 0 1 0 4 3M12 18v3M8.6 21h6.8"/>',
  generic: '<rect x="6.5" y="6.5" width="11" height="11" rx="2.6" fill="currentColor" fill-opacity=".16"/><rect x="6.5" y="6.5" width="11" height="11" rx="2.6"/><circle cx="12" cy="12" r="2.2" fill="currentColor" fill-opacity=".3"/><path d="M9.8 3.2v3.3M14.2 3.2v3.3M9.8 17.5v3.3M14.2 17.5v3.3M3.2 9.8h3.3M3.2 14.2h3.3M17.5 9.8h3.3M17.5 14.2h3.3"/>',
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
