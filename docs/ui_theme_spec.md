# OpenHome OS Installer — UI Theme Spec

Applies to `install_openhome_router.py` (desktop window only; CLI/TUI paths are unchanged).
Toolkit: Python stdlib `tkinter` + `ttk` (theme `clam`). No third-party GUI dependency.

## 1. Architecture rules

- **Custom flat widgets, not native ones.** `tk.Button`/`tk.Checkbutton` ignore colors on macOS (Aqua).
  The UI therefore uses `FlatButton` (a focusable `tk.Label`), `Glyph` (canvas checkbox/radio),
  `ChoiceCard`, `FeatureRow`, `WrapLabel`, `ScrollPage`. They render identically on Windows, macOS and Linux.
- **Pure logic is separate from widgets** and importable without a display:
  `compute_feature_state(tier, feature) -> (checked, locked, badge)`, `tier_dns_modes(tier)`,
  `tier_default_dns(tier)`, `detect_system_theme()`, constants `GUI_TIERS`, `SSH_CHECK_CMD`, `OPENWRT_TOH_URL`.
- **Colors and fonts come only from `_T` (palette) and `_FONT` (font table).** No literal colors in widget code.
- No router brand names in any label, banner, chip or tier card. "OpenWrt" (the firmware) is allowed.

## 2. Layout hierarchy

The window is two columns: a fixed 252 px **sidebar** and the **main area**. The main area is a 4-row grid:
`row0` scrolling page (weight 1), `row1` result banner (hidden until done), `row2` log drawer (hidden until opened),
`row3` pinned footer. The page scrolls as ONE column (no nested scroll panes).

**Sidebar (top to bottom):** `[ OPENHOME OS ]` (mono, accent), `OpenWrt Dashboard Installer`, divider, the **stepper**,
then (pinned to the bottom) `View project on GitHub ↗`, the "please rate my project" line, and three mono status lines
(`LOCAL MODE: 100% OFFLINE`, `TELEMETRY: DISABLED`, `FAILOVER: ACTIVE`).

**Stepper:** five rows — Step 1 Hardware Tier, Step 2 Connection Settings, Step 3 Feature Selection, Step 4 DNS & Security,
Install Ready / Run Setup. Each row has a status circle, a connector line, and three text lines. Clicking a row scrolls the page to that
section (Install Ready scrolls to the bottom). Circle states:

| State | Circle | Status text examples |
|---|---|---|
| `active` | filled accent with outer ring | `Active`, `Check IP and cables`, `Ready — press Install`, `Installing...` |
| `done` | green circle with check | `Selected: core-node`, `Router 192.168.1.1`, `7/12 selected`, `Installed` |
| `pending` | hollow dim circle | `Pending`, `Waiting for Step 2` |
| `disabled` | hollow dim circle, dim text, not clickable | `Disabled` (before a tier is chosen) |
| `error` | red circle with `!` | `Failed — see log` |

**Main area (top to bottom):**
1. **Warning banner** (amber, 2 px border): triangle icon, `VERIFY ROUTER RAM & FLASH BEFORE INSTALLING`,
   `Check your router model on OpenWrt ToH:` + outline button `Open OpenWrt Table of Hardware ↗` (`webbrowser.open` →
   `https://openwrt.org/toh/start`), `Run this SSH command on your router to check:`, then a **full-width SSH box on its own row**:
   `df -h /overlay && free -m && cat /tmp/sysinfo/model` + `Copy Command` (flips to `Copied!` for 1.5 s). The entry is
   `len(command) + 3` monospace characters wide and `sticky="ew"`, so the trailing `model` can never be clipped.
2. **STEP 1 — CHOOSE ROUTER HARDWARE TIER**: three color-coded radio cards, all unselected at start (`tier_var = ""`).
3. **STEP 2 — ROUTER CONNECTION**: cables checkbox, Router IP, SSH Password (masked, `Show/Hide`) and a hint line.
4. **Workspace**: Step 3 Router Features | Step 4 Internet DNS & Ad Blocking (cyan-edged panels with an icon placeholder until a tier is picked).
5. **Footer**: status dot + text (left); `Show Log` / `Quit` / Install (right).

## 3. Spacing

