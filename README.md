# OpenHome OS

<p align="center">
  <b>A modern, consumer-grade Web UI for OpenWrt routers — 100% local, zero telemetry, stock LuCI kept intact.</b><br>
  Developed by <a href="https://github.com/smazumdar261-IN">@smazumdar261-IN</a> ·
  <a href="https://smazumdar261-in.github.io/openhome-os/"><b>🌐 Live Browser Web UI Demo</b></a> ·
  <a href="https://t.me/+LC4jr1c9EbYyYzQ1"><b>💬 Join Telegram Group</b></a> ·
  <a href="#android-companion-app-public-beta"><b>📲 Android App Beta</b></a> ·
  <a href="./CHANGELOG.md">Changelog</a> ·
  <a href="#openhome-os-desktop-installer">Desktop Installer</a> ·
  <a href="#quick-install">Quick Install</a> ·
  <a href="#screenshots">Screenshots</a>
</p>

<p align="center">
  <img src="./screenshots/desktop-dark-overview.png" alt="OpenHome OS — Dark Mode Overview" width="49%">
  <img src="./screenshots/desktop-light-overview.png" alt="OpenHome OS — Light Mode Overview" width="49%">
</p>

> **Join the OpenHome OS Community on Telegram:** **[https://t.me/+LC4jr1c9EbYyYzQ1](https://t.me/+LC4jr1c9EbYyYzQ1)** — get all new Web UI & Android APK release updates, beta announcements, and help directly from the community!  
> **Note:** [`smazumdar261-in.github.io/openhome-os/`](https://smazumdar261-in.github.io/openhome-os/) is an interactive **browser Web UI demo only** (simulated data, *not* the Android APK demo).

> **If OpenHome OS helps your home network, please star [`smazumdar261-IN/openhome-os`](https://github.com/smazumdar261-IN/openhome-os) on GitHub and share it with fellow OpenWrt users!**

---

## OpenHome OS Desktop Installer

Install OpenHome OS on any OpenWrt router in a couple of clicks from **Windows, Linux, or macOS** — fast, lightweight, and 100% offline-capable:

- **3 Dynamic Hardware-Tier Themes:** Smoothly transitions between **Emerald** (`Full Tier`), **Ocean Blue** (`Core-Node Lite`), and **Violet** (`Micro-Node Minimal`) in both **Night** and **Day** modes.
- **One-Click Hardware Auto-Detect:** Reads your router's RAM, free `/overlay` flash, and model automatically.
- **Locked Required Features + Optional Toggles:** Prevents accidental removal of core services while unlocking optional packages (`AdGuard Home`, `WireGuard VPS`, `Dual-WAN`, `USB/OpenVPN`) on `Full Tier`.
- **Live Terminal Log Sheet & Tier Details Modal:** Inspect every included package before installing and watch real-time progress.

<p align="center">
  <img src="./screenshots/installer-full-tier.jpg" alt="OpenHome OS Desktop Installer — Full Tier (Emerald)" width="49%">
  <img src="./screenshots/installer-core-tier.jpg" alt="OpenHome OS Desktop Installer — Core-Node Lite (Ocean Blue)" width="49%">
</p>
<p align="center">
  <img src="./screenshots/installer-micro-tier.jpg" alt="OpenHome OS Desktop Installer — Micro-Node Minimal (Violet)" width="49%">
  <img src="./screenshots/installer-tier-modal.jpg" alt="OpenHome OS Desktop Installer — Tier Details Modal" width="49%">
</p>

---

## Android Companion App — `OpenHome` (`v0.2.18`)

Control your OpenHome OS router on Home Wi-Fi or anywhere on 4G/5G — **zero VPN popups**, so UPI & banking apps keep working normally:

- **No Cloud Approval Needed for Home Wi-Fi or New Router Setup:** Anyone with an **App Key** can set up a fresh OpenWrt router and manage it on Home Wi-Fi right away without taking up limited Cloud Relay seats.
- **In-App Router Installer (via SSH):** Install OpenHome OS directly from your phone — includes a **Tether-style Wi-Fi guide** with automatic OpenWrt detection, **Online** (WAN cable check + automatic `192.168.1.x` IP clash fix) and **Offline** (temporary setup pack, auto-deleted from phone right after upload) modes, **Tier & 15 Feature switches**, **DNS cards**, and a **Live Setup Log**.
- **Device-Locked App Key:** Each App Key locks to one phone only (so forwarded APKs won't open on another device) and can be revoked anytime by the owner.
- **Local Wi-Fi + Optional 4G/5G Cloud Relay:** Automatically connects directly over **Local LAN** at home (0 cloud requests) and optionally uses zero-VPN JSON Cloud Relay on mobile data.
- **True Mesh, QoS, Screenshot Privacy & Direct Feedback:** Gentle zero-kick roaming, 1-tap QoS presets, top-bar **Eye button** to hide IPs/MACs, and a built-in **Send Feedback** box on the **About** page.

### How to Get the App & Your App Key (3 Quick Steps)
1. **Join our public Telegram group** for updates & community help: **[https://t.me/+LC4jr1c9EbYyYzQ1](https://t.me/+LC4jr1c9EbYyYzQ1)**
2. Open **`@openhome_app_access_bot`** on Telegram and tap **Start** to ask for your **APK** and personal **App Key** (`OH-XXXX-XXXX-XXXX`).
3. Install **OpenHome**, enter your App Key once, and tap **Use Home Wi-Fi Only** or **New Router Setup** (or sign in for optional 4G Cloud Relay if shortlisted).

<p align="center">
  <img src="./screenshots/app-home-overview.jpg" alt="OpenHome Android App — Home & Network Map" width="31%">
  <img src="./screenshots/app-devices.jpg" alt="OpenHome Android App — Connected Devices & Quarantine" width="31%">
  <img src="./screenshots/app-wifi-mesh.jpg" alt="OpenHome Android App — Smart Connect & True Mesh" width="31%">
</p>
<p align="center">
  <img src="./screenshots/app-tools.jpg" alt="OpenHome Android App — Speed Test, QoS & DNS" width="31%">
  <img src="./screenshots/app-parental.jpg" alt="OpenHome Android App — Parental Bedtime Limits" width="31%">
  <img src="./screenshots/app-mesh-node.jpg" alt="OpenHome Android App — Mesh Node Overview" width="31%">
</p>

---

## What's New (January 1, 2027)

See the full history in **[`CHANGELOG.md`](./CHANGELOG.md)**:
- **OpenHome OS Desktop Installer:** Native cross-platform installer with Night & Day modes, 3 hardware-tier color themes, live hardware auto-detection, 15 feature toggles, DNS cards, and real-time setup logs.
- **OpenHome Android App `v0.2.18` (Build 29):** Device-locked App Keys, full 5-step In-App OpenWrt SSH Installer (Online & Offline), Home Wi-Fi priority on launch, Screenshot Privacy Eye toggle, and direct In-App Telegram Feedback.
- **Simple / Expert Mode & Mini Sidebar (`Ctrl + \`):** Toggle between clean everyday menus and full advanced controls, or collapse the desktop sidebar into a compact icon rail.
- **Official Brand Identity & Transparent Favicons:** Theme-aware dark & light logos and crisp transparent `O + Wi-Fi` browser tab & app icons.
- **Gentle Zero-Kick True-Mesh Roaming (`usteer`):** Tuned thresholds keep phones connected smoothly across rooms without sudden drops.
- **Origin Signature & Fork Verification (`tools/verify-origin.sh`):** Signed `ORIGIN.sha256` + `ORIGIN.sig` and compiled `libapp.so` provenance markers for verifying authentic builds.

---

## Why I Built OpenHome OS

OpenWrt is one of the most powerful router operating systems ever made — rock-solid uptime, full privacy, open source, and endless capability. Yet out of the box, its default **LuCI** interface feels built for network engineers: everyday features that take **one toggle on a consumer router** (like **Smart Connect**, **Mesh**, **Device Pause**, **Bedtime Limits**, or **Anti-Lag QoS**) require digging through `usteer`, `nftables`, `sqm-scripts`, `dnsmasq`, `cron`, or SSH commands.

That gap is where **OpenHome OS** started: **what if anyone could unlock the full power of OpenWrt with the calm, effortless experience of a modern consumer router?**

OpenHome OS keeps **100% of OpenWrt's power** (and leaves pure stock **LuCI** untouched at `/luci` as a safe-mode fallback) while wrapping complex Linux networking into guided, plain-English controls running **entirely on your router** using native `uhttpd`, `rpcd`, `ubus`, Lua, and lightweight vanilla ES modules:

- **Zero-Knowledge Consumer UX:** Flip **Smart Connect** on once to merge `2.4 GHz` + `5 GHz` under one Wi-Fi name — OpenHome OS configures `usteer` band steering behind the scenes so you never have to think about radios or config files.
- **100% Local & Private:** No cloud account required, no Electron, no analytics, zero telemetry.
- **Built-in Screenshot Privacy Mode:** One click on the topbar eye icon (`redact-on`) blurs IPs, MACs/BSSIDs, VPS endpoints, NextDNS profile IDs, and traffic counters for safe sharing.
- **Equally Crisp in Day & Night Modes:** Tuned cool-slate Day Mode (`#e7ecf3` canvas, pure-white elevated cards, soft teal active pills) and deep-navy Night Mode.
- **Mobile-First Controls:** Fixed bottom navigation bar (**Overview · Map · Clients · Live · Menu**), single-row icon filter bars, compact `2×2` mobile KPI grids, and mobile Usage History cards.
- **Hardware-Aware (3 Tiers):** Installs only what safely fits your router's RAM and flash (`Full`, `Core-Node`, or `Micro-Node`).
- **Safe Recovery (`/luci`):** Stock OpenWrt **LuCI** stays **100% pure and untouched** at `/luci` as a safe-mode fallback.

---

## What You Get — At a Glance

Everything below comes ready to use without writing a single UCI command:

| Consumer Feature | What OpenHome OS Does For You |
|---|---|
| **Smart Connect** | Combines `2.4 GHz` & `5 GHz` under one Wi-Fi name (`TP-Link`-style) and automatically configures `usteer` band steering so phones move smoothly to the faster band. |
| **Auto Channel Optimizer** | Scans neighboring Wi-Fi every **6 hours** and switches to a cleaner channel automatically (with 25% hysteresis to stop flapping, while protecting active repeater radios). |
| **True Mesh & Roaming** | Wired LAN Mesh or Wireless Mesh (`802.11s SAE`), **6-digit Pairing PIN** Wi-Fi sync, automatic **duplicate/cloned MAC repair** for identical routers, reversible **Use WAN port as LAN port**, instant ping reachability, and read-only Mesh Node UI lockdown. |
| **Extend Wi-Fi (Repeater)** | Turn a spare OpenWrt router into a Wi-Fi range extender with instant wrong-password feedback and reboot-safe 5 GHz channel sync. |
| **Wi-Fi Sleep Timer & Auto-Reboot** | Schedule bedtime Wi-Fi shutoffs or quiet-hour automatic reboots — zero `cron` syntax required. |
| **Auto-Quarantine (Approve New Devices)** | When turned on, every device already on your network stays approved — any **new unknown device** that joins later (even with your Wi-Fi password or via Ethernet) is **automatically blocked via DHCP hotplug** until you click **Approve**. |
| **Device Pause & Parental Time Limits** | Pause/unpause any phone, TV, or console in 1 tap; set weekly bedtime schedules with live `Paused now` badges and a glowing time needle. |
| **Client Monitor & Usage History** | Real names, duotone device icons, live per-device sparklines, automatic **Mesh Node hiding** (shows only real clients), instant subnet-safe online/offline status, and `7D / 15D / 1M / 6M` traffic history (`nlbwmon`). |
| **One-Click DNS & Ad Blocking** | Switch instantly between AdGuard Public DNS, **NextDNS** (5 slots + 10,000-entry `dnsmasq` quota cache + analytics), **AdGuard Home** (Local, LAN host, or VPS over WireGuard), Quad9, Cloudflare, or ISP DNS — plus **Per-Device DNS Filter** and loop-free automatic failover (`wg-watchdog`). |
| **Simple Anti-Lag QoS + Speed Test** | One hero **Smart Queue (`CAKE`)** toggle with **`Auto-fill via Speedtest`**, one-tap device presets (**`Game / Call` · `Normal` · `Background`**), full OpenWrt SQM controls tucked cleanly under **Advanced**, and a built-in RAM-only Speed Test with automatic SQM pause/restore. |
| **3D Metallic RJ45 Ports & Health** | Live SVG Ethernet jacks showing real link speed (`1 Gbps+` green blink, `100 Mbps` green + amber, dark when unplugged), per-core CPU, RAM/ZRAM/USB storage, grouped temps, and live queue stats. |
| **Network Map, Floor Plan & Timeline** | Interactive SVG topology, drag-and-drop **Floor Plan** (export/import JSON), real-time **Live Connections** with provider icons (`Google`, `Cloudflare`, `Meta`, `GitHub`, etc.), and a 2-pane **Time Machine** outage + log timeline. |
| **Security & Protection** | **Rogue DHCP Guard** (`nftables` boot guard), visual **Zone Firewall Matrix**, Port Forwards & DMZ, **WireGuard / OpenVPN / Tailscale**, **BanIP**, **WAN MAC Clone / Custom** with 90s auto-rollback, and **Wake-on-LAN** (`⚡`). |
| **Storage, Multi-WAN & Extras** | **USB Storage & DLNA** (`minidlna` / `ksmbd`), **Dual WAN** (`mwan3`), **Dynamic DNS**, **Auto Status LEDs & Night Mode**, **Router Doctor & Diagnostics**, **Web Terminal** (`ttyd`), and **6-hour GitHub OTA Updates with 1-click Rollback**. |

---

## Hardware Tiers

During installation you explicitly pick the tier matching your router's RAM and flash (nothing is pre-selected in the desktop installer). Check your router first with `df -h /overlay && free -m && cat /tmp/sysinfo/model`.

| Tier | Profile Flag | Target Specs | What's Included |
|---|---|---|---|
| **Full** | `--profile full` | `>= 256 MB RAM / >= 64 MB Flash` | Full OpenHome OS experience (optional heavy packages stay opt-in): **3D metallic RJ45 Ports & Hardware**, **Live Connections**, **Timeline**, **Routing & Policy**, **Floor Plan**, **QoS & Bandwidth (CAKE)**, **Speed Test** (up to **4 streams**), **Client Monitor**, **DNS & Ad Blocking**, local AdGuard Home, VPN, USB sharing, Doctor & Diagnostics reports. |
| **Core-Node (Lite)** | `--profile core-node` | `128 MB RAM / 16 MB Flash` | Balanced build for 16 MB / 128 MB routers: modern Day/Night dashboard, **3D RJ45 status**, **Live Connections**, **Timeline**, **Client Monitor**, **Mesh & Roaming**, **Wi-Fi Schedule**, **DNS presets** (LAN/VPS or public DoH), **Restore Guard**, **Diagnostics & Report**, mobile icon-bar UI, lighter adaptive polling, Speed Test capped at **2 streams**. Heavy local packages omitted to prevent OOM/flash exhaustion. |
| **Micro-Node** | `--profile micro-node` | `64 MB RAM / 8 MB Flash` | Ultra-light AP / Mesh Node build: core Day/Night UI, **3D RJ45 status**, **Client Monitor**, **Mesh & Roaming** (incl. `fix_mac` duplicate-MAC auto-repair & instant parallel ICMP reachability), **Wi-Fi Schedule**, upstream DNS forwarding, lightest adaptive polling, Speed Test capped at **1 stream**. |

---

## Key Features

### Dashboard, Hardware Realism & Live Telemetry
- **3D Metallic Chrome RJ45 Port Visualization (`pages/rj45.js`):** Pure inline SVG (zero PNGs/WebGL, reduced-motion safe) on both **Overview** and **Ports & Hardware** — brushed silver housing, dark stepped T-shaped cavity, **8 gold contact pins** when unplugged, and a **3D translucent RJ45 plug with ribbed blue boot & curved cable** when linked. High-contrast independent LED animations reflect real reported link speed: **`1 Gbps+`** (green blinks, orange off), **`100 Mbps`** (green & amber blink independently), **Disconnected** (both dark, zero glow).
- **Overview (`#overview`):** `Line | Bars` live throughput chart, **Internet** card with **36-slice 24h Line Health bar**, live **DNS/ISP request-path trail** (`Devices → Router → [AdGuard | NextDNS | ISP DNS] → ISP`), **dynamic 5-target latency row** probed from Gateway + active DNS + live conntrack providers, **Active Clients** single-row strip with modern duotone icons (responsive: **8** desktop / **6** tablet / **4** mobile / **3** narrow phone, dynamically excluding mesh nodes), and **Wireless Signal Coverage** ruler (`All | 5G | 2.4G`).
- **Ports & Hardware (`#hardware`):** Unified **Network Ports** table with live 3D RJ45 jacks, DHCP hostnames + privacy-safe fallback MACs, balanced **Processor Activity** + **Storage & Memory** meter cards, **4 grouped Temperatures** cards (`CPU`, `Wi-Fi Radio`, `Flash`, `System/Chipset`) with collapsible raw sensor list, and grouped **Traffic Shaping (Queues)** cards.
- **Live Connections (`#connections`):** Real-time flow table powered by `luci.getConntrackList` (with `/proc/net/nf_conntrack` fallback), `Fast Path` / `Connected` status, **Top Destinations** with recognizable provider/protocol icons (`Google`, `Cloudflare`, `Meta`, `Telegram`, `GitHub`, `Apple`, `Microsoft`, `VPN Tunnel`, `DNS`, `HTTPS/QUIC`).
- **Timeline (`#timeline`):** 2-pane Time Machine combining internet outages and router logs grouped by day, with **icon+count Category tiles** and a compact device dropdown on mobile.
- **Network Map (`#map`):** Interactive SVG **Topology** with animated breathing radar rings and inline `Active only` filter, plus a drag-and-drop **Floor Plan** tab (`localStorage` + JSON export/import).

### Client Monitor & Accuracy-First Networking
- **Auto-Quarantine (`Approve new devices`):** One toggle keeps all currently connected devices approved while **instantly quarantining (blocking) any new device** that connects afterwards via the `dnsmasq` DHCP hotplug hook (`10-clientmonitor-quarantine`). Waiting devices show up in a dedicated approval banner and **Quarantine** filter tab; turning Auto-Quarantine off cleanly offers to approve and release any waiting devices.
- **Dynamic Mesh Node Hiding (`#client-monitor` & `#overview`):** Automatically identifies mesh nodes from both `luci.clientmonitor` and live `openwrt.services mesh_status` (`nodes[]`) by normalized MAC/IP and excludes them from Client Monitor, Usage History, Live Traffic totals, and Active Clients so **only real client devices** appear.
- **Instant Online/Offline Status:** Parallel ICMP reachability check (`<= 1s` total across all peers) in `mesh_status()` prevents `STALE` ARP or expiring `usteer` TTL ghosts on **Mesh & Roaming**; subnet-agnostic `STALE` unicast ARP probing (`nud probe`, never treating `PROBE` as online) keeps **Client Monitor** accurate on any OpenWrt LAN subnet (`192.168.x.x`, `10.x.x.x`, etc.).
- **Devices & Protection, Fixed IP, Usage History & Time Limits:** Single-row icon filter bar on mobile (**`Online` · `5G` · `2.4G` · `Wired` · `Blocked` · `All`**), plain Wi-Fi icons beside `5G`/`2.4G` on desktop, per-row **52px mirrored sparklines**, modern duotone **Device Icon Picker**, animated **Usage History** stacked bar chart + mobile stat cards, and **Time Limits** schedule cards with live `Paused now` / `Scheduled` badge and glowing current-time needle.

### Mesh & Roaming, Wi-Fi, QoS & Security
- **Mesh & Roaming (`#mesh`):** Balanced side-by-side **Role** (`Main Router` | `Mesh Node`) and **Connection Type** (`Wired LAN Mesh` | `Wireless Mesh`) selector bar, live animated backhaul strip, spacious node rows, exact equal-height **Add a Wired Mesh Node** + **Setup Script Guide** cards, **6-digit Pairing PIN** Wi-Fi sync, automatic **Duplicate MAC** repair (`fix_mac`), reversible **Use WAN port as LAN port**, **6-second auto-poll**, and full read-only Mesh Node lockdown.
- **WAN MAC Clone / Custom (`#wan`):** DSA-safe **Default | Clone MAC | Custom MAC** with live DHCP/ARP clone picker, random `02:…` generator, and 90-second auto-rollback safety.
- **Simplified QoS & Bandwidth (`#qos`):** Single **Smart Queue (Anti-Lag)** hero card (`Enable SQM` + Download/Upload + `Auto-fill via Speedtest` + `Save & Apply QoS` + plain Fast Path note), full **Advanced (OpenWrt SQM & Offload)** accordion (`WAN interface`, `CAKE`/`fq_codel`, `layer_cake`/`piece_of_cake`/`simple`), **grouped Live Queue Stats** summing multi-queue lanes per interface accurately, and **Device Limits & Priority** with one-tap **`Game / Call` · `Normal` · `Background`** preset chips plus exact Mbps/priority controls.
- **Speed Test (`#speedtest`):** Centered glowing **`GO`** dial with spinning sweep ring, multi-interface + stream selector, `4` equal-height KPI cards, RAM-only history (`/tmp`, up to 20 runs), and automatic SQM pause/restore.
- **DNS & Ad Blocking (`#dns`):** Single **Active DNS** status banner with live failover trail (`AdGuard → NextDNS → ISP`), balanced **3×2 preset grid** with real brand icons, compact **AdGuard Home** card (auto-detects `This Router`, `LAN Node`, or `VPS / WireGuard`), and collapsible **NextDNS** account cards (up to 5 slots with auto-discard for empty drafts).
- **Firewall & Routing (`#firewall`, `#routes`):** Color-coded **Zone Firewall Matrix** (`Source ↓ / Target →`) dynamically built from UCI zones (compact sticky column on mobile), plus **Routing & Policy** for IPv4/IPv6 routes and traffic rules.
- **Wake-on-LAN (`#wol`):** Clean distinct **`⚡`** icon (separate from topbar **`⏻` Reboot**), live icon+count filter bar (`All`, `Online`, standby **`⏻`** `Asleep`), magic packet sender, and subnet-safe Port Forward modal in `#security`.

---

## Navigation Overview

| Group | Pages |
|---|---|
| **General** | `Overview` · `Network Map` · `Client Monitor` · `Live Connections` · `Timeline` · `Speed Test` |
| **Wi-Fi & Mesh** | `2.4 GHz` · `5 GHz` · `Smart Connect` · `Mesh & Roaming` · `Extend Wi-Fi` · `Wi-Fi Schedule` · `Channel Analysis` |
| **Network** | `Internet (WAN)` · `Dual WAN` · `LAN & DHCP` · `IPv6` · `Dynamic DNS` · `QoS & Bandwidth` · `Routing & Policy` |
| **Security** | `Network Protection` · `Device DNS Filter` · `DNS & Ad Blocking` · `VPN & Tailscale` · `Firewall` · `Port Forwards & DMZ` |
| **Services** | `USB Storage & DLNA` · `Wake-on-LAN` · `Cron & Tasks` · `Startup Services` · `Auto-Reconnect` |
| **System** | `Password & Access` · `Ports & Hardware` · `LED Indicators` · `Processes` · `System Log` · `Firmware & Backup` · `Apps & Packages` · *Diagnostics:* `Network Doctor` · `Diagnostics & Report` · `Network Toolkit` · `Terminal` |

*(All legacy `#hash` bookmarks remain supported via `NAV_ALIASES`.)*

---

## Screenshots

All screenshots below were captured live from OpenHome OS with **Screenshot Privacy Mode (`redact-on`)** enabled — **public/VPS IPs, MAC addresses, BSSIDs, and NextDNS profile IDs are redacted.** Browse every image in [`screenshots/`](./screenshots).

### Desktop — Sign-In (Night & Day)
| Sign-In (Night Mode) | Sign-In (Day Mode) |
|---|---|
| ![Sign-In Dark](./screenshots/desktop-dark-login.png) | ![Sign-In Light](./screenshots/desktop-light-login.png) |

### Desktop — Overview (Day & Night)
| Night Mode | Day Mode |
|---|---|
| ![Overview Dark](./screenshots/desktop-dark-overview.png) | ![Overview Light](./screenshots/desktop-light-overview.png) |

### Desktop — 3D Metallic RJ45 Ports & Hardware
| Night Mode | Day Mode |
|---|---|
| ![Ports and Hardware Dark](./screenshots/desktop-dark-hardware.png) | ![Ports and Hardware Light](./screenshots/desktop-light-hardware.png) |

### Desktop — Client Monitor & Network Map
| Client Monitor (Night) | Client Monitor (Day) |
|---|---|
| ![Client Monitor Dark](./screenshots/desktop-dark-clients.png) | ![Client Monitor Light](./screenshots/desktop-light-clients.png) |

| Network Map (Topology) | Live Connections |
|---|---|
| ![Network Map Dark](./screenshots/desktop-dark-map.png) | ![Live Connections Dark](./screenshots/desktop-dark-connections.png) |

| Usage History (Animated Bars) | Time Limits (Live Schedule Needle) |
|---|---|
| ![Usage History Dark](./screenshots/desktop-dark-usage.png) | ![Time Limits Dark](./screenshots/desktop-dark-schedule.png) |

### Desktop — Mesh & Roaming, DNS & Ad Blocking
| Mesh & Roaming (Night) | Mesh & Roaming (Day) |
|---|---|
| ![Mesh Dark](./screenshots/desktop-dark-mesh.png) | ![Mesh Light](./screenshots/desktop-light-mesh.png) |

| DNS & Ad Blocking (Night) | DNS & Ad Blocking (Day) |
|---|---|
| ![DNS Dark](./screenshots/desktop-dark-dns.png) | ![DNS Light](./screenshots/desktop-light-dns.png) |

### Desktop — Firewall Matrix, QoS, Speed Test, Timeline & Wi-Fi
| Zone Firewall Matrix (Night) | Zone Firewall Matrix (Day) |
|---|---|
| ![Firewall Dark](./screenshots/desktop-dark-firewall.png) | ![Firewall Light](./screenshots/desktop-light-firewall.png) |

| QoS & Bandwidth (Day) | Speed Test (Night) |
|---|---|
| ![QoS Light](./screenshots/desktop-light-qos.png) | ![Speed Test Dark](./screenshots/desktop-dark-speedtest.png) |

| Timeline (Time Machine) | 2.4 GHz Wi-Fi Settings |
|---|---|
| ![Timeline Dark](./screenshots/desktop-dark-timeline.png) | ![Wi-Fi 2.4 GHz Dark](./screenshots/desktop-dark-wifi.png) |

### Desktop — WAN MAC Clone, Channel Analysis, Routing, VPN, Protection & Wake-on-LAN
| Internet (WAN) & MAC Clone / Custom | Channel Analysis & Weak Clients |
|---|---|
| ![WAN MAC Clone Dark](./screenshots/desktop-dark-wan-mac.png) | ![Channel Analysis Dark](./screenshots/desktop-dark-channel.png) |

| Routing & Policy | VPN & Tailscale (Live Tunnel) |
|---|---|
| ![Routing and Policy Dark](./screenshots/desktop-dark-routes.png) | ![VPN and Tailscale Dark](./screenshots/desktop-dark-vpn.png) |

| Network Protection (Day Mode) | Wake-on-LAN |
|---|---|
| ![Network Protection Light](./screenshots/desktop-light-protection.png) | ![Wake-on-LAN Dark](./screenshots/desktop-dark-wol.png) |

### Mobile (`390×844`) — Day & Night Views
| Overview (Night) | Overview (Day) | Client Monitor |
|---|---|---|
| ![Mobile Overview Dark](./screenshots/mobile-dark-overview.png) | ![Mobile Overview Light](./screenshots/mobile-light-overview.png) | ![Mobile Clients Dark](./screenshots/mobile-dark-clients.png) |

| Usage History (Night) | Ports & Hardware (Day) | DNS & Ad Blocking (Day) |
|---|---|---|
| ![Mobile Usage Dark](./screenshots/mobile-dark-usage.png) | ![Mobile Hardware Light](./screenshots/mobile-light-hardware.png) | ![Mobile DNS Light](./screenshots/mobile-light-dns.png) |

| Mesh & Roaming (Night) | Network Map (Day) | Speed Test (Night) |
|---|---|---|
| ![Mobile Mesh Dark](./screenshots/mobile-dark-mesh.png) | ![Mobile Network Map Light](./screenshots/mobile-light-map.png) | ![Mobile Speed Test Dark](./screenshots/mobile-dark-speedtest.png) |

---

## Quick Install

### Step-by-Step Beginner Flowchart (Windows, Linux, macOS & Termux)

Never installed OpenWrt software before? Just follow this flowchart from top to bottom:

```mermaid
flowchart TD
    A["1. Connect active internet cable to OpenWrt router's WAN port"] --> B["2. Connect LAN cable from router to your PC/laptop<br/>(or join its Wi-Fi on phone / Termux)"]
    B --> C{"3. Which computer are you using?"}
    C -->|"Windows 10 / 11"| W["Open PowerShell and paste:<br/>irm https://github.com/smazumdar261-IN/openhome-os/raw/main/go.ps1 | iex"]
    C -->|"Linux / macOS / Termux / Git Bash / WSL"| L["Open Terminal and paste:<br/>curl -4 -sL https://github.com/smazumdar261-IN/openhome-os/raw/main/go | bash"]
    W --> D["4. Script checks & auto-installs any missing tools<br/>(Python, SSH, GUI dependencies)"]
    L --> D
    D --> E["5. Installer Window opens:<br/>Enter router IP (default 192.168.1.1) & choose Hardware Tier"]
    E --> F{"6. Step 3 — Packages:<br/>Did you choose Full tier?"}
    F -->|"Full (>= 256MB RAM / 64MB Flash)"| G["Click 'Select All' if you want every feature<br/>(or keep only what you need)"]
    F -->|"Core-Node / Micro-Node (low-end)"| H["Skip manual selection!<br/>Safe required packages are already pre-selected"]
    G --> I["7. Step 4 — DNS & Ad Blocking:<br/>Keep default 'AdGuard Basic' or pick any DNS option"]
    H --> I
    I --> J["8. Click 'Install OpenHome OS Now'<br/>Wait for the confirmation popup"]
    J --> K["9. Open http://192.168.1.1 in your browser<br/>No password yet? Leave blank & click 'Sign In'"]
    K --> M["10. Set your router password in:<br/>System → Password & Access<br/>(Stock LuCI stays safe at /luci)"]
```

> **Phone still opens old LuCI at `192.168.1.1`?** Mobile browsers aggressively cache the old stock OpenWrt redirect. Open `http://192.168.1.1` **once in an Incognito/Private tab** or clear cached site data for `192.168.1.1` — or go directly to `http://192.168.1.1/openhomeos/`. Fresh installs also now strictly set `uhttpd.main.index_page='index.html'` so `/` never falls back to `cgi-bin/luci`.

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
| `http://<ROUTER_LAN_IP>/openhomeos/` | Direct OpenHome OS URL (legacy `/jiohomeos/` symlink kept for old bookmarks) |
| `http://<ROUTER_LAN_IP>/luci` | Pure stock OpenWrt LuCI safe-mode diagnosis (`/cgi-bin/luci/admin/status/overview`) |

Sign in as **`root`** with your router password (blank on fresh OpenWrt—set one in **System → Password & Access**). Hard-refresh with **`Ctrl+Shift+R`** after upgrades.

---

## Development & Sanity Checks

Before pushing changes, run the built-in test suite (JS syntax, shell scripts, Python compile, JSON, `--dry-run`, Windows/macOS tar permissions, Lua syntax/helpers, mirror parity, and single `shared.js?v=` version):

```sh
sh tests/run_checks.sh
```

---

## Repository Layout

- `go` / `go.ps1` — Cross-platform one-line launchers (Linux, macOS, Termux, Windows).
- `installer-rs/` — Native cross-platform desktop installer with Day/Night themes and live setup logs.
- `install_openhome_router.py` — Fallback Python desktop GUI (`tkinter`) + headless/Termux CLI installer with 3 hardware tiers (`Full`, `Core-Node`, `Micro-Node`).
- `openhome-os-smazumdar261-IN.sh` — Idempotent OpenWrt installer (`apk` & `opkg`, `--profile`, `--features`, `--destdir`, `--dry-run`, `--no-packages`).
- `tools/verify-origin.sh` — ECDSA origin signature & SHA-256 provenance verifier (`ORIGIN.sha256`, `ORIGIN.sig`, `ORIGIN_PUB.pem`).
- `files/` — Router payload (`/www/claudejioidu/`, `/usr/libexec/`, `/usr/sbin/`, `/usr/local/sbin/`, `/etc/init.d/`, `/etc/hotplug.d/`, generic `/etc/config/` templates).
- `luci-backups/` — Mirror persisted by `restore_luci_mods` plus `openwrt-services-backend.lua` & `clientmonitor-backend.lua`.
- `templates/` & `extras/` — Placeholder-only (`<YOUR_*>`) examples, cron/rc.local snippets, sysupgrade reference.
- `tests/` — Automated regression checker (`run_checks.sh`).
- `docs/` & `screenshots/` — Theme specification (`docs/ui_theme_spec.md`) and privacy-redacted Day/Night desktop & mobile showcase.

---

## Privacy & Safety

Read our full Privacy Policy in **[`PRIVACY.md`](./PRIVACY.md)** (or online at [`smazumdar261-in.github.io/openhome-os/privacy.html`](https://smazumdar261-in.github.io/openhome-os/privacy.html)).

No personal router IPs, public/VPS IPs, MAC addresses, WireGuard keys, NextDNS profile IDs, or credentials are stored in this repository. All config templates contain `<YOUR_*>` placeholders only, and router credential files are created with `0600` permissions only if absent.

---

## Non-Affiliation Notice & License

> **Educational Purpose & Non-Affiliation:** **OpenHome OS** is an independent OpenWrt Web UI created for learning, community sharing, and personal home-network use. It is **not** affiliated with, endorsed by, sponsored by, or an official firmware of Reliance Jio Infocomm Limited / Jio Platforms Limited. Third-party trademarks and hardware model names belong to their respective owners and are referenced solely for compatibility.

Original **OpenHome OS** code, UI, installers, and scripts are Copyright (c) 2026 **[@smazumdar261-IN](https://github.com/smazumdar261-IN)** and licensed under **[`GPL-3.0-or-later`](./LICENSE)** (GNU General Public License v3.0 or later):
- **Open source & copyleft:** You may use, study, modify, and redistribute OpenHome OS under the terms of `GPL-3.0-or-later`; modified versions distributed to others must also remain open source under `GPL-3.0-or-later` and document changes.
- **Attribution:** Please preserve [`LICENSE`](./LICENSE) and [`NOTICE`](./NOTICE), and credit **`Based on OpenHome OS by smazumdar261-IN`** (`https://github.com/smazumdar261-IN/openhome-os`) in forks and derivative Web UIs.
- **Third-party components:** Upstream OpenWrt / LuCI helpers (`restore_luci_mods`, `luci-backups/view/*`) remain under their respective **Apache-2.0 / GPL-2.0** licenses, and `files/usr/bin/wifi_schedule.sh` remains under the **ISC** license (see [`NOTICE`](./NOTICE)).
