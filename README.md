# OpenHome OS — Consumer-Grade Router Experience for OpenWrt

<p align="center">
  <b>Developed by <a href="https://github.com/smazumdar261-IN">@smazumdar261-IN</a></b> ·
  <a href="https://github.com/smazumdar261-IN/openhome-os">GitHub Repository</a>
</p>

> **If you like this project or find it useful on your OpenWrt router, please rate my project on GitHub (`smazumdar261-IN/openhome-os`) and share it with your OpenWrt friends!**

<p align="center">
  <img src="./screenshots/openhome-os-thumbnail.jpg" alt="OpenHome OS — Consumer Router UI for OpenWrt" width="100%">
</p>

> **Educational Purpose & Non-Affiliation Notice:**
> **OpenHome OS** is an independent, non-commercial OpenWrt Web UI created strictly for **educational, learning, and personal home-network use**. It is **not** affiliated with, endorsed by, sponsored by, or an official firmware of Reliance Jio Infocomm Limited / Jio Platforms Limited. Third-party trademarks (such as **"Jio"** or **"JIDU6801"** hardware model names) belong to their respective owners and are mentioned solely to describe compatible OpenWrt hardware. No official company consent or partnership is implied. Use at your own discretion on hardware you own.

---

## Why This Project Exists

OpenWrt is the most capable open-source router firmware available—yet its default **LuCI** interface exposes raw kernel knobs, package menus, and Linux networking jargon that can feel intimidating for everyday households.