| Token | px | Use |
|---|---|---|
| page gutter | 18 | left/right padding of every panel |
| panel gap | 8 | vertical gap between panels |
| panel padding | 14 (header 16, banner 16×12) | inside panels |
| card gap | 3 (tiers 10, stacked tiers 6) | between cards |
| card padding | 12 × 9–10 | inside cards |
| field | ipady 5, ipadx 6, 1 px border | text inputs |

## 4. Typography

Fonts are resolved at startup from what the OS actually has (`tkinter.font.families`).

| Platform | UI | Mono | Size scale |
|---|---|---|---|
| Windows | Segoe UI Variable Text → Segoe UI → Tahoma | Cascadia Mono → Consolas → Courier New | 1.0 |
| macOS | system default (SF) | SF Mono → Menlo → Monaco | 1.2 |
| Linux | Inter → Noto Sans → Cantarell → Ubuntu → DejaVu Sans → Liberation Sans | JetBrains Mono → DejaVu Sans Mono → Liberation Mono → Noto Sans Mono | 1.0 |

| Role | Font | Size (pt, ×scale) |
|---|---|---|
| title | mono bold | 17 |
| h2 (panel titles) | UI bold | 12 |
| body / body_b | UI | 10 |
| small / small_b | UI | 9 |
| badge | mono bold | 8 |
| mono / mono_b / mono_sm | mono | 10 / 10 / 9 |

## 5. Palette (dark navy/cyan default, light auto-selected)

`detect_system_theme()`: `OPENHOME_THEME=dark|light` overrides; otherwise Windows registry `AppsUseLightTheme`,
macOS `defaults read -g AppleInterfaceStyle`, Linux `gsettings` color-scheme / gtk-theme / `GTK_THEME`; fallback is **dark**.

| Token | Dark | Light |
|---|---|---|
| bg / panel | `#070d14` / `#0c1621` | `#edf2f7` / `#ffffff` |
| card / card_sel / card_hover | `#0f1c29` / `#12263a` / `#11202f` | `#f4f7fa` / `#e3f2f8` / `#ebf3f8` |
| fg / sub / dim | `#e2ecf5` / `#93a4b8` / `#6f8296` | `#0f2233` / `#4f6072` / `#66778a` |
| acc / acc_brt / acc_dim | `#22d3ee` / `#67e8f9` / `#1b7f99` | `#0e7490` / `#155e75` / `#5aa5bd` |
| on_acc | `#04141a` | `#ffffff` |
| warn / warn_hi / warn_bg / on_warn | `#f59e0b` / `#fbbf24` / `#1c1408` / `#1a1000` | `#b45309` / `#92400e` / `#fffbeb` / `#ffffff` |
| border / border_strong / focus | `#173247` / `#3b7ea1` / `#a5f3fc` | `#c5d4e2` / `#6c8aa3` / `#0e7490` |
| input_bg / log_bg / log_fg | `#08121b` / `#060d14` / `#7dd3fc` | `#ffffff` / `#f1f5f9` / `#155e75` |
| disabled_bg / disabled_fg | `#16222f` / `#7a8ca0` | `#d9e3ec` / `#5a6c7f` |
| link | `#7dd3fc` | `#0369a1` |
| ok_bg / err / err_bg / err_fg | `#0d2a22` / `#f87171` / `#2a1216` / `#fca5a5` | `#e3f5e9` / `#b91c1c` / `#fef2f2` / `#991b1b` |
| tier_full / tint_full | `#22c55e` / `#0e2a1f` | `#166534` / `#e3f5e9` |
| tier_core / tint_core | `#22d3ee` / `#0b2b36` | `#0e7490` / `#dff3f8` |
| tier_micro / tint_micro | `#a78bfa` / `#1c1a36` | `#6d28d9` / `#ede9fe` |

**Tier card color rule:** idle border = accent blended 55 % into the card color (a soft "glow"); selected = full accent border,
tinted background, accent-colored title and radio dot. Chips: `FULL` green, `LITE` cyan, `MINIMAL` amber.
Tkinter cannot draw real blur/glow, so the glow is emulated with the blended border.

## 6. Badge states

