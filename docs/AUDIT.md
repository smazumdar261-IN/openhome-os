# Deep Audit — OpenHome OS on JIDU6801 (OpenWrt 6.18.60, aarch64)

Source: live router `root@<ROUTER_LAN_IP>`, read-only inspection. Nothing on the running
router was changed.

## 1. Frontend inventory — `/www/claudejioidu/`

| File | Role | Build in scope |
|---|---|---|
| `index.html` | App shell, loads `app.js`, `styles.css` | Yes |
| `app.js` | Entry, router, nav groups, login shell, Ctrl-K palette | Yes |
| `ubus.js` | Pure JSON-RPC `/ubus` client + UCI helpers (shared) | Yes (shared helper) |
| `ui.js` | Icon registry, HTML builders, modals, Keep dialog (shared) | Yes (shared helper) |
| `styles.css` | Full glass design system (~116 KB) | Yes |
| `pages/general.js` | Overview / AI protection summary | Yes |
| `pages/protection.js` | Network Protection tab | Yes |
| `pages/map.js` | Network map | Yes |
| `pages/clients.js` | Client Monitor | Yes |
| `pages/wifi.js` | Wi-Fi 2.4/5 settings, Smart Connect | Yes |
| `pages/wifi-caps.js` | Wi-Fi capability probe | Yes |
| `pages/wifi-schedule.js` | Schedule editor | Yes |
| `pages/mesh.js` | EasyMesh & roaming | Yes |
| `pages/network.js` | WAN, Dual WAN, LAN/DHCP, IPv6, DDNS, QoS | Yes |
| `pages/security.js` | Advanced firewall, DMZ, port-forward | Yes |
| `pages/firewall.js` | Firewall & open ports | Yes |
| `pages/dns.js` | DNS & Ad blocking, AdGuard LAN | Yes |
| `pages/livechart.js` | Live speed/traffic chart (shared widget) | Yes (shared helper) |
| `pages/shared.js` | `confirmModal`, `detectModel`, common helpers (shared) | Yes (shared helper) |
| `pages/icons.js` | Extra icon set | Yes |
| `pages/services.js` | **Services tab (stock-style passthrough)** | Excluded from feature scope; shipped only because `app.js` imports it |
| `pages/system.js` | **System tab (stock-style passthrough)** | Excluded from feature scope; shipped only because `app.js` imports it |
| `assets/openhome-light-mode.png`, `assets/openhome-dark-mode.png` | Brand logos | Yes |

`app.js` imports and calls `registerServicePages` and `registerSystemPages`. The brief says
not to alter those calls, so `services.js` and `system.js` are kept in the bundle to keep the
app bootable. They are marked as excluded from the intended feature set.

Workspace copies: `~/claudejioidu-workspace/redesign/*` are working drafts. The live
`/www/claudejioidu/` files were pulled and are the source of truth for this bundle.

## 2. Backend, rpcd and ACL

| Path | Role |
|---|---|
| `/usr/libexec/openhome-backend.lua` (2277 lines) | Main backend: net/SQM/offload/DNS/NextDNS/WG/hardware/QoS |
| `/usr/libexec/rpcd/openhome` | rpcd method map for `openhome` |
| `/usr/share/rpcd/acl.d/openhome.json` | ACL for the `openhome` ubus object |

Related backends found (shipped via `luci-backups/`):
`clientmonitor-backend.lua`, `adguard-lan-backend.lua`, `openwrt-services-backend.lua`,
`easy-network-backend.lua`, and their rpcd shims (`luci.clientmonitor`, `luci.adguard_lan`,
`openwrt.services`, `adguard-overview`, `luci.easy_network`).

## 3. `/etc/luci-backups/` (custom-mod sync store)