**OpenHome OS** was created by **[@smazumdar261-IN](https://github.com/smazumdar261-IN)** out of a simple idea:

> *Combine OpenWrt's unmatched power, stability, and hardware freedom with the clean, effortless, consumer-grade clarity you expect from modern routers by TP-Link, D-Link, or Asus—without giving up privacy or local control.*

Everything runs **100% locally on your router** using OpenWrt's native `uhttpd`, `rpcd`, `ubus`, Lua, and vanilla ES modules—**no cloud telemetry, no Electron, no external tracking**, and stock LuCI stays intact at `/cgi-bin/luci/` as an instant recovery fallback.

---

## What's New in This Release

- **2-Tab True Mesh (`#mesh`), Mesh Node UI Lockdown & Wired Node Manager (Required Core Feature):**
  - **Role-First Setup (`Main Router` | `Mesh Node`):** Always installed by default under **Smart Connect, EasyMesh & Roaming** (`usteer` with `local_mode='0'` enabled out of the box).
  - **Wireless True Mesh (`802.11s` + `802.11k/v/r` + `usteer`):** Encrypted `sae` mesh backhaul with automatic Node DHCP lock/backup/revert and LAN IP collision protection.
  - **LAN True Mesh & Reversible WAN-as-LAN Toggle:** One-click node IP/MAC/hostname announcement into **Client Monitor** (`Mesh Node` badge), **Add Wired Node by IP** probe (with stock OpenWrt copy-paste script fallback), and a reversible **Use WAN port as LAN port** switch (`jiohome_mesh.wan` backup).
  - **Mesh Node UI Lockdown:** Just like commercial consumer mesh systems, when a router runs as a **Mesh Node**, the entire **Wi-Fi & mesh** group is locked **except EasyMesh & Roaming and Channel Analysis**, the **Network** group is completely locked, and the **Security** group is completely locked—because all of those settings are handled only by the **Main Router**. Each locked item shows a `Managed by <Main Router IP>` badge and a route-guard card linking directly to the Main Router UI.
- **One-Line Cross-Platform Installer + Split-Pane Desktop App (`go` / `go.ps1`):** Works across **Linux, macOS, Windows, and Android Termux**, displays a clean Matrix banner, automatically checks and temporarily installs missing UI helpers (and removes them on exit), and opens a spacious side-by-side mouse/keyboard installer (features on the left, guided DNS setup on the right).
- **Guided DNS, Auto-Analytics & Quota Protection:**
  - **NextDNS:** Step-by-step free setup (`my.nextdns.io`), automatic **10,000-entry `dnsmasq` cache** (`min_cache_ttl=600`, `max_cache_ttl=86400`) to protect the 300,000/month free limit, and live **Overview** charts.
  - **Local AdGuard Home:** Automatically installs `adguardhome`, keeps normal router DNS working until `:3000` setup (`Web Port = 3000`, `DNS Port = 5335`) completes, and wires **Overview** analytics automatically.
  - **VPS AdGuard DNS-Only Guard:** Checks `wg_vps` `AllowedIPs` and warns against `0.0.0.0/0` so streaming/downloads don't burn free VPS bandwidth.
  - **Automatic Loop-Free DNS Failover (`wg-watchdog`):** Activates automatically for NextDNS/DoH & AdGuard modes, failing over cleanly to ISP DNS on outages and restoring without flapping.
- **Redesigned DNS UI, Login Polish & Root Redirect:** Redesigned **DNS & Ad Blocking** (`#dns`), **Device DNS Filter** quick action, Light/Dark mode toggle + password-manager save support on Sign-In, clean `/openhomeos` & root `/` routing, and safe LuCI fallback (`/cgi-bin/luci/`).
- **Smart Wi-Fi Schedules & Plain-Language System Pages:** 6-hour automatic **Wi-Fi Channel Optimizer** (active with Smart Connect on or off), **Scheduled Wi-Fi Off / On Timer**, **Scheduled Auto-Reboot**, and plain-English descriptions on **Startup & Init Services** (`#startup`) and **Scheduled Tasks** (`#cron`).
- **GitHub OTA Auto-Updater & 1-Click Rollback:** Automatic scheduled GitHub updates and single-slot rollback under **System -> Firmware & Backup** (`#firmware`).

---

## Screenshots Showcase

Browse all screenshots in [`screenshots/`](./screenshots).

| One-Line Terminal Banner & System Check | Split-Pane Desktop Installer App |
|---|---|
| ![Installer Terminal Banner](./screenshots/Screenshot_from_2026-12-17_14-08-00.png) | ![Desktop Installer App](./screenshots/Screenshot_from_2026-12-17_14-00-05.png) |

| Light Mode Overview | Dark Mode Overview |
|---|---|
| ![Overview Light Mode](./screenshots/Screenshot_from_2026-12-17_01-08-41.png) | ![Overview Dark Mode](./screenshots/Screenshot_from_2026-12-17_01-10-10.png) |

| Consumer Login Screen (Light / Dark + Password Save) | Client Monitor & Live Traffic |
|---|---|
| ![Login Screen](./screenshots/Screenshot_from_2026-12-17_00-29-11.png) | ![Client Monitor](./screenshots/Screenshot_from_2026-12-17_00-32-13.png) |

| Main Router — Wireless True Mesh (`#mesh`) | Main Router — LAN True Mesh (`#mesh`) |
|---|---|
| ![Main Router Wireless True Mesh](./screenshots/easymesh-main-router-wireless-mesh.png) | ![Main Router LAN True Mesh](./screenshots/easymesh-main-router-lan-mesh.png) |

| Mesh Node — Wireless True Mesh (Sidebar Locked) | Mesh Node — LAN True Mesh (`WAN → LAN` + Announcement) |
|---|---|
| ![Mesh Node Wireless True Mesh](./screenshots/easymesh-mesh-node-wireless-mesh.png) | ![Mesh Node LAN True Mesh](./screenshots/easymesh-mesh-node-lan-mesh.png) |

| One-Click DNS, NextDNS & AdGuard Home | Smart Connect & Channel Analysis |
|---|---|
| ![DNS and Ad Blocking](./screenshots/Screenshot_from_2026-12-17_00-36-29.png) | ![EasyMesh and Roaming](./screenshots/Screenshot_from_2026-12-17_00-34-05.png) |

---

## Features

OpenHome OS organizes complex OpenWrt subsystems into clear, everyday router pages:

- **Modern Consumer Web UI (`/openhomeos` & Root `/`):**
  - Router root `http://<ROUTER_IP>/` automatically opens OpenHome OS (`/openhomeos/` and `/jiohomeos/` both work cleanly), while stock LuCI remains available at `http://<ROUTER_IP>/cgi-bin/luci/`.
  - Light & Dark theme toggle on both the Sign-In screen and dashboard header, browser password-manager autofill (`name="username"`, `name="password"`), and `Ctrl+K` quick navigation.
- **Overview & Auto-Detected DNS Analytics:**
  - Live WAN/LAN throughput charts, Ethernet port speeds/bytes, active NAT connections, CPU/RAM/storage tiles, router temperature monitoring (`jiohome-monitor`), and quick VPN/DNS controls.
  - Automatically detects and displays live **NextDNS** quota/analytics OR **AdGuard Home** filtering analytics (whether hosted locally on the router or on a personal VPS).
- **Interactive Network Map & Client Monitor (`conntrack`):**
  - Clickable SVG topology grouped by 5 GHz, 2.4 GHz, Wired LAN, and Offline devices.
  - Friendly device naming, vendor lookup, live per-device speeds, and one-click parental Pause/Block controls.
- **Smart Wi-Fi, True Mesh & Automated Scheduling:**
  - Unified 2.4 GHz / 5 GHz controls, **Smart Connect** (`usteer`) `802.11k/v/r` roaming, **Wireless True Mesh** (`802.11s` SAE), and **LAN True Mesh** (wired backhaul, Client Monitor `Mesh Node` tagging, reversible WAN-port-as-LAN toggle).
  - **Consumer-Grade Mesh Node Lockdown:** When a router acts as a **Mesh Node**, **Wi-Fi & mesh** (excluding **EasyMesh & Roaming** and **Channel Analysis**), the entire **Network** group, and the entire **Security** group are locked (`Managed by <Main Router IP>`) because the Main Router handles all routing, DHCP, firewall, DNS, and SSID settings—while **General**, **EasyMesh & Roaming**, **Channel Analysis**, **Services**, and **System** remain unlocked.
  - **6-Hour Wi-Fi Channel Optimizer (`wifi-channel-optimizer`):** Runs automatically every 6 hours (with Smart Connect either on or off) and switches only when interference drops by >= 25% on clean non-DFS channels.
  - **Scheduled Wi-Fi Off / On Timer & Scheduled Auto-Reboot:** Configure weekly or overnight Wi-Fi quiet hours and scheduled router reboots right from **Wi-Fi & Mesh** (desktop and mobile).
- **One-Click DNS, Ad Blocking & Automatic Loop-Free Failover:**
  - Built-in support for **AdGuard Public DNS**, **NextDNS** (free account, up to 5 slots), **AdGuard Home (Local on Router)**, **AdGuard Home (Free VPS + WireGuard DNS-only)**, **Quad9 Security**, **Cloudflare 1.1.1.1**, and **ISP Default**.
  - **NextDNS Quota Saver:** Automatically configures a **10,000-entry local `dnsmasq` cache** (`min_cache_ttl=600`, `max_cache_ttl=86400`) to preserve the 300,000 queries/month free tier.
  - **Automatic Loop-Free DNS Failover (`wg-watchdog`):** Activates automatically whenever NextDNS/DoH or AdGuard Home is enabled. If upstream DNS/tunnel stops responding, DNS fails over smoothly to your ISP DNS so internet never stops working, then restores encrypted DNS once healthy—with dwell hysteresis to prevent flapping loops.
  - **Device DNS Filter:** Route specific phones, TVs, or PCs through AdGuard filtering or bypass rules.
- **QoS (`CAKE` SQM), Traffic History & Network Tools:**
  - **CAKE SQM (`sqm-scripts`, `kmod-sched-cake`)** + per-device bandwidth limits (`jiohome-qos`) keep video calls and gaming smooth during big downloads.
  - **Monthly Data History (`nlbwmon`)**, **Dual WAN (`mwan3`)**, **DDNS**, **Wake-on-LAN**, **Web Terminal (`ttyd`)**, **BanIP**, **UPnP**, **DLNA**, and **USB Storage**.
- **Plain-Language Startup & Cron Pages + System Protection:**
  - Every service under **Services -> Startup & Init Services** and every cron job under **Services -> Scheduled Tasks** displays a plain-English purpose description.
  - **`jiohome-sysopt`** memory/thermal care + **`zram-swap`** + **`restore_luci_mods`** preserve customizations across reboots and upgrades.
- **Automatic GitHub OTA Updates + Single-Slot Rollback (`System -> Firmware & Backup`):**
  - Checks GitHub (`smazumdar261-IN/openhome-os`) on a selectable schedule (default every 6 hours), saves a rollback archive (`/etc/jiohome/previous.tar.gz`), updates dashboard/backend files while preserving `/etc/config/*` and credentials, and supports 1-click rollback.

---

## Installation Guide

### Before You Start (Important!)

1. **Connect LAN Cable:** Plug an Ethernet cable from your computer into a **LAN** port on your OpenWrt router (or connect via Wi-Fi / Termux on Android).
2. **Connect WAN Internet Cable:** Plug your active internet / ISP cable into your router's **WAN** port **before installing** — OpenHome OS automatically downloads required OpenWrt packages (`rpcd`, `uhttpd`, `usteer`, `https-dns-proxy`, `sqm-scripts`, `nlbwmon`, `zram-swap`, etc.) via `apk` or `opkg`.
3. **Supported Firmware:** OpenWrt **23.05 / 24.10 / 25.12+** (`apk` or `opkg` supported; tested on MediaTek Filogic / `JIDU6801` / AX6000 and standard OpenWrt routers).

---

### Method 1: One-Line Cross-Platform Installer (Recommended — No `git clone` Needed)

Paste the single command for your computer or phone in a terminal:

- **Linux / macOS / Android Termux / Windows (Git Bash or WSL):**
  ```sh
  curl -4 -sL https://github.com/smazumdar261-IN/openhome-os/raw/main/go|bash
  ```
- **Windows PowerShell (Windows 10 / 11 built-in):**
  ```powershell
  irm https://github.com/smazumdar261-IN/openhome-os/raw/main/go.ps1|iex
  ```

#### What Happens Automatically
1. **Tool & OS Check:** Checks `python3`, `curl`, `tar`, `ssh`, and GUI support upfront.
   - If a helper is missing (`python3-tk` on Debian/Ubuntu desktops, `python`/`curl`/`tar`/`openssh` on Android Termux, `Python 3` via `winget` on Windows, or temporary `windows-curses` in `$TMPDIR`), it tells you clearly and **automatically uninstalls/cleans up any temporary helper when setup exits**.
2. **Banner + Single-Window Setup App:**
   - Displays the Matrix **OpenHome OS** banner and opens a mouse + keyboard clickable **single-window desktop app** (split-pane: Router Features on the left, DNS & Guided Setup on the right).
   - Over SSH / headless terminals or Android Termux, it seamlessly runs an interactive arrow-key / numbered terminal menu instead.
3. **Core Capabilities Locked On, Extras Optional:**
   - Essential capabilities (`Easy Router Dashboard & Optimizer`, `Connected Devices`, `Smart Connect`, `Wi-Fi Sleep Timer`, `Ad Blocking & Safe DNS`, `QoS`, `Usage History`, `Memory Relief`, `Auto Updates`) stay enabled by default so every user gets a complete consumer router out of the box, while extras (`VPN Tunnel`, `Dual WAN / WOL`, `BanIP / UPnP / DLNA`, `USB Share / OpenVPN`) can be toggled freely. Not sure? Keep all selected and click **Install OpenHome OS Now**.
4. **Guided DNS Choice (Switchable Anytime Later):**
   Pick your preferred DNS during install (or change anytime later in **Security -> DNS & Ad Blocking**):
   - **AdGuard Public DNS (`adguard`)** — Instant ad, tracker, and malware blocking with **zero setup**.
   - **NextDNS (`nextdns`)** — Guided 6-character Profile ID + optional API Key setup from [my.nextdns.io](https://my.nextdns.io) (free 300,000 queries/month + automatic **10,000-entry `dnsmasq` cache** to stay within the free limit + live **Overview** charts).
   - **AdGuard Home Local (`adguard-local`)** — Automatically installs `adguardhome` on your router (`apk`/`opkg`), keeps normal DNS working until you complete `http://<ROUTER_IP>:3000` (`Web Port = 3000`, `DNS Port = 5335`), and auto-wires **Overview** analytics.
   - **AdGuard Home on Free VPS + WireGuard (`adguard-vps`)** — Works with free cloud VMs (search YouTube: *"How to install AdGuard Home on Oracle Free VPS and connect WireGuard to OpenWrt"*). Route **only DNS queries** over `wg_vps` (`AllowedIPs = <VPS_TUNNEL_IP>/32`, never `0.0.0.0/0`) so streaming/downloads do not exhaust your free VPS bandwidth.
   - **Quad9 (`9.9.9.9`)** / **Cloudflare (`1.1.1.1`)** / **ISP Default** — Instant DNS presets with automatic failover on encrypted modes.

---

### Method 2: Clone + Run Python Installer Manually

```sh
git clone https://github.com/smazumdar261-IN/openhome-os.git
cd openhome-os
python3 install_openhome_router.py
```

Useful CLI flags:
- `python3 install_openhome_router.py --list-features` — inspect all discovered features and packages.
- `python3 install_openhome_router.py --host <ROUTER_IP> --plain-menu` — run terminal-only interactive prompts (skip desktop GUI window).
- `python3 install_openhome_router.py --host <ROUTER_IP> --dry-run` — preview changes without modifying the router.
- `python3 install_openhome_router.py --host <ROUTER_IP> --no-packages` — update UI/backend files only without touching `apk`/`opkg`.
- `python3 install_openhome_router.py --host <ROUTER_IP> --yes` — non-interactive install with default-on features.

---

### Method 3: Direct Installation on the Router over SSH

```sh
# 1. Copy the repo bundle to the router
scp -O -r openhome-os root@<ROUTER_LAN_IP>:/tmp/github-openhome-os

# 2. SSH into the router and run the installer
ssh root@<ROUTER_LAN_IP>
cd /tmp/github-openhome-os
sh openhome-os-smazumdar261-IN.sh --dry-run
sh openhome-os-smazumdar261-IN.sh
```

Install specific modules directly with `--features`:

```sh
sh openhome-os-smazumdar261-IN.sh --features core_ui,client_monitor,smart_connect,wifi_schedule,dns_filtering,qos_sqm,traffic_monitor,restore_guard,auto_updater
```

---

## Opening OpenHome OS After Install

| URL | Purpose |
|---|---|
| `http://<ROUTER_LAN_IP>/` | Opens OpenHome OS automatically |
| `http://<ROUTER_LAN_IP>/openhomeos/` | Direct OpenHome OS URL (`/jiohomeos/` also works) |
| `http://<ROUTER_LAN_IP>/cgi-bin/luci/` | Stock OpenWrt LuCI recovery fallback |

Sign in with username **`root`** and your router password (leave blank if your fresh OpenWrt router has no root password yet, then set one in **System -> Administration**). Hard-refresh with **`Ctrl+Shift+R`** after upgrades.

---

## Automatic Updates & Rollback

Once installed with `auto_updater` (enabled by default):
- Open **System -> Firmware & Backup** (`#firmware`) to inspect the current build/commit SHA, toggle **Automatic GitHub updates**, change the interval (`Every 6 hours`, `Every 12 hours`, `Once daily`), trigger **Check GitHub Now / Update Now**, or click **Rollback Previous**.
- Existing router UCI configs (`/etc/config/*`), Wi-Fi SSIDs/passwords, client labels, and credential files (`/etc/adguard-overview.cred`, `/etc/nextdns-overview.cred`) are never overwritten during updates.

### Terminal Upgrade Fallback (If Web UI Auto-Update Isn't Available Yet)

Whether you are on **Windows 10/11 (PowerShell / CMD), macOS, Linux, or Android Termux**, OpenSSH (`ssh`) lets you upgrade straight inside OpenWrt's built-in shell—regardless of your computer or phone OS *(on Android Termux, run `pkg install -y openssh` once first if `ssh` is not installed yet)*.

```sh
# 1. Connect to your OpenWrt router over SSH (replace <ROUTER_LAN_IP>, e.g. 192.168.1.1)
ssh root@<ROUTER_LAN_IP>

# 2. Create a clean temporary folder inside router RAM (/tmp)
rm -rf /tmp/oh_upd && mkdir -p /tmp/oh_upd && cd /tmp/oh_upd

# 3. Download the latest OpenHome OS bundle on the router (works with curl or OpenWrt wget)
curl -4 -fsSL https://codeload.github.com/smazumdar261-IN/openhome-os/tar.gz/refs/heads/main -o a.tgz || wget -O a.tgz https://github.com/smazumdar261-IN/openhome-os/archive/refs/heads/main.tar.gz

# 4. Extract and run the upgrader (keeps your Wi-Fi, client names & credentials intact)
tar -xzf a.tgz && cd openhome-os-*
sh openhome-os-smazumdar261-IN.sh

# 5. Clean up temporary files
cd / && rm -rf /tmp/oh_upd
```

- After step 4, press **`Ctrl+Shift+R`** in your browser — from then on, **System -> Firmware & Backup** handles all future updates automatically right from the Web UI.
- **No WAN / Offline Tip:** If your router does not currently have WAN internet plugged in and you only want to update the Web UI & scripts, replace `sh openhome-os-smazumdar261-IN.sh` in step 4 with:
  ```sh
  sh openhome-os-smazumdar261-IN.sh --no-packages
  ```

---

## Repository Layout

- `go` — Cross-platform Bash one-line launcher (Linux, macOS, Android Termux, Windows Git Bash/WSL).
- `go.ps1` — Windows PowerShell one-line launcher (`irm ... | iex`).
- `install_openhome_router.py` — Interactive single-window GUI (`tkinter`) + TUI/CLI Python installer.
- `openhome-os-smazumdar261-IN.sh` — Idempotent OpenWrt router installer (`apk` & `opkg`, `--destdir`, `--dry-run`, `--no-packages`, `--features`, `--list-features`).
- `files/` — Root-relative router payload (`/www/claudejioidu/`, `/usr/libexec/`, `/usr/sbin/`, `/usr/local/sbin/`, `/etc/init.d/`, `/etc/hotplug.d/`, and generic `/etc/config/` templates installed only when absent).
- `luci-backups/` — Sanitized `/etc/luci-backups/` mirror for `restore_luci_mods` persistence.
- `templates/` & `extras/` — Placeholder-only credential examples (`*.example`), `crontab.snippet`, `rc.local.snippet`, and `sysupgrade.conf.reference`.
- `screenshots/` — Visual showcase of OpenHome OS screens.
- `docs/` — Audit and verification references.

---

## Privacy & Placeholder Safety

No personal router IPs, MAC addresses, WireGuard keys, NextDNS profile IDs, or credentials exist anywhere in this repository. All config templates contain `<YOUR_*>` placeholders only. Router credential files (`/etc/adguard-overview.cred`, `/etc/nextdns-overview.cred`) are created with `0600` permissions only if absent.

---

## License

Original **OpenHome OS** web UI, backends, installers, and automation scripts are Copyright (c) 2026 **[@smazumdar261-IN](https://github.com/smazumdar261-IN)** under [`LICENSE`](./LICENSE):
- **Free to use & enhance:** You may use, study, fork, and build enhancements on top of OpenHome OS.
- **Mandatory visible tribute:** Every fork, website, or modified Web UI **must** display visible attribution crediting **OpenHome OS by [@smazumdar261-IN](https://github.com/smazumdar261-IN)** (`https://github.com/smazumdar261-IN/openhome-os`) on both its project page and in the web interface, and clearly mark modifications.
- **Educational & non-commercial:** Provided strictly for educational/personal OpenWrt use without any third-party brand endorsement.
- Upstream OpenWrt / LuCI helpers (`restore_luci_mods` and `luci-backups/view/*`) remain under their respective **Apache-2.0 / GPL-2.0** licenses.