| Badge | Meaning | Checkbox | Card | Dark bg / fg | Light bg / fg |
|---|---|---|---|---|---|
| `REQUIRED` | needed on this tier | checked, locked (muted fill) | normal | `#0f3a2a` / `#34d399` | `#dcfce7` / `#166534` |
| `OPTIONAL` | user opts in | clickable; unchecked unless the tier default says otherwise | normal, hand cursor | `#3a2a06` / `#fbbf24` | `#fef3c7` / `#92400e` |
| `MINIMAL` | fixed set of `micro-node` | checked, locked | normal | `#0c2a4a` / `#60a5fa` | `#dbeafe` / `#1e40af` |
| `EXCLUDED` | not available on this tier | unchecked, dim outline, locked | dimmed (`card_dim`, `dim` text) | `#3f1d1d` / `#fca5a5` | `#fee2e2` / `#991b1b` |

Feature rules (from the contract):

- `full`: `required` features are `REQUIRED`+checked; **every optional feature starts unchecked**.
- `core-node`: allowed set per brief; `core_ui, client_monitor, smart_connect, wifi_schedule` locked; defaults
  `dns_filtering, adguard_lan, restore_guard` pre-checked; the rest `EXCLUDED`.
- `micro-node`: the four minimal features are `MINIMAL`; everything else `EXCLUDED`.
- `Select All` / `Minimal` only touch unlocked (optional) rows and are disabled until a tier is chosen.

## 7. Components

- **Tier cards** — radio glyph, label, chip, description, in per-tier colors. Mouse, `Tab`, `Space/Enter`, arrow keys select.
  Labels: `Full Tier  •  >= 256 MB RAM / >= 64 MB Flash` (`full`), `Core-Node  •  128 MB RAM / 16 MB Flash` (`core-node`, LITE),
  `Micro-Node  •  64 MB RAM / 8 MB Flash` (`micro-node`, MINIMAL); each description ends with the tier id.
- **Install button** — `Select Hardware Tier First` (disabled) → `Install OpenHome OS Now` (primary) → `Installing...`.
- **DNS cards** — rebuilt per tier. `full`: adguard, nextdns, quad9, cloudflare, adguard-local, adguard-vps, isp
  (default `adguard`). `core-node`: adguard-vps, nextdns, adguard, quad9, cloudflare, isp. `micro-node`:
  adguard-vps, adguard, quad9, cloudflare, isp. Low tiers default to `adguard-vps` and hide `adguard-local`.
  A guided-setup panel under the cards holds NextDNS fields or the `VPS Tunnel IP (opt)` field.
- **Log drawer** — monospace, auto-scroll, `Show Log`/`Hide Log` (also `Ctrl+L`), `Copy Log`; `!!`/`xx` lines red, `>>` lines accent.
- **Result banner** — green "Installed successfully" (+ `Open Dashboard`) or red "Install failed" (+ `Show Log`), plus a message box.
  Success text always mentions DNS can be changed under Security -> DNS & Ad Blocking.
- **Busy state** — indeterminate progress bar, all inputs and cards locked, Quit asks for confirmation.

## 8. Responsive behavior

Widths below are the **page** width (window minus the 252 px sidebar and scrollbar).

| Page width | Behavior |
|---|---|
| >= 960 px | Connection fields on one row |
| 880–959 px | Connection fields on two rows (cables / IP + password); features and DNS still side by side |
| 700–879 px | Features above DNS; tier cards still 3 across |
| < 700 px | Tier cards stacked |

The default window is 1240×820 (clamped to the screen); minimum 960×620. The page scrolls vertically with the mouse wheel
(Windows 120-step, macOS small-delta, Linux Button-4/5), the scrollbar, and clicking a stepper row. Text always re-wraps
(`WrapLabel`); nothing is truncated. Windows HiDPI: `SetProcessDpiAwareness(1)` is requested before the window is created.

## 9. Accessibility

Every interactive control is reachable with `Tab`; focus shows a 2 px ring (`focus` token). Body and active text measures
>= 4.5:1 on its card in both palettes (WCAG formula); the dimmest text (`dim` on `panel`, disabled and `EXCLUDED` rows)
is intentionally quieter (about 4:1). State is never conveyed by color alone (badge text, check marks, radio dots, stepper icons).