A snapshot tree used by `/etc/init.d/restore_luci_mods` (cron every 15 min, backup daily 03:00).
Contains ~107 files: `view/`, `menu/`, `acl/`, `rpcd/`, nftables, hotplug, backends, and
**full `config/` snapshots**. The `config/` snapshots contain secrets and personal data (see §8)
and are deliberately **not** shipped. The bundle ships the custom mod files only.

## 4. Startup and background automation

Init scripts (custom):
`/etc/init.d/{openhome-monitor, openhome-perf, openhome-qos, wg-dns-init, wg-watchdog,
restore_luci_mods, wifi_schedule}`

rc.d enabled custom links: `S18wg-dns-init`, `S50sqm`, `S50tinyproxy`, `S60nlbwmon`,
`S90irqbalance`, `S95wg-watchdog`, `S98openhome-monitor`, `S99openhome-perf`, `S99openhome-qos`,
`S99restore_luci_mods`, `S99ttyd`, `S99wifi_schedule`.

Cron (`/etc/crontabs/root`):
```
15 */6 * * * /usr/sbin/wifi-channel-optimizer auto
*/15 * * * * /etc/init.d/restore_luci_mods start
0 3 * * *  /etc/init.d/restore_luci_mods backup
0 */6 * * * /etc/init.d/zram compact
0 12 * * * /usr/local/sbin/openhome-daily-update.sh
```

Hotplug (custom): `iface/99-wg-dns-failover`, `iface/99-wg-vps-wan`, `iface/99-tinyproxy-wg`,
`iface/99-openhome-qos`, `iface/40-openhome-qos`, `dhcp/99-openhome-qos`,
`dhcp/20-clientmonitor-vendor`, `dhcp/10-clientmonitor-quarantine`.

`/usr/local/sbin/`: `openhome-apply.sh`, `openhome-backup.sh`, `openhome-daily-update.sh`,
`openhome-install-archive.sh`, `openhome-lib.sh`, `openhome-restore-previous.sh`,
`openhome-update-check.sh`.

Watchdogs / task scripts (`/usr/sbin/`): `wifi-channel-optimizer` (with `wifi-scan-adjust`
symlink), `wg-watchdog.sh`, `openhome-check`, `openhome-netcheck`, `openhome-qos-apply`,
`openhome-version-check`.

`/etc/rc.local`: swap enable, blocked-MAC Wi-Fi ban replay, `restore_luci_mods start`.

## 5. Non-default packages required

Core (required): `rpcd`, `rpcd-mod-file`, `rpcd-mod-luci`, `rpcd-mod-ucode`,
`rpcd-mod-iwinfo`, `rpcd-mod-rpcsys`, `ucode`, `ucode-mod-fs`, `lua`,
`libuci-lua`, `libubus-lua`, `luci-lib-jsonc`, `curl`, `jsonfilter`, `luci-base`,
`uhttpd`, `uhttpd-mod-ubus`, `ca-bundle`, `busybox`. The backend is Lua, so `lua` and
`luci-lib-jsonc` are required. `ucode-mod-json` is not available in
OpenWrt 25.12 and is not used.

Network/VPN and service features: `wireguard-tools`, `kmod-wireguard`,
`luci-proto-wireguard`, `tinyproxy`, `nlbwmon`, `luci-app-nlbwmon`, `sqm-scripts`,
`kmod-sched-cake`, `usteer`, `irqbalance`, `etherwake`, `https-dns-proxy`,
`adblock-fast`, `luci-app-adblock-fast`, `conntrack`, `ddns-scripts`,
`watchcat`, `mwan3`, `ttyd`.

Optional: `banip`, `openvpn-openssl`, `miniupnpd-nftables`, `ksmbd-server`,
`minidlna`, `luci-app-usteer`.

Not installed automatically: `tailscale`, `adguardhome`, `samba4-server`,
`smartmontools`, and `adblock` (the DNS page uses `adblock-fast`; the
Protection page expects `adblock`).

