# Contributing to OpenHome OS

Thank you for helping improve **OpenHome OS**!

## Development Principles
- **100% Local & Zero Telemetry:** No external analytics, cloud calls, or tracking. Everything runs natively on OpenWrt (`uhttpd`, `rpcd`, `ubus`, Lua, and vanilla ES modules).
- **Non-Destructive & Safe:** Never overwrite existing router network/Wi-Fi/DHCP/firewall configs silently, and keep stock LuCI working at `/cgi-bin/luci/`.
- **No PII or Secrets:** Never commit passwords, Wi-Fi keys, WireGuard private keys, personal domains/IPs, or credential files (`*-overview.cred`).

## Local Checks Before Opening a PR
Run these checks in the repository root:

```sh
sh -n openhome-os-smazumdar261-IN.sh
sh -n files/etc/init.d/restore_luci_mods
sh -n luci-backups/rpcd/openwrt.services
node --check files/www/claudejioidu/app.js
node --check files/www/claudejioidu/pages/mesh.js
sh openhome-os-smazumdar261-IN.sh --dry-run
sh openhome-os-smazumdar261-IN.sh --destdir /tmp/openhome-stage --no-packages
```

Also keep `files/www/claudejioidu/` and `luci-backups/claudejioidu/` in sync so `restore_luci_mods` preserves your changes across reboots.

## License
By submitting a pull request or other contribution to **OpenHome OS**, you agree that your contribution is licensed under the repository's license: **`GPL-3.0-or-later`** (GNU General Public License v3.0 or later — inbound = outbound). See [`LICENSE`](./LICENSE) and [`NOTICE`](./NOTICE) for details and third-party component notices.

## Reporting Router Compatibility
If you tested OpenHome OS on a new router model or OpenWrt release (`23.05`, `24.10`, `25.12`), please open an issue using the **Bug report / Router compatibility** template!
