---
name: Bug report / Router compatibility
about: Report a bug or share router model compatibility results for OpenHome OS
title: "[Bug]: "
labels: bug
assignees: ''
---

**Router & Firmware Details**
- **Router model / SoC:** (e.g., JioRouter AX6000 JIDU6801 / MediaTek Filogic, IPQ95xx, GL.iNet MT6000, etc.)
- **OpenWrt version:** (e.g., 23.05, 24.10, 25.12-SNAPSHOT)
- **Package manager:** (`apk` or `opkg`)
- **Mesh role (if applicable):** (`Main Router` | `Mesh Node` | `Single Router`)

**Describe the issue**
A clear description of what happened vs. what you expected.

**Steps to reproduce**
1. Run `...`
2. Open `#...` in OpenHome OS
3. Observe error

**Diagnostics (sanitize any passwords/tokens/IPs first!)**
- Output of `ubus call system board`
- Output of `ubus call openwrt.services mesh_status` (if mesh-related)
- Browser console errors (after `Ctrl+Shift+R`)