Observed installed extras: `luci-app-{ddns,firewall,irqbalance,nlbwmon,package-manager,
sqm,statistics,ttyd,usteer,watchcat,wifischedule,wol}`, `ipq-wifi-jiorouter_ax6000-jidu6j11`.

## 6. Custom ubus methods (`openhome`)

`net_status`, `sqm_status`, `sqm_apply`, `offload_status`, `speedtest`, `dns_status`,
`dns_apply`, `dns_pause_adguard`, `dns_resume_adguard`, `dns_nextdns`, `nextdns_accounts`,
`nextdns_save_account`, `nextdns_delete_account`, `nextdns_set_active`, `nextdns_apply`,
`nextdns_analytics`, `wg_list`, `wg_import`, `wg_toggle`, `perf_defaults`, `hw_status`,
`hw_set_irqbalance`, `hw_set_steering`, `hw_apply_advanced`, `qos_devices`, `qos_get`,
`qos_apply`, `qos_set_device`, `qos_remove_device`.

## 7. UCI config

- `/etc/config/openhome` — monitor thresholds (temp/cpu/interval).
- `/etc/config/openhome_qos` — per-device QoS (contains a real device MAC).
- `/etc/config/wifi_schedule` — schedule entries (disabled).
- `/etc/config/fluent` — theme mode.

## 8. Personal-data findings (every match)

| Kind | Where | Value | Action |

Exact addresses and keys were removed from this report. The Value column shows the
placeholder that replaced them.
|---|---|---|---|
| WireGuard tunnel IP | `wg-watchdog.sh`, `99-wg-dns-failover`, `wg-dns-init`, `openhome-netcheck`, `adguard-lan-backend.lua`, frontend pages | `<YOUR_WG_IP>` | replaced |
| WireGuard peer/subnet | `config/network` (luci-backups, not shipped) | WG peer address, WG subnet | excluded |
| WG private/preshared/public keys | `config/network` | long base64 keys | **excluded** |
| VPS endpoint (public IP) | `config/network` | `<YOUR_VPS_IP>:<PORT>` | **excluded** |
| ONT / ISP gateway | watchdog, nft, backends, `view/status/index.js`, `view/services/adguard-lan.js` | `<YOUR_ONT_IP>` | replaced |
| Example ISP IP | `view/network/easy-setup.js` | `<YOUR_ISP_IP>` | replaced |
| Client device IP | `25-adguard-lan.nft` | `<YOUR_DEVICE_IP>` | replaced |
| Router WAN MAC | `view/status/index.js` | `<YOUR_MAC>` | replaced |
| QoS device MAC | `config/openhome_qos` | `<YOUR_MAC>` | replaced |
| Static leases (MAC+IP+hostname) | `config/dhcp` | several | **excluded** |
| Guest subnet | `config/network`, `config/dhcp` | a separate guest subnet | excluded |
| Statistics subnets | `config/luci_statistics` | LAN subnet, second subnet | excluded |
| rpcd root password hash | `config/rpcd` | hashed | excluded |
| DDNS password | `config/ddns` | placeholder only | excluded |
| Etherwake password | `config/etherwake` | `AABBCCDDEEFF` (example) | excluded |
| AdGuard cred | `/etc/adguard-overview.cred` | user:pass | **not shipped** → `.example` |
| NextDNS cred | `/etc/nextdns-overview.cred` | JSON profiles/keys | **not shipped** → `.example` |

Benign values kept as-is: public DNS `1.1.1.1 / 8.8.8.8 / 9.9.9.9 / 1.0.0.1`, RFC-5737
documentation IPs `203.0.113.0/24`, and dummy MACs `AA:BB:CC:DD:EE:FF`, `11:22:33:44:55:66`.

Contradiction found: the brief says "sync `/etc/luci-backups/`", but a full sync would deploy
`config/network` (WG private key + VPS IP) and `config/dhcp` (real device leases). The bundle
therefore ships only the custom-mod subset of `/etc/luci-backups/`, not the router config
snapshots. See README "Scope decision".
