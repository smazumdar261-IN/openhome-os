# OpenHome OS — Consumer-Grade Router Experience for OpenWrt

<p align="center">
  <b>Developed by <a href="https://github.com/smazumdar261-IN">@smazumdar261-IN</a></b> ·
  <a href="https://github.com/smazumdar261-IN/openhome-os">GitHub Repository</a>
</p>

> **If you like this project or find it useful on your OpenWrt router, please give it a ⭐ Star on GitHub (`smazumdar261-IN/openhome-os`)!**

<p align="center">
  <img src="./screenshots/openhome-os-thumbnail.jpg" alt="OpenHome OS — Consumer Router UI for OpenWrt" width="100%">
</p>

> **Educational Purpose & Non-Affiliation Notice:**
> **OpenHome OS** is an independent, non-commercial OpenWrt Web UI created strictly for **educational, learning, and personal home-network use**. It is **not** affiliated with, endorsed by, sponsored by, or an official firmware of Reliance Jio Infocomm Limited / Jio Platforms Limited. Third-party trademarks (such as **"Jio"** or **"JIDU6801"** hardware model names) belong to their respective owners and are mentioned solely to describe compatible OpenWrt hardware. No official company consent or partnership is implied. Use at your own discretion on hardware you own.

---

## 💡 Why This Project Exists

OpenWrt is the most capable open-source router firmware available—yet its default **LuCI** interface exposes raw kernel knobs, package menus, and Linux networking jargon that can feel intimidating for everyday households.

