# About OpenHome OS

> **Purpose:** Verified feature summary and project fact sheet for **OpenHome OS** (`smazumdar261-IN/openhome-os`). Keep this updated alongside `README.md`.

---

## 1. Project Identity
- **Name:** OpenHome OS
- **Creator:** `@smazumdar261-IN`
- **Repository:** `https://github.com/smazumdar261-IN/openhome-os`
- **One-Line Install:**
  - **Linux / macOS / Android Termux / Git Bash / WSL:** `curl -4 -sL https://github.com/smazumdar261-IN/openhome-os/raw/main/go | bash`
  - **Windows PowerShell:** `iwr -useb https://github.com/smazumdar261-IN/openhome-os/raw/main/go.ps1 | iex`
- **Supported OpenWrt:** OpenWrt **23.05 / 24.10 / 25.12+** (`apk` and `opkg` both supported)
- **License & Notice:** Licensed under **`GPL-3.0-or-later`** (GNU General Public License v3.0 or later); Copyright (c) 2026 `@smazumdar261-IN`. See `LICENSE` and `NOTICE` (attribution appreciated). Independent OpenWrt Web UI — not affiliated with any ISP or router manufacturer.

---

## 2. Core Principles
- **100% Local & Private:** Runs entirely on the router using native `uhttpd`, `rpcd`, `ubus`, Lua, and vanilla ES modules — zero cloud accounts, zero telemetry, zero Electron.
- **Pure Stock LuCI Safe Mode (`/luci`):** Typing `http://<ROUTER_IP>/` always opens **OpenHome OS** (`/openhomeos/`). Typing `http://<ROUTER_IP>/luci` redirects straight to **100% untouched stock OpenWrt LuCI** (`/cgi-bin/luci/admin/status/overview`) with no legacy Status Overview overrides.
- **Hardware-Aware (3 Tiers):** Installs and tunes only what fits safely on the router's RAM and flash.
- **Zero-Knowledge Friendly:** Plain-language labels, guided modals, automatic conflict detection, and safe rollback/undo where applicable.

---

## 3. Hardware Tiers
| Tier | Flag | Target Specs | Key Included Capabilities |
|---|---|---|---|
| **Full** | `--profile full` | `>= 256 MB RAM / >= 64 MB Flash` | All features unlocked (heavy optional packages opt-in), Speed Test (up to **4 streams**), full adaptive polling, local AdGuard Home, CAKE SQM, WireGuard/OpenVPN, USB sharing, `nlbwmon`, Doctor & Compatibility reports. |
| **Core-Node (Lite)** | `--profile core-node` | `128 MB RAM / 16 MB Flash` | Core UI, Client Monitor, Smart Connect & True Mesh, Wi-Fi Schedule, DNS filtering (offloaded/LAN/VPS or public DoH), Restore Guard, Doctor & Compatibility reports, lighter adaptive polling, Speed Test capped at **2 streams**. Heavy local packages omitted. |
| **Micro-Node** | `--profile micro-node` | `64 MB RAM / 8 MB Flash` | Ultra-light AP / Mesh Node build: core UI, Client Monitor, Smart Connect & True Mesh (incl. HTTPS announce fallback & `fix_mac` duplicate-MAC repair), Wi-Fi Schedule, upstream DNS forwarding, lightest adaptive polling, Speed Test capped at **1 stream**. |

---

## 4. What's New & Fixed (Latest Release)
- **Pure Stock LuCI at `/luci` + Forced `/` → `/openhomeos/`:** Installer always sets `uhttpd.main.index_page='index.html'` even on fresh OpenWrt images, adds `/www/luci/index.html` → `/cgi-bin/luci/admin/status/overview`, and removes the 6 legacy LuCI Status Overview overrides from both the installer and `restore_luci_mods`.
- **Google Password Manager Saved-Password Popup:** HTTPS login calls `navigator.credentials.get({ password: true, mediation: 'optional' })` alongside `navigator.credentials.store(...)`, `autocomplete="username"`, and `autocomplete="current-password"`.
- **Safe LAN IP Changes (`Network → LAN & DHCP`):** Warns when a new IP sits inside the DHCP pool or overlaps the WAN subnet, commits directly (`uciApply(false)`) after confirmation so OpenWrt no longer silently rolls back after 90 seconds from the old origin, and displays a direct link to the new address.
- **Hardened True Mesh Discovery & Sync:**
  - `mesh_lan_announce`, `mesh_probe_node`, and `mesh_sync_node` automatically fall back from `http://` to `https://` across `307` redirects and retry with ARP warm-up.
  - **`Re-probe`** button on non-OpenHome node cards so nodes discovered early via `usteer` can be re-identified in 1 click.
  - **`stock-openwrt-node.sh` fallback script** auto-substitutes a free same-subnet IP if the probed IP is on a different subnet than the main router.
  - Auto-applies active `usteer` roaming thresholds for both Wireless and LAN True Mesh.
