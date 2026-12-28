// Reusable realistic metallic chrome RJ45 Ethernet socket component (pure inline SVG, zero text/labels).
// States driven strictly by real reported link state & speed:
//   - Disconnected (!up): empty dark cavity with 8 gold pins, both LEDs off, zero glow
//   - Connected (up): 3D molded blue RJ45 plug + translucent clip + ribbed boot + curved cable
//       * Fast Ethernet (1..999 Mbps): green LED blinks + orange LED blinks independently (bright <-> dark)
//       * Gigabit+ Ethernet (>= 1000 Mbps): green LED blinks clearly, orange LED stays off
let seq = 0;

export function rj45SocketSvg({ up = false, speed = 0, cls = '' } = {}) {
  const spdNum = Number(speed) || 0;
  const linked = Boolean(up);
  const is100 = linked && spdNum > 0 && spdNum < 1000;
  const greenOn = linked;
  const orangeOn = is100;
  const id = `ohrj${++seq}`;

  const pins = [26.5, 31.8, 37.1, 42.4, 47.7, 53.0, 58.3, 63.6].map((x) => `
    <g>
      <rect x="${x.toFixed(1)}" y="46.5" width="3.1" height="15.5" rx="1.1" fill="#090d14"/>
      <rect x="${(x + 0.35).toFixed(1)}" y="47" width="2.4" height="14.2" rx="0.9" fill="url(#${id}-pin)"/>
      <rect x="${(x + 0.65).toFixed(1)}" y="47.4" width="0.85" height="11" rx="0.4" fill="#fef3c7" opacity="0.72"/>
    </g>`).join('');

  const pluggedCable = `
    <!-- 3D translucent RJ45 plug body + latch clip -->
    <g>
      <!-- Ambient occlusion shadow inside cavity -->
      <path d="M22 33 H70 V63 H22 Z" fill="#020617" opacity="0.55"/>
      <!-- Clear polycarbonate plug shoulders -->
      <rect x="23" y="29" width="46" height="29" rx="3.2" fill="url(#${id}-plug)" stroke="#cbd5e1" stroke-opacity="0.58" stroke-width="0.9"/>
      <path d="M24.5 31.5 H67.5" stroke="#ffffff" stroke-opacity="0.52" stroke-width="1" stroke-linecap="round"/>
      <!-- Translucent center locking clip (raised 3D tab) -->
      <rect x="31" y="25" width="30" height="8.5" rx="2" fill="url(#${id}-clip)" stroke="#e2e8f0" stroke-opacity="0.65" stroke-width="0.8"/>
      <path d="M33 26.8 H59" stroke="#ffffff" stroke-opacity="0.6" stroke-width="0.9" stroke-linecap="round"/>
      <!-- Inner metal/copper refraction visible through clear plug -->
      <rect x="27" y="34" width="38" height="12" rx="1.5" fill="#1e3a8a" opacity="0.38"/>
      <path d="M30 35.5 H62 M28 38.5 H64" stroke="#93c5fd" stroke-opacity="0.35" stroke-width="0.9"/>
      <!-- Ribbed 3D blue strain-relief boot -->
      <path d="M28 41.5 Q46 39 64 41.5 L61.5 60.5 Q46 63.5 30.5 60.5 Z" fill="url(#${id}-boot)" stroke="#1e40af" stroke-width="0.8"/>
      <path d="M31 44.5 Q46 42.5 61 44.5" stroke="#93c5fd" stroke-opacity="0.55" stroke-width="1.2" fill="none" stroke-linecap="round"/>
      <!-- Strain-relief ventilation ribs -->
      <rect x="32.5" y="47.2" width="27" height="2.4" rx="1.2" fill="#0f2d7a" opacity="0.72"/>
      <rect x="34" y="51.8" width="24" height="2.4" rx="1.2" fill="#0f2d7a" opacity="0.72"/>
      <rect x="36" y="56.2" width="20" height="2.2" rx="1.1" fill="#0f2d7a" opacity="0.68"/>
      <!-- Curved hanging 3D blue Ethernet cable -->
      <path d="M37.5 61 C36.5 68 35 73.5 32.5 79 H50.5 C51.5 73.5 52.5 68 53.5 61 Z" fill="url(#${id}-cable)"/>
      <path d="M41.2 61.5 C40.5 68 39.2 73 37.5 78.5" stroke="#93c5fd" stroke-opacity="0.55" stroke-width="2.1" fill="none" stroke-linecap="round"/>
      <path d="M51 61.5 C50 68 48.8 73 47.4 78.5" stroke="#0c2461" stroke-opacity="0.5" stroke-width="1.8" fill="none" stroke-linecap="round"/>
    </g>`;

  return `<svg class="oh-rj45-svg ${cls}" viewBox="0 0 92 78" role="presentation" aria-hidden="true">
    <defs>
      <linearGradient id="${id}-shell" x1="0" y1="0" x2="0.15" y2="1">
        <stop offset="0%" stop-color="#d7e1f1"/>
        <stop offset="16%" stop-color="#9aa9c4"/>
        <stop offset="48%" stop-color="#64748f"/>
        <stop offset="82%" stop-color="#899ab8"/>
        <stop offset="100%" stop-color="#48556c"/>
      </linearGradient>
      <linearGradient id="${id}-bezel" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#f1f5fb" stop-opacity="0.9"/>
        <stop offset="38%" stop-color="#7c8da8" stop-opacity="0.45"/>
        <stop offset="100%" stop-color="#1e293b" stop-opacity="0.85"/>
      </linearGradient>
      <linearGradient id="${id}-rim" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#2c384d"/>
        <stop offset="45%" stop-color="#52627c"/>
        <stop offset="100%" stop-color="#9bb0cf"/>
      </linearGradient>
      <linearGradient id="${id}-cav" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#02050b"/>
        <stop offset="55%" stop-color="#0a111d"/>
        <stop offset="100%" stop-color="#040811"/>
      </linearGradient>
      <linearGradient id="${id}-pin" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#451a03"/>
        <stop offset="28%" stop-color="#b45309"/>
        <stop offset="68%" stop-color="#f59e0b"/>
        <stop offset="92%" stop-color="#fde68a"/>
        <stop offset="100%" stop-color="#d97706"/>
      </linearGradient>
      <linearGradient id="${id}-plug" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#e2e8f0" stop-opacity="0.52"/>
        <stop offset="45%" stop-color="#64748b" stop-opacity="0.44"/>
        <stop offset="100%" stop-color="#1e293b" stop-opacity="0.7"/>
      </linearGradient>
      <linearGradient id="${id}-clip" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#f8fafc" stop-opacity="0.62"/>
        <stop offset="100%" stop-color="#64748b" stop-opacity="0.38"/>
      </linearGradient>
      <linearGradient id="${id}-boot" x1="0" y1="0" x2="1" y2="0.1">
        <stop offset="0%" stop-color="#1e40af"/>
        <stop offset="30%" stop-color="#3b82f6"/>
        <stop offset="52%" stop-color="#60a5fa"/>
        <stop offset="78%" stop-color="#2563eb"/>
        <stop offset="100%" stop-color="#172554"/>
      </linearGradient>
      <linearGradient id="${id}-cable" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0%" stop-color="#1e3a8a"/>
        <stop offset="34%" stop-color="#3b82f6"/>
        <stop offset="54%" stop-color="#60a5fa"/>
        <stop offset="82%" stop-color="#1d4ed8"/>
        <stop offset="100%" stop-color="#172554"/>
      </linearGradient>
      <radialGradient id="${id}-gcore" cx="50%" cy="48%" r="58%">
        <stop offset="0%" stop-color="#ffffff"/>
        <stop offset="32%" stop-color="#4ade80"/>
        <stop offset="76%" stop-color="#16a34a"/>
        <stop offset="100%" stop-color="#14532d"/>
      </radialGradient>
      <radialGradient id="${id}-gbloom" cx="50%" cy="50%" r="50%">
        <stop offset="0%" stop-color="#86efac" stop-opacity="0.96"/>
        <stop offset="44%" stop-color="#22c55e" stop-opacity="0.52"/>
        <stop offset="100%" stop-color="#22c55e" stop-opacity="0"/>
      </radialGradient>
      <radialGradient id="${id}-ocore" cx="50%" cy="48%" r="58%">
        <stop offset="0%" stop-color="#fffef2"/>
        <stop offset="34%" stop-color="#fbbf24"/>
        <stop offset="76%" stop-color="#f97316"/>
        <stop offset="100%" stop-color="#7c2d12"/>
      </radialGradient>
      <radialGradient id="${id}-obloom" cx="50%" cy="50%" r="50%">
        <stop offset="0%" stop-color="#fde047" stop-opacity="0.95"/>
        <stop offset="46%" stop-color="#f97316" stop-opacity="0.52"/>
        <stop offset="100%" stop-color="#f59e0b" stop-opacity="0"/>
      </radialGradient>
    </defs>

    <!-- Brushed metallic chrome outer housing -->
    <rect x="4" y="5" width="84" height="68" rx="9" fill="#0b1120" opacity="0.45"/>
    <rect x="4" y="4" width="84" height="68" rx="8.5" fill="url(#${id}-shell)" stroke="#334155" stroke-width="1.2"/>
    <rect x="5.4" y="5.4" width="81.2" height="65.2" rx="7.2" fill="none" stroke="url(#${id}-bezel)" stroke-width="1.4"/>
    <path d="M13 6.2 H79" stroke="#ffffff" stroke-opacity="0.62" stroke-width="1.2" stroke-linecap="round"/>

    <!-- Recessed dark inner flange -->
    <rect x="9.5" y="9" width="73" height="58" rx="5.5" fill="url(#${id}-rim)" stroke="#1e293b" stroke-width="1"/>
    <rect x="12" y="23.5" width="68" height="40.5" rx="4" fill="#182233" stroke="#7c8da8" stroke-opacity="0.45" stroke-width="0.9"/>

    <!-- Stepped T-shaped RJ45 socket cavity -->
    <path d="M34 22.5 H58 V28.5 H66 V36 H75.5 V62.5 H16.5 V36 H26 V28.5 H34 Z"
          fill="url(#${id}-cav)" stroke="#0f172a" stroke-width="1"/>
    <path d="M17.5 62.5 H74.5" stroke="#94a3b8" stroke-opacity="0.55" stroke-width="1"/>
    <path d="M17 36.6 H25.4 M66.6 36.6 H75" stroke="#cbd5e1" stroke-opacity="0.38" stroke-width="0.9"/>
    <rect x="26" y="42.5" width="40" height="5.5" rx="1" fill="#0f172a" opacity="0.85"/>
    <path d="M27 43.2 H65" stroke="#475569" stroke-opacity="0.45" stroke-width="0.8"/>

    <!-- Vertical side latches inside cavity -->
    <rect x="18.2" y="41" width="3.5" height="17" rx="1" fill="#141e30"/>
    <rect x="70.3" y="41" width="3.5" height="17" rx="1" fill="#141e30"/>

    <!-- Either 8 gold contact pins (unplugged) or 3D plugged blue RJ45 connector + cable (connected) -->
    ${linked ? pluggedCable : pins}

    <!-- Left LED window (Green) -->
    <g>
      <rect x="12" y="10.2" width="16.5" height="10.2" rx="2.4" fill="#0b1320" stroke="#475569" stroke-width="0.9"/>
      ${greenOn ? `<ellipse class="oh-rj-glow-g${is100 ? ' s100' : ''}" cx="20.25" cy="15.3" rx="20" ry="15" fill="url(#${id}-gbloom)"/>` : ''}
      <rect class="oh-rj-led-g${greenOn ? ` on${is100 ? ' s100' : ''}` : ''}" x="13.6" y="11.8" width="13.3" height="7" rx="1.6"
            fill="${greenOn ? `url(#${id}-gcore)` : '#1c2636'}"/>
      <path d="M15.2 13.1 H22.5" stroke="#ffffff" stroke-opacity="${greenOn ? '0.78' : '0.16'}" stroke-width="0.9" stroke-linecap="round"/>
    </g>

    <!-- Right LED window (Amber / Orange) -->
    <g>
      <rect x="63.5" y="10.2" width="16.5" height="10.2" rx="2.4" fill="#0b1320" stroke="#475569" stroke-width="0.9"/>
      ${orangeOn ? `<ellipse class="oh-rj-glow-o" cx="71.75" cy="15.3" rx="20" ry="15" fill="url(#${id}-obloom)"/>` : ''}
      <rect class="oh-rj-led-o${orangeOn ? ' on' : ''}" x="65.1" y="11.8" width="13.3" height="7" rx="1.6"
            fill="${orangeOn ? `url(#${id}-ocore)` : '#232026'}"/>
      <path d="M66.7 13.1 H74" stroke="#ffffff" stroke-opacity="${orangeOn ? '0.78' : '0.16'}" stroke-width="0.9" stroke-linecap="round"/>
    </g>
  </svg>`;
}
