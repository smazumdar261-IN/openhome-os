# Verification checklist — JIDU6801

Run these on the fresh JIDU6801 after `sh openhome-os-smazumdar261-IN.sh`.
Tick each line only when you saw the result.

Before a real install, you can check the actions without changing anything:

```sh
sh openhome-os-smazumdar261-IN.sh --dry-run
sh openhome-os-smazumdar261-IN.sh --destdir /tmp/stage --no-packages
```

The second command writes only under `/tmp/stage`. It does not install packages,
and it does not enable services or restart rpcd/uhttpd.

## Before the install

- [ ] `ssh root@<ROUTER_IP>` works.
- [ ] `apk --version` or `opkg --version` shows a package manager.
- [ ] You made a backup: `sysupgrade -b /tmp/pre-openhome.tar.gz`.
- [ ] `deploy.conf` has your real `JIO_WG_IP` and `JIO_ONT_IP` (or you accept placeholders).

## Install

- [ ] Installer prints "Install complete."
- [ ] No required package failed (only optional warnings are fine).
- [ ] `ls /www/claudejioidu/app.js /usr/libexec/openhome-backend.lua /usr/libexec/rpcd/openhome` all exist.

## Frontend

- [ ] `http://<ROUTER_IP>/claudejioidu/` loads the sign-in page.
- [ ] Log in with the router admin account.
- [ ] Sidebar shows General, Wi-Fi & mesh, Network, Security groups.
- [ ] Overview, Network Map, Client Monitor, Wi-Fi pages open without console errors.
- [ ] No `<YOUR_...>` placeholder appears in the UI (if it does, set `deploy.conf` and re-run).

## Backend / rpcd

- [ ] `ubus -v list openhome` lists the openhome methods (net_status, dns_status, wg_list, ...).
- [ ] `ubus call openhome net_status` returns JSON.
- [ ] The UI pages that use openhome (DNS, QoS, hardware) fill with data.

## Services and automation

- [ ] `ls /etc/rc.d/ | grep openhome` shows the start links.
- [ ] `/etc/init.d/openhome-qos status` shows running.
- [ ] `/usr/libexec/openhome-monitor.sh` exists with mode 755.
- [ ] `/etc/init.d/openhome-monitor status` shows running.
  If the helper is missing, the installer skips the service and warns.
- [ ] `/usr/bin/wifi_schedule.sh` exists with mode 755.
- [ ] `/etc/init.d/wifi_schedule status` shows running when `wifi_schedule` is enabled in `/etc/config/wifi_schedule`.
  If the helper is missing, the installer skips the service and warns.
- [ ] `/etc/init.d/wg-watchdog status` shows running only when `JIO_WG_IP` is set.
  With an empty `JIO_WG_IP`, the installer skips `wg-dns-init` and `wg-watchdog`.
- [ ] `crontab -l` (or `cat /etc/crontabs/root`) shows the wifi-channel-optimizer and restore_luci_mods lines once.
- [ ] `/etc/crontabs/root` has no duplicate lines.
- [ ] `grep -c restore_luci_mods /etc/rc.local` is 1.

## luci-backups sync

- [ ] `/etc/luci-backups/` exists and holds the custom mod subset.
- [ ] `/etc/init.d/restore_luci_mods check` prints "Restored:" lines only when a file differs.
- [ ] `/etc/luci-backups/rpcd/luci.clientmonitor` exists and restores to `/usr/libexec/rpcd/luci.clientmonitor`.
- [ ] `/etc/luci-backups/10-clientmonitor-quarantine` exists and restores to `/etc/hotplug.d/dhcp/10-clientmonitor-quarantine` with mode 755.
- [ ] No `config/network` or `config/dhcp` was placed in `/etc/luci-backups/` by this bundle.

## Credentials

- [ ] `/etc/adguard-overview.cred` exists with mode 600 (edit it with your AdGuard user:pass).
- [ ] `/etc/nextdns-overview.cred` exists with mode 600 (edit it with your NextDNS profile/key).
- [ ] Neither file contains a real value copied from another router.

## Sysupgrade persistence

- [ ] `grep -E 'claudejioidu|luci-backups|openhome-backend' /etc/sysupgrade.conf` shows the entries.
- [ ] No line in `/etc/sysupgrade.conf` is duplicated.

## Negative checks

- [ ] `grep -rE '<YOUR_WG_IP>|<YOUR_ONT_IP>|<YOUR_VPS_IP>' /www/claudejioidu /usr/libexec /usr/sbin` returns nothing (placeholders were substituted).
- [ ] No WireGuard private key was written by the bundle to `/etc/config/network`.
- [ ] Stock LuCI still opens at `http://<ROUTER_IP>/cgi-bin/luci/`.
- [ ] SSID, WAN and firewall still work after the install.
