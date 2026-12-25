# OpenHome OS

<p align="center">
  <b>A modern, consumer-grade Web UI for OpenWrt routers — 100% local, zero telemetry, stock LuCI kept intact.</b><br>
  Developed by <a href="https://github.com/smazumdar261-IN">@smazumdar261-IN</a> ·
  <a href="#quick-install">Quick Install</a> ·
  <a href="#hardware-tiers">Hardware Tiers</a> ·
  <a href="#screenshots">Screenshots</a> ·
  <a href="#mesh-node-mode">Mesh Mode</a>
</p>

<p align="center">
  <img src="./screenshots/openhome-os-thumbnail.jpg" alt="OpenHome OS — Consumer Router UI for OpenWrt" width="100%">
</p>

> **If OpenHome OS helps your home network, please star [`smazumdar261-IN/openhome-os`](https://github.com/smazumdar261-IN/openhome-os) on GitHub and share it with your OpenWrt friends!**

---

## Why OpenHome OS?

OpenWrt is extraordinarily powerful, yet its default **LuCI** interface exposes raw Linux networking menus that can feel overwhelming for everyday households.

**OpenHome OS** pairs OpenWrt's stability and freedom with a clean, fast, modern dashboard inspired by consumer router apps—running **entirely on your router** with native `uhttpd`, `rpcd`, `ubus`, Lua, and vanilla ES modules:

- **100% Local & Private:** No cloud account required, no Electron, no analytics or telemetry.
- **Safe Recovery (`/luci`):** Stock OpenWrt **LuCI** stays **100% pure and untouched** at `/luci` (redirects to `/cgi-bin/luci/admin/status/overview`) as a clean safe-mode fallback—no legacy Overview overrides.
- **Hardware-Aware:** Installs only what fits safely on your router's RAM and flash (`Full`, `Core-Node`, or `Micro-Node`).
- **One-Command Cross-Platform Setup:** Works from **Windows, macOS, Linux, and Android Termux** (GUI window + interactive CLI fallback).

---

## Hardware Tiers

During installation you explicitly pick the tier matching your router's RAM and flash (nothing is pre-selected in the desktop installer). You can check your router first with `df -h /overlay && free -m && cat /tmp/sysinfo/model`.

| Tier | Profile Flag | Target Specs | What's Included |
|---|---|---|---|
| **Full** | `--profile full` | `>= 256 MB RAM / >= 64 MB Flash` | Everything unlocked (optional packages stay opt-in): Speed Test (up to **4 streams**), full adaptive polling, local AdGuard Home, CAKE SQM, VPN, USB sharing, traffic history, Doctor & Compatibility reports. |
| **Core-Node (Lite)** | `--profile core-node` | `128 MB RAM / 16 MB Flash` | Balanced build for 16 MB / 128 MB routers: dashboard, Client Monitor, Smart Connect & True Mesh, Wi-Fi Schedule, DNS filtering (offloaded/LAN/VPS or public DoH), Restore Guard, Doctor & Compatibility reports, lighter adaptive polling, Speed Test capped at **2 streams**. Heavy local packages omitted to prevent OOM/flash exhaustion. |
| **Micro-Node** | `--profile micro-node` | `64 MB RAM / 8 MB Flash` | Ultra-light AP / Mesh Node build: core UI, Client Monitor, Smart Connect & True Mesh (incl. `fix_mac` duplicate-MAC repair & HTTPS announce fallback), Wi-Fi Schedule, upstream DNS forwarding, lightest adaptive polling, Speed Test capped at **1 stream**. |

---

## Key Features

### Modern Dashboard & Cross-Platform Installer
- **Split-Pane Desktop Installer (`install_openhome_router.py`):** Pure Python stdlib `tkinter` / `ttk` (optional Pillow for subtle radial vignette) with **live Light / Dark mode** (`OPENHOME_THEME=dark|light` or OS auto-detect), left sidebar stepper, rounded tier-detail cards with tier-colored borders & subtle outer halo glow, DPI/small-screen sizing, and zero external GUI dependencies.
- **Android Termux & Headless Fallback:** Automatically detects missing `DISPLAY` / `WAYLAND_DISPLAY` and prints a clean terminal menu offering **Interactive CLI mode** or direct flags (`--profile`, `--features`, `--help`). To launch the desktop window on Android, use Termux:X11 (`export DISPLAY=:0`).
- **Consumer Web UI (`/openhomeos` & Root `/`):** Installer always ensures `http://<ROUTER_IP>/` opens OpenHome OS directly (`/jiohomeos/` alias included), with **`/luci`** redirecting straight to **pure stock OpenWrt LuCI** (`/cgi-bin/luci/admin/status/overview`) for safe-mode diagnosis. Includes Light/Dark themes, native Google Password Manager popup (`PasswordCredential` on HTTPS), adaptive hardware-tier polling (`getPollingProfile()`), and `Ctrl+K` quick navigation.

### Mesh Node Mode, Duplicate-MAC Auto-Repair & Read-Only Lockdown
- **True Mesh & Roaming (`#mesh`):** Role-first setup (`Main Router` | `Mesh Node`) powered by open-source `802.11s` SAE, `802.11k/v/r`, and `usteer`—plus wired **LAN True Mesh**, **6-digit Pairing PIN** band-matched Wi-Fi sync, reversible **Use WAN port as LAN port**, automatic active `usteer` roaming thresholds, and hybrid wired/wireless failover (`97-openhome-mesh-failover`).
- **Hardened Discovery & Sync:** `mesh_lan_announce`, `mesh_probe_node`, and `mesh_sync_node` automatically fall back from `http://` to `https://` across `307` redirects, retry with ARP warm-up, expose a **`Re-probe`** button on non-OpenHome cards, and auto-pick a free same-subnet IP in `stock-openwrt-node.sh` if a probed IP is on the wrong subnet.
- **Automatic Duplicate/Cloned MAC Repair (`fix_mac`):** Detects when identical router models share the same cloned factory MAC across the main router, saved nodes, or ARP—flags **`Duplicate MAC`** in the UI and, during `Sync Wi-Fi`, automatically assigns unique locally-administered LAN/WAN/Wi-Fi BSSIDs (restarting Wi-Fi with `wifi down/up` so `mt76`/`mac80211` drivers apply new BSSIDs) so Client Monitor and L2 switching stay rock-solid.
- **Remote Mesh Client Monitoring:** Client Monitor detects Wi-Fi clients connected to True Mesh nodes via `usteer` and shows their exact band, signal strength, and node IP.
- **Full Mesh Node Read-Only Lockdown:** When a router runs with `role === 'node'`, OpenHome OS locks editing so the **Main Router** stays the single source of truth:
  - **Overview:** Quick controls & VPN, Internet `Edit`, DNS Filtering actions, DDNS `Configure`, and Wi-Fi toggles are locked with a `"Managed by main router (<MAIN_IP>)"` badge/link. Live LAN AdGuard Home stats & links remain visible if AdGuard runs on the node.
  - **Client Monitor & Network Map:** Render the full **Mesh Node Mode** lock card with an **Open Main Router UI** button (`http://<MAIN_IP>/`) and **Go to True Mesh & Roaming** link.
  - **Locked Route Groups:** Network, Security, and Wi-Fi editing routes (except True Mesh & Channel Analysis) show route-guard lock cards.

### DNS Filtering, Ad Blocking & Failover
- **Flexible AdGuard Home Support:** Works with **Local on Router**, **Dedicated LAN Host** (detected automatically and linked via dynamic `admin_url`, not hardcoded `adguard.lan`), or **VPS over WireGuard (`wg_vps`)** with DNS-only routing guidance (`AllowedIPs = <VPS_TUNNEL_IP>/32`).
- **NextDNS Quota Protection:** Guided free-tier setup (up to 5 account slots) with a **10,000-entry `dnsmasq` cache** (`min_cache_ttl=600`, `max_cache_ttl=86400`) and live Overview quota charts.
- **Public Presets & Per-Device Filter:** One-click **AdGuard Public DNS**, **Quad9 (`9.9.9.9`)**, **Cloudflare (`1.1.1.1`)**, or **ISP Default**, plus **Device DNS Filter** rules so chosen LAN devices use AdGuard while others bypass to ISP DNS.
- **Automatic Loop-Free Failover (`wg-watchdog`):** Fails over to ISP DNS during upstream/tunnel outages and restores encrypted DNS cleanly with anti-flap hysteresis (and idles automatically on Mesh Nodes).

### System Optimizer, Performance & Safety
- **System Optimizer (`jiohome-sysoptd`):** Live Overview card showing **Thermal** state, **Peak temp**, **Governor** (read dynamically from `cpufreq/policy*/scaling_governor`, honestly reporting `fixed` on SoCs/kernels without a bound cpufreq driver), **Pressure**, and **MemAvailable**, with quick links to **Processes** and **System Log**.
- **Auto Status LEDs (`openhome-led-sync`):** Front-panel LEDs reflect **Green** (Internet + DNS OK), **Yellow/Amber** (Internet OK, DNS issue), or **Red** (WAN down), with Auto / Manual / Night Mode under **System → LED Indicators**.
- **Rogue DHCP Boot Guard (`rogue-dhcp-guard`):** Native `nftables` `netdev` ingress protection prevents another router on LAN from hijacking DHCP during reboots.
- **Safe LAN IP Changes (`Network → LAN & DHCP`):** Changing the router's own LAN IP warns on DHCP pool or WAN subnet overlap, commits directly (`uciApply(false)`) after confirmation so OpenWrt doesn't silently roll back after 90s from the old address, and shows a direct link to the new URL.
- **Built-in Detached Speed Test (`#speedtest` / `#qos`):** Runs in the background with atomic lock & automatic SQM pause/restore, history tracking, and RAM-aware stream caps (`Full`: 4, `Core-Node`: 2, `Micro-Node`: 1).
- **Router Doctor & Compatibility Reports:** Instant health check covering OpenWrt version, `apk`/`opkg`, `fw4`/`fw3`, SoC hardware offload/WED support, and configuration diagnostics.
- **CAKE SQM, Wi-Fi Optimization & OTA Updates:** `CAKE` SQM + per-device QoS limits, 6-hour **Wi-Fi Channel Optimizer**, scheduled Wi-Fi quiet hours & auto-reboot, **zram-swap**, `restore_luci_mods` persistence, plain-language Startup & Cron pages, and scheduled GitHub OTA updates with 1-click rollback.

---

## Screenshots

Browse all images in [`screenshots/`](./screenshots).

| One-Line Terminal Banner & System Check | Desktop Installer App |
|---|---|
| ![Installer Terminal Banner](./screenshots/Screenshot_from_2026-12-17_14-08-00.png) | ![Desktop Installer App](./screenshots/Screenshot_from_2026-12-17_14-00-05.png) |

| Overview — Light Mode | Overview — Dark Mode |
|---|---|
| ![Overview Light Mode](./screenshots/Screenshot_from_2026-12-17_01-08-41.png) | ![Overview Dark Mode](./screenshots/Screenshot_from_2026-12-17_01-10-10.png) |

| Sign-In — Light Mode | Sign-In — Dark Mode |
|---|---|
| ![Login Light Mode](./screenshots/login-light-mode.png) | ![Login Dark Mode](./screenshots/login-dark-mode.png) |

| Client Monitor & Live Traffic | DNS & Ad Blocking |
|---|---|
| ![Client Monitor](./screenshots/Screenshot_from_2026-12-17_00-32-13.png) | ![DNS and Ad Blocking](./screenshots/Screenshot_from_2026-12-17_00-36-29.png) |

| Main Router — Wireless True Mesh | Main Router — LAN True Mesh |
|---|---|
| ![Main Router Wireless True Mesh](./screenshots/easymesh-main-router-wireless-mesh.png) | ![Main Router LAN True Mesh](./screenshots/easymesh-main-router-lan-mesh.png) |

| Mesh Node — Wireless True Mesh | Mesh Node — LAN True Mesh |
|---|---|
| ![Mesh Node Wireless True Mesh](./screenshots/easymesh-mesh-node-wireless-mesh.png) | ![Mesh Node LAN True Mesh](./screenshots/easymesh-mesh-node-lan-mesh.png) |

---

## Quick Install

### Before You Start
1. **Connect LAN:** Plug your computer into a **LAN** port on your OpenWrt router (or join via Wi-Fi / Android Termux).
2. **Connect WAN:** Make sure active internet is plugged into the router's **WAN** port so required OpenWrt packages (`rpcd`, `uhttpd`, `usteer`, `https-dns-proxy`, `sqm-scripts`, `nlbwmon`, `zram-swap`, etc.) install via `apk` or `opkg`.
3. **Supported OpenWrt:** OpenWrt **23.05 / 24.10 / 25.12+** (`apk` and `opkg` both supported).

### Method 1: One-Line Launcher (Recommended)

- **Linux / macOS / Android Termux / Windows (Git Bash or WSL):**
  ```sh
  curl -4 -sL https://github.com/smazumdar261-IN/openhome-os/raw/main/go | bash
  ```
- **Windows PowerShell (10 / 11):**
  ```powershell
  irm https://github.com/smazumdar261-IN/openhome-os/raw/main/go.ps1 | iex
  ```

### Method 2: Clone & Run `install_openhome_router.py`

```sh
git clone https://github.com/smazumdar261-IN/openhome-os.git
cd openhome-os
python3 install_openhome_router.py
```

Common options (run `--help` for the full list):

| Option / Env | Description |
|---|---|
| `OPENHOME_THEME=dark\|light` | Force desktop installer theme (otherwise auto-detects OS theme) |
| `--host <ROUTER_IP>` | Pre-fill or target the router IP/hostname |
| `--profile full\|core-node\|micro-node` | Select hardware tier profile directly (CLI mode) |
| `--features <ids\|all>` | Comma-separated feature IDs (or `all`) |
| `--list-features` | Print discovered features and packages, then exit |
| `--tui` / `--plain-menu` | Force terminal UI / numbered menu instead of the desktop window |
| `--no-packages` | Skip `apk`/`opkg` package installation |
| `--dry-run` | Preview changes without modifying the router |
| `-y`, `--yes` | Skip final confirmation prompt |

*(Passing `--profile`, `--features`, `--dry-run`, `--no-packages`, or `--yes` runs in CLI mode automatically. On Android Termux with no display, the installer falls back cleanly to interactive CLI mode—or set `export DISPLAY=:0` with Termux:X11 for the window.)*

### Method 3: Direct SSH Install on the Router

```sh
scp -O -r openhome-os root@<ROUTER_LAN_IP>:/tmp/github-openhome-os
ssh root@<ROUTER_LAN_IP>
cd /tmp/github-openhome-os
sh openhome-os-smazumdar261-IN.sh --dry-run
sh openhome-os-smazumdar261-IN.sh
```

---

## After Installation

| URL | Purpose |
|---|---|
| `http://<ROUTER_LAN_IP>/` | Opens OpenHome OS automatically |
| `http://<ROUTER_LAN_IP>/openhomeos/` | Direct OpenHome OS URL (`/jiohomeos/` alias included) |
| `http://<ROUTER_LAN_IP>/luci` | Pure stock OpenWrt LuCI safe-mode diagnosis (`/cgi-bin/luci/admin/status/overview`) |

Sign in as **`root`** with your router password (blank on fresh OpenWrt—set one in **System → Administration**). Hard-refresh with **`Ctrl+Shift+R`** after upgrades.

### Automatic OTA Updates & Terminal Upgrade Fallback
- Manage automatic GitHub updates and 1-click rollback in **System → Firmware & Backup** (`#firmware`).
- Existing `/etc/config/*`, Wi-Fi SSIDs/passwords, client labels, and `0600` credential files (`/etc/adguard-overview.cred`, `/etc/nextdns-overview.cred`) are preserved across updates.
- To upgrade manually from SSH on any OS:
  ```sh
  ssh root@<ROUTER_LAN_IP>
  rm -rf /tmp/oh_upd && mkdir -p /tmp/oh_upd && cd /tmp/oh_upd
  curl -4 -fsSL https://codeload.github.com/smazumdar261-IN/openhome-os/tar.gz/refs/heads/main -o a.tgz \
    || wget -O a.tgz https://github.com/smazumdar261-IN/openhome-os/archive/refs/heads/main.tar.gz
  tar -xzf a.tgz && cd openhome-os-*
  sh openhome-os-smazumdar261-IN.sh   # add --no-packages if offline
  cd / && rm -rf /tmp/oh_upd
  ```

---

## Development & Sanity Checks

Before pushing changes, run the built-in test suite (checks JS syntax, shell scripts, Python compile, JSON, `--dry-run`, Windows/macOS tar permissions, Lua syntax/helpers, mirror parity, and single `shared.js?v=` version):

```sh
sh tests/run_checks.sh
```

---

## Repository Layout

- `go` / `go.ps1` — Cross-platform one-line launchers (Linux, macOS, Termux, Windows).
- `install_openhome_router.py` — Cross-platform desktop GUI (`tkinter`) + headless/Termux CLI installer.
- `openhome-os-smazumdar261-IN.sh` — Idempotent OpenWrt installer (`apk` & `opkg`, `--profile`, `--features`, `--destdir`, `--dry-run`, `--no-packages`).
- `files/` — Router payload (`/www/claudejioidu/`, `/usr/libexec/`, `/usr/sbin/`, `/usr/local/sbin/`, `/etc/init.d/`, `/etc/hotplug.d/`, generic `/etc/config/` templates).
- `luci-backups/` — Mirror persisted by `restore_luci_mods`.
- `templates/` & `extras/` — Placeholder-only (`<YOUR_*>`) examples, cron/rc.local snippets, sysupgrade reference.
- `tests/` — Automated regression checker (`run_checks.sh`).
- `docs/` & `screenshots/` — Theme specification (`docs/ui_theme_spec.md`) and UI showcase.

---

## Privacy & Safety

No personal router IPs, public IPs, MAC addresses, WireGuard keys, NextDNS profile IDs, or credentials are stored in this repository. All config templates contain `<YOUR_*>` placeholders only, and router credential files are created with `0600` permissions only if absent.

---

## Non-Affiliation Notice & License

> **Educational Purpose & Non-Affiliation:** **OpenHome OS** is an independent, non-commercial OpenWrt Web UI created strictly for educational, learning, and personal home-network use. It is **not** affiliated with, endorsed by, sponsored by, or an official firmware of Reliance Jio Infocomm Limited / Jio Platforms Limited. Third-party trademarks and hardware model names belong to their respective owners and are referenced solely for compatibility.

Original **OpenHome OS** code, UI, installers, and scripts are Copyright (c) 2026 **[@smazumdar261-IN](https://github.com/smazumdar261-IN)** under [`LICENSE`](./LICENSE):
- **Free to use & enhance:** Fork, learn from, and build upon OpenHome OS.
- **Required attribution:** Any fork or modified Web UI must visibly credit **OpenHome OS by [@smazumdar261-IN](https://github.com/smazumdar261-IN)** (`https://github.com/smazumdar261-IN/openhome-os`) on both its project page and in the web interface, with modifications clearly noted.
- Upstream OpenWrt / LuCI helpers (`restore_luci_mods`, `luci-backups/view/*`) remain under their respective **Apache-2.0 / GPL-2.0** licenses.