**OpenHome OS** was created by **[@smazumdar261-IN](https://github.com/smazumdar261-IN)** out of a simple idea:

> *Combine OpenWrt's unmatched power, stability, and hardware freedom with the clean, effortless, consumer-grade clarity you expect from modern routers by TP-Link, D-Link, Asus, or dedicated mesh systems.*

Everything runs **100% locally on your router** using OpenWrt's native `uhttpd`, `rpcd`, `ubus`, Lua, and vanilla ES modules—**no cloud telemetry, no Electron, no external tracking**, and LuCI remains preserved at `/cgi-bin/luci/` as an instant recovery fallback.

---

## 📸 Screenshots Showcase

Browse all screenshots in [`screenshots/`](./screenshots).

| Light Mode Overview | Dark Mode Overview |
|---|---|
| ![Overview Light Mode](./screenshots/Screenshot_from_2026-12-17_01-08-41.png) | ![Overview Dark Mode](./screenshots/Screenshot_from_2026-12-17_01-10-10.png) |

| Consumer Login Screen (Light / Dark + Password Save) | Client Monitor & Live Traffic |
|---|---|
| ![Login Screen](./screenshots/Screenshot_from_2026-12-17_00-29-11.png) | ![Client Monitor](./screenshots/Screenshot_from_2026-12-17_00-32-13.png) |

| EasyMesh & Seamless Roaming (`usteer`) | One-Click DNS, NextDNS & AdGuard Home |
|---|---|
| ![EasyMesh and Roaming](./screenshots/Screenshot_from_2026-12-17_00-34-05.png) | ![DNS and Ad Blocking](./screenshots/Screenshot_from_2026-12-17_00-36-29.png) |

---

## ✨ Features

OpenHome OS organizes complex OpenWrt subsystems into clear, everyday router pages:

- **Modern Consumer Web UI (`/openhomeos` & Root `/`):**
  - Router root `http://<ROUTER_IP>/` automatically opens OpenHome OS (`/openhomeos/` and `/jiohomeos/` both work for compatibility), while classic LuCI stays accessible at `http://<ROUTER_IP>/cgi-bin/luci/`.
  - Instant Light & Dark theme toggle on both the Sign-In screen and dashboard header, with browser password-manager autofill support and `Ctrl+K` quick jump search.
- **Overview & Hardware Health:**
  - Live WAN/LAN throughput graphs, Ethernet port speeds/bytes, active NAT connections, CPU/RAM/storage tiles, router temperature monitoring (`jiohome-monitor`), and quick VPN/DNS controls.
- **Interactive Network Map & Client Monitor (`conntrack`):**
  - Clickable SVG topology grouped by 5 GHz, 2.4 GHz, Wired LAN, and Offline devices.
  - Friendly device naming, vendor lookup, live per-device speeds, and one-click parental Pause/Block controls.
- **Smart Wi-Fi, Mesh & Automated Scheduling:**
  - Unified 2.4 GHz / 5 GHz controls, **Smart Connect** (`usteer`) 802.11k/v/r roaming setup, and wired second-router EasyMesh helper.
  - **6-Hour Wi-Fi Channel Optimizer (`wifi-channel-optimizer`):** Runs automatically every 6 hours (whether Smart Connect is on or off) and switches only when interference drops by ≥ 25% on clean non-DFS channels.
  - **Scheduled Wi-Fi Off / On Timer & Scheduled Auto-Reboot:** Quiet hours overnight or weekly schedules plus optional scheduled router reboots right from **Wi-Fi & Mesh**.
- **One-Click Encrypted DNS, Ad Blocking & Loop-Free Failover:**
  - Instant presets for **ISP Default**, **NextDNS** (up to 5 accounts, no VPS needed), **AdGuard Home** (local on router or via WireGuard VPS), **Cloudflare**, and **Quad9**.
  - **Automatic Loop-Free DNS Failover (`wg-watchdog`):** Automatically activates whenever NextDNS/DoH or AdGuard Home is enabled. If upstream DNS/tunnel drops, traffic fails over smoothly to your ISP DNS so the household never loses internet, then automatically restores encrypted DNS once healthy—with built-in dwell hysteresis to prevent flapping loops.
  - **Device DNS Filter:** Toggle per-device routing through AdGuard LAN or NextDNS bypass rules.
- **QoS, Traffic History & Network Tools:**
  - **CAKE SQM (`sqm-scripts`, `kmod-sched-cake`)** + per-device bandwidth limits (`jiohome-qos`) to keep calls and gaming lag-free.
  - **Monthly Data History (`nlbwmon`)**, **Dual WAN (`mwan3`)**, **DDNS**, **Wake-on-LAN**, **Web Terminal (`ttyd`)**, **BanIP**, **UPnP**, **DLNA**, and **USB Storage**.
- **Plain-Language Startup & Cron Pages + System Protection:**
  - Every service under **Services → Startup & Init Services** and every scheduled job under **Services → Scheduled Tasks** explains its purpose in plain English.
  - **`jiohome-sysopt`** low-CPU memory/thermal optimizer + **`zram-swap`** compressed RAM + **`restore_luci_mods`** keep your dashboard and customizations intact across reboots and upgrades.
- **Automatic GitHub OTA Updates + Single-Slot Rollback (`System → Firmware & Backup`):**
  - Routers check GitHub (`smazumdar261-IN/openhome-os`) on a user-selectable schedule (default every 6 hours) via lightweight commit-hash checks, back up a rollback snapshot (`/etc/jiohome/previous.tar.gz`), install updates while preserving `/etc/config/*` and credentials, and let you roll back with one click.

---

## 🚀 Installation Guide

### Prerequisites
- An OpenWrt router (e.g., **JIDU6801 / AX6000 `mediatek/filogic`**, **OpenWrt 23.05 / 24.10 / 25.12+** with either `apk` or `opkg`).
- **Plug an active internet cable into the router's WAN port** before installing packages so `apk`/`opkg` can fetch dependencies cleanly.
- SSH access to `root@<ROUTER_LAN_IP>` (e.g. `192.168.1.1` or your router's LAN IP).

---

### Method 1: One-Line Terminal Installer (No `git clone` Needed — Recommended)

Connect your PC/phone to the router's **LAN** (or Wi-Fi) and plug internet into the router's **WAN** port, then paste the command for your platform:

- **Linux / macOS / Android Termux / Windows (Git Bash or WSL):**
  ```bash
  curl -4 -sL https://github.com/smazumdar261-IN/openhome-os/raw/main/go|bash
  ```
- **Windows PowerShell (Windows 10/11 built-in):**
  ```powershell
  irm https://github.com/smazumdar261-IN/openhome-os/raw/main/go.ps1|iex
  ```

*(Auto-installs dependencies on Termux if needed, shows the OpenHome OS banner, reminds you to connect LAN + WAN cables first, selects all features by default with core OpenWrt capabilities locked on, installs packages, and verifies `/openhomeos`.)*

---

### Method 2: Clone + Guided Python Installer from Your PC

Works on Linux, macOS, and Windows (Python 3 standard library; supports SSH keys first and prompts for password only if needed).

```sh
# 1. Clone the repository
git clone https://github.com/smazumdar261-IN/openhome-os.git
cd openhome-os

# 2. Launch the interactive installer
python3 install_openhome_router.py --host <ROUTER_LAN_IP>
```

What the installer does interactively:
1. Connects over SSH (key auth first, password fallback) and detects board model, OpenWrt release, free `/overlay` space, `apk` vs `opkg`, and WAN link status.
2. Lets you tick/untick optional modules cleanly using plain-language descriptions.
3. Reminds you to verify internet is connected to the **WAN** port before package installation.
4. Lets you optionally fill WireGuard/AdGuard/ONT placeholders (or press **Enter** to keep safe defaults and configure everything later in the Web UI).
5. Deploys OpenHome OS, configures `/openhomeos` (`/jiohomeos` alias) + root `/` redirect + `/cgi-bin/luci/` fallback, starts all services, and verifies HTTP `200`.

Useful flags:
- `python3 install_openhome_router.py --list-features` — inspect all discovered modules and required packages.
- `python3 install_openhome_router.py --host <IP> --dry-run` — preview actions without modifying the router.
- `python3 install_openhome_router.py --host <IP> --no-packages` — update UI/scripts only without touching `apk`/`opkg`.
- `python3 install_openhome_router.py --host <IP> --yes` — non-interactive install with default-on features.

---

### Method 2: Direct Installation on the Router over SSH

```sh
# 1. Copy the repo bundle to the router
scp -O -r openhome-os root@<ROUTER_LAN_IP>:/tmp/github-jiohome-os

# 2. Connect to the router
ssh root@<ROUTER_LAN_IP>
cd /tmp/github-jiohome-os

# 3. Preview (optional) and install
sh openhome-os-smazumdar261-IN.sh --dry-run
sh openhome-os-smazumdar261-IN.sh
```

Select specific modules with `--features`:

```sh
sh openhome-os-smazumdar261-IN.sh --features core_ui,client_monitor,smart_connect,wifi_schedule,dns_filtering,auto_updater
```

---

## 🌐 Opening OpenHome OS After Install

| URL | Purpose |
|---|---|
| `http://<ROUTER_LAN_IP>/` | Opens OpenHome OS automatically |
| `http://<ROUTER_LAN_IP>/openhomeos/` | Direct OpenHome OS URL (`/jiohomeos/` also works) |
| `http://<ROUTER_LAN_IP>/cgi-bin/luci/` | Stock OpenWrt LuCI recovery fallback |

Sign in with your OpenWrt admin username (`root`) and router password (or leave blank if no root password is set yet). Hard-refresh with **`Ctrl+Shift+R`** after upgrades.

---

## 🔄 Keeping Your Routers Automatically Updated

Once installed with `auto_updater` (enabled by default):
- Open **System → Firmware & Backup** (`#firmware`) to see your installed build/commit SHA, toggle **Automatic GitHub updates**, change the check interval (`Every 6 hours`, `Every 12 hours`, `Once daily`), trigger **Check GitHub Now / Update Now**, or **Rollback Previous**.
- Existing router UCI configurations (`/etc/config/*`), Wi-Fi passwords, client names, and credentials (`/etc/adguard-overview.cred`, `/etc/nextdns-overview.cred`) are never overwritten during updates.

---

## 📦 Repository Layout

- `openhome-os-smazumdar261-IN.sh` — Idempotent OpenWrt installer supporting `apk` & `opkg`, `--destdir`, `--dry-run`, `--no-packages`, `--features`, and `--list-features`.
- `install_openhome_router.py` — Cross-platform interactive Python installer wrapper.
- `files/` — Root-relative router payload (`/www/claudejioidu/`, `/usr/libexec/`, `/usr/sbin/`, `/usr/local/sbin/`, `/etc/init.d/`, `/etc/hotplug.d/`, `/etc/config/` templates installed only when absent).
- `luci-backups/` — Sanitized `/etc/luci-backups/` persistence mirror for `restore_luci_mods` (excludes live secrets/configs).
- `templates/` & `extras/` — Safe credential examples (`*.example`), `crontab.snippet`, `rc.local.snippet`, and `sysupgrade.conf.reference`.
- `screenshots/` — Visual showcase of OpenHome OS screens.
- `docs/` — Audit and verification references.

---

## 🔒 Privacy & Placeholder Safety

No real router IPs, MAC addresses, WireGuard keys, NextDNS profile IDs, or passwords are included in this repository. All templates ship only `<YOUR_*>` placeholders. Credential files (`/etc/adguard-overview.cred`, `/etc/nextdns-overview.cred`) are created on the router with `0600` permissions only if absent.

---

## 📄 License

Original **OpenHome OS** web UI, backends, installers, and automation scripts are Copyright (c) 2026 **[@smazumdar261-IN](https://github.com/smazumdar261-IN)** under [`LICENSE`](./LICENSE):
- **Free to use & enhance:** you may use, modify, and build enhancements on top of OpenHome OS.
- **Mandatory visible tribute:** every fork, website, or modified Web UI **must** display visible attribution crediting **OpenHome OS by [@smazumdar261-IN](https://github.com/smazumdar261-IN)** (`https://github.com/smazumdar261-IN/openhome-os`) on both its project page and in the web interface, and must mark modifications clearly.
- **Educational & non-commercial:** provided strictly for educational/personal OpenWrt learning without any third-party brand endorsement.
- Upstream OpenWrt / LuCI helpers (`restore_luci_mods` and `luci-backups/view/*`) remain under their respective **Apache-2.0 / GPL-2.0** licenses.