- **Automatic Duplicate / Cloned MAC Repair (`fix_mac`):**
  - Detects when two identical router models share cloned factory MAC addresses across the main router, saved nodes, or ARP table (`Duplicate MAC` warning badge).
  - During `Sync Wi-Fi`, automatically invokes PIN-authenticated `action: "fix_mac"` on the node to assign unique locally-administered LAN/WAN/Wi-Fi BSSIDs, runs `wifi down; sleep 1; wifi up` (ensuring `mt76`/`mac80211` drivers apply new BSSIDs), restarts `usteer`, flushes stale ARP, and keeps both nodes cleanly separated in Client Monitor and True Mesh.
- **Remote True Mesh Client Detection:** Client Monitor detects Wi-Fi clients attached to mesh nodes via `usteer` and displays their exact band, signal strength, and node IP.
- **Built-in Detached Speed Test (`#speedtest` / `#qos`):** Single background job with atomic lock, automatic SQM pause/restore, history, and RAM-tier stream capping (`4` / `2` / `1`).
- **Adaptive Hardware-Tier Polling (`getPollingProfile()`):** Auto-tunes UI polling cadence by router tier with manual override.
- **Router Doctor & Compatibility Reports:** Reports OpenWrt version, `apk`/`opkg`, `fw4`/`fw3`, SoC offload/WED support, and configuration health.
- **Expanded Dedicated LAN AdGuard Home Support:** Seamless LAN host support in `openhome-backend.lua`, `adguard-lan-backend.lua`, and `wg-watchdog.sh`.

---

## 5. Complete Feature Set
- **Dashboard & Installer:** Split-pane cross-platform desktop installer (`tkinter` + Light/Dark mode) with headless/Android Termux CLI fallback; Light/Dark Web UI, `Ctrl+K` quick navigation, password-manager autofill.
- **Wi-Fi, Mesh & Repeater:**
  - Smart Connect + 6-hour **Wi-Fi Channel Optimizer** (`wifi-channel-optimizer`, 2-pass scans + 25% hysteresis, protects active repeater radios).
  - 2-tab **True Mesh & Roaming** (`Wireless True Mesh` 802.11s SAE + `LAN True Mesh` wired backhaul, 6-digit Pairing PIN Wi-Fi sync, reversible **Use WAN port as LAN port**, `97-openhome-mesh-failover`, Mesh Node read-only UI lockdown).
  - **Extend Wi-Fi (Repeater Bridge)** with instant wrong-password popup and reboot-persistent 5 GHz channel/country sync.
  - **Wi-Fi Sleep Timer**, **Channel Analysis** spectrum view, and scheduled auto-reboot.
- **DNS, Ad Blocking & Failover:** AdGuard Public DNS, **NextDNS** (5 slots + 10,000-entry `dnsmasq` quota cache + analytics), **AdGuard Home** (Local, Dedicated LAN Host, or VPS over WireGuard), **Quad9**, **Cloudflare**, **ISP Default**, **Per-Device DNS Filter**, and loop-free **`wg-watchdog`** failover.
- **Client Control & Protection:** **Auto-Quarantine (`Approve new devices`)** via `dnsmasq` DHCP hotplug (`10-clientmonitor-quarantine`) that keeps existing devices approved and blocks newly joining unknown devices until approved; Client Monitor (brand/name, live speeds, Mesh Node badges, pause/unpause, bedtime schedules), **`rogue-dhcp-guard`** (`nftables` `netdev` boot guard), **`CAKE` SQM** + per-device QoS, **`nlbwmon`** usage history.
- **Performance, LEDs & Persistence:** `openhome-monitor` (30s thermal/CPU watchdog), `openhome-sysoptd` (RAM/governor/thermal card), `openhome-led-sync` (Green/Yellow/Red auto status LEDs + Night Mode), `zram-swap`, `restore_luci_mods` + `/etc/sysupgrade.conf`, and 6-hour GitHub **OTA updates with 1-click rollback**.
- **Optional Add-ons:** WireGuard VPN client, Dual-WAN (`mwan3`), DDNS, Wake-on-LAN, UPnP, `banip`, `minidlna`, `ksmbd`, OpenVPN, Web Terminal (`ttyd`).

---

## 6. Suggested Prompt to Share With Another AI
> "Using only the verified OpenHome OS fact sheet above, write a [LinkedIn / Reddit r/openwrt / X thread / YouTube description] post announcing the latest OpenHome OS release by @smazumdar261-IN. Highlight the pure stock LuCI safe mode (`/luci`), automatic duplicate/cloned MAC repair for identical mesh routers, zero-rollback LAN IP changes, hardened HTTPS True Mesh sync, RAM-aware Speed Test & adaptive polling across the 3 hardware tiers, AdGuard/NextDNS quota protection, and 1-command Windows/macOS/Linux/Android Termux install. Keep the tone helpful, authentic, and grounded."
