# OpenHome OS — AI Social Post Prompt & Project Fact Sheet

> Feed this entire file to any AI (ChatGPT, Claude, Gemini, etc.) and ask it to write a post for LinkedIn, X/Twitter, Reddit (`r/openwrt`, `r/homelab`), OpenWrt Forum, Instagram, or YouTube.

---

## 1. Quick Identity
- **Project Name:** OpenHome OS
- **Author / Maintainer:** `@smazumdar261-IN`
- **GitHub Repository:** `https://github.com/smazumdar261-IN/openhome-os`
- **Target Firmware:** OpenWrt (`23.05+`, `24.10`, `25.12-SNAPSHOT` — supports both `apk` and `opkg`, e.g., JioRouter AX6000 `JIDU6801`/`JIDU6J01` and general OpenWrt routers)
- **Architecture:** 100% local on-router Web UI (`/openhomeos` with automatic root `/` redirect; stock LuCI stays intact at `/cgi-bin/luci/` as fallback). Built with native OpenWrt `uhttpd`, `rpcd`, `ubus`, Lua, and vanilla ES Modules — **no Electron, no cloud dependency, zero telemetry**.
- **Educational & Non-Affiliation Notice:** Independent, non-commercial OpenWrt UI created for educational and home-network use; not affiliated with Reliance Jio.

---

## 2. One-Line Installers (Cross-Platform)
- **Windows (PowerShell):**
  ```powershell
  irm https://github.com/smazumdar261-IN/openhome-os/raw/main/go.ps1 | iex
  ```
- **Linux / macOS / Android Termux / Windows Git Bash:**
  ```bash
  curl -4 -sL https://github.com/smazumdar261-IN/openhome-os/raw/main/go | bash
  ```
- **Installer highlights:**
  - Automatically checks and temporarily installs missing helper dependencies (and cleans them up on exit).
  - Split-pane GUI (features on the left, guided DNS setup on the right) with terminal curses/CLI fallback.
  - Preserves POSIX `+x` permissions even when launched from Windows NTFS, filters macOS AppleDouble junk, and works cleanly on Android Termux.
  - Records installed Git commit + `auto_update=1` automatically and verifies both HTTP UI and `ubus` (`jiohome` + `openwrt.services`) backends.

---

## 3. Core Problems OpenHome OS Solves for Everyday Users
OpenWrt is powerful and reliable, but stock LuCI exposes kernel knobs and Linux networking jargon that intimidate non-technical users. OpenHome OS delivers a consumer-grade router experience (like TP-Link, Asus, or D-Link) while keeping OpenWrt's full power, hardware offloading, and privacy intact.

---

## 4. What Users Get (Complete Feature List)

### Dashboard, Hardware & Status LEDs
- **Consumer-Grade UI (Light & Dark Mode + Password-Save Login):** Phone, tablet, and desktop responsive layout with quick jump search (`Ctrl+K`) and mobile-friendly touch controls.
- **Automatic Internet & DNS Front-Panel Status LEDs (`openhome-led-sync`):**
  - **Green:** Internet and DNS working normally
  - **Yellow / Amber:** Internet connected, DNS issue detected
  - **Red:** WAN / Internet offline
  - Users can switch to Manual mode, Night Mode (all LEDs off), or custom hardware triggers anytime under **System → LED Indicators**.
- **Thermal, RAM & Performance Care:** `jiohome-monitor` (30s CPU/temperature watchdog), `jiohome-sysopt` (low-CPU RAM/thermal optimizer), `zram-swap`, and kernel buffer tuning.

### Smart Wi-Fi, Mesh & Repeater Mode
- **Smart Connect & 6-Hour Auto Channel Optimizer (`wifi-channel-optimizer`):** Combines 2.4 GHz & 5 GHz under one SSID via `usteer`, and scans every 6 hours to switch to cleaner non-DFS channels using 2-pass scans + 25% hysteresis (automatically protects active repeater radios).
- **2-Tab EasyMesh & Roaming (`Wireless True Mesh` + `LAN True Mesh`):**
  - Role-first selector (**Main Router** | **Mesh Node**) on both tabs.
  - **Wireless True Mesh:** `802.11s` SAE encrypted mesh + `802.11k/v/r` fast roaming + `usteer` steering, auto-locking Node LAN DHCP (with backup & clean revert) and guarding against LAN IP collisions.
  - **LAN True Mesh:** Wired backhaul management, Node LAN auto-announcement into Client Monitor, **Add Wired Node by IP** probe (with copy-paste setup script fallback for stock OpenWrt routers), and a reversible **"Use WAN port as LAN port"** toggle.
  - **Mesh Node UI Lockdown:** Automatically dims/locks router-wide Network, Security, and Wi-Fi menus on Mesh Nodes with `"Managed by Main Router"` badges and route guard.
