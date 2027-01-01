# OpenHome OS — Changelog

All notable updates across the **OpenHome OS Web UI**, router backends, and the companion **Android App (Public Beta)** are tracked here.

> Join the public Telegram group for release announcements, beta access, and support: **[https://t.me/+LC4jr1c9EbYyYzQ1](https://t.me/+LC4jr1c9EbYyYzQ1)**

---

## December 31, 2026 — Brand Identity, Eye-Reader Day Mode, Telegram Control & Android App Beta

### Android App (Public Beta — `v0.2.7`)
- **Zero-VPN-popup 4G/5G remote control** via encrypted control-plane JSON relay (UPI and banking apps keep working normally).
- **Automatic APK update popup** (with manual **Check for App Update** in **More → About**) delivering signed updates straight over existing installs with no uninstall.
- **Hardware-tier auto-hiding** — reads live `openhome.hw_status` from the router and automatically hides unsupported heavy features (`SQM`, `DNS filtering`, `Adblock`, `BanIP`, `VPN`, `Usage History`) on `micro-node` routers (e.g. Mi Router 4A Gigabit) plus hides individually uninstalled extras.
- **Smart Local LAN auto-return** — home Wi-Fi uses **0 cloud requests**; requires 3 consecutive LAN failures before cloud failover and probes Local LAN immediately when resuming from background.
- **OpenHome OS router verification** during setup (blocks normal stock OpenWrt routers).
- **Seamless Material You launcher icon** (adaptive + `roundIcon` + Android 13+ monochrome layer).
- **Beta access delivery via `@openhome_app_access_bot`** — private expiring download links with zero private repository exposure.

### OpenHome OS Web UI & Branding
- **Official OpenHome OS brand identity** across Login, sidebar, collapsed rail, mobile header, splash/loading views, favicons, and PWA manifest.
- **Theme-aware dark & light logos** (`openhome-dark-mode.png`, `openhome-light-mode.png`, `openhome-icon.png`) optimized from `444 KB → 72 KB (-84%)` with clean `.brand-fallback` fallback for tiny flash routers.
- **Eye-Reader Day Mode** light theme designed for comfortable long reading sessions.
- **Overview polish:** removed duplicate WAN IP pill, added clean spacing above Live Network Traffic, and improved KPI card line-height/padding.
- **Zero-Move Smart Connect & Option A Guest Wi-Fi:**
  - Choose **Merge my Main Wi-Fi** (SSID 1 across both bands) or **Use free slots** (never moves/disrupts existing SSIDs).
  - Guest limit enforced cleanly: max 1 Guest Wi-Fi on 2.4 GHz + max 1 Guest Wi-Fi on 5 GHz (= 2 total).
  - Smart Connect SSIDs stay hidden from individual band pages while enabled and reappear intact when turned off.
- **Real-time DNS & Adblock-Fast status:** fixed `openhome-netcheck` so Home accurately displays `ISP DNS + Adblock-Fast` or `ISP Default` instead of stale AdGuard labels.
- **GitHub Pages privacy & verification:** added dedicated [`privacy.html`](https://smazumdar261-in.github.io/openhome-os/privacy.html), refreshed screenshots with Privacy Mode (`redact-on`), and updated public documentation.

### Mesh, Alerts & Profile-Targeted OTA
- **Gentle zero-kick true-mesh roaming (`usteer`):** keeps 802.11k/v + `mobility_domain` enabled while removing aggressive deauth kicks (`assoc_steering=0`, `sta_block_timeout=0`, `roam_kick_delay=0`, `min_snr_kick_delay=0`, `band_steering_interval=60000`).
- **Opt-in Router Telegram Control Bot (`openhome-telegram-bot`):** outbound-only Lua mini-app with inline buttons (Status, Devices Pause/Resume, Quarantine Allow, Wi-Fi & Reload, DNS/Adblock, Speed Test, Wi-Fi Schedule, Bedtimes, Reboot confirm), hard-locked to the owner's Telegram ID.
- **Opt-in automatic alerts** wired to `/usr/sbin/openhome-notify` for WAN down/up (with outage duration), 75 °C / 85 °C temperatures (with cooldowns), and Auto-Quarantine events.
- **Profile-targeted OTA (`update-manifest.json`):** delivers updates safely per hardware tier (`full`, `core-node`, `micro-node`) with pre-download `/overlay` free-space checks.
- **Hardened outbound relay agent (`openhome-relay-agent`):** strict hex request validation, command allowlist for `file.exec`, blocks `file.write`/`remove`/`rename`/`sysupgrade`, and protects sensitive UCI configs (`dropbear`, `rpcd`, `uhttpd`, `openhome_relay`).

---

## Earlier Releases
- Initial public release of OpenHome OS Web UI with 3D metallic RJ45 jacks, Client Monitor, Auto-Quarantine, Time Limits, Network Map & Floor Plan, Zone Firewall Matrix, CAKE SQM QoS, NextDNS / AdGuard Home, Dual WAN, WireGuard/Tailscale, and 6-hour OTA updates with 1-click Rollback.