- **Extend Wi-Fi (Wireless Repeater Bridge):** Scans 2.4 GHz / 5 GHz networks, handles WPA2/WPA3/Open security, verifies wrong Wi-Fi passwords with an instant popup modal (instead of silent fail), and syncs 5 GHz channel/country so repeaters survive reboots.
- **Wi-Fi Sleep Timer & Scheduled Auto-Reboot:** Turns Wi-Fi off/on automatically by schedule.
- **Channel Analysis:** Interactive RF spectrum view and live neighbor channel scan.

### DNS, Ad Blocking & Automatic Failover
- **Guided Setup for Every Popular DNS Mode:**
  - **AdGuard Public DNS** (zero-account ad/tracker blocking via DoH)
  - **NextDNS** (5 multi-account slots, automatic 10,000-entry `dnsmasq` quota-saver cache to stretch the 300k/month free tier, and Overview analytics)
  - **Local AdGuard Home on Router** (auto-installs `adguardhome` on port `3000` / DNS `5335` + Overview analytics)
  - **VPS AdGuard Home over WireGuard** (DNS-only tunnel guard so streaming doesn't waste free VPS bandwidth)
  - **Quad9 Security**, **Cloudflare Fast**, or **ISP Default**
- **Per-Device DNS Filter:** Toggle AdGuard / NextDNS filtering per phone, TV, or PC instead of all-or-nothing.
- **Loop-Free DNS Failover (`wg-watchdog`):** Automatically switches to ISP DNS if DoH/NextDNS/AdGuard stops answering and recovers without flapping.

### Client Control, Bandwidth & Protection
- **Client Monitor & Pause Internet:** Lists connected devices by brand/name, live speeds, and **Mesh Node** badges; lets you pause/unpause or schedule bedtime internet pauses per device.
- **Rogue DHCP Boot Guard (`rogue-dhcp-guard`):** Native `nftables` `netdev` port ingress protection on Main Routers so another router/ONT on LAN cannot hijack DHCP during a reboot.
- **SQM QoS (`CAKE`):** Prevents downloads/updates from causing lag during video calls or gaming.
- **Traffic Usage History (`nlbwmon`):** Per-device daily & monthly data tracking.
- **Optional Add-ons:** WireGuard VPN client, Dual-WAN (`mwan3`), DDNS, Wake-on-LAN, UPnP, `banip`, `minidlna`, `ksmbd`, OpenVPN, and built-in Web Terminal (`ttyd`).

### Self-Updating & Safe Persistence
- **Automatic GitHub OTA Updates & 1-Click Rollback:** Checks GitHub every 6 hours (`git-upload-pack`, zero API rate-limit issues), backs up the previous snapshot, preserves `/etc/config/*` & credentials, and offers **Rollback Previous** under **System → Firmware & Backup**.
- **Reboot & Sysupgrade Persistence (`restore_luci_mods` + `/etc/sysupgrade.conf`):** Automatically restores UI/RPCD/scripts across reboots and upgrades.

---

## 5. Suggested Prompt to Give Another AI
Copy and paste this above the fact sheet when prompting another AI:

> "Using only the verified OpenHome OS fact sheet below, write a [LinkedIn / Reddit r/openwrt / X thread / YouTube description] post announcing OpenHome OS by @smazumdar261-IN. Highlight why everyday OpenWrt users benefit (zero-config consumer UI, automatic Green/Yellow/Red internet/DNS LEDs, 2-tab EasyMesh + wired WAN-as-LAN, wrong-password popup & 5 GHz repeater persistence, AdGuard/NextDNS quota protection + loop-free failover, Rogue DHCP boot guard, and 1-command Windows/macOS/Linux/Android Termux install). Keep the tone helpful, authentic, and free of exaggerated claims."
