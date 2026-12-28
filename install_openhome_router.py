#!/usr/bin/env python3
"""
Interactive OpenHome OS installer wrapper for OpenWrt routers.

Discovers available functions and flags directly from:
  github-openhome-os/openhome-os-smazumdar261-IN.sh

Project: https://github.com/smazumdar261-IN/openhome-os

Supports passwordless SSH (key/agent) first via standard `ssh`, prompting for
an SSH password only if key authentication fails (using `paramiko` or `pexpect`
with Dropbear-safe `tar` streaming—no SFTP required).
"""

from __future__ import annotations

import argparse
try:
    import curses
except ImportError:
    curses = None
import getpass
import io
import json
import os
import queue
import random
import re
import shlex
import shutil
import socket
import ssl
import subprocess
import sys
import tarfile
import tempfile
import textwrap
import threading
import time
import urllib.error
import urllib.request
from dataclasses import dataclass, field
from pathlib import Path
from typing import Callable, Dict, List, Optional, Tuple


_HERE = Path(__file__).resolve().parent
INSTALLER_NAME = "openhome-os-smazumdar261-IN.sh"
DEFAULT_BUNDLE = _HERE if (_HERE / INSTALLER_NAME).is_file() else (_HERE / "github-openhome-os")
REMOTE_TARBALL_URL = "https://github.com/smazumdar261-IN/openhome-os/archive/refs/heads/main.tar.gz"
REMOTE_STAGE = "/tmp/openhome-bundle"
GITHUB_PROFILE = "https://github.com/smazumdar261-IN"
GITHUB_REPO = "https://github.com/smazumdar261-IN/openhome-os"

DNS_OPTIONS = [
    ("adguard", "AdGuard Ad-Blocking (Recommended, Free)", "Blocks most ads & trackers automatically for every device — no account needed."),
    ("nextdns", "NextDNS (Free Account + Stats + Quota Cache)", "Cloud ad/tracker blocker (300k/mo free at my.nextdns.io). Auto-enables dnsmasq cache to stretch free quota + Overview analytics."),
    ("quad9", "Quad9 Security (Malware & Scam Protection)", "Blocks dangerous phishing, virus, and scam websites automatically."),
    ("cloudflare", "Cloudflare Fast (Speed & Privacy)", "Fast, private encrypted DNS for faster browsing (does not block ads)."),
    ("adguard-local", "AdGuard Home (Local on This Router)", "Auto-installs AdGuard Home on the router + shows analytics on Overview (setup at http://<router>:3000, DNS port 5335)."),
    ("adguard-vps", "AdGuard Home (External / Free VPS via WireGuard)", "Routes ONLY DNS queries (not full traffic, saving VPS quota) to an external or free cloud VPS over WireGuard."),
    ("isp", "ISP Default (Standard Provider DNS)", "Uses your normal internet provider DNS with no extra filtering."),
]


@dataclass
class DnsConfig:
    mode: str = "isp"  # isp | adguard | cloudflare | quad9 | nextdns | adguard-local | adguard-vps
    nd_label: str = "Home"
    nd_profile: str = ""
    nd_api_key: str = ""
    vps_host: str = ""


def _matrix_rain_intro(width: int = 68) -> None:
    """Brief ~0.6s green Matrix rain burst on interactive TTY terminals."""
    if not sys.stdout.isatty():
        return
    chars = "01OPENHOME$#@*<>+=~"
    greens = ("\033[32m", "\033[1;32m", "\033[92m")
    try:
        cols = max(40, min(width, shutil.get_terminal_size((width, 24)).columns - 2))
        for _ in range(5):
            line = "".join(random.choice(greens) + (random.choice(chars) if random.random() < 0.35 else " ") for _ in range(cols))
            print(f"{line}\033[0m")
            time.sleep(0.08)
    except Exception:
        pass


def print_banner(animate: bool = False) -> None:
    """Display a large, crisp Matrix-green OpenHome OS attribution banner."""
    tty = sys.stdout.isatty()
    c_m = "\033[1;32m" if tty else ""
    c_dim_g = "\033[32m" if tty else ""
    c_bold = "\033[1;92m" if tty else ""
    c_gold = "\033[1;33m" if tty else ""
    c_rst = "\033[0m" if tty else ""
    w = 80
    top = "+" + "=" * w + "+"
    sep = "+" + "-" * w + "+"

    def row(text: str, color: str = "") -> str:
        pad = max(0, w - 2 - len(text))
        return f"{c_dim_g}|{c_rst} {color}{text}{c_rst if color else ''}{' ' * pad} {c_dim_g}|{c_rst}"

    def center_row(text: str, color: str = "") -> str:
        inner = w - 2
        if len(text) >= inner:
            return row(text[:inner], color)
        left = (inner - len(text)) // 2
        right = inner - len(text) - left
        return f"{c_dim_g}|{c_rst} {' ' * left}{color}{text}{c_rst if color else ''}{' ' * right} {c_dim_g}|{c_rst}"

    print(f"{c_m}{top}{c_rst}")
    print(center_row("", c_bold))
    print(center_row("  ___                   _  _                       ___  ___ ", c_bold))
    print(center_row(" / _ \\ _ __  ___  _ _  | || | ___  _ __   ___     / _ \\/ __|", c_bold))
    print(center_row("| (_) | '_ \\/ -_)| ' \\ | __ |/ _ \\| '  \\ / -_)   | (_) \\__ \\", c_bold))
    print(center_row(" \\___/| .__/\\___||_||_||_||_|\\___/|_|_|_|\\___|    \\___/|___/", c_bold))
    print(center_row("      |_|      Consumer-Grade OpenWrt Dashboard Installer   ", c_dim_g))
    print(center_row("", c_dim_g))
    print(f"{c_dim_g}{sep}{c_rst}")
    print(center_row("01001111 01110000 01100101 01101110 01001000 01101111 01101101 01100101", c_dim_g))
    print(row(f"  Developed by : {GITHUB_PROFILE}", c_m))
    print(row(f"  Project Link : {GITHUB_REPO}", c_m))
    print(row("  If you like it, please rate my project on GitHub!", c_gold))
    print(f"{c_m}{top}{c_rst}")
    if tty:
        print(f"{c_dim_g}  100% local on your router · Zero telemetry · Automatic DNS failover{c_rst}\n")


@dataclass
class Feature:
    id: str
    enabled: bool
    required: bool
    label: str
    packages: List[str]
    description: str


def parse_installer_metadata(installer_path: Path) -> Tuple[List[Feature], List[str]]:
    """Parse @FEATURE metadata and CLI flags directly from openhome-os-smazumdar261-IN.sh."""
    if not installer_path.is_file():
        raise FileNotFoundError(f"Installer script not found: {installer_path}")

    text = installer_path.read_text(encoding="utf-8", errors="replace")
    features: List[Feature] = []
    flags: List[str] = []

    for line in text.splitlines():
        if line.startswith("# @FEATURE "):
            raw = line[len("# @FEATURE ") :].strip()
            parts = raw.split("|", 5)
            if len(parts) != 6:
                continue
            fid, default_s, req_s, label, pkgs_s, desc = parts
            required = req_s.strip() == "1"
            enabled = required or (default_s.strip().lower() == "on")
            pkgs = [p for p in pkgs_s.strip().split() if p]
            features.append(
                Feature(
                    id=fid.strip(),
                    enabled=enabled,
                    required=required,
                    label=label.strip(),
                    packages=pkgs,
                    description=desc.strip(),
                )
            )
        else:
            m = re.match(r"^\s*(--[a-zA-Z0-9_-]+)(?:=|\)|\||\*)", line)
            if m and m.group(1) not in flags:
                flags.append(m.group(1))

    if not features:
        raise ValueError(f"No '# @FEATURE' definitions found in {installer_path}")
    return features, flags


def validate_host(host: str) -> str:
    host = host.strip()
    if not host:
        raise ValueError("Target router IP/hostname cannot be empty.")
    if any(ch.isspace() for ch in host) or "@" in host:
        raise ValueError("Enter only the router IP or hostname (without user@ or spaces).")
    return host


def _is_exec_bundle_file(rel: str, fpath: Path) -> bool:
    """Return True if rel/fpath must keep 0755 permissions on the router (even when packed from Windows NTFS)."""
    exec_prefixes = (
        "files/etc/init.d/",
        "files/etc/hotplug.d/",
        "files/usr/bin/",
        "files/usr/sbin/",
        "files/usr/libexec/",
        "files/usr/local/sbin/",
        "files/www/cgi-bin/",
        "luci-backups/rpcd/",
    )
    if rel.startswith(exec_prefixes) or rel.endswith(".sh") or rel in ("go", INSTALLER_NAME, "install_openhome_router.py"):
        return True
    if rel.startswith("luci-backups/") and Path(rel).name in {
        "rogue-dhcp-guard", "15-rogue-dhcp-guard-iface", "15-rogue-dhcp-guard-net",
        "openhome-mesh-announce", "restore_luci_mods", "wifi-channel-optimizer",
        "openhome-check", "openhome-netcheck", "openhome-led-sync", "98-openhome-led", "97-openhome-mesh-failover", "openhome-qos", "openhome-qos-apply",
        "openhome-sysopt", "openhome-sysoptd", "openhome-monitor.sh", "openhome-version-check",
        "wg-dns-init", "wg-watchdog", "wg-watchdog.sh",
        "40-openhome-qos", "99-wg-dns-failover",
        "10-clientmonitor-quarantine", "20-clientmonitor-vendor",
    }:
        return True
    try:
        with fpath.open("rb") as fh:
            if fh.read(2) == b"#!":
                return True
    except OSError:
        pass
    return False


def fetch_main_commit_sha(timeout: int = 4) -> str:
    """Best-effort lookup of current GitHub main HEAD commit SHA (no API rate limit)."""
    url = f"{GITHUB_REPO}.git/info/refs?service=git-upload-pack"
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "OpenHomeOS-Installer"})
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read(16384).decode("utf-8", errors="replace")
        m = re.search(r"([0-9a-f]{40})\s+refs/heads/main", raw)
        return m.group(1) if m else ""
    except Exception:
        return ""


def build_tar_gz_bytes(bundle_dir: Path, include_deploy_conf: bool = False) -> bytes:
    """Pack bundle_dir into an in-memory .tar.gz archive (preserving +x across Windows/macOS/Termux)."""
    buf = io.BytesIO()
    skip_names = {".git", "__pycache__", ".DS_Store", ".AppleDouble", "Thumbs.db", "desktop.ini", "screenshots"}
    with tarfile.open(fileobj=buf, mode="w:gz") as tf:
        for root, dirs, files in os.walk(bundle_dir):
            dirs[:] = sorted(d for d in dirs if d not in skip_names)
            for fname in sorted(files):
                if fname in skip_names or fname.startswith("._"):
                    continue
                if fname == "deploy.conf" and not include_deploy_conf:
                    continue
                fpath = Path(root) / fname
                rel = fpath.relative_to(bundle_dir).as_posix()
                ti = tf.gettarinfo(fpath, arcname=rel)
                ti.uid = 0
                ti.gid = 0
                ti.uname = "root"
                ti.gname = "root"
                if ti.isreg():
                    mode_bits = 0o755 if (_is_exec_bundle_file(rel, fpath) or (os.name != "nt" and (ti.mode & 0o111))) else 0o644
                    ti.mode = (ti.mode & ~0o777) | mode_bits
                with fpath.open("rb") as fh:
                    tf.addfile(ti, fh)
    return buf.getvalue()


class RouterSession:
    """Dropbear-compatible SSH runner (key/agent first, password fallback)."""

    def __init__(self, host: str, user: str = "root", port: int = 22) -> None:
        self.host = host
        self.user = user
        self.port = port
        self.mode: Optional[str] = None  # "ssh", "ssh_askpass", "paramiko", or "pexpect"
        self.password: Optional[str] = None
        self._paramiko_client = None
        self._askpass_dir: Optional[Path] = None
        self._askpass_path: Optional[Path] = None

    def _base_ssh_cmd(self, batch: bool = True) -> List[str]:
        cmd = [
            "ssh",
            "-p",
            str(self.port),
            "-o",
            "ConnectTimeout=8",
            "-o",
            "StrictHostKeyChecking=accept-new",
            "-o",
            "ServerAliveInterval=10",
            "-o",
            "ServerAliveCountMax=3",
        ]
        if batch:
            cmd.extend(["-o", "BatchMode=yes"])
        else:
            cmd.extend(["-o", "NumberOfPasswordPrompts=1"])
        cmd.append(f"{self.user}@{self.host}")
        return cmd

    def connect(self, prompt_password_fn: Callable[[], str]) -> None:
        """Verify SSH connectivity, trying passwordless key/agent auth first."""
        if shutil.which("ssh"):
            probe = subprocess.run(
                self._base_ssh_cmd(batch=True) + ["echo __JIO_SSH_OK__"],
                capture_output=True,
                text=True,
                timeout=12,
            )
            if probe.returncode == 0 and "__JIO_SSH_OK__" in probe.stdout:
                self.mode = "ssh"
                return
            stderr_l = (probe.stderr or "").lower()
            if "host key verification failed" in stderr_l or "remote host identification has changed" in stderr_l:
                raise ConnectionError(f"SSH host key changed for {self.host}. Clear the old key with: ssh-keygen -R {self.host}")
            if "timed out" in stderr_l or "no route" in stderr_l or "refused" in stderr_l:
                raise ConnectionError(f"Cannot reach {self.user}@{self.host}:{self.port}: {probe.stderr.strip()}")

        # Key auth did not succeed; ask for password (or try blank on fresh OpenWrt).
        self.password = prompt_password_fn() or ""

        # Try standard OpenSSH + SSH_ASKPASS first (works on Linux, macOS, Termux & Windows without third-party packages)
        if shutil.which("ssh"):
            try:
                self._prepare_askpass()
                self.mode = "ssh_askpass"
                rc, out, err = self.run("echo __JIO_SSH_OK__", timeout=15)
                if rc == 0 and "__JIO_SSH_OK__" in out:
                    return
                if "permission denied" in (err or "").lower():
                    if not self.password:
                        raise PermissionError("Router asked for an SSH password — enter it in the SSH Password box (or CLI prompt) and retry.")
                    raise PermissionError(f"SSH password rejected for {self.user}@{self.host}.")
            except PermissionError:
                self.mode = None
                raise
            except Exception:
                self.mode = None

        if not self.password:
            raise PermissionError("Router asked for an SSH password — enter it in the SSH Password box (or CLI prompt) and retry.")

        try:
            import paramiko  # type: ignore

            client = paramiko.SSHClient()
            client.set_missing_host_key_policy(paramiko.AutoAddPolicy())
            client.connect(
                hostname=self.host,
                port=self.port,
                username=self.user,
                password=self.password,
                timeout=10,
                look_for_keys=True,
                allow_agent=True,
            )
            self._paramiko_client = client
            self.mode = "paramiko"
            return
        except ImportError:
            pass
        except Exception as exc:
            raise ConnectionError(f"SSH login failed via paramiko: {exc}") from exc

        try:
            import pexpect  # noqa: F401

            self.mode = "pexpect"
            rc, out, err = self.run("echo __JIO_SSH_OK__")
            if rc != 0 or "__JIO_SSH_OK__" not in out:
                raise ConnectionError(f"SSH login failed: {(err or out).strip()}")
        except ImportError as exc:
            raise RuntimeError(
                "SSH password auth failed via built-in ssh and neither 'paramiko' nor 'pexpect' is installed."
            ) from exc

    def _prepare_askpass(self) -> None:
        if self._askpass_path is not None and self._askpass_path.is_file():
            return
        d = Path(tempfile.mkdtemp(prefix="oh_ap_"))
        self._askpass_dir = d
        if os.name == "nt":
            ap = d / "ap.cmd"
            ap.write_text(
                '@echo off\r\npowershell -NoProfile -Command "[Console]::WriteLine($env:OPENHOME_SSH_PW)"\r\n',
                encoding="utf-8",
            )
        else:
            ap = d / "ap.sh"
            ap.write_text("#!/usr/bin/env sh\nprintf '%s\\n' \"$OPENHOME_SSH_PW\"\n", encoding="utf-8")
            os.chmod(ap, 0o700)
        self._askpass_path = ap

    def close(self) -> None:
        if self._paramiko_client is not None:
            try:
                self._paramiko_client.close()
            except Exception:
                pass
            self._paramiko_client = None
        if self._askpass_dir is not None:
            shutil.rmtree(self._askpass_dir, ignore_errors=True)
            self._askpass_dir = None
            self._askpass_path = None

    def run(
        self,
        remote_cmd: str,
        stdin_bytes: Optional[bytes] = None,
        on_line: Optional[Callable[[str, bool], None]] = None,
        timeout: int = 300,
    ) -> Tuple[int, str, str]:
        if self.mode in ("ssh", "ssh_askpass"):
            use_askpass = self.mode == "ssh_askpass"
            env = None
            popen_extra: Dict[str, object] = {}
            if use_askpass:
                self._prepare_askpass()
                env = os.environ.copy()
                env.setdefault("DISPLAY", ":0")
                env["SSH_ASKPASS"] = str(self._askpass_path)
                env["SSH_ASKPASS_REQUIRE"] = "force"
                env["OPENHOME_SSH_PW"] = self.password or ""
                if os.name == "nt":
                    popen_extra["creationflags"] = getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0)
                else:
                    popen_extra["start_new_session"] = True
            proc = subprocess.Popen(
                self._base_ssh_cmd(batch=not use_askpass) + [remote_cmd],
                stdin=subprocess.PIPE if stdin_bytes is not None else subprocess.DEVNULL,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                env=env,
                **popen_extra,
            )
            if stdin_bytes is not None:
                out_b, err_b = proc.communicate(input=stdin_bytes, timeout=timeout)
                out_s = out_b.decode("utf-8", errors="replace")
                err_s = err_b.decode("utf-8", errors="replace")
                if on_line:
                    for ln in out_s.splitlines():
                        on_line(ln, False)
                    for ln in err_s.splitlines():
                        on_line(ln, True)
                return proc.returncode, out_s, err_s

            out_lines: List[str] = []
            assert proc.stdout is not None and proc.stderr is not None
            for raw in iter(proc.stdout.readline, b""):
                ln = raw.decode("utf-8", errors="replace").rstrip("\r\n")
                out_lines.append(ln)
                if on_line:
                    on_line(ln, False)
            err_s = proc.stderr.read().decode("utf-8", errors="replace")
            if on_line and err_s:
                for ln in err_s.splitlines():
                    on_line(ln, True)
            rc = proc.wait(timeout=timeout)
            return rc, "\n".join(out_lines), err_s

        if self.mode == "paramiko":
            assert self._paramiko_client is not None
            stdin, stdout, stderr = self._paramiko_client.exec_command(remote_cmd, timeout=timeout)
            if stdin_bytes is not None:
                stdin.write(stdin_bytes)
                stdin.flush()
            stdin.channel.shutdown_write()

            out_lines = []
            for raw in iter(stdout.readline, ""):
                ln = raw.rstrip("\r\n")
                out_lines.append(ln)
                if on_line:
                    on_line(ln, False)
            err_s = stderr.read().decode("utf-8", errors="replace")
            if on_line and err_s:
                for ln in err_s.splitlines():
                    on_line(ln, True)
            rc = stdout.channel.recv_exit_status()
            return rc, "\n".join(out_lines), err_s

        if self.mode == "pexpect":
            import pexpect  # type: ignore

            if stdin_bytes is not None:
                raise RuntimeError("Binary stdin streaming requires ssh key auth or paramiko.")
            cmd = (
                f"ssh -p {self.port} -o ConnectTimeout=8 -o StrictHostKeyChecking=accept-new "
                f"{shlex.quote(self.user)}@{shlex.quote(self.host)} {shlex.quote(remote_cmd)}"
            )
            child = pexpect.spawn(cmd, timeout=timeout, encoding="utf-8", codec_errors="replace")
            idx = child.expect([r"[Pp]assword:", pexpect.EOF, pexpect.TIMEOUT])
            if idx == 0:
                child.sendline(self.password or "")
                child.expect(pexpect.EOF)
            out_s = child.before or ""
            child.close()
            rc = child.exitstatus if child.exitstatus is not None else 1
            if on_line:
                for ln in out_s.splitlines():
                    on_line(ln, False)
            return rc, out_s, ""

        raise RuntimeError("SSH session is not connected.")

    def upload_bundle(self, tar_gz_bytes: bytes, remote_dir: str = REMOTE_STAGE) -> None:
        cmd = f"rm -rf {shlex.quote(remote_dir)} && mkdir -p {shlex.quote(remote_dir)} && tar -xzf - -C {shlex.quote(remote_dir)}"
        rc, out, err = self.run(cmd, stdin_bytes=tar_gz_bytes, timeout=120)
        if rc != 0:
            raise RuntimeError(f"Failed to upload bundle to {remote_dir} (rc={rc}): {(err or out).strip()}")


def curses_select_features(features: List[Feature]) -> Optional[List[Feature]]:
    """Interactive mouse + keyboard Matrix-green feature checklist using curses."""
    selected = [f.enabled for f in features]

    def _ui(stdscr) -> Optional[List[bool]]:
        curses.curs_set(0)
        stdscr.keypad(True)
        has_colors = False
        if curses.has_colors():
            curses.start_color()
            try:
                curses.use_default_colors()
                curses.init_pair(1, curses.COLOR_GREEN, -1)
                curses.init_pair(2, curses.COLOR_YELLOW, -1)
                curses.init_pair(3, curses.COLOR_BLACK, curses.COLOR_GREEN)
                has_colors = True
            except Exception:
                pass
        try:
            curses.mousemask(curses.ALL_MOUSE_EVENTS | getattr(curses, "REPORT_MOUSE_POSITION", 0))
        except Exception:
            pass

        idx = 0
        scroll = 0
        notice = "Not sure what to pick? Everything is ready — press Enter (or click [INSTALL])!"
        while True:
            stdscr.erase()
            max_y, max_x = stdscr.getmaxyx()
            c_hdr = (curses.color_pair(1) | curses.A_BOLD) if has_colors else curses.A_BOLD
            c_btn = curses.color_pair(3) | curses.A_BOLD if has_colors else curses.A_REVERSE
            c_warn = curses.color_pair(2) if has_colors else curses.A_BOLD

            header = "OpenHome OS Features  (Click / Tap or Up/Down + Space · Enter = Install All)"
            stdscr.addnstr(0, 0, header, max_x - 1, c_hdr)
            stdscr.addnstr(1, 0, notice, max_x - 1, c_warn)
            stdscr.addnstr(2, 0, "=" * max(10, max_x - 1), max_x - 1, curses.color_pair(1) if has_colors else 0)

            footer_rows = 7
            list_start = 3
            list_rows = max(4, max_y - list_start - footer_rows)
            if idx < scroll:
                scroll = idx
            elif idx >= scroll + list_rows:
                scroll = idx - list_rows + 1

            for row_i in range(list_rows):
                fi = scroll + row_i
                if fi >= len(features):
                    break
                f = features[fi]
                mark = "[*]" if f.required else ("[x]" if selected[fi] else "[ ]")
                req_tag = " (Required)" if f.required else ""
                line = f" {mark} {f.label}{req_tag}"
                attr = curses.A_REVERSE if fi == idx else (curses.color_pair(1) if (has_colors and selected[fi]) else curses.A_NORMAL)
                stdscr.addnstr(list_start + row_i, 0, line.ljust(max_x - 1), max_x - 1, attr)

            cur = features[idx]
            fy = list_start + list_rows
            stdscr.addnstr(fy, 0, "-" * max(10, max_x - 1), max_x - 1, curses.color_pair(1) if has_colors else 0)
            stdscr.addnstr(fy + 1, 0, f"What this does: {cur.label}", max_x - 1, c_hdr)
            wrapped = textwrap.wrap(cur.description, max(20, max_x - 2))[:2]
            for wi, wline in enumerate(wrapped):
                stdscr.addnstr(fy + 2 + wi, 0, wline, max_x - 1)
            cnt = sum(1 for v in selected if v)
            stdscr.addnstr(fy + 4, 0, f"Selected: {cnt}/{len(features)} features", max_x - 1)

            btn_y = min(max_y - 1, fy + 5)
            btn_install = " [ INSTALL SELECTED / ALL ] "
            btn_all = " [ SELECT ALL ] "
            btn_quit = " [ QUIT ] "
            x_inst = 1
            x_all = x_inst + len(btn_install) + 2
            x_quit = x_all + len(btn_all) + 2
            if x_inst + len(btn_install) < max_x:
                stdscr.addnstr(btn_y, x_inst, btn_install, max_x - 1 - x_inst, c_btn)
            if x_all + len(btn_all) < max_x:
                stdscr.addnstr(btn_y, x_all, btn_all, max_x - 1 - x_all, curses.A_BOLD)
            if x_quit + len(btn_quit) < max_x:
                stdscr.addnstr(btn_y, x_quit, btn_quit, max_x - 1 - x_quit, curses.A_DIM)
            stdscr.refresh()

            ch = stdscr.getch()
            if ch == curses.KEY_MOUSE:
                try:
                    _, mx, my, _, _ = curses.getmouse()
                except Exception:
                    continue
                if list_start <= my < list_start + list_rows:
                    clicked = scroll + (my - list_start)
                    if 0 <= clicked < len(features):
                        idx = clicked
                        if features[idx].required:
                            notice = f"'{features[idx].label}' is required for core OpenWrt features."
                        else:
                            selected[idx] = not selected[idx]
                            notice = "Click [INSTALL] or press Enter when ready."
                elif my == btn_y:
                    if x_inst <= mx < x_inst + len(btn_install):
                        return selected
                    if x_all <= mx < x_all + len(btn_all):
                        for i in range(len(features)):
                            selected[i] = True
                        notice = "All features selected!"
                    elif x_quit <= mx < x_quit + len(btn_quit):
                        return None
            elif ch in (curses.KEY_UP, ord("k")):
                idx = (idx - 1) % len(features)
            elif ch in (curses.KEY_DOWN, ord("j")):
                idx = (idx + 1) % len(features)
            elif ch == ord(" "):
                if features[idx].required:
                    notice = f"'{features[idx].label}' is required for core OpenWrt features."
                else:
                    selected[idx] = not selected[idx]
            elif ch in (ord("a"), ord("A")):
                for i in range(len(features)):
                    selected[i] = True
            elif ch in (ord("n"), ord("N")):
                for i, f in enumerate(features):
                    selected[i] = f.required
            elif ch in (10, 13, curses.KEY_ENTER):
                return selected
            elif ch in (ord("q"), ord("Q"), 27):
                return None

    res = curses.wrapper(_ui)
    if res is None:
        return None
    for f, val in zip(features, res):
        f.enabled = val
    return features


def plain_select_features(features: List[Feature]) -> Optional[List[Feature]]:
    """Simple everyday checklist fallback for terminals without curses."""
    while True:
        print("\n=== Choose OpenHome OS Features ===")
        print("If you aren't sure what to pick, just press Enter to install EVERYTHING.\n")
        for i, f in enumerate(features, 1):
            mark = "[*]" if f.required else ("[x]" if f.enabled else "[ ]")
            req_tag = " (Required — Always On)" if f.required else ""
            print(f"  {i:2d}. {mark} {f.label}{req_tag}")
            print(f"      {f.description}")
        print("\nPress Enter to install all, type numbers (e.g. '6,9') to toggle, or 'q' to quit:")
        ans = input("> ").strip().lower()
        if ans == "":
            return features
        if ans in ("q", "quit"):
            return None
        if ans == "all":
            for f in features:
                f.enabled = True
            continue
        if ans in ("min", "none"):
            for f in features:
                f.enabled = f.required
            continue
        for tok in re.split(r"[\s,]+", ans):
            if not tok.isdigit():
                print(f"Ignored invalid token: {tok}")
                continue
            num = int(tok)
            if 1 <= num <= len(features):
                f = features[num - 1]
                if f.required:
                    print(f"  '{f.label}' is required for OpenHome OS and stays checked.")
                else:
                    f.enabled = not f.enabled
            else:
                print(f"Number out of range: {num}")


def select_dns_interactive(tier: Optional[str] = None) -> DnsConfig:
    """Beginner-friendly interactive DNS selection & NextDNS/AdGuard setup wizard.

    When `tier` is given, only DNS modes allowed for that hardware tier are shown
    and the tier default is used for an empty answer (same rules as the GUI).
    """
    if tier in TIER_DNS_ORDER:
        allowed = tier_dns_modes(tier)
        options = [o for o in DNS_OPTIONS if o[0] in allowed]
        options.sort(key=lambda o: allowed.index(o[0]))
        default_mode = tier_default_dns(tier)
    else:
        options = list(DNS_OPTIONS)
        default_mode = "isp"
    default_idx = next((i for i, o in enumerate(options, 1) if o[0] == default_mode), len(options))
    default_title = options[default_idx - 1][1] if options else "ISP Default"

    print("\n=== Choose Your Router's DNS (Privacy & Ad Blocking) ===")
    print(f"Not sure? Press Enter for the default: {default_title}.")
    print("(You can change or switch your DNS anytime later under Security -> DNS & Ad Blocking.)\n")
    for idx, (_key, title, desc) in enumerate(options, 1):
        print(f"  {idx}. {title}")
        print(f"     {desc}")

    while True:
        try:
            raw = input(f"\nChoose DNS option [1-{len(options)}, or Enter for {default_idx} ({default_title})]: ").strip()
        except (EOFError, KeyboardInterrupt):
            print()
            raw = ""
        if raw == "":
            mode = default_mode
            break
        if raw.isdigit() and 1 <= int(raw) <= len(options):
            mode = options[int(raw) - 1][0]
            break
        print(f"Please enter a number from 1 to {len(options)}.")

    cfg = DnsConfig(mode=mode)
    if mode == "nextdns":
        print("\n--- NextDNS Free Setup Guide (No VPS Needed) ---")
        print("1. Open https://my.nextdns.io and sign up for a FREE account (300,000 queries/month).")
        print("2. On your NextDNS Setup tab, copy your 6-character 'ID' (e.g. a1b2c3).")
        print("3. Optional (for live usage/quota charts on Overview): click your email top-right -> Account -> API -> copy API Key.")
        lbl = input("\n  Account Name/Label (optional, default 'Home'): ").strip()
        if lbl:
            cfg.nd_label = lbl[:40]
        while True:
            pid = input("  Enter your 6-character NextDNS Profile ID (or press Enter to set up later in Web UI): ").strip().replace(" ", "")
            if not pid:
                print("  >> Skipped for now — you can enter your NextDNS ID anytime under Security -> DNS & Ad Blocking.")
                cfg.mode = "isp"
                break
            if re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9-]{1,19}", pid):
                cfg.nd_profile = pid
                cfg.nd_api_key = input("  Enter NextDNS API Key (optional, press Enter to skip): ").strip()
                break
            print("  Profile ID should only contain letters, numbers, or dashes.")
    elif mode == "adguard-vps":
        print("\n--- AdGuard Home on Free VPS + WireGuard (DNS-Only Mode) ---")
        print("Tip: Run AdGuard Home for free on Oracle Cloud Free Tier!")
        print("Search YouTube for: \"How to install AdGuard Home on Oracle Free VPS and connect WireGuard to OpenWrt\".")
        print("IMPORTANT (Save Free VPS Quota): Route ONLY DNS queries over wg_vps (e.g. AllowedIPs = <VPS_TUNNEL_IP>/32),")
        print("NOT all internet traffic (0.0.0.0/0), otherwise streaming/downloads exhaust your VPS bandwidth quickly.")
        cfg.vps_host = input("  Enter your VPS AdGuard WireGuard IP (optional — press Enter to configure later in Web UI): ").strip()
    elif mode == "adguard-local":
        print("\n--- AdGuard Home (Local on This Router) ---")
        print(">> Installer will automatically attempt to install the 'adguardhome' package on your router.")
        print(">> After install, open http://<ROUTER_IP>:3000 to set Web Port = 3000 and DNS Port = 5335,")
        print(">> then click 'Use this AdGuard' in Security -> DNS & Ad Blocking (Overview analytics load automatically!).")

    print("  Note: You can change your DNS anytime later from Security -> DNS & Ad Blocking.")
    return cfg


def prompt_tier_interactive() -> Optional[str]:
    """Prompt for the router hardware tier (same IDs as the GUI and --profile)."""
    print("\n=== Choose Router Hardware Tier ===")
    print("  1. Full               — >= 256 MB RAM / >= 64 MB Flash")
    print("  2. Core-Node (Lite)   — 128 MB RAM / 16 MB Flash")
    print("  3. Micro-Node         — 64 MB RAM / 8 MB Flash")
    mapping = {
        "1": "full", "2": "core-node", "3": "micro-node",
        "full": "full", "core-node": "core-node", "micro-node": "micro-node",
    }
    while True:
        try:
            raw = input("\nChoose tier [1-3, full/core-node/micro-node, or q to quit]: ").strip().lower()
        except (EOFError, KeyboardInterrupt):
            print()
            return None
        if raw in ("q", "quit", "exit"):
            return None
        if raw in mapping:
            return mapping[raw]
        print("Please enter 1, 2, 3, full, core-node, or micro-node.")


def select_features_for_tier_interactive(features: List[Feature], tier: str) -> Optional[List[Feature]]:
    """Tier-aware numbered feature checklist using compute_feature_state (same rules as the GUI)."""
    for f in features:
        chk, _locked, _badge = compute_feature_state(tier, f)
        f.enabled = chk
    while True:
        print(f"\n=== Choose OpenHome OS Features — tier: {tier} ===")
        print("Locked rows follow the tier rules. Type numbers (e.g. '6,9') to toggle optional features,")
        print("press Enter to continue, 'all' for every optional feature, 'min' to reset tier defaults, or 'q' to quit.\n")
        for i, f in enumerate(features, 1):
            chk, locked, badge = compute_feature_state(tier, f)
            mark = "[ ]" if badge == "EXCLUDED" else ("[x]" if f.enabled else "[ ]")
            lock_tag = " (locked)" if locked else ""
            print(f"  {i:2d}. {mark} [{badge}] {f.label}{lock_tag}")
            print(f"      {f.description}")
        try:
            ans = input("\n> ").strip().lower()
        except (EOFError, KeyboardInterrupt):
            print()
            return None
        if ans == "":
            return features
        if ans in ("q", "quit", "exit"):
            return None
        if ans == "all":
            for f in features:
                chk, locked, badge = compute_feature_state(tier, f)
                if not locked and badge != "EXCLUDED":
                    f.enabled = True
            continue
        if ans in ("min", "none", "reset"):
            for f in features:
                chk, _locked, _badge = compute_feature_state(tier, f)
                f.enabled = chk
            continue
        for tok in re.split(r"[\s,]+", ans):
            if not tok.isdigit():
                print(f"Ignored invalid token: {tok}")
                continue
            num = int(tok)
            if 1 <= num <= len(features):
                f = features[num - 1]
                _chk, locked, badge = compute_feature_state(tier, f)
                if locked or badge == "EXCLUDED":
                    print(f"  '{f.label}' is {badge.lower()} on tier {tier} and cannot be toggled.")
                else:
                    f.enabled = not f.enabled
            else:
                print(f"Number out of range: {num}")


def prompt_ssh_credentials(user: str, host: str) -> Callable[[], str]:
    """Prompt for key/agent or password SSH auth; returns the password callback for RouterSession.connect."""
    print("\n=== SSH Authentication ===")
    print("  Press Enter to use SSH key/agent (recommended), or type 'password' to enter a password.")
    try:
        choice = input("SSH auth [key/agent default, or 'password']: ").strip().lower()
    except (EOFError, KeyboardInterrupt):
        print()
        choice = ""
    if choice in ("p", "pass", "password"):
        try:
            pw = getpass.getpass(f"SSH password for {user}@{host} (Enter if blank): ")
        except (EOFError, KeyboardInterrupt):
            pw = ""
        return lambda: pw

    def _fallback() -> str:
        try:
            return getpass.getpass(f"SSH key/agent failed. Password for {user}@{host} (Enter if blank): ")
        except (EOFError, KeyboardInterrupt):
            return ""

    return _fallback


def gui_display_available() -> Tuple[bool, str]:
    """Return (available, reason). Checks for a display before Tk initialises."""
    if not _TK_OK:
        return False, "tkinter is not available in this Python"
    if sys.platform.startswith("linux") or "android" in sys.platform.lower() or os.environ.get("TERMUX_VERSION"):
        if os.environ.get("DISPLAY") or os.environ.get("WAYLAND_DISPLAY"):
            return True, ""
        return False, "no DISPLAY or WAYLAND_DISPLAY is set"
    return True, ""


def print_direct_cli_help() -> None:
    """Print examples for direct CLI flags (no prompts)."""
    print("\nDirect CLI flags (no prompts):")
    print("  python3 install_openhome_router.py --help")
    print("  python3 install_openhome_router.py --list-features")
    print("  python3 install_openhome_router.py --profile full --features all --host 192.168.1.1")
    print("  python3 install_openhome_router.py --profile core-node \\")
    print("      --features core_ui,client_monitor,dns_filtering --dry-run")
    print("  python3 install_openhome_router.py --profile micro-node \\")
    print("      --features core_ui,client_monitor --host 192.168.1.1 --yes")
    print("\nAdd --dry-run to preview, or --yes to skip the final confirmation.")


def print_headless_banner(reason: str = "") -> None:
    """Clean banner for Termux / headless terminals with no desktop display."""
    print("\n" + "=" * 68)
    print(" OpenHome OS Installer — Terminal / Headless Mode")
    print("=" * 68)
    if reason:
        print(f" Desktop window unavailable: {reason}.")
    else:
        print(" No graphical display was found, so the desktop window cannot open.")
    print(" This terminal can still install OpenHome OS:")
    print("")
    print("   1. Interactive CLI mode — guided prompts for router IP, SSH")
    print("      password or key, hardware tier, features, and DNS.")
    print("   2. Direct CLI flags — non-interactive / scripted installs:")
    print("        --profile full|core-node|micro-node")
    print("        --features <comma-separated feature IDs or 'all'>")
    print("        --help")
    print("")
    print(" Android Termux: to open the desktop window instead, install Termux:X11")
    print(" and run: export DISPLAY=:0")
    print("=" * 68)


def choose_headless_mode() -> str:
    """Ask what to do in a headless terminal. Returns 'interactive', 'flags', or 'quit'."""
    if not sys.stdin.isatty():
        return "flags"
    while True:
        try:
            ans = input("\nChoose mode [1 = Interactive CLI, 2 = Direct CLI flags, q = Quit]: ").strip().lower()
        except (EOFError, KeyboardInterrupt):
            print()
            return "quit"
        if ans in ("", "1", "interactive", "cli"):
            return "interactive"
        if ans in ("2", "flags", "direct"):
            return "flags"
        if ans in ("q", "quit", "exit"):
            return "quit"
        print("Please enter 1, 2, or q.")


def apply_dns_on_router(session: RouterSession, dns_cfg: DnsConfig, log_fn: Callable[[str], None], router_host: str = "") -> None:
    """Configure the selected DNS preset / NextDNS / AdGuard setup cleanly on the router."""
    if not dns_cfg or dns_cfg.mode == "isp":
        return
    if dns_cfg.mode == "nextdns" and dns_cfg.nd_profile:
        log_fn(f"Applying NextDNS profile ({dns_cfg.nd_profile}) + 10k quota-saver DNS cache + failover...")
        payload = {
            "active": 1,
            "accounts": [
                {
                    "label": dns_cfg.nd_label or "Home",
                    "profile": dns_cfg.nd_profile,
                    "api_key": dns_cfg.nd_api_key or "",
                }
            ],
        }
        cred_json = json.dumps(payload)
        remote_cred = "cat > /etc/nextdns-overview.cred && chmod 600 /etc/nextdns-overview.cred"
        rc, _, err = session.run(remote_cred, stdin_bytes=(cred_json + "\n").encode("utf-8"), timeout=20)
        if rc != 0:
            log_fn(f"!! Could not write /etc/nextdns-overview.cred: {err.strip()}")
            return
        rc2, out2, err2 = session.run("ubus call openhome dns_apply '{\"preset\":\"nextdns\"}'", timeout=60)
        ok2 = False
        try:
            ok2 = bool(json.loads(out2).get("ok"))
        except Exception:
            ok2 = '"ok":true' in out2.replace(" ", "")
        if rc2 == 0 and ok2:
            log_fn("NextDNS active with 10,000-entry dnsmasq quota-saver cache, auto-failover, and Overview analytics.")
        else:
            log_fn(f"!! NextDNS saved; apply from Security -> DNS & Ad Blocking ({(err2 or out2).strip()}).")
        return

    if dns_cfg.mode in ("adguard", "cloudflare", "quad9"):
        log_fn(f"Enabling {dns_cfg.mode} DNS + loop-free failover...")
        rc, out, err = session.run(
            f"ubus call openhome dns_apply {shlex.quote(json.dumps({'preset': dns_cfg.mode}))}",
            timeout=90,
        )
        ok_p = False
        try:
            ok_p = bool(json.loads(out).get("ok"))
        except Exception:
            ok_p = '"ok":true' in out.replace(" ", "")
        if rc == 0 and ok_p:
            log_fn(f"DNS set to {dns_cfg.mode} cleanly.")
        else:
            log_fn(f"!! Could not auto-enable {dns_cfg.mode} now ({(err or out).strip()}). Set it in Security -> DNS & Ad Blocking.")
        return

    if dns_cfg.mode == "adguard-local":
        log_fn("Checking / installing 'adguardhome' package on router...")
        install_cmd = (
            "if command -v AdGuardHome >/dev/null 2>&1 || [ -x /opt/AdGuardHome/AdGuardHome ]; then "
            "echo ALREADY_INSTALLED; "
            "elif command -v apk >/dev/null 2>&1; then "
            "apk update >/dev/null 2>&1 && apk add adguardhome 2>&1; "
            "elif command -v opkg >/dev/null 2>&1; then "
            "opkg update >/dev/null 2>&1 && opkg install adguardhome 2>&1; "
            "fi; "
            "if [ -x /etc/init.d/adguardhome ]; then /etc/init.d/adguardhome enable >/dev/null 2>&1; /etc/init.d/adguardhome restart >/dev/null 2>&1 || true; fi; "
            "(command -v AdGuardHome >/dev/null 2>&1 || [ -x /opt/AdGuardHome/AdGuardHome ]) && echo ADG_BIN_OK || echo ADG_BIN_MISSING"
        )
        _irc, iout, _ierr = session.run(install_cmd, timeout=180)
        admin_url = f"http://{router_host}:3000" if router_host else "http://127.0.0.1:3000"
        save_arg = json.dumps({"mode": "local", "port": 5335, "admin_url": admin_url})
        session.run(f"ubus call openhome adguard_home_save {shlex.quote(save_arg)}", timeout=20)
        if "ADG_BIN_OK" in iout:
            log_fn("AdGuard Home installed on router!")
            _rdy_rc, rdy_out, _ = session.run(
                "(grep -q 'port: 5335' /etc/adguardhome.yaml 2>/dev/null || "
                "(netstat -tuln 2>/dev/null || ss -tuln 2>/dev/null) | grep -q ':5335 ') "
                "&& echo ADG_5335_READY || echo ADG_NEEDS_WIZARD",
                timeout=15,
            )
            if "ADG_5335_READY" in rdy_out:
                rc2, out2, _ = session.run("ubus call openhome dns_apply '{\"preset\":\"adguard-home\"}'", timeout=30)
                ok_l = False
                try:
                    ok_l = bool(json.loads(out2).get("ok"))
                except Exception:
                    ok_l = '"ok":true' in out2.replace(" ", "")
                if ok_l:
                    log_fn(f"Local AdGuard Home enabled! Overview analytics & {admin_url} are ready.")
                    return
            log_fn(
                f"AdGuard Home is installed and waiting on {admin_url} (keeping normal DNS working until you finish its setup)! "
                "Open that URL -> set Web Port = 3000, DNS Port = 5335 -> then click 'Use this AdGuard' in Security -> DNS & Ad Blocking."
            )
        else:
            log_fn("!! 'adguardhome' package was not available in this firmware feed (low storage or custom build). You can still use AdGuard Ad-Blocking preset or NextDNS in Security -> DNS.")
        return

    if dns_cfg.mode == "adguard-vps":
        _rcw, wout, _ = session.run("uci -q show network | grep -E 'wg_vps.*allowed_ips' || true", timeout=10)
        if "0.0.0.0/0" in wout:
            log_fn("!! Warning: wg_vps currently has AllowedIPs=0.0.0.0/0 (all traffic!). Change AllowedIPs to only your VPS IP (/32) so streaming/downloads do not burn your free VPS bandwidth quota.")
        if dns_cfg.vps_host:
            log_fn("Saving AdGuard Home (VPS / WireGuard DNS-only) settings...")
            save_arg = json.dumps({"mode": "vps", "host": dns_cfg.vps_host, "port": 53})
            rc, out, err = session.run(f"ubus call openhome adguard_home_save {shlex.quote(save_arg)}", timeout=20)
            if rc == 0:
                log_fn("VPS AdGuard host saved. Configure DNS-only wg_vps in VPN & Tailscale, then activate under Security -> DNS & Ad Blocking (Overview analytics load automatically!).")
            else:
                log_fn(f"!! Could not save VPS AdGuard host: {(err or out).strip()}")
        else:
            log_fn("VPS AdGuard skipped for now — set your VPS IP anytime under Security -> DNS & Ad Blocking.")


# ===========================================================================
# Desktop GUI  (tkinter + ttk, Python standard library only)
# Windows / macOS / Linux.  Pure helpers first (no Tk needed, unit-testable),
# widgets second, wizard last.  The headless CLI paths never touch this code.
# ===========================================================================

try:  # tkinter is optional: without it (or without a display) the CLI is used.
    import tkinter as tk
    import tkinter.font as tkfont
    from tkinter import messagebox, ttk

    _TK_OK = True
except Exception:  # pragma: no cover - depends on the host Python build
    tk = tkfont = messagebox = ttk = None  # type: ignore[assignment]
    _TK_OK = False

OPENWRT_TOH_URL = "https://openwrt.org/toh/start"
SSH_CHECK_CMD = "df -h /overlay && free -m && cat /tmp/sysinfo/model"
WINDOW_TITLE = "OpenHome OS — OpenWrt Router Installer"
BTN_INSTALL_LOCKED = "Select Hardware Tier First"
BTN_INSTALL_READY = "Install OpenHome OS Now"

# --- Hardware tiers (labels contain NO router brand names) -----------------
GUI_TIERS: List[Dict[str, str]] = [
    {"id": "full", "label": "Full Tier  •  >= 256 MB RAM / >= 64 MB Flash",
     "desc": "All features & optional packages unlocked  •  full", "chip": "FULL",
     "accent": "tier_full", "tint": "tint_full", "chip_bg": "badge_required_bg", "chip_fg": "badge_required_fg"},
    {"id": "core-node", "label": "Core-Node (Lite)  •  128 MB RAM / 16 MB Flash",
     "desc": "Safe Lite subset + external/VPS DNS offload  •  core-node", "chip": "LITE",
     "accent": "tier_core", "tint": "tint_core", "chip_bg": "chip_core_bg", "chip_fg": "chip_core_fg"},
    {"id": "micro-node", "label": "Micro-Node  •  64 MB RAM / 8 MB Flash",
     "desc": "UI/UCI only + upstream DNS forwarding only  •  micro-node", "chip": "MINIMAL",
     "accent": "tier_micro", "tint": "tint_micro", "chip_bg": "badge_optional_bg", "chip_fg": "badge_optional_fg"},
]
TIER_IDS = tuple(t["id"] for t in GUI_TIERS)

TIER_CORE_LOCKED = frozenset({"core_ui", "client_monitor", "smart_connect", "wifi_schedule"})
TIER_CORE_ALLOWED = frozenset({
    "core_ui", "client_monitor", "smart_connect", "wifi_schedule", "dns_filtering", "adguard_lan",
    "qos_sqm", "traffic_monitor", "wireguard_vps", "network_tools_lite", "restore_guard", "auto_updater",
})
TIER_CORE_DEFAULT = frozenset({
    "core_ui", "client_monitor", "smart_connect", "wifi_schedule", "dns_filtering", "adguard_lan", "restore_guard",
})
TIER_MICRO_ALLOWED = frozenset({"core_ui", "client_monitor", "smart_connect", "wifi_schedule"})

# Display order per tier. `adguard-local` is hidden on 8-16 MB flash tiers.
TIER_DNS_ORDER: Dict[str, List[str]] = {
    "full": ["adguard", "nextdns", "quad9", "cloudflare", "adguard-local", "adguard-vps", "isp"],
    "core-node": ["adguard-vps", "nextdns", "adguard", "quad9", "cloudflare", "isp"],
    "micro-node": ["adguard-vps", "adguard", "quad9", "cloudflare", "isp"],
}
TIER_DNS_DEFAULT: Dict[str, str] = {"full": "adguard", "core-node": "adguard-vps", "micro-node": "adguard-vps"}
DNS_SHORT: Dict[str, Tuple[str, str]] = {
    "adguard": ("AdGuard Public DNS", "AD BLOCK"),
    "nextdns": ("NextDNS (Free Account)", "CUSTOM STATS"),
    "adguard-local": ("AdGuard Home (This Router)", "LOCAL HOSTED"),
    "adguard-vps": ("AdGuard Home (Free VPS + WG)", "VPS TUNNEL"),
    "quad9": ("Quad9 Security (9.9.9.9)", "SECURITY"),
    "cloudflare": ("Cloudflare Speed (1.1.1.1)", "FASTEST"),
    "isp": ("ISP Default DNS", "DEFAULT"),
}


def compute_feature_state(tier: str, feat: Feature) -> Tuple[bool, bool, str]:
    """Return (checked, locked, badge) for one feature on one tier.

    badge is REQUIRED | OPTIONAL | MINIMAL | EXCLUDED.
    `full` never pre-checks optional features: users opt in intentionally.
    """
    if tier == "micro-node":
        if feat.id in TIER_MICRO_ALLOWED:
            return True, True, "MINIMAL"
        return False, True, "EXCLUDED"
    if tier == "core-node":
        if feat.id not in TIER_CORE_ALLOWED:
            return False, True, "EXCLUDED"
        if feat.id in TIER_CORE_LOCKED:
            return True, True, "REQUIRED"
        return feat.id in TIER_CORE_DEFAULT, False, "OPTIONAL"
    if tier == "full":
        if feat.required:
            return True, True, "REQUIRED"
        return False, False, "OPTIONAL"
    raise ValueError(f"unknown tier: {tier!r}")


def tier_dns_modes(tier: str) -> List[str]:
    return list(TIER_DNS_ORDER[tier])


def tier_default_dns(tier: str) -> str:
    return TIER_DNS_DEFAULT[tier]


# --- Palettes (dark navy/cyan = default, light = auto when OS is light) ------
GUI_PALETTES: Dict[str, Dict[str, str]] = {
    "dark": {
        "bg": "#070d14", "panel": "#0c1621", "card": "#0f1c29", "card_sel": "#12263a",
        "card_hover": "#11202f", "card_dim": "#0a121b", "hover": "#183049",
        "fg": "#e2ecf5", "sub": "#93a4b8", "dim": "#6f8296", "muted": "#7dd3fc",
        "acc": "#22d3ee", "acc_brt": "#67e8f9", "acc_dim": "#1b7f99", "on_acc": "#04141a",
        "warn": "#f59e0b", "warn_hi": "#fbbf24", "warn_bg": "#1c1408", "on_warn": "#1a1000",
        "border": "#173247", "border_strong": "#3b7ea1", "focus": "#a5f3fc",
        "input_bg": "#08121b", "log_bg": "#060d14", "log_fg": "#7dd3fc",
        "disabled_bg": "#16222f", "disabled_fg": "#7a8ca0", "link": "#7dd3fc",
        "ok_bg": "#0d2a22", "err": "#f87171", "err_bg": "#2a1216", "err_fg": "#fca5a5",
        "tier_full": "#22c55e", "tier_core": "#22d3ee", "tier_micro": "#a855f7",
        "tint_full": "#0e2a1f", "tint_core": "#0b2b36", "tint_micro": "#1c1a36",
        "chip_bg": "#0b2b36", "chip_fg": "#67e8f9",
        "chip_core_bg": "#0b2b36", "chip_core_fg": "#67e8f9",
        "badge_required_bg": "#0f3a2a", "badge_required_fg": "#34d399",
        "badge_optional_bg": "#3a2a06", "badge_optional_fg": "#fbbf24",
        "badge_minimal_bg": "#0c2a4a", "badge_minimal_fg": "#60a5fa",
        "badge_excluded_bg": "#3f1d1d", "badge_excluded_fg": "#fca5a5",
        "backdrop": "#0b1220", "modal_bg": "#0c1621",
    },
    "light": {
        "bg": "#eef3f8", "panel": "#ffffff", "card": "#f4f7fb", "card_sel": "#e0f2fe",
        "card_hover": "#e8f1f8", "card_dim": "#eef1f4", "hover": "#d9e6f2",
        "fg": "#0f172a", "sub": "#475569", "dim": "#64748b", "muted": "#0369a1",
        "acc": "#0284c7", "acc_brt": "#0369a1", "acc_dim": "#38bdf8", "on_acc": "#ffffff",
        "warn": "#b45309", "warn_hi": "#92400e", "warn_bg": "#fffbeb", "on_warn": "#ffffff",
        "border": "#b8cadb", "border_strong": "#64748b", "focus": "#0284c7",
        "input_bg": "#ffffff", "log_bg": "#f1f5f9", "log_fg": "#0c4a6e",
        "disabled_bg": "#e2e8f0", "disabled_fg": "#64748b", "link": "#0369a1",
        "ok_bg": "#dcfce7", "err": "#b91c1c", "err_bg": "#fef2f2", "err_fg": "#991b1b",
        "tier_full": "#15803d", "tier_core": "#0369a1", "tier_micro": "#6d28d9",
        "tint_full": "#dcfce7", "tint_core": "#e0f2fe", "tint_micro": "#ede9fe",
        "chip_bg": "#e0f2fe", "chip_fg": "#0c4a6e",
        "chip_core_bg": "#cffafe", "chip_core_fg": "#155e75",
        "badge_required_bg": "#dcfce7", "badge_required_fg": "#166534",
        "badge_optional_bg": "#fef3c7", "badge_optional_fg": "#92400e",
        "badge_minimal_bg": "#dbeafe", "badge_minimal_fg": "#1e40af",
        "badge_excluded_bg": "#fee2e2", "badge_excluded_fg": "#991b1b",
        "backdrop": "#dbeafe", "modal_bg": "#ffffff",
    },
}
_PALETTES = GUI_PALETTES
BACKDROP_ALPHA: Dict[str, float] = {"dark": 0.42, "light": 0.25}
_T: Dict[str, str] = dict(GUI_PALETTES["dark"])  # active palette (set by the wizard)
_FONT: Dict[str, tuple] = {}  # active fonts (set by the wizard)



def _mix(c1: str, c2: str, t: float) -> str:
    """Blend two #rrggbb colors; t=1 gives c1, t=0 gives c2 (used for the soft 'glow' edge of tier cards)."""
    a = [int(c1[i:i + 2], 16) for i in (1, 3, 5)]
    b = [int(c2[i:i + 2], 16) for i in (1, 3, 5)]
    return "#%02x%02x%02x" % tuple(int(round(x * t + y * (1 - t))) for x, y in zip(a, b))


def detect_system_theme() -> str:
    """'dark' or 'light'. OPENHOME_THEME=dark|light overrides auto-detection."""
    forced = os.environ.get("OPENHOME_THEME", "").strip().lower()
    if forced in ("dark", "light"):
        return forced

    def _out(cmd: List[str]) -> str:
        try:
            if not shutil.which(cmd[0]):
                return ""
            return subprocess.run(cmd, capture_output=True, text=True, timeout=2).stdout.strip().lower()
        except Exception:
            return ""

    try:
        if sys.platform.startswith("win"):
            import winreg  # type: ignore[import-not-found]

            key = winreg.OpenKey(winreg.HKEY_CURRENT_USER, r"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize")
            val, _t = winreg.QueryValueEx(key, "AppsUseLightTheme")
            return "light" if int(val) else "dark"
        if sys.platform == "darwin":
            return "dark" if _out(["defaults", "read", "-g", "AppleInterfaceStyle"]) == "dark" else "light"
        scheme = _out(["gsettings", "get", "org.gnome.desktop.interface", "color-scheme"])
        if "dark" in scheme:
            return "dark"
        if "light" in scheme:
            return "light"
        gtk = _out(["gsettings", "get", "org.gnome.desktop.interface", "gtk-theme"])
        if gtk:
            return "dark" if "dark" in gtk else "light"
        if "dark" in os.environ.get("GTK_THEME", "").lower():
            return "dark"
    except Exception:
        pass
    return "dark"


def _resolve_fonts(root) -> Dict[str, tuple]:
    fams = {f.lower(): f for f in tkfont.families(root)}

    def pick(*names: str) -> Optional[str]:
        for n in names:
            if n.lower() in fams:
                return fams[n.lower()]
        return None

    dflt = tkfont.nametofont("TkDefaultFont").actual("family")
    fixed = tkfont.nametofont("TkFixedFont").actual("family")
    if sys.platform.startswith("win"):
        ui = pick("Segoe UI Variable Text", "Segoe UI", "Tahoma") or dflt
        mono = pick("Cascadia Mono", "Consolas", "Courier New") or fixed
        k = 1.0
    elif sys.platform == "darwin":
        ui = dflt
        mono = pick("SF Mono", "Menlo", "Monaco") or fixed
        k = 1.2
    else:
        ui = pick("Inter", "Noto Sans", "Cantarell", "Ubuntu", "DejaVu Sans", "Liberation Sans") or dflt
        mono = pick("JetBrains Mono", "DejaVu Sans Mono", "Liberation Mono", "Noto Sans Mono", "Ubuntu Mono") or fixed
        k = 1.0

    def S(n: float) -> int:
        return max(8, int(round(n * k)))

    return {
        "title": (mono, S(17), "bold"), "brand": (mono, S(11), "bold"), "h2": (ui, S(12), "bold"),
        "body": (ui, S(10)), "body_b": (ui, S(10), "bold"),
        "small": (ui, S(9)), "small_b": (ui, S(9), "bold"),
        "badge": (mono, S(8), "bold"), "chip": (mono, S(8), "bold"),
        "mono": (mono, S(10)), "mono_b": (mono, S(10), "bold"), "mono_sm": (mono, S(9)),
    }


def _wheel_units(event) -> int:
    num = getattr(event, "num", None)
    if num == 4:
        return -3
    if num == 5:
        return 3
    d = getattr(event, "delta", 0)
    if not d:
        return 0
    if sys.platform == "darwin":  # small deltas, already scaled by acceleration
        return -max(-6, min(6, int(d))) or (-1 if d > 0 else 1)
    u = int(-d / 120 * 3)
    return u if u else (-1 if d > 0 else 1)


if _TK_OK:

    def paint_tree(w, bg: str) -> None:
        """Recolor a widget subtree's background (skips children flagged _keep_bg)."""
        for ch in w.winfo_children():
            if getattr(ch, "_keep_bg", False):
                continue
            if isinstance(ch, Glyph):
                ch.set_bg(bg)
            elif isinstance(ch, (tk.Frame, tk.Label, tk.Canvas)):
                ch.configure(bg=bg)
            paint_tree(ch, bg)

    def bind_tree(w, seq: str, fn) -> None:
        w.bind(seq, fn, add="+")
        for ch in w.winfo_children():
            if not getattr(ch, "_keep_events", False):
                bind_tree(ch, seq, fn)

    def _pointer_inside(widget, event) -> bool:
        w = widget.winfo_containing(event.x_root, event.y_root)
        return w is not None and (str(w) == str(widget) or str(w).startswith(str(widget) + "."))

    class WrapLabel(tk.Label):
        """Left-aligned label that re-wraps to its allocated width (never clips text)."""

        def __init__(self, master, text: str = "", font: str = "small", fg: str = "sub", bg: Optional[str] = None, pad: int = 0, **kw):
            super().__init__(master, text=text, font=_FONT[font], fg=_T[fg], bg=bg or master.cget("bg"),
                             justify="left", anchor="w", **kw)
            self._pad = pad
            self.bind("<Configure>", self._on_cfg)

        def _on_cfg(self, e) -> None:
            w = max(120, e.width - self._pad - 10)  # 10px = label padx + focus-ring inset
            if abs(int(float(str(self.cget("wraplength")) or 0)) - w) > 2:
                self.configure(wraplength=w)

    class Glyph(tk.Canvas):
        """Custom checkbox / radio mark: identical on every OS (native widgets ignore colors on macOS)."""

        def __init__(self, master, kind: str = "check", size: int = 18, accent: str = "acc"):
            super().__init__(master, width=size, height=size, highlightthickness=0, bd=0, bg=master.cget("bg"))
            self.kind, self.size, self.accent = kind, size, accent
            self.checked, self.mode = False, "normal"
            self._draw()

        def set_bg(self, bg: str) -> None:
            self.configure(bg=bg)
            self._draw()

        def set_state(self, checked: bool, mode: str = "normal") -> None:
            self.checked, self.mode = checked, mode
            self._draw()

        def _draw(self) -> None:
            self.delete("all")
            s, p = self.size, 2
            if self.mode == "excluded":
                outline, fill = _T["dim"], ""
            elif self.checked:
                fill = _T[self.accent] if self.mode == "normal" else _T["acc_dim"]
                outline = fill
            else:
                outline = _T[self.accent] if self.accent != "acc" else _T["border_strong"]
                fill = _T["input_bg"]
            if self.kind == "check":
                self.create_rectangle(p, p, s - p, s - p, outline=outline, fill=fill, width=2)
                if self.checked and self.mode != "excluded":
                    self.create_line(s * .27, s * .53, s * .43, s * .70, s * .75, s * .32,
                                     fill=_T["on_acc"], width=2, capstyle="round", joinstyle="round")
            else:
                self.create_oval(p, p, s - p, s - p, outline=outline, fill=_T["input_bg"] if not self.checked else "", width=2)
                if self.checked:
                    q = s * .30
                    self.create_oval(q, q, s - q, s - q, outline=outline, fill=fill)

    class FlatButton(tk.Label):
        """Colored, keyboard-focusable button (tk.Button ignores bg/fg on macOS)."""

        _VARIANTS = {
            "primary": ("acc", "on_acc", "acc_brt"),
            "secondary": ("card", "fg", "hover"),
            "warn": ("warn", "on_warn", "warn_hi"),
            "ghost": ("panel", "muted", "card"),
            "outline": ("card", "acc_brt", "hover"),
        }

        def __init__(self, master, text: str, command: Optional[Callable[[], None]] = None,
                     variant: str = "secondary", font: str = "body_b", padx: int = 14, pady: int = 7):
            super().__init__(master, text=text, font=_FONT[font], padx=padx, pady=pady, bd=0,
                             cursor="hand2", takefocus=1, highlightthickness=2)
            self._keep_bg = True
            self.command, self.variant = command, variant
            self.enabled, self._hover, self._down = True, False, False
            self.bind("<Enter>", lambda _e: self._set_hover(True))
            self.bind("<Leave>", lambda _e: self._set_hover(False))
            self.bind("<ButtonPress-1>", self._press)
            self.bind("<ButtonRelease-1>", self._release)
            self.bind("<Return>", self._invoke)
            self.bind("<space>", self._invoke)
            self.bind("<FocusIn>", lambda _e: self._paint())
            self.bind("<FocusOut>", lambda _e: self._paint())
            self._paint()

        def update_button(self, text: Optional[str] = None, enabled: Optional[bool] = None, variant: Optional[str] = None) -> None:
            if text is not None:
                self.configure(text=text)
            if enabled is not None:
                self.enabled = enabled
            if variant is not None:
                self.variant = variant
            self._paint()

        def _paint(self) -> None:
            bgk, fgk, hik = self._VARIANTS[self.variant]
            try:
                parent_bg = self.master.cget("bg")
            except Exception:
                parent_bg = _T["bg"]
            ring = {"secondary": _T["border"], "outline": _T["acc"]}.get(self.variant, parent_bg)
            if not self.enabled:
                self.configure(bg=_T["disabled_bg"], fg=_T["disabled_fg"], cursor="arrow", takefocus=0,
                               highlightbackground=_T["disabled_bg"], highlightcolor=_T["disabled_bg"])
                return
            bg = _T[hik] if (self._hover or self._down) else _T[bgk]
            self.configure(bg=bg, fg=_T[fgk], cursor="hand2", takefocus=1,
                           highlightbackground=ring, highlightcolor=_T["focus"])

        def _set_hover(self, on: bool) -> None:
            self._hover = on
            if not on:
                self._down = False
            self._paint()

        def _press(self, _e) -> None:
            if self.enabled:
                self._down = True
                self.focus_set()
                self._paint()

        def _release(self, e) -> None:
            was = self._down
            self._down = False
            self._paint()
            if was and self.enabled and 0 <= e.x <= self.winfo_width() and 0 <= e.y <= self.winfo_height():
                self._invoke()

        def _invoke(self, _e=None) -> None:
            if self.enabled and self.command:
                self.command()

    def make_field(master, var, width: int = 18, show: str = "", mono: bool = True, readonly: bool = False):
        """Bordered text input whose border lights up on focus. Returns (frame, entry)."""
        box = tk.Frame(master, bg=_T["border"], bd=0, highlightthickness=0)
        ent = tk.Entry(box, textvariable=var, width=width, show=show, font=_FONT["mono" if mono else "body"],
                       bg=_T["input_bg"], fg=_T["acc_brt"], insertbackground=_T["acc_brt"], relief="flat", bd=0,
                       highlightthickness=0, disabledbackground=_T["input_bg"], disabledforeground=_T["dim"],
                       readonlybackground=_T["input_bg"], selectbackground=_T["acc"], selectforeground=_T["on_acc"])
        ent.pack(fill="x", padx=1, pady=1, ipady=5, ipadx=6)
        ent.bind("<FocusIn>", lambda _e: box.configure(bg=_T["acc_brt"]), add="+")
        ent.bind("<FocusOut>", lambda _e: box.configure(bg=_T["border"]), add="+")
        if readonly:
            ent.configure(state="readonly")
            ent._always_ro = True  # type: ignore[attr-defined]
            ent.bind("<FocusIn>", lambda _e: ent.select_range(0, "end"), add="+")
        return box, ent

    def make_panel(master, pad: int = 14, bg_key: str = "panel", border_key: str = "border"):
        # highlightcolor == highlightbackground so a panel never flashes the OS-default (black) focus ring
        return tk.Frame(master, bg=_T[bg_key], highlightbackground=_T[border_key], highlightcolor=_T[border_key],
                        highlightthickness=1, bd=0, padx=pad, pady=pad)

    def make_link(master, text: str, url: str, font: str = "small", bg: Optional[str] = None, opener=None):
        lbl = tk.Label(master, text=text, font=_FONT[font] + ("underline",), fg=_T["link"],
                       bg=bg or master.cget("bg"), cursor="hand2", takefocus=1, anchor="w", justify="left")
        go = lambda _e=None: (opener or (lambda u: None))(url)  # noqa: E731
        lbl.bind("<Button-1>", go)
        lbl.bind("<Return>", go)
        lbl.bind("<space>", go)
        return lbl

    def make_icon(master, kind: str, bg: Optional[str] = None):
        """Small outline icon drawn on a canvas ('tree' for features, 'shield' for DNS)."""
        c = tk.Canvas(master, width=52, height=46, bg=bg or master.cget("bg"), highlightthickness=0, bd=0)
        a = _T["acc"]
        if kind == "tree":
            c.create_rectangle(4, 17, 16, 29, outline=a, width=2)
            c.create_line(16, 23, 26, 23, fill=a, width=2)
            c.create_line(26, 10, 26, 36, fill=a, width=2)
            c.create_line(26, 10, 34, 10, fill=a, width=2)
            c.create_line(26, 36, 34, 36, fill=a, width=2)
            c.create_rectangle(34, 4, 48, 16, outline=a, width=2)
            c.create_rectangle(34, 30, 48, 42, outline=a, width=2)
        else:
            c.create_polygon(26, 3, 44, 10, 44, 24, 26, 43, 8, 24, 8, 10, outline=a, fill="", width=2, joinstyle="round")
            c.create_text(26, 21, text="DNS", fill=a, font=_FONT["badge"])
        return c

    class StepItem(tk.Frame):
        """One row of the sidebar stepper: status circle + connector line + 3 text lines. Click = jump to section."""

        def __init__(self, master, top: str, title: str, on_click: Callable[[], None], last: bool = False):
            super().__init__(master, bg=_T["panel"], cursor="hand2", takefocus=1, highlightthickness=1,
                             highlightbackground=_T["panel"], highlightcolor=_T["focus"], bd=0)
            self.kind, self.last, self._on_click = "pending", last, on_click
            self.cv = tk.Canvas(self, width=28, height=1, bg=_T["panel"], highlightthickness=0, bd=0)
            self.cv.pack(side="left", fill="y")
            txt = tk.Frame(self, bg=_T["panel"])
            txt.pack(side="left", fill="x", expand=True, padx=(8, 0), pady=(0, 14))
            self.top_lbl = tk.Label(txt, text=top, font=_FONT["small"], anchor="w", bg=_T["panel"])
            self.title_lbl = tk.Label(txt, text=title, font=_FONT["body_b"], anchor="w", bg=_T["panel"])
            self.status_lbl = tk.Label(txt, text="Pending", font=_FONT["small"], anchor="w", justify="left", wraplength=170, bg=_T["panel"])
            for w in (self.top_lbl, self.title_lbl, self.status_lbl):
                w.pack(fill="x")
            self.cv.bind("<Configure>", lambda _e: self._draw())
            bind_tree(self, "<Button-1>", self._click)
            for seq in ("<Return>", "<space>"):
                self.bind(seq, self._click)
            self.set_status("pending", "Pending")

        def _click(self, _e=None) -> None:
            if self.kind != "disabled":
                self._on_click()

        def set_status(self, kind: str, text: str) -> None:
            self.kind = kind
            self.status_lbl.configure(text=text)
            dis = kind == "disabled"
            self.configure(cursor="arrow" if dis else "hand2")
            self.top_lbl.configure(fg=_T["dim"] if dis else _T["sub"])
            self.title_lbl.configure(fg=_T["dim"] if dis else _T["fg"])
            self.status_lbl.configure(fg={"active": _T["acc_brt"], "done": _T["tier_full"], "error": _T["err"]}.get(kind, _T["dim"]))
            self._draw()

        def _draw(self) -> None:
            cv, k = self.cv, self.kind
            cv.delete("all")
            h = max(cv.winfo_height(), 30)
            cx, cy, r = 14, 12, 8
            if not self.last:
                cv.create_line(cx, cy + r + 3, cx, h, fill=_T["border_strong"] if k == "done" else _T["border"], width=2)
            if k == "active":
                cv.create_oval(cx - r - 3, cy - r - 3, cx + r + 3, cy + r + 3, outline=_T["acc_dim"], width=1)
                cv.create_oval(cx - r + 2, cy - r + 2, cx + r - 2, cy + r - 2, fill=_T["acc"], outline=_T["acc"])
            elif k == "done":
                cv.create_oval(cx - r, cy - r, cx + r, cy + r, fill=_T["tier_full"], outline=_T["tier_full"])
                cv.create_line(cx - 4, cy, cx - 1, cy + 3, cx + 4, cy - 3, fill=_T["on_acc"], width=2,
                               capstyle="round", joinstyle="round")
            elif k == "error":
                cv.create_oval(cx - r, cy - r, cx + r, cy + r, fill=_T["err"], outline=_T["err"])
                cv.create_text(cx, cy, text="!", fill=_T["on_acc"], font=_FONT["small_b"])
            else:
                cv.create_oval(cx - r + 1, cy - r + 1, cx + r - 1, cy + r - 1, outline=_T["dim"], width=2)

    class ChoiceCard(tk.Frame):
        """Selectable radio-style card (hardware tiers and DNS modes).

        Tier cards pass accent/tint/chip so each tier has its own color: the border is a softened accent
        when idle, full accent + tinted background when selected.
        """

        def __init__(self, master, key: str, title: str, desc: str, tag: str,
                     on_pick: Callable[[str], None], on_nav: Optional[Callable[[str, int], None]] = None,
                     accent: str = "acc", tint: str = "card_sel",
                     chip: Tuple[str, str] = ("badge_required_bg", "badge_required_fg")):
            self.accent, self.tint, self.colored = accent, tint, accent != "acc"
            super().__init__(master, bg=_T["card"], highlightbackground=self._edge(False), highlightcolor=_T["focus"],
                             highlightthickness=2, bd=0, takefocus=1, cursor="hand2")
            self.key, self.selected, self._on_pick, self._on_nav = key, False, on_pick, on_nav
            top = tk.Frame(self, bg=_T["card"])
            top.pack(fill="x", padx=12, pady=(10, 0))
            self.tag_lbl = tk.Label(top, text=tag, font=_FONT["badge"], padx=7, pady=1, bg=_T[chip[0]], fg=_T[chip[1]])
            self.tag_lbl._keep_bg = True  # type: ignore[attr-defined]
            self.tag_lbl.pack(side="right", padx=(8, 0))
            self.glyph = Glyph(top, "radio", accent=accent)
            self.glyph.pack(side="left")
            self.title_lbl = WrapLabel(top, title, font="body_b", fg="fg", pad=0)
            self.title_lbl.pack(side="left", fill="x", expand=True, padx=(10, 0))
            self.desc_lbl = WrapLabel(self, desc, font="small", fg="sub", pad=0)
            self.desc_lbl.pack(fill="x", padx=(40, 12), pady=(2, 10))
            bind_tree(self, "<Button-1>", self._click)
            bind_tree(self, "<Enter>", lambda _e: self._hover(True))
            bind_tree(self, "<Leave>", lambda e: self._hover(False) if not _pointer_inside(self, e) else None)
            for seq in ("<Return>", "<space>"):
                self.bind(seq, self._click)
            self.bind("<Left>", lambda _e: self._nav(-1))
            self.bind("<Up>", lambda _e: self._nav(-1))
            self.bind("<Right>", lambda _e: self._nav(1))
            self.bind("<Down>", lambda _e: self._nav(1))

        def _edge(self, sel: bool) -> str:
            if sel:
                return _T[self.accent]
            return _mix(_T[self.accent], _T["card"], 0.55) if self.colored else _T["border"]

        def _nav(self, d: int) -> None:
            if self._on_nav:
                self._on_nav(self.key, d)

        def _click(self, _e=None) -> None:
            self.focus_set()
            self._on_pick(self.key)

        def _hover(self, on: bool) -> None:
            if self.selected:
                return
            bg = _T["card_hover"] if on else _T["card"]
            self.configure(bg=bg)
            paint_tree(self, bg)

        def set_selected(self, sel: bool) -> None:
            self.selected = sel
            bg = _T[self.tint] if sel else _T["card"]
            self.configure(bg=bg, highlightbackground=self._edge(sel))
            paint_tree(self, bg)
            self.glyph.set_state(sel)
            self.title_lbl.configure(fg=_T[self.accent] if (sel and self.colored) else (_T["acc_brt"] if sel else _T["fg"]))

    class FeatureRow(tk.Frame):
        """One feature card: checkbox, label, state badge, description."""

        def __init__(self, master, feat: Feature, on_toggle: Callable[[str, bool], None]):
            super().__init__(master, bg=_T["card"], highlightbackground=_T["border"], highlightcolor=_T["focus"],
                             highlightthickness=1, bd=0, takefocus=1)
            self.feat, self._on_toggle = feat, on_toggle
            self.checked, self.locked, self.badge = False, True, "OPTIONAL"
            top = tk.Frame(self, bg=_T["card"])
            top.pack(fill="x", padx=12, pady=(9, 0))
            self.badge_lbl = tk.Label(top, text="OPTIONAL", font=_FONT["badge"], padx=7, pady=1)
            self.badge_lbl._keep_bg = True  # type: ignore[attr-defined]
            self.badge_lbl.pack(side="right", padx=(8, 0))
            self.glyph = Glyph(top, "check")
            self.glyph.pack(side="left")
            self.title_lbl = WrapLabel(top, feat.label, font="body_b", fg="fg")
            self.title_lbl.pack(side="left", fill="x", expand=True, padx=(10, 0))
            self.desc_lbl = WrapLabel(self, feat.description, font="small", fg="sub")
            self.desc_lbl.pack(fill="x", padx=(40, 12), pady=(2, 10))
            bind_tree(self, "<Button-1>", self._click)
            for seq in ("<Return>", "<space>"):
                self.bind(seq, self._click)

        def _click(self, _e=None) -> None:
            if not self.locked:
                self.focus_set()
                self._on_toggle(self.feat.id, not self.checked)

        def apply(self, checked: bool, locked: bool, badge: str) -> None:
            self.checked, self.locked, self.badge = checked, locked, badge
            excluded = badge == "EXCLUDED"
            bg = _T["card_dim"] if excluded else _T["card"]
            self.configure(bg=bg, cursor="arrow" if locked else "hand2", takefocus=0 if locked else 1,
                           highlightbackground=_T["acc_dim"] if (checked and not locked) else _T["border"])
            paint_tree(self, bg)
            self.glyph.set_state(checked, "excluded" if excluded else ("locked" if locked else "normal"))
            self.title_lbl.configure(fg=_T["dim"] if excluded else (_T["acc_brt"] if badge in ("REQUIRED", "MINIMAL") else _T["fg"]))
            self.desc_lbl.configure(fg=_T["dim"] if excluded else _T["sub"])
            k = badge.lower()
            self.badge_lbl.configure(text=badge, bg=_T[f"badge_{k}_bg"], fg=_T[f"badge_{k}_fg"])

    class ScrollPage(tk.Frame):
        """Vertically scrolling page; the inner frame always tracks the window width."""

        def __init__(self, master):
            super().__init__(master, bg=_T["bg"])
            self.canvas = tk.Canvas(self, bg=_T["bg"], highlightthickness=0, bd=0, yscrollincrement=28)
            self.vbar = ttk.Scrollbar(self, orient="vertical", command=self.canvas.yview, style="OH.Vertical.TScrollbar")
            self.canvas.configure(yscrollcommand=self.vbar.set)
            self.vbar.pack(side="right", fill="y")
            self.canvas.pack(side="left", fill="both", expand=True)
            self.inner = tk.Frame(self.canvas, bg=_T["bg"])
            self._win = self.canvas.create_window((0, 0), window=self.inner, anchor="nw")
            self.on_width: Optional[Callable[[int], None]] = None
            self.inner.bind("<Configure>", lambda _e: self.canvas.configure(scrollregion=self.canvas.bbox("all")))
            self.canvas.bind("<Configure>", self._on_canvas)

        def _on_canvas(self, e) -> None:
            self.canvas.itemconfigure(self._win, width=e.width)
            if self.on_width:
                self.on_width(e.width)

        def scroll(self, units: int) -> None:
            top, bottom = self.canvas.yview()
            if top <= 0.0 and bottom >= 1.0:
                return
            self.canvas.yview_scroll(units, "units")

        def scroll_top(self) -> None:
            self.canvas.yview_moveto(0)

        def see(self, widget) -> None:
            """Scroll so `widget` is at the top of the viewport."""
            self.update_idletasks()
            total = max(1, self.inner.winfo_height())
            y = widget.winfo_rooty() - self.inner.winfo_rooty()
            self.canvas.yview_moveto(max(0.0, (y - 8) / total))


def run_tkinter_wizard(features: List[Feature], bundle_dir: Path, prefill_host: str = "") -> Optional[int]:
    """
    Desktop installer window (tkinter/ttk, stdlib only).
    Returns the exit code, or None when tkinter / a display is unavailable
    (the caller then falls back to the curses / plain-text menu).
    """
    if not _TK_OK:
        return None
    gui_ok, _gui_reason = gui_display_available()
    if not gui_ok:
        return None
    import webbrowser

    if sys.platform.startswith("win"):  # crisp text on HiDPI Windows
        try:
            import ctypes

            try:
                ctypes.windll.shcore.SetProcessDpiAwareness(1)  # type: ignore[attr-defined]
            except Exception:
                ctypes.windll.user32.SetProcessDPIAware()  # type: ignore[attr-defined]
        except Exception:
            pass
    try:
        root = tk.Tk()
    except Exception:
        return None

    theme_name = detect_system_theme()
    _T.clear()
    _T.update(GUI_PALETTES[theme_name])
    _FONT.clear()
    _FONT.update(_resolve_fonts(root))

    root.title(WINDOW_TITLE)
    root.configure(bg=_T["bg"])
    sw, sh = root.winfo_screenwidth(), root.winfo_screenheight()
    min_w, min_h = min(960, max(640, sw - 20)), min(620, max(480, sh - 60))
    win_w = min(1240, max(min_w, sw - 60))
    win_h = min(820, max(min_h, sh - 90))
    root.geometry(f"{win_w}x{win_h}+{max(0, (sw - win_w) // 2)}+{max(0, (sh - win_h) // 3)}")
    root.minsize(min_w, min_h)

    style = ttk.Style(root)
    try:
        style.theme_use("clam")
    except tk.TclError:
        pass
    style.configure("OH.Vertical.TScrollbar", background=_T["border_strong"], troughcolor=_T["bg"], bordercolor=_T["bg"],
                    arrowcolor=_T["fg"], lightcolor=_T["border_strong"], darkcolor=_T["border_strong"], relief="flat")
    style.map("OH.Vertical.TScrollbar", background=[("active", _T["acc"])])
    style.configure("OH.Horizontal.TProgressbar", troughcolor=_T["card"], background=_T["acc"], bordercolor=_T["border"],
                    lightcolor=_T["acc"], darkcolor=_T["acc"])

    exit_code = {"code": 0}
    log_q: "queue.Queue[Tuple[str, object]]" = queue.Queue()
    state = {"busy": False, "log_open": False, "wide": None, "tier_row": None, "result_ok": None}
    after_ids: Dict[str, str] = {}

    tier_var = tk.StringVar(value="")  # intentionally empty: ALL tier cards start unselected
    dns_var = tk.StringVar(value="")
    cables_var = tk.BooleanVar(value=True)
    host_var = tk.StringVar(value=prefill_host or "192.168.1.1")
    pw_var = tk.StringVar(value="")
    nd_label_var, nd_prof_var, nd_key_var, vps_ip_var = (tk.StringVar(value="Home"), tk.StringVar(), tk.StringVar(), tk.StringVar())
    ssh_cmd_var = tk.StringVar(value=SSH_CHECK_CMD)
    summary_var = tk.StringVar(value="")
    feat_checked: Dict[str, bool] = {}

    def _open_url(url: str) -> None:
        try:
            webbrowser.open(url)
        except Exception:
            pass

    # ------------------------------------------------------------------ layout skeleton
    root.grid_rowconfigure(0, weight=1)
    root.grid_columnconfigure(2, weight=1)
    try:
        _brand_px = tkfont.Font(root=root, font=_FONT["brand"]).measure("[ OPENHOME OS ]")
        _btn_px = tkfont.Font(root=root, font=_FONT["badge"]).measure("Light") + 16
        side_w = max(256, min(320, _brand_px + _btn_px + 42))
    except Exception:
        side_w = 268
    side = tk.Frame(root, bg=_T["panel"], width=side_w)
    side.grid(row=0, column=0, sticky="ns")
    side.pack_propagate(False)
    tk.Frame(root, bg=_T["border"], width=1).grid(row=0, column=1, sticky="ns")
    main = tk.Frame(root, bg=_T["bg"])
    main.grid(row=0, column=2, sticky="nsew")
    main.grid_rowconfigure(0, weight=1)
    main.grid_columnconfigure(0, weight=1)
    page = ScrollPage(main)
    page.grid(row=0, column=0, sticky="nsew")
    body = page.inner
    PADX = 18

    # ---- Sidebar: brand, stepper (filled in below), project link, local-mode status ----------
    side_hdr = tk.Frame(side, bg=_T["panel"])
    side_hdr.pack(fill="x", padx=12, pady=(24, 0))
    side_hdr.grid_columnconfigure(0, weight=1)
    tk.Label(side_hdr, text="[ OPENHOME OS ]", font=_FONT["brand"], fg=_T["acc_brt"], bg=_T["panel"],
             anchor="w").grid(row=0, column=0, sticky="w")
    theme_state = {"name": theme_name}
    theme_btn = FlatButton(
        side_hdr,
        "Light" if theme_name == "dark" else "Dark",
        command=lambda: _apply_theme("light" if theme_state["name"] == "dark" else "dark"),
        variant="outline",
        font="badge",
        padx=6,
        pady=3,
    )
    theme_btn.grid(row=0, column=1, sticky="e", padx=(6, 0))
    theme_state["btn"] = theme_btn  # direct reference so _apply_theme can restyle the toggle itself
    WrapLabel(side, "OpenWrt Dashboard Installer", font="body", fg="sub", bg=_T["panel"]).pack(fill="x", padx=22, pady=(4, 0))
    tk.Frame(side, bg=_T["border"], height=1).pack(fill="x", pady=(18, 18))
    steps_box = tk.Frame(side, bg=_T["panel"])
    steps_box.pack(fill="x", padx=22)
    status_box = tk.Frame(side, bg=_T["panel"])
    status_box.pack(side="bottom", fill="x", padx=22, pady=(0, 20))
    for line in ("LOCAL MODE: 100% OFFLINE", "TELEMETRY: DISABLED", "FAILOVER: ACTIVE"):
        tk.Label(status_box, text=line, font=_FONT["mono_sm"], fg=_T["dim"], bg=_T["panel"], anchor="w").pack(fill="x", pady=1)
    tk.Frame(side, bg=_T["border"], height=1).pack(side="bottom", fill="x", pady=(0, 14))
    repo_box = tk.Frame(side, bg=_T["panel"])
    repo_box.pack(side="bottom", fill="x", padx=22, pady=(0, 14))
    make_link(repo_box, "View project on GitHub  ↗", GITHUB_REPO, font="small_b", bg=_T["panel"], opener=_open_url).pack(fill="x")
    WrapLabel(repo_box, "If you like it, please rate my project on GitHub!", font="small", fg="warn",
              bg=_T["panel"]).pack(fill="x", pady=(4, 0))

    # ---- Pre-install warning banner ----------------------------------------
    warn = tk.Frame(body, bg=_T["warn_bg"], highlightbackground=_T["warn"], highlightcolor=_T["warn"],
                    highlightthickness=2, bd=0, padx=18, pady=14)
    warn.pack(fill="x", padx=PADX, pady=(16, 10))
    warn.grid_columnconfigure(1, weight=1)
    ico = tk.Canvas(warn, width=28, height=26, bg=_T["warn_bg"], highlightthickness=0, bd=0)
    ico.create_polygon(14, 2, 26, 24, 2, 24, outline=_T["warn"], fill="", width=2, joinstyle="round")
    ico.create_text(14, 16, text="!", fill=_T["warn"], font=_FONT["body_b"])
    ico.grid(row=0, column=0, sticky="n", padx=(0, 10))
    WrapLabel(warn, "VERIFY ROUTER RAM & FLASH BEFORE INSTALLING", font="h2", fg="warn",
              bg=_T["warn_bg"]).grid(row=0, column=1, sticky="ew")
    chk_row = tk.Frame(warn, bg=_T["warn_bg"])
    chk_row.grid(row=1, column=0, columnspan=2, sticky="w", pady=(10, 0))
    tk.Label(chk_row, text="Check your router model on OpenWrt ToH:", font=_FONT["body"], fg=_T["fg"],
             bg=_T["warn_bg"]).pack(side="left")
    FlatButton(chk_row, "Open OpenWrt Table of Hardware  ↗", command=lambda: _open_url(OPENWRT_TOH_URL), variant="outline",
               font="small_b", padx=12, pady=5).pack(side="left", padx=(10, 0))
    tk.Label(warn, text="Run this SSH command on your router to check:", font=_FONT["body"], fg=_T["fg"],
             bg=_T["warn_bg"], anchor="w").grid(row=2, column=0, columnspan=2, sticky="w", pady=(12, 6))
    ssh_row = tk.Frame(warn, bg=_T["warn_bg"])
    ssh_row.grid(row=3, column=0, columnspan=2, sticky="ew")  # full width, own row: can never clip "model"
    ssh_row.grid_columnconfigure(0, weight=1)
    ssh_box, _ssh_ent = make_field(ssh_row, ssh_cmd_var, width=len(SSH_CHECK_CMD) + 3, readonly=True)
    _ssh_ent.configure(font=_FONT["mono_b"])
    ssh_box.grid(row=0, column=0, sticky="ew")
    copy_btn = FlatButton(ssh_row, "Copy Command", variant="outline", font="small_b", padx=14, pady=7)
    copy_btn.grid(row=0, column=1, padx=(8, 0))

    def _copy_ssh_cmd() -> None:
        try:
            root.clipboard_clear()
            root.clipboard_append(SSH_CHECK_CMD)
            root.update_idletasks()
        except tk.TclError:
            return
        copy_btn.update_button(text="Copied!", variant="primary")
        if "copy" in after_ids:
            try:
                root.after_cancel(after_ids["copy"])
            except Exception:
                pass

        def _reset() -> None:
            if root.winfo_exists():
                copy_btn.update_button(text="Copy Command", variant="outline")

        after_ids["copy"] = root.after(1500, _reset)

    copy_btn.command = _copy_ssh_cmd

    # ---- Step 1: hardware tier cards ----------------------------------------
    s1 = make_panel(body, pad=16)
    s1.pack(fill="x", padx=PADX, pady=(0, 10))
    tk.Label(s1, text="STEP 1 — CHOOSE ROUTER HARDWARE TIER", font=_FONT["body_b"], fg=_T["fg"], bg=_T["panel"]).pack(anchor="w")
    tk.Label(s1, text="Required to unlock Install — nothing is pre-selected", font=_FONT["small"], fg=_T["sub"],
             bg=_T["panel"]).pack(anchor="w", pady=(2, 10))
    tier_row = tk.Frame(s1, bg=_T["panel"])
    tier_row.pack(fill="x")
    tier_cards: Dict[str, ChoiceCard] = {}
    modal_state: Dict[str, object] = {"backdrop": None, "dialog": None, "cfg_bind": None, "esc_bind": None, "tid": None}
    blur_state: Dict[str, object] = {"capture_disabled": False}
    blur_err_seen: set[str] = set()

    TIER_MODAL_COPY: Dict[str, Tuple[str, str, str]] = {
        "full": (
            "Full Tier  —  >= 256 MB RAM / >= 64 MB Flash",
            "Best for modern routers with plenty of memory and storage for the full OpenHome OS experience: 3D metallic RJ45 Ports & Hardware, Live Connections, Timeline, Routing & Policy, Floor Plan, simplified QoS & CAKE, Client Monitor with dynamic Mesh Node hiding, DNS & Ad Blocking (3x2 presets), and full Day/Night desktop & mobile UI.",
            "Optional heavy packages (local AdGuard Home, USB sharing, VPN, SQM) stay unchecked until you choose them in Step 3.",
        ),
        "core-node": (
            "Core-Node (Lite)  —  128 MB RAM / 16 MB Flash",
            "Balanced setup for everyday 16 MB / 128 MB routers that keeps the modern OpenHome OS dashboard, 3D RJ45 Ports & Hardware, Live Connections, Timeline, Client Monitor, Mesh & Roaming, Wi-Fi Schedule, simplified DNS presets, and mobile icon-bar UI fast without overloading memory.",
            "Heavy local packages (local AdGuard Home, adblock-fast lists, minidlna, banip, mwan3, ttyd, OpenVPN, ksmbd) are omitted so your router stays safe from out-of-memory or flash exhaustion. Speed Test capped at 2 streams.",
        ),
        "micro-node": (
            "Micro-Node (Minimal)  —  64 MB RAM / 8 MB Flash",
            "Ultra-light setup for compact 8 MB / 64 MB routers acting as clean Wi-Fi/LAN access points or Mesh Nodes — keeps core Day/Night UI, 3D RJ45 status, Client Monitor, Mesh & Roaming (with duplicate-MAC auto-repair & instant ICMP reachability), and Wi-Fi Schedule.",
            "All heavy packages, local AdGuard Home, blocklists, QoS, traffic history, VPN, USB sharing, duplicate UI backups, and large PNG assets are omitted to fit safely inside 8 MB flash and 64 MB RAM. Speed Test capped at 1 stream.",
        ),
    }

    DNS_MODAL_DESC: Dict[str, str] = {
        "adguard": "Blocks most ads and trackers automatically for every device in your home with no account or extra hardware required.",
        "adguard-vps": "Sends only DNS lookups (not downloads or video streaming) to an external or cloud VPS running AdGuard Home over WireGuard, giving you full ad blocking with almost zero router RAM or flash usage.",
        "nextdns": "Cloud ad and tracker blocking with personal stats and a 10,000-entry router DNS cache to stretch the free monthly quota.",
        "adguard-local": "Runs AdGuard Home directly on the router (recommended only on Full Tier routers with plenty of flash and RAM).",
        "quad9": "Blocks known malware, phishing, and scam domains automatically.",
        "cloudflare": "Fast, private DNS forwarding without ad blocking.",
        "isp": "Uses your internet provider's standard DNS servers with no extra filtering.",
    }

    def _safe_capture_bbox(rx: int, ry: int, rw: int, rh: int):
        """Clamp the capture box to the screen so XGetImage never sees an invalid rect."""
        sw = max(1, root.winfo_screenwidth())
        sh = max(1, root.winfo_screenheight())
        cx0 = max(0, min(rx, sw - 1))
        cy0 = max(0, min(ry, sh - 1))
        cx1 = max(cx0 + 1, min(rx + rw, sw))
        cy1 = max(cy0 + 1, min(ry + rh, sh))
        if (cx1 - cx0) <= 1 or (cy1 - cy0) <= 1:
            return None
        return (cx0, cy0, cx1, cy1)

    def _capture_blurred_backdrop(rx: int, ry: int, rw: int, rh: int, cur_theme: str, bd_color: str):
        """Return a cached radial-gradient vignette PIL image once per theme (no X11 ImageGrab)."""
        return None

    vignette_cache: Dict[str, object] = {}

    def _get_vignette_photo(cur_theme: str, bd_color: str, rw: int, rh: int):
        """Generate and cache a radial-gradient vignette PhotoImage once per theme via Pillow (or None)."""
        cache_key = f"{cur_theme}:{bd_color}:{rw}x{rh}"
        cached = vignette_cache.get(cache_key)
        if cached is not None:
            return cached
        theme_png = vignette_cache.get(f"png:{cur_theme}:{bd_color}")
        try:
            import io
            from PIL import Image  # type: ignore[import-not-found]
            if theme_png is None:
                # Build compact radial-gradient alpha vignette once per theme (fast, zero X11 calls)
                gw, gh = 320, 200
                br = int(bd_color.lstrip("#")[0:2], 16)
                bg = int(bd_color.lstrip("#")[2:4], 16)
                bb = int(bd_color.lstrip("#")[4:6], 16)
                # Center slightly lighter tint, edges deeper vignette matching theme
                if cur_theme == "dark":
                    cr, cg, cb = min(255, br + 18), min(255, bg + 28), min(255, bb + 44)
                    er, eg, eb = max(0, br - 6), max(0, bg - 10), max(0, bb - 16)
                else:
                    cr, cg, cb = min(255, br + 14), min(255, bg + 8), min(255, bb + 2)
                    er, eg, eb = max(0, br - 42), max(0, bg - 34), max(0, bb - 18)
                base_img = Image.new("RGB", (gw, gh))
                px = base_img.load()
                cx, cy = (gw - 1) / 2.0, (gh - 1) / 2.0
                max_d = (cx * cx + cy * cy) ** 0.5
                for y in range(gh):
                    dy = (y - cy) / max_d
                    dy2 = dy * dy
                    for x in range(gw):
                        dx = (x - cx) / max_d
                        t = min(1.0, (dx * dx + dy2) ** 0.5)
                        t = t * t  # smooth radial falloff
                        px[x, y] = (
                            int(cr + (er - cr) * t),
                            int(cg + (eg - cg) * t),
                            int(cb + (eb - cb) * t),
                        )
                theme_png = base_img
                vignette_cache[f"png:{cur_theme}:{bd_color}"] = theme_png
            scaled = theme_png.resize((max(1, rw), max(1, rh)), Image.BILINEAR)
            buf = io.BytesIO()
            scaled.save(buf, format="PNG")
            photo = tk.PhotoImage(data=buf.getvalue())
            vignette_cache[cache_key] = photo
            return photo
        except Exception:
            return None

    def _close_tier_modal() -> None:
        dlg = modal_state.get("dialog")
        bd = modal_state.get("backdrop")
        cfg_id = modal_state.get("cfg_bind")
        esc_id = modal_state.get("esc_bind")
        modal_state["dialog"] = None
        modal_state["backdrop"] = None
        modal_state["cfg_bind"] = None
        modal_state["esc_bind"] = None
        modal_state["tid"] = None
        if cfg_id:
            try:
                root.unbind("<Configure>", cfg_id)
            except Exception:
                pass
        if esc_id:
            try:
                root.unbind("<Escape>", esc_id)
            except Exception:
                pass
        for w in (dlg, bd, root):
            if w is not None:
                try:
                    w.grab_release()
                except tk.TclError:
                    pass
                except Exception:
                    pass
        for w in (dlg, bd):
            if w is not None:
                try:
                    w.destroy()
                except Exception:
                    pass

    def _show_tier_modal(tid: str) -> None:
        _close_tier_modal()
        meta = next((x for x in GUI_TIERS if x.get("id") == tid), None) or {"id": tid}
        title_txt, summary_txt, omit_reason = TIER_MODAL_COPY.get(
            tid, (tid, "OpenHome OS hardware tier details.", ""))
        accent_hex = _T.get(meta.get("accent", ""), _T.get("acc", "#22d3ee"))
        tint_hex = _T.get(meta.get("tint", ""), _T.get("card", "#0f1c29"))
        chip_txt = meta.get("chip") or meta.get("badge") or tid.upper()
        chip_font = _FONT.get("chip") or _FONT.get("badge") or _FONT.get("small_b")
        chip_bg = _T.get(meta.get("chip_bg", ""), _T.get("panel", "#0c1621"))
        chip_fg = _T.get(meta.get("chip_fg", ""), _T.get("fg", "#e2ecf5"))

        root.update_idletasks()
        rx, ry = root.winfo_rootx(), root.winfo_rooty()
        rw, rh = max(400, root.winfo_width()), max(360, root.winfo_height())

        # Softer theme-aware scrim + cached radial-gradient vignette PhotoImage (no ImageGrab)
        cur_theme = theme_state["name"]
        bd_color = _T.get("backdrop", "#0b1220" if cur_theme == "dark" else "#dbeafe")
        bd_alpha = BACKDROP_ALPHA.get(cur_theme, 0.42 if cur_theme == "dark" else 0.25)
        vignette_photo = _get_vignette_photo(cur_theme, bd_color, rw, rh)

        backdrop = tk.Toplevel(root)
        backdrop.overrideredirect(True)
        backdrop.configure(bg=bd_color)
        backdrop.geometry(f"{rw}x{rh}+{rx}+{ry}")
        backdrop.transient(root)
        if vignette_photo is not None:
            bg_lbl = tk.Label(backdrop, image=vignette_photo, bd=0, bg=bd_color)
            bg_lbl.image = vignette_photo  # type: ignore[attr-defined]
            backdrop._bg_photo = vignette_photo  # type: ignore[attr-defined]
            bg_lbl.place(x=0, y=0, relwidth=1, relheight=1)
            bg_lbl.bind("<Button-1>", lambda _e: _close_tier_modal())
        try:
            backdrop.attributes("-alpha", bd_alpha)
        except tk.TclError:
            pass
        backdrop.bind("<Button-1>", lambda _e: _close_tier_modal())
        backdrop.bind("<Escape>", lambda _e: _close_tier_modal())
        backdrop.protocol("WM_DELETE_WINDOW", _close_tier_modal)

        # Centered opaque rounded modal card (radius=20 on tk.Canvas; zero sharp edges)
        dw = min(680, max(440, rw - 64))
        dh = min(600, max(380, rh - 64))
        dx = rx + (rw - dw) // 2
        dy = ry + (rh - dh) // 2
        cx_off = (rw - dw) // 2
        cy_off = (rh - dh) // 2

        key_color = "#010203"
        use_win_trans = False
        dialog = tk.Toplevel(root)
        dialog.overrideredirect(True)
        if sys.platform.startswith("win"):
            try:
                dialog.configure(bg=key_color)
                dialog.wm_attributes("-transparentcolor", key_color)
                use_win_trans = True
            except tk.TclError:
                use_win_trans = False
        if not use_win_trans:
            dialog.configure(bg=bd_color)
        dialog.geometry(f"{dw}x{dh}+{dx}+{dy}")
        dialog.transient(backdrop)
        dialog.lift()
        dialog.protocol("WM_DELETE_WINDOW", _close_tier_modal)

        card_canvas = tk.Canvas(
            dialog,
            width=dw,
            height=dh,
            bg=key_color if use_win_trans else bd_color,
            highlightthickness=0,
            bd=0,
        )
        card_canvas.pack(fill="both", expand=True)
        card_canvas.bind("<Button-1>", lambda _e: _close_tier_modal())

        def _round_rect_pts(x1: int, y1: int, x2: int, y2: int, r: int = 20) -> List[int]:
            return [
                x1 + r, y1, x2 - r, y1, x2, y1, x2, y1 + r,
                x2, y2 - r, x2, y2, x2 - r, y2, x1 + r, y2,
                x1, y2, x1, y2 - r, x1, y1 + r, x1, y1,
            ]

        # Subtle 2-step outer halo glow matching the active tier border color
        halo_outer_hex = _mix(accent_hex, bd_color, 0.22 if cur_theme == "dark" else 0.18)
        halo_inner_hex = _mix(accent_hex, bd_color, 0.48 if cur_theme == "dark" else 0.36)
        halo_outer_id = card_canvas.create_polygon(
            _round_rect_pts(1, 1, dw - 2, dh - 2, 24),
            smooth=True,
            fill="",
            outline=halo_outer_hex,
            width=4,
        )
        halo_inner_id = card_canvas.create_polygon(
            _round_rect_pts(4, 4, dw - 5, dh - 5, 22),
            smooth=True,
            fill="",
            outline=halo_inner_hex,
            width=3,
        )
        poly_id = card_canvas.create_polygon(
            _round_rect_pts(6, 6, dw - 7, dh - 7, 20),
            smooth=True,
            fill=_T["panel"],
            outline=accent_hex,
            width=2,
        )

        pad_in = 18
        inner = tk.Frame(card_canvas, bg=_T["panel"], bd=0)
        win_id = card_canvas.create_window(
            pad_in,
            pad_in,
            width=max(200, dw - 2 * pad_in),
            height=max(200, dh - 2 * pad_in),
            window=inner,
            anchor="nw",
        )
        modal_size = [dw, dh]

        # Footer (packed bottom first so button is always visible even on error)
        m_foot = tk.Frame(inner, bg=_T["card"], padx=20, pady=12, highlightbackground=_T["border"], highlightthickness=1)
        m_foot.pack(side="bottom", fill="x")
        tk.Label(m_foot, text="You can adjust optional features and DNS in Steps 3 & 4.",
                 font=_FONT.get("small", _FONT["body"]), fg=_T["sub"], bg=_T["card"]).pack(side="left")
        ok_btn = FlatButton(m_foot, "Got it / Continue", command=_close_tier_modal, variant="primary", padx=18, pady=7)
        ok_btn.pack(side="right")

        try:
            # Accent header bar
            hdr = tk.Frame(inner, bg=tint_hex, padx=20, pady=14)
            hdr.pack(fill="x")
            h_top = tk.Frame(hdr, bg=tint_hex)
            h_top.pack(fill="x")
            tk.Label(h_top, text=chip_txt, font=chip_font, bg=chip_bg,
                     fg=chip_fg, padx=8, pady=2).pack(side="left")
            tk.Label(h_top, text="Click outside or press Esc to close",
                     font=_FONT.get("small", _FONT["body"]),
                     fg=_T["dim"], bg=tint_hex).pack(side="right")
            WrapLabel(hdr, text=title_txt, font="h2", fg="fg", bg=tint_hex, pad=8).pack(fill="x", pady=(8, 2))
            WrapLabel(hdr, text=summary_txt, font="body", fg="sub", bg=tint_hex, pad=8).pack(fill="x")

            # Scrollable content body
            sp = ScrollPage(inner)
            sp.configure(bg=_T["panel"])
            sp.canvas.configure(bg=_T["panel"])
            sp.pack(fill="both", expand=True)
            mbody = sp.inner
            mbody.configure(bg=_T["panel"])

            def _modal_wheel(event) -> str:
                u = _wheel_units(event)
                if u:
                    sp.scroll(u)
                return "break"

            for _seq in ("<MouseWheel>", "<Button-4>", "<Button-5>"):
                dialog.bind(_seq, _modal_wheel)

            def _sec_title(txt: str, fg_key: str = "acc_brt") -> None:
                tk.Label(mbody, text=txt, font=_FONT.get("body_b", _FONT["body"]),
                         fg=_T.get(fg_key, _T["fg"]), bg=_T["panel"]).pack(
                    anchor="w", padx=20, pady=(14, 4))

            included_default: List[Feature] = []
            optional_avail: List[Feature] = []
            excluded: List[Feature] = []
            for f in features:
                chk, lck, _bdg = compute_feature_state(tid, f)
                if lck and not chk:
                    excluded.append(f)
                elif chk:
                    included_default.append(f)
                else:
                    optional_avail.append(f)

            _sec_title(f"Included by default ({len(included_default)})", "tier_full")
            for f in included_default:
                row = tk.Frame(mbody, bg=_T["card"], padx=12, pady=7, highlightbackground=_T["border"], highlightthickness=1)
                row.pack(fill="x", padx=20, pady=2)
                tk.Label(row, text=f"✓  {f.label}", font=_FONT.get("body_b", _FONT["body"]),
                         fg=_T["fg"], bg=_T["card"]).pack(anchor="w")
                WrapLabel(row, text=f.description, font="small", fg="sub", bg=_T["card"], pad=16).pack(fill="x", pady=(2, 0))

            # Default DNS & Ad-Blocking explanation
            def_dns = tier_default_dns(tid)
            dns_lbl, _dns_chip = DNS_SHORT.get(def_dns, (def_dns, ""))
            _sec_title("Default DNS & Ad-Blocking", "acc_brt")
            dbox = tk.Frame(mbody, bg=_T.get("tint_core", _T["card"]), padx=12, pady=8,
                            highlightbackground=_T["border_strong"], highlightthickness=1)
            dbox.pack(fill="x", padx=20, pady=2)
            tk.Label(dbox, text=dns_lbl, font=_FONT.get("body_b", _FONT["body"]),
                     fg=_T["fg"], bg=_T.get("tint_core", _T["card"])).pack(anchor="w")
            WrapLabel(dbox, text=DNS_MODAL_DESC.get(def_dns, "Pre-selected for this hardware tier; changeable in Step 4."),
                      font="small", fg="sub", bg=_T.get("tint_core", _T["card"]), pad=16).pack(fill="x", pady=(2, 0))

            if optional_avail:
                _sec_title(f"Optional extras you can turn on ({len(optional_avail)})", "muted")
                names = "  •  ".join(f.label for f in optional_avail)
                obox = tk.Frame(mbody, bg=_T["card"], padx=12, pady=7, highlightbackground=_T["border"], highlightthickness=1)
                obox.pack(fill="x", padx=20, pady=2)
                WrapLabel(obox, text=names, font="small", fg="sub", bg=_T["card"], pad=16).pack(fill="x")

            if excluded:
                _sec_title(f"Not included on this tier ({len(excluded)})", "badge_excluded_fg")
                ebox = tk.Frame(mbody, bg=_T.get("err_bg", _T["card"]), padx=12, pady=8,
                                highlightbackground=_T.get("err", _T["border"]), highlightthickness=1)
                ebox.pack(fill="x", padx=20, pady=(2, 16))
                WrapLabel(ebox, text=omit_reason, font="small", fg="err_fg",
                          bg=_T.get("err_bg", _T["card"]), pad=16).pack(fill="x", pady=(0, 6))
                en = "  •  ".join(f.label for f in excluded)
                WrapLabel(ebox, text=f"Omitted: {en}", font="small", fg="sub",
                          bg=_T.get("err_bg", _T["card"]), pad=16).pack(fill="x")
            else:
                tk.Frame(mbody, bg=_T["panel"], height=14).pack()
        except Exception as exc:
            err_msg = f"!! Tier details popup error for {tid}: {exc}"
            try:
                log_q.put(("log", err_msg))
            except Exception:
                print(err_msg, file=sys.stderr)
            WrapLabel(inner, text=f"Could not render full tier details ({exc}). Click 'Got it / Continue' or press Esc to close.",
                      font="body", fg="warn", bg=_T["panel"], pad=24).pack(fill="x", padx=20, pady=24)

        # Keep modal centered and rounded canvas synced if main window moves/resizes
        def _sync_modal(_e=None) -> None:
            if modal_state.get("backdrop") is None or modal_state.get("dialog") is None:
                return
            try:
                nx, ny = root.winfo_rootx(), root.winfo_rooty()
                nw, nh = max(400, root.winfo_width()), max(360, root.winfo_height())
                backdrop.geometry(f"{nw}x{nh}+{nx}+{ny}")
                ndw = min(680, max(440, nw - 64))
                ndh = min(600, max(380, nh - 64))
                ncx_off = (nw - ndw) // 2
                ncy_off = (nh - ndh) // 2
                dialog.geometry(f"{ndw}x{ndh}+{nx + ncx_off}+{ny + ncy_off}")
                if modal_size[0] != ndw or modal_size[1] != ndh:
                    modal_size[0], modal_size[1] = ndw, ndh
                    card_canvas.configure(width=ndw, height=ndh)
                    card_canvas.coords(halo_outer_id, *_round_rect_pts(1, 1, ndw - 2, ndh - 2, 24))
                    card_canvas.coords(halo_inner_id, *_round_rect_pts(4, 4, ndw - 5, ndh - 5, 22))
                    card_canvas.coords(poly_id, *_round_rect_pts(6, 6, ndw - 7, ndh - 7, 20))
                    card_canvas.itemconfigure(
                        win_id,
                        width=max(200, ndw - 2 * pad_in),
                        height=max(200, ndh - 2 * pad_in),
                    )
            except Exception:
                pass

        # When grab_set() is active, clicks outside dialog still arrive on dialog
        # with x_root/y_root outside dialog's bounding box; close only then.
        def _on_dialog_click(event) -> None:
            try:
                dw_cur, dh_cur = dialog.winfo_width(), dialog.winfo_height()
                if dw_cur <= 1 or dh_cur <= 1:
                    return
                x0 = dialog.winfo_rootx()
                y0 = dialog.winfo_rooty()
                x1 = x0 + dw_cur
                y1 = y0 + dh_cur
                if not (x0 <= event.x_root <= x1 and y0 <= event.y_root <= y1):
                    _close_tier_modal()
            except Exception:
                pass

        modal_state["backdrop"] = backdrop
        modal_state["dialog"] = dialog
        modal_state["tid"] = tid
        modal_state["cfg_bind"] = root.bind("<Configure>", _sync_modal, add="+")
        modal_state["esc_bind"] = root.bind("<Escape>", lambda _e: _close_tier_modal(), add="+")
        dialog.bind("<Button-1>", _on_dialog_click)
        dialog.bind("<Escape>", lambda _e: _close_tier_modal())
        dialog.bind("<Return>", lambda _e: _close_tier_modal())
        try:
            dialog.grab_set()
        except tk.TclError:
            pass
        try:
            dialog.focus_force()
            ok_btn.focus_set()
        except Exception:
            pass

    def _pick_tier(tid: str) -> None:
        if state["busy"]:
            return
        tier_var.set(tid)
        _on_tier_changed()
        _show_tier_modal(tid)

    def _nav_tier(tid: str, d: int) -> None:
        i = (TIER_IDS.index(tid) + d) % len(TIER_IDS)
        nxt = TIER_IDS[i]
        _pick_tier(nxt)
        tier_cards[nxt].focus_set()

    for t in GUI_TIERS:
        c = ChoiceCard(tier_row, t["id"], t["label"], t["desc"], t["chip"], _pick_tier, _nav_tier,
                       accent=t["accent"], tint=t["tint"], chip=(t["chip_bg"], t["chip_fg"]))
        c.set_selected(False)
        tier_cards[t["id"]] = c

    # ---- Step 2: router connection ----------------------------------------
    s2 = make_panel(body, pad=16)
    s2.pack(fill="x", padx=PADX, pady=(0, 10))
    tk.Label(s2, text="STEP 2 — ROUTER CONNECTION", font=_FONT["body_b"], fg=_T["fg"], bg=_T["panel"]).pack(anchor="w", pady=(0, 10))
    s2_body = tk.Frame(s2, bg=_T["panel"])
    s2_body.pack(fill="x")
    cab = tk.Frame(s2_body, bg=_T["panel"], cursor="hand2")
    cab_glyph = Glyph(cab, "check", accent="tier_full")
    cab_glyph.pack(side="left")
    cab_lbl = tk.Label(cab, text="LAN (PC <-> Router) & WAN cables connected", font=_FONT["body"],
                       fg=_T["fg"], bg=_T["panel"], cursor="hand2")
    cab_lbl.pack(side="left", padx=(10, 0))

    def _toggle_cables(_e=None) -> None:
        if state["busy"]:
            return
        cables_var.set(not cables_var.get())
        cab_glyph.set_state(cables_var.get())
        _update_stepper()

    cab_glyph.set_state(True)
    for w in (cab, cab_glyph, cab_lbl):
        w.bind("<Button-1>", _toggle_cables)
    cab_lbl.configure(takefocus=1)
    cab_lbl.bind("<space>", _toggle_cables)
    ip_grp = tk.Frame(s2_body, bg=_T["panel"])
    tk.Label(ip_grp, text="Router IP", font=_FONT["body"], fg=_T["fg"], bg=_T["panel"]).pack(side="left", padx=(0, 8))
    host_box, host_ent = make_field(ip_grp, host_var, width=15)
    host_box.pack(side="left")
    pw_grp = tk.Frame(s2_body, bg=_T["panel"])
    tk.Label(pw_grp, text="SSH Password", font=_FONT["body"], fg=_T["fg"], bg=_T["panel"]).pack(side="left", padx=(0, 8))
    pw_box, pw_ent = make_field(pw_grp, pw_var, width=14, show="•")
    pw_box.pack(side="left")
    pw_show_btn = FlatButton(pw_grp, "Show", variant="secondary", font="small_b", padx=10, pady=5)
    pw_show_btn.pack(side="left", padx=(6, 0))

    def _toggle_pw() -> None:
        hidden = pw_ent.cget("show") != ""
        pw_ent.configure(show="" if hidden else "•")
        pw_show_btn.update_button(text="Hide" if hidden else "Show")

    pw_show_btn.command = _toggle_pw
    tk.Label(s2, text="Leave the password blank for key-based login or a freshly flashed router.", font=_FONT["small"],
             fg=_T["dim"], bg=_T["panel"], anchor="w").pack(fill="x", pady=(8, 0))

    # ---- Workspace: features | DNS --------------------------------------------
    work = tk.Frame(body, bg=_T["bg"])
    work.pack(fill="x", padx=PADX, pady=(0, 8))
    left = make_panel(work, pad=16, border_key="acc_dim")
    right = make_panel(work, pad=16, border_key="acc_dim")

    # Features panel
    lh = tk.Frame(left, bg=_T["panel"])
    lh.pack(fill="x", pady=(0, 4))
    tk.Label(lh, text="Step 3 — Router Features", font=_FONT["h2"], fg=_T["fg"], bg=_T["panel"]).pack(side="left")
    btn_min = FlatButton(lh, "Minimal", variant="secondary", font="small", padx=10, pady=4)
    btn_min.pack(side="right", padx=(6, 0))
    btn_all = FlatButton(lh, "Select All", variant="secondary", font="small_b", padx=10, pady=4)
    btn_all.pack(side="right")
    legend = tk.Frame(left, bg=_T["panel"])
    legend.pack(fill="x", pady=(0, 8))
    for name, txt in (("required", "REQUIRED"), ("optional", "OPTIONAL"), ("minimal", "MINIMAL"), ("excluded", "EXCLUDED")):
        lb = tk.Label(legend, text=txt, font=_FONT["badge"], padx=6, pady=1, bg=_T[f"badge_{name}_bg"], fg=_T[f"badge_{name}_fg"])
        lb._keep_bg = True  # type: ignore[attr-defined]
        lb.pack(side="left", padx=(0, 6))
    feat_count_lbl = tk.Label(left, text="", font=_FONT["small_b"], fg=_T["acc_brt"], bg=_T["panel"], anchor="w")
    feat_count_lbl.pack(fill="x", pady=(0, 6))
    feat_hint = make_panel(left, pad=22, bg_key="card")
    make_icon(feat_hint, "tree").pack(pady=(2, 8))
    _fh = WrapLabel(feat_hint, "Select a hardware tier in Step 1 to load compatible features.", font="body", fg="sub", bg=_T["card"])
    _fh.configure(justify="center", anchor="center")
    _fh.pack(fill="x")
    feat_hint.pack(fill="x")
    feat_list = tk.Frame(left, bg=_T["panel"])
    feat_rows: Dict[str, FeatureRow] = {}

    # DNS panel
    tk.Label(right, text="Step 4 — Internet DNS & Ad Blocking", font=_FONT["h2"], fg=_T["fg"], bg=_T["panel"]).pack(anchor="w")
    WrapLabel(right, "Configure DNS & adblock handling. You can change it later in Security -> DNS & Ad Blocking.",
              font="small", fg="sub", bg=_T["panel"]).pack(fill="x", pady=(2, 8))
    dns_hint = make_panel(right, pad=22, bg_key="card")
    make_icon(dns_hint, "shield").pack(pady=(2, 8))
    _dh = WrapLabel(dns_hint, "Select a hardware tier in Step 1 to load DNS options.", font="body", fg="sub", bg=_T["card"])
    _dh.configure(justify="center", anchor="center")
    _dh.pack(fill="x")
    dns_hint.pack(fill="x")
    dns_list = tk.Frame(right, bg=_T["panel"])
    dns_note = WrapLabel(right, "Local AdGuard Home is hidden on this tier (not enough flash). "
                         "DNS filtering runs on an external VPS over WireGuard instead, routing DNS only.",
                         font="small", fg="muted", bg=_T["panel"])
    dns_extra = tk.Frame(right, bg=_T["bg"], highlightbackground=_T["acc"], highlightthickness=1, bd=0, padx=14, pady=12)
    dns_cards: Dict[str, ChoiceCard] = {}
    dns_desc = {k: d for k, _t2, d in DNS_OPTIONS}

    # ---- Result banner, log drawer, footer (pinned, outside the scrolling page) ----
    result = tk.Frame(main, bd=0, highlightthickness=2, padx=16, pady=10)
    result.grid_columnconfigure(0, weight=1)
    result_title = tk.Label(result, text="", font=_FONT["body_b"], anchor="w")
    result_title.grid(row=0, column=0, sticky="ew")
    result_msg = WrapLabel(result, "", font="small", fg="fg")
    result_msg.grid(row=1, column=0, sticky="ew", pady=(2, 0))
    result_btns = tk.Frame(result)
    result_btns.grid(row=0, column=1, rowspan=2, sticky="e", padx=(12, 0))

    drawer = tk.Frame(main, bg=_T["bg"], padx=PADX, pady=6)
    dh = tk.Frame(drawer, bg=_T["bg"])
    dh.pack(fill="x", pady=(0, 4))
    tk.Label(dh, text="Live install log", font=_FONT["small_b"], fg=_T["muted"], bg=_T["bg"]).pack(side="left")
    log_wrap = tk.Frame(drawer, bg=_T["border"])
    log_wrap.pack(fill="x")
    log_box = tk.Text(log_wrap, height=10, wrap="word", font=_FONT["mono_sm"], bg=_T["log_bg"], fg=_T["log_fg"],
                      insertbackground=_T["log_fg"], relief="flat", bd=0, highlightthickness=0, padx=10, pady=8, state="disabled",
                      selectbackground=_T["acc"], selectforeground=_T["on_acc"])
    log_sb = ttk.Scrollbar(log_wrap, orient="vertical", command=log_box.yview, style="OH.Vertical.TScrollbar")
    log_box.configure(yscrollcommand=log_sb.set)
    log_sb.pack(side="right", fill="y", padx=(0, 1), pady=1)
    log_box.pack(side="left", fill="x", expand=True, padx=(1, 0), pady=1)
    log_box.tag_configure("err", foreground=_T["err"])
    log_box.tag_configure("info", foreground=_T["acc_brt"])

    footer = tk.Frame(main, bg=_T["panel"], highlightbackground=_T["border"], highlightcolor=_T["border"],
                      highlightthickness=1, padx=PADX, pady=12)
    footer.grid_columnconfigure(0, weight=1)
    fl = tk.Frame(footer, bg=_T["panel"])
    fl.grid(row=0, column=0, sticky="ew")
    sline = tk.Frame(fl, bg=_T["panel"])
    sline.pack(fill="x")
    status_dot = tk.Canvas(sline, width=12, height=12, bg=_T["panel"], highlightthickness=0, bd=0)
    status_dot_item = status_dot.create_oval(1, 1, 11, 11, fill=_T["warn"], outline="")
    status_dot.pack(side="left", padx=(0, 8))
    summary_lbl = WrapLabel(sline, "", font="body", fg="fg", bg=_T["panel"])
    summary_lbl.configure(textvariable=summary_var)
    summary_lbl.pack(side="left", fill="x", expand=True)
    progress = ttk.Progressbar(fl, mode="indeterminate", style="OH.Horizontal.TProgressbar")
    fr = tk.Frame(footer, bg=_T["panel"])
    fr.grid(row=0, column=1, sticky="e", padx=(12, 0))
    log_btn = FlatButton(fr, "Show Log", variant="secondary", font="body", padx=14, pady=8)
    quit_btn = FlatButton(fr, "Quit", variant="secondary", font="body", padx=14, pady=8)
    install_btn = FlatButton(fr, BTN_INSTALL_LOCKED, variant="primary", font="body_b", padx=20, pady=8)
    log_btn.pack(side="left", padx=(0, 8))
    quit_btn.pack(side="left", padx=(0, 8))
    install_btn.pack(side="left")
    install_btn.update_button(enabled=False)

    result.grid(row=1, column=0, sticky="ew")
    result.grid_remove()
    drawer.grid(row=2, column=0, sticky="ew")
    drawer.grid_remove()
    footer.grid(row=3, column=0, sticky="ew")

    # ------------------------------------------------------------------ behavior
    def _set_status(kind: str, text: str) -> None:
        summary_var.set(text)
        status_dot.itemconfigure(status_dot_item, fill=_T[{"info": "acc", "wait": "warn", "busy": "warn", "ok": "tier_full", "err": "err"}[kind]])

    step_items: Dict[str, StepItem] = {}
    _step_specs = [("s1", "Step 1", "Hardware Tier", s1), ("s2", "Step 2", "Connection Settings", s2),
                   ("s3", "Step 3", "Feature Selection", left), ("s4", "Step 4", "DNS & Security", right),
                   ("run", "Install Ready", "Run Setup", None)]

    def _jump(target) -> None:
        if target is not None:
            page.see(target)
        else:
            page.canvas.yview_moveto(1.0)

    for _i, (_k, _top, _title, _tg) in enumerate(_step_specs):
        _it = StepItem(steps_box, _top, _title, (lambda tg=_tg: _jump(tg)), last=(_i == len(_step_specs) - 1))
        _it.pack(fill="x")
        step_items[_k] = _it

    def _update_stepper() -> None:
        t, S = tier_var.get(), step_items
        if not t:
            S["s1"].set_status("active", "Active")
            for k in ("s2", "s3", "s4"):
                S[k].set_status("pending", "Pending")
            S["run"].set_status("disabled", "Disabled")
            return
        S["s1"].set_status("done", f"Selected: {t}")
        try:
            validate_host(host_var.get())
            host_ok = True
        except ValueError:
            host_ok = False
        conn_ok = host_ok and cables_var.get()
        S["s2"].set_status("done" if conn_ok else "active", f"Router {host_var.get().strip()}" if conn_ok else "Check IP and cables")
        n, total = _selected_count()
        S["s3"].set_status("done", f"{n}/{total} selected")
        S["s4"].set_status("done", DNS_SHORT.get(dns_var.get(), (dns_var.get(), ""))[0])
        if state["busy"]:
            S["run"].set_status("active", "Installing...")
        elif state["result_ok"] is True:
            S["run"].set_status("done", "Installed")
        elif state["result_ok"] is False:
            S["run"].set_status("error", "Failed — see log")
        elif conn_ok:
            S["run"].set_status("active", "Ready — press Install")
        else:
            S["run"].set_status("pending", "Waiting for Step 2")

    host_var.trace_add("write", lambda *_a: _update_stepper())

    def _selected_count() -> Tuple[int, int]:
        t = tier_var.get()
        total = sum(1 for f in features if compute_feature_state(t, f)[2] != "EXCLUDED") if t else len(features)
        return sum(1 for f in features if feat_checked.get(f.id)), total

    def _update_summary() -> None:
        _update_summary_core()
        _update_stepper()

    def _update_summary_core() -> None:
        t = tier_var.get()
        if not t:
            feat_count_lbl.configure(text="")
            _set_status("wait", "Waiting: choose your router's RAM/Flash tier above to unlock installation")
            return
        n, total = _selected_count()
        feat_count_lbl.configure(text=f"{n} of {total} features selected  ·  tier: {t}")
        if not state["busy"]:
            d_title = DNS_SHORT.get(dns_var.get(), (dns_var.get(), ""))[0]
            _set_status("info", f"Tier: {t}  ·  {n} features  ·  DNS: {d_title}")

    def _on_toggle(fid: str, val: bool) -> None:
        if state["busy"]:
            return
        feat_checked[fid] = val
        row = feat_rows[fid]
        row.apply(val, row.locked, row.badge)

    _update_summary()

    for f in features:
        feat_checked[f.id] = False
        row = FeatureRow(feat_list, f, _on_toggle)
        row.apply(False, True, "EXCLUDED")
        row.pack(fill="x", pady=3)
        feat_rows[f.id] = row

    def _quick(include_optional: bool) -> None:
        t = tier_var.get()
        if not t or state["busy"]:
            return
        for f in features:
            chk, locked, badge = compute_feature_state(t, f)
            val = chk if locked else include_optional
            feat_checked[f.id] = val
            feat_rows[f.id].apply(val, locked, badge)

    _update_summary()

    btn_all.command = lambda: _quick(True)
    btn_min.command = lambda: _quick(False)
    btn_all.update_button(enabled=False)
    btn_min.update_button(enabled=False)

    def _pick_dns(key: str) -> None:
        if state["busy"]:
            return
        dns_var.set(key)
        _refresh_dns()

    def _nav_dns(key: str, d: int) -> None:
        keys = list(dns_cards)
        nxt = keys[(keys.index(key) + d) % len(keys)]
        _pick_dns(nxt)
        dns_cards[nxt].focus_set()

    def _field_row(parent, label: str, var, width: int, show: str = "") -> None:
        g = tk.Frame(parent, bg=_T["bg"])
        g.pack(fill="x", pady=3)
        tk.Label(g, text=label, font=_FONT["small"], fg=_T["fg"], bg=_T["bg"], width=14, anchor="w").pack(side="left")
        box, _e = make_field(g, var, width=width, show=show)
        box.pack(side="left")

    def _refresh_dns() -> None:
        sel = dns_var.get()
        for k, c in dns_cards.items():
            c.set_selected(k == sel)
        for ch in dns_extra.winfo_children():
            ch.destroy()
        head = lambda txt: tk.Label(dns_extra, text=txt, font=_FONT["body_b"], fg=_T["acc_brt"], bg=_T["bg"], anchor="w").pack(fill="x")  # noqa: E731

        def body_txt(txt: str, fg: str = "fg") -> None:
            WrapLabel(dns_extra, txt, font="small", fg=fg, bg=_T["bg"]).pack(fill="x", pady=(4, 8))

        if sel == "nextdns":
            head("NextDNS Free Guided Setup (No VPS Needed)")
            body_txt("1. Open https://my.nextdns.io (free: 300,000 queries/month).\n"
                     "2. Setup tab -> copy your 6-character 'ID'.\n"
                     "3. Optional (for Overview analytics): Email -> Account -> API -> copy API Key.\n"
                     "Quota Saver: 10,000-entry router dnsmasq cache turns on automatically!")
            _field_row(dns_extra, "Label:", nd_label_var, 18)
            _field_row(dns_extra, "Profile ID:", nd_prof_var, 18)
            _field_row(dns_extra, "API Key (opt):", nd_key_var, 28, show="•")
        elif sel == "adguard-local":
            head("AdGuard Home (Auto-Installed Locally on Router)")
            body_txt("• Installs 'adguardhome' automatically on OpenWrt and wires Overview analytics.\n"
                     "• After install, open http://<ROUTER_IP>:3000 -> finish wizard:\n"
                     "  Web Port = 3000  |  DNS Port = 5335\n"
                     "• Then click 'Use this AdGuard' in Security -> DNS & Ad Blocking.", "muted")
        elif sel == "adguard-vps":
            head("AdGuard Home on External / Free VPS + WireGuard (DNS-Only)")
            body_txt("• Point DNS over wg_vps to an external/VPS AdGuard Home server.\n"
                     "• Quota Guard: Route ONLY DNS over wg_vps (AllowedIPs = <VPS_IP>/32, NOT 0.0.0.0/0 all traffic) "
                     "so free VPS bandwidth isn't wasted.")
            _field_row(dns_extra, "VPS Tunnel IP (opt):", vps_ip_var, 22)
        elif sel:
            head(f"{DNS_SHORT.get(sel, (sel, ''))[0]} — Ready Out of the Box")
            body_txt("• No account, API key, or VPS required.\n"
                     "• Automatic ISP backup failover activates if upstream DNS stops responding.", "muted")

    _update_summary()

    def _build_dns_cards(tier: str) -> None:
        for ch in dns_list.winfo_children():
            ch.destroy()
        dns_cards.clear()
        for key in tier_dns_modes(tier):
            title, tag = DNS_SHORT[key]
            c = ChoiceCard(dns_list, key, title, dns_desc.get(key, ""), tag, _pick_dns, _nav_dns)
            c.set_selected(False)
            c.pack(fill="x", pady=3)
            dns_cards[key] = c

    def _on_tier_changed() -> None:
        t = tier_var.get()
        for tid, c in tier_cards.items():
            c.set_selected(tid == t)
        if not t:
            return
        feat_hint.pack_forget()
        feat_list.pack(fill="x")
        for f in features:
            chk, locked, badge = compute_feature_state(t, f)
            feat_checked[f.id] = chk
            feat_rows[f.id].apply(chk, locked, badge)
        dns_hint.pack_forget()
        dns_list.pack(fill="x")
        if t == "full":
            dns_note.pack_forget()
        else:
            dns_note.pack(fill="x", pady=(0, 6), before=dns_list) if False else dns_note.pack(fill="x", pady=(6, 0))
        dns_extra.pack_forget()
        _build_dns_cards(t)
        dns_var.set(tier_default_dns(t))
        dns_extra.pack(fill="x", pady=(10, 0))
        _refresh_dns()
        btn_all.update_button(enabled=True)
        btn_min.update_button(enabled=True)
        install_btn.update_button(text=BTN_INSTALL_READY, enabled=not state["busy"], variant="primary")
        _hide_result()

    _update_summary()

    # ---- log drawer ------------------------------------------------------
    def _toggle_log(force: Optional[bool] = None) -> None:
        show = (not state["log_open"]) if force is None else force
        state["log_open"] = show
        if show:
            drawer.grid()
            log_btn.update_button(text="Hide Log")
        else:
            drawer.grid_remove()
            log_btn.update_button(text="Show Log")

    log_btn.command = _toggle_log
    FlatButton(dh, "Copy Log", command=lambda: (root.clipboard_clear(), root.clipboard_append(log_box.get("1.0", "end-1c"))),
               variant="ghost", font="small", padx=8, pady=2).pack(side="right")

    def _append_log(txt: str) -> None:
        tag = "err" if txt.lstrip().startswith(("!!", "xx")) else ("info" if txt.startswith(">>") else "")
        log_box.configure(state="normal")
        log_box.insert("end", txt + "\n", tag) if tag else log_box.insert("end", txt + "\n")
        log_box.see("end")
        log_box.configure(state="disabled")

    # ---- result banner ---------------------------------------------------
    def _hide_result() -> None:
        result.grid_remove()
        state["result_ok"] = None
        _update_stepper()

    def _show_result(ok: bool, msg: str) -> None:
        state["result_ok"] = ok
        bg = _T["ok_bg"] if ok else _T["err_bg"]
        edge = _T["acc"] if ok else _T["err"]
        result.configure(bg=bg, highlightbackground=edge)
        for w in (result_title, result_btns):
            w.configure(bg=bg)
        result_title.configure(text="Installed successfully" if ok else "Install failed", fg=_T["acc_brt"] if ok else _T["err"])
        result_msg.configure(text=msg + ("\nYou can change DNS anytime under Security -> DNS & Ad Blocking." if ok else ""), bg=bg,
                             fg=_T["fg"] if ok else _T["err_fg"])
        for ch in result_btns.winfo_children():
            ch.destroy()
        if ok:
            FlatButton(result_btns, "Open Dashboard", variant="primary", font="small_b", padx=12, pady=5,
                       command=lambda: _open_url(f"http://{host_var.get().strip()}/openhomeos")).pack(side="left", padx=(0, 6))
        else:
            FlatButton(result_btns, "Show Log", variant="secondary", font="small_b", padx=12, pady=5,
                       command=lambda: _toggle_log(True)).pack(side="left", padx=(0, 6))
        FlatButton(result_btns, "Dismiss", variant="ghost", font="small", padx=10, pady=5, command=_hide_result).pack(side="left")
        result.grid()
        _update_stepper()

    # ---- busy / idle -----------------------------------------------------
    def _walk_entries(w, st: str) -> None:
        for ch in w.winfo_children():
            if isinstance(ch, tk.Entry) and not getattr(ch, "_always_ro", False):
                ch.configure(state=st)
            _walk_entries(ch, st)

    def _set_busy(busy: bool) -> None:
        state["busy"] = busy
        _walk_entries(body, "disabled" if busy else "normal")
        if busy:
            install_btn.update_button(text="Installing...", enabled=False)
            btn_all.update_button(enabled=False)
            btn_min.update_button(enabled=False)
            progress.pack(fill="x", pady=(6, 0))
            progress.start(12)
            _set_status("busy", "Installing — keep this window open and the router powered on...")
            _update_stepper()
        else:
            progress.stop()
            progress.pack_forget()
            has_tier = bool(tier_var.get())
            install_btn.update_button(text=BTN_INSTALL_READY if has_tier else BTN_INSTALL_LOCKED, enabled=has_tier)
            btn_all.update_button(enabled=has_tier)
            btn_min.update_button(enabled=has_tier)

    _update_summary()

    # ---- queue pump ------------------------------------------------------
    def _poll_q() -> None:
        try:
            while True:
                kind, payload = log_q.get_nowait()
                if kind == "log":
                    _append_log(str(payload))
                elif kind == "done":
                    ok_res, msg_res = payload  # type: ignore[misc]
                    exit_code["code"] = 0 if ok_res else 2
                    _set_busy(False)
                    _show_result(bool(ok_res), str(msg_res))
                    _set_status("ok" if ok_res else "err", "Install complete." if ok_res else "Install failed — see the log.")
                    if ok_res:
                        messagebox.showinfo(
                            "OpenHome OS Installed!",
                            f"{msg_res}\n\n"
                            "Reminder: You can change your DNS anytime from Security -> DNS & Ad Blocking.\n\n"
                            f"Please rate my project on GitHub:\n{GITHUB_REPO}\n"
                            "And please share it with your OpenWrt friends!",
                        )
                    else:
                        messagebox.showerror("Install Failed", str(msg_res))
        except queue.Empty:
            pass
        try:
            if root.winfo_exists():
                after_ids["poll"] = root.after(120, _poll_q)
        except tk.TclError:
            pass

    # ---- install ---------------------------------------------------------
    def _start_install() -> None:
        if state["busy"]:
            return
        sel_tier = tier_var.get()
        if not sel_tier:
            messagebox.showwarning("Select Hardware Tier", "Please select your router's RAM/Flash hardware tier before installing.")
            return
        if not cables_var.get():
            messagebox.showwarning("Connect Cables First", "Please plug LAN (PC <-> Router) and WAN (Internet <-> Router) cables before installing.")
            return
        try:
            target_host = validate_host(host_var.get())
        except ValueError as exc:
            messagebox.showerror("Invalid Router IP", str(exc))
            return

        sel_ids = [f.id for f in features if feat_checked.get(f.id)]
        d_cfg = DnsConfig(
            mode=dns_var.get(),
            nd_label=nd_label_var.get().strip() or "Home",
            nd_profile=nd_prof_var.get().strip().replace(" ", ""),
            nd_api_key=nd_key_var.get().strip(),
            vps_host=vps_ip_var.get().strip(),
        )
        if d_cfg.mode == "nextdns" and not d_cfg.nd_profile:
            messagebox.showinfo("NextDNS Profile Skipped", "No Profile ID entered — router will stay on ISP Default for now. You can add your NextDNS ID anytime under Security -> DNS & Ad Blocking.")
            d_cfg.mode = "isp"
        ssh_password = pw_var.get()  # read on the UI thread; the worker never touches Tk

        _hide_result()
        _toggle_log(True)
        log_box.configure(state="normal")
        log_box.delete("1.0", "end")
        log_box.configure(state="disabled")
        _set_busy(True)

        def _worker() -> None:
            session = RouterSession(host=target_host, user="root", port=22)
            try:
                log_q.put(("log", f">> Connecting to root@{target_host}:22 ..."))
                session.connect(lambda: ssh_password)
                log_q.put(("log", f">> Connected via {session.mode}."))
                info = fetch_preflight(session)
                log_q.put(("log", f">> Target: {info.get('MODEL', '?')} | OpenWrt {info.get('RELEASE', '?')} | wan={info.get('WAN_ROUTE', '?')}"))
                if info.get("WAN_ROUTE") == "down":
                    log_q.put(("log", "!! Warning: router reports no default WAN route; package downloads may fail."))
                log_q.put(("log", ">> Uploading OpenHome OS bundle..."))
                tar_bytes = build_tar_gz_bytes(bundle_dir, include_deploy_conf=False)
                session.upload_bundle(tar_bytes, REMOTE_STAGE)
                env_parts = []
                if d_cfg.mode == "adguard-vps" and d_cfg.vps_host:
                    env_parts.append(f"JIO_WG_IP={shlex.quote(d_cfg.vps_host)}")
                head_sha = fetch_main_commit_sha()
                if head_sha:
                    env_parts.append(f"OPENHOME_TARGET_SHA={shlex.quote(head_sha)}")
                env_prefix = (" ".join(env_parts) + " ") if env_parts else ""
                remote_exec = f"{env_prefix}sh {shlex.quote(REMOTE_STAGE + '/' + INSTALLER_NAME)} --profile {shlex.quote(sel_tier)} --features {shlex.quote(','.join(sel_ids))}"
                log_q.put(("log", ">> Running installer on router (please wait)..."))

                def _on_ln(ln: str, _is_err: bool) -> None:
                    clean = re.sub(r"\x1b\[[0-9;]*m", "", ln).strip()
                    if clean:
                        log_q.put(("log", f"  {clean}"))

                rc, _o, _e = session.run(remote_exec, on_line=_on_ln, timeout=600)
                session.run(f"rm -rf {shlex.quote(REMOTE_STAGE)}", timeout=15)
                if rc != 0:
                    log_q.put(("done", (False, f"Installer exited with code {rc}. Check log above.")))
                    return
                apply_dns_on_router(session, d_cfg, lambda m: log_q.put(("log", f">> {m}")), router_host=target_host)
                ok, msg = verify_web_ui(target_host, session)
                log_q.put(("log", f">> {msg}"))
                log_q.put(("done", (ok, msg)))
            except Exception as exc:
                log_q.put(("log", f"xx Error: {exc}"))
                log_q.put(("done", (False, str(exc))))
            finally:
                session.close()

        threading.Thread(target=_worker, daemon=True).start()

    install_btn.command = _start_install

    def _quit() -> None:
        if state["busy"] and not messagebox.askyesno("Installation running", "An install is in progress. Quit anyway?"):
            return
        root.destroy()

    quit_btn.command = _quit
    root.protocol("WM_DELETE_WINDOW", _quit)

    # ---- responsive reflow + wheel scrolling -----------------------------------
    def _reflow(width: int) -> None:
        wide = width >= 880
        if state["wide"] != wide:
            state["wide"] = wide
            for w in (left, right):
                w.grid_forget()
            if wide:
                work.grid_columnconfigure(0, weight=11, uniform="pane")
                work.grid_columnconfigure(1, weight=10, uniform="pane")
                left.grid(row=0, column=0, sticky="nsew", padx=(0, 8))
                right.grid(row=0, column=1, sticky="nsew", padx=(8, 0))
            else:
                work.grid_columnconfigure(0, weight=1, uniform="")
                work.grid_columnconfigure(1, weight=0, uniform="")
                left.grid(row=0, column=0, sticky="nsew", pady=(0, 8))
                right.grid(row=1, column=0, sticky="nsew")
        conn_wide = width >= 960
        if state.get("conn") != conn_wide:
            state["conn"] = conn_wide
            for w in (cab, ip_grp, pw_grp):
                w.grid_forget()
            if conn_wide:  # one row: cables | router IP | password
                s2_body.grid_columnconfigure(0, weight=1)
                s2_body.grid_columnconfigure(2, weight=0)
                cab.grid(row=0, column=0, sticky="w")
                ip_grp.grid(row=0, column=1, padx=(12, 12))
                pw_grp.grid(row=0, column=2)
            else:  # two rows: cables / router IP + password
                s2_body.grid_columnconfigure(0, weight=0)
                s2_body.grid_columnconfigure(2, weight=1)
                cab.grid(row=0, column=0, columnspan=3, sticky="w", pady=(0, 10))
                ip_grp.grid(row=1, column=0, sticky="w")
                pw_grp.grid(row=1, column=1, sticky="w", padx=(18, 0))
        row_mode = width >= 700
        if state["tier_row"] != row_mode:
            state["tier_row"] = row_mode
            for c in tier_cards.values():
                c.grid_forget()
            for i in range(3):
                tier_row.grid_columnconfigure(i, weight=1 if (row_mode or i == 0) else 0, uniform="tier" if row_mode else "")
            for i, tid in enumerate(TIER_IDS):
                if row_mode:
                    tier_cards[tid].grid(row=0, column=i, sticky="nsew", padx=(0 if i == 0 else 5, 0 if i == 2 else 5))
                else:
                    tier_cards[tid].grid(row=i, column=0, sticky="ew", pady=(0 if i == 0 else 6, 0))

    page.on_width = _reflow

    def _on_wheel(event) -> None:
        w = event.widget
        if w is not None and str(w).startswith(str(page.canvas)):
            u = _wheel_units(event)
            if u:
                page.scroll(u)

    for seq in ("<MouseWheel>", "<Button-4>", "<Button-5>"):
        root.bind_all(seq, _on_wheel)
    root.bind_all("<Control-l>", lambda _e: _toggle_log())

    # Persistent role registry: each widget option/canvas item maps to a semantic
    # palette role (e.g. "panel", "fg", "border"), never to a one-off hex pair.
    widget_role_registry: Dict[object, Dict[str, str]] = {}
    canvas_item_role_registry: Dict[object, Dict[Tuple[int, str], str]] = {}

    def _pick_palette_role(w, opt: str, color: str, pal: Dict[str, str]) -> Optional[str]:
        """Resolve a widget color to its palette role key in `pal`."""
        c = color.strip().lower()
        if not c:
            return None
        cands = [k for k, v in pal.items() if v.lower() == c]
        if not cands:
            return None
        if len(cands) == 1:
            return cands[0]
        if isinstance(w, tk.Entry) and "input_bg" in cands:
            return "input_bg"
        if isinstance(w, tk.Text) and "log_bg" in cands:
            return "log_bg"
        if getattr(w, "_keep_bg", False) and opt == "bg":
            for r in cands:
                if r.startswith("badge_"):
                    return r
        if opt == "highlightcolor" and "focus" in cands:
            return "focus"
        if opt in ("highlightbackground", "highlightcolor") and "border_strong" in cands:
            return "border_strong"
        if opt in ("fg", "activeforeground", "disabledforeground", "insertbackground", "selectforeground"):
            for r in ("fg", "acc_brt", "chip_fg", "log_fg", "err_fg", "warn_hi", "sub", "dim",
                      "muted", "on_acc", "on_warn", "tier_full", "tier_core", "tier_micro",
                      "disabled_fg", "border_strong"):
                if r in cands:
                    return r
        for r in ("panel", "bg", "card", "input_bg", "tint_core", "card_sel", "ok_bg", "log_bg",
                  "backdrop", "modal_bg", "chip_bg", "chip_core_bg", "on_acc", "on_warn",
                  "tint_full", "tint_micro", "badge_required_bg", "badge_optional_bg",
                  "badge_excluded_bg", "badge_minimal_bg", "acc", "muted", "acc_brt", "link",
                  "warn_hi", "border_strong", "dim", "disabled_fg", "log_fg", "chip_fg",
                  "err_fg", "tier_full", "tier_core", "tier_micro", "fg"):
            if r in cands:
                return r
        return cands[0]

    def _apply_theme(new_theme: str) -> None:
        if new_theme not in _PALETTES:
            new_theme = "dark"
        old_name = theme_state["name"]
        if new_theme == old_name:
            return
        old_pal = _PALETTES[old_name]
        new_pal = _PALETTES[new_theme]

        theme_state["name"] = new_theme
        _T.clear()
        _T.update(new_pal)

        # Re-style ttk widgets by role
        style.configure("OH.Vertical.TScrollbar", background=_T["border_strong"], troughcolor=_T["bg"],
                        bordercolor=_T["bg"], arrowcolor=_T["fg"], lightcolor=_T["border_strong"],
                        darkcolor=_T["border_strong"], relief="flat")
        style.map("OH.Vertical.TScrollbar", background=[("active", _T["acc"])])
        style.configure("OH.Horizontal.TProgressbar", troughcolor=_T["card"], background=_T["acc"],
                        bordercolor=_T["border"], lightcolor=_T["acc"], darkcolor=_T["acc"])

        # Walk and update every widget by palette role without touching user state
        color_opts = (
            "bg", "fg", "highlightbackground", "highlightcolor", "insertbackground",
            "readonlybackground", "disabledforeground", "selectbackground", "selectforeground",
            "activebackground", "activeforeground",
        )

        def _retheme_options(w) -> None:
            reg = widget_role_registry.setdefault(w, {})
            for opt in color_opts:
                try:
                    cur = str(w.cget(opt)).strip().lower()
                except Exception:
                    continue
                if not cur:
                    continue
                role = reg.get(opt)
                if role is None:
                    role = _pick_palette_role(w, opt, cur, old_pal)
                    if role is None:
                        role = _pick_palette_role(w, opt, cur, new_pal)
                    if role is not None:
                        reg[opt] = role
                if role is not None:
                    nxt = new_pal.get(role)
                    if nxt and cur != nxt.lower():
                        try:
                            w.configure(**{opt: nxt})
                        except Exception:
                            pass

        def _retheme_canvas_items(cv) -> None:
            if isinstance(cv, Glyph):
                return
            try:
                if isinstance(cv.master, StepItem):
                    return  # StepItem.set_status redraws its own canvas with _T
            except Exception:
                pass
            reg = canvas_item_role_registry.setdefault(cv, {})
            try:
                items = cv.find_all()
            except Exception:
                return
            for item in items:
                for cop in ("fill", "outline"):
                    try:
                        cur = str(cv.itemcget(item, cop)).strip().lower()
                    except Exception:
                        continue
                    if not cur:
                        continue
                    key = (item, cop)
                    role = reg.get(key)
                    if role is None:
                        role = _pick_palette_role(cv, cop, cur, old_pal) or _pick_palette_role(cv, cop, cur, new_pal)
                        if role is not None:
                            reg[key] = role
                    if role is not None:
                        nxt = new_pal.get(role)
                        if nxt and cur != nxt.lower():
                            try:
                                cv.itemconfigure(item, **{cop: nxt})
                            except Exception:
                                pass

        def _remap_widget(w) -> None:
            _retheme_options(w)
            if isinstance(w, tk.Canvas) and not isinstance(w, Glyph):
                _retheme_canvas_items(w)
            for ch in w.winfo_children():
                _remap_widget(ch)
            # Custom widgets repaint from _T after their children were re-roled
            if isinstance(w, FlatButton):
                w._paint()
            elif isinstance(w, Glyph):
                try:
                    w.set_bg(w.master.cget("bg"))
                except Exception:
                    w._draw()
            elif isinstance(w, ChoiceCard):
                try:
                    w.tag_lbl.configure(bg=_T[w.chip[0]], fg=_T[w.chip[1]])
                except Exception:
                    pass
                w.set_selected(w.selected)
            elif isinstance(w, FeatureRow):
                w.apply(w.checked, w.locked, w.badge)
            elif isinstance(w, StepItem):
                w.set_status(w.kind, w.status_lbl.cget("text"))

        _remap_widget(root)
        root.configure(bg=_T["bg"])
        side.configure(bg=_T["panel"])
        main.configure(bg=_T["bg"])
        page.configure(bg=_T["bg"])
        page.canvas.configure(bg=_T["bg"])
        page.inner.configure(bg=_T["bg"])
        log_box.configure(bg=_T["log_bg"], fg=_T["log_fg"], insertbackground=_T["acc_brt"])
        log_box.tag_configure("err", foreground=_T["err"])
        log_box.tag_configure("info", foreground=_T["acc_brt"])

        # Update the stored theme toggle button: label + fill + border + hover + text
        tb = theme_state.get("btn")
        if tb is not None:
            try:
                label_txt = "Light" if new_theme == "dark" else "Dark"
                tb.update_button(text=label_txt, variant="outline")
                hovered = bool(getattr(tb, "_hover", False) or getattr(tb, "_down", False))
                tb.configure(
                    text=label_txt,
                    bg=_T["hover"] if hovered else _T["card"],
                    fg=_T["acc_brt"],
                    highlightbackground=_T["acc"],
                    highlightcolor=_T["focus"],
                    activebackground=_T["hover"],
                    activeforeground=_T["acc_brt"],
                )
            except Exception:
                pass

        # Keep open tier modal + backdrop + 2-step halo synced live with new theme
        open_tid = modal_state.get("tid")
        if open_tid:
            _close_tier_modal()
            try:
                root.update_idletasks()
            except Exception:
                pass
            _show_tier_modal(str(open_tid))

    _update_summary()
    after_ids["poll"] = root.after(120, _poll_q)
    root.mainloop()
    return exit_code["code"]


def select_features_interactive(features: List[Feature], force_plain: bool = False) -> Optional[List[Feature]]:
    if curses is not None and not force_plain and sys.stdin.isatty() and sys.stdout.isatty():
        try:
            return curses_select_features(features)
        except Exception:
            pass
    return plain_select_features(features)


def confirm_wan_before_packages(wan_route: str, auto_yes: bool) -> Tuple[bool, bool]:
    """
    Confirm internet is connected to the router WAN port before installing required packages.
    Returns (proceed, use_no_packages).
    """
    print("\n!! WAN Internet Verification:")
    print("   Required OpenWrt packages are about to be downloaded and installed.")
    print("   Make sure an active internet cable is plugged into your router's WAN port.")
    if wan_route == "down":
        print("   Warning: the router currently reports no default WAN route (WAN appears down).")

    if auto_yes:
        print(">> Non-interactive mode (--yes): proceeding with package installation.")
        return True, False

    if not sys.stdin.isatty():
        print("xx Non-interactive stdin without --yes; pass --yes to continue.", file=sys.stderr)
        return False, False

    ans = input("Is internet plugged into the WAN port and ready for package installation? [y/N]: ").strip().lower()
    if ans in ("y", "yes"):
        return True, False

    print("Cancelled. Connect active internet to the router's WAN port and run the installer again.")
    return False, False


def fetch_preflight(session: RouterSession) -> Dict[str, str]:
    script = (
        "echo MODEL=$(cat /tmp/sysinfo/model 2>/dev/null || echo unknown); "
        ". /etc/openwrt_release 2>/dev/null; "
        "echo RELEASE=${DISTRIB_RELEASE:-unknown}; "
        "echo TARGET=${DISTRIB_TARGET:-unknown}; "
        "if command -v apk >/dev/null 2>&1; then echo PM=apk; "
        "elif command -v opkg >/dev/null 2>&1; then echo PM=opkg; "
        "else echo PM=none; fi; "
        "echo OVERLAY_FREE=$(df -h /overlay 2>/dev/null | awk 'NR==2{print $4}'); "
        "ip route show default 2>/dev/null | grep -q '^default' && echo WAN_ROUTE=up || echo WAN_ROUTE=down; "
        "([ -e /www/openhomeos ] || [ -e /www/jiohomeos ] || [ -d /www/claudejioidu ]) && echo EXISTING_UI=yes || echo EXISTING_UI=no"
    )
    rc, out, err = session.run(script, timeout=15)
    if rc != 0:
        raise RuntimeError(f"Pre-flight check failed (rc={rc}): {err.strip()}")
    info: Dict[str, str] = {}
    for line in out.splitlines():
        if "=" in line:
            k, v = line.split("=", 1)
            info[k.strip()] = v.strip()
    return info


def prompt_optional_placeholders() -> Dict[str, str]:
    """Prompt optionally for sanitized deploy.conf env vars (kept in memory only)."""
    print("\nOptional network placeholders (press Enter to keep safe <YOUR_...> placeholders):")
    fields = [
        ("JIO_WG_IP", "WireGuard/AdGuard tunnel IP (optional)"),
        ("JIO_ONT_IP", "ISP/ONT gateway IP for failover check (optional)"),
    ]
    env: Dict[str, str] = {}
    for key, label in fields:
        val = input(f"  {label}: ").strip()
        if val:
            env[key] = val
    return env


def verify_web_ui(host: str, session: RouterSession) -> Tuple[bool, str]:
    """Check /openhomeos (and /jiohomeos alias), root / redirect, /cgi-bin/luci/ fallback, and ubus openhome."""
    ctx = ssl.create_default_context()
    ctx.check_hostname = False
    ctx.verify_mode = ssl.CERT_NONE

    def _fetch(url: str) -> Tuple[int, str, str]:
        req = urllib.request.Request(url, method="GET")
        try:
            with urllib.request.urlopen(req, timeout=6, context=ctx if url.startswith("https://") else None) as resp:
                body = resp.read(2048).decode("utf-8", errors="replace")
                return resp.status, resp.geturl(), body
        except urllib.error.HTTPError as err:
            return err.code, url, ""
        except (urllib.error.URLError, socket.timeout, OSError):
            return 0, url, ""

    reachable_scheme = ""
    jio_url = ""
    root_ok = False
    luci_ok = False

    for scheme in ("http", "https"):
        st, final_url, body = _fetch(f"{scheme}://{host}/openhomeos")
        if st != 200:
            st, final_url, body = _fetch(f"{scheme}://{host}/jiohomeos")
        if st == 200 and ("OpenHome OS" in body or "Jio Home OS" in body or "app.js" in body):
            reachable_scheme = scheme
            jio_url = final_url
            rst, rfinal, rbody = _fetch(f"{scheme}://{host}/")
            if rst == 200 and ("/openhomeos/" in rbody or "/openhomeos/" in rfinal or "/jiohomeos/" in rbody or "OpenHome OS" in rbody):
                root_ok = True
            lst, _, _ = _fetch(f"{scheme}://{host}/cgi-bin/luci/")
            luci_ok = lst in (200, 301, 302, 403)
            break

    rc, out, _ = session.run("ubus -v list openhome 2>/dev/null | head -n 5", timeout=10)
    ubus_ok = rc == 0 and "openhome" in out
    if not ubus_ok:
        rc, out, _ = session.run("ubus -v list jiohome 2>/dev/null | head -n 5", timeout=10)
        ubus_ok = rc == 0 and "jiohome" in out
    rc_s, out_s, _ = session.run("ubus -v list openwrt.services 2>/dev/null | head -n 5", timeout=10)
    svc_ok = rc_s == 0 and "openwrt.services" in out_s

    if jio_url and ubus_ok and svc_ok:
        root_note = f"{reachable_scheme}://{host}/ -> /openhomeos/" if root_ok else f"check root {reachable_scheme}://{host}/"
        luci_note = "LuCI fallback /cgi-bin/luci/ OK" if luci_ok else "LuCI fallback check inconclusive"
        return True, f"Web UI reachable at {jio_url} ({root_note}; {luci_note}; ubus openhome + openwrt.services OK)."
    if jio_url:
        missing = [n for n, ok_v in (("openhome", ubus_ok), ("openwrt.services", svc_ok)) if not ok_v]
        return False, f"Web UI loaded at {jio_url}, but RPCD backend(s) failed to register: {', '.join(missing)} (check /usr/libexec/rpcd permissions and rpcd)."
    return False, "Could not reach /openhomeos over HTTP/HTTPS (check firewall/uhttpd or router LAN routing)."


def early_wan_port_warning() -> bool:
    """
    Warn the user up-front to plug LAN (PC <-> router) and WAN (internet <-> router)
    before starting OpenHome OS installation so required OpenWrt packages install cleanly.
    """
    print("!! BEFORE YOU START — Connect Cables First:")
    print("   1. Plug a LAN cable from this PC into a LAN port on your OpenWrt router.")
    print("   2. Plug an active internet cable into your router's WAN port.")
    print("   Required OpenWrt packages (Web UI, QoS, Smart Connect, DNS failover,")
    print("   Traffic Stats) will install automatically and cannot install without WAN.")
    if not sys.stdin.isatty():
        return True
    ans = input("Press Enter once LAN & WAN cables are connected (or 'q' to quit): ").strip().lower()
    if ans in ("q", "quit"):
        print("Cancelled. Connect your LAN & WAN cables and run the installer again.")
        return False
    return True


def download_remote_bundle(dest_dir: Path) -> Path:
    """Download the latest OpenHome OS GitHub tarball into dest_dir when running standalone."""
    print(f">> Bundle not found locally; downloading OpenHome OS from {GITHUB_REPO} ...")
    tgz = dest_dir / "openhome-os.tar.gz"
    req = urllib.request.Request(REMOTE_TARBALL_URL, headers={"User-Agent": "OpenHomeOS-Installer"})
    with urllib.request.urlopen(req, timeout=30) as resp, tgz.open("wb") as fp:
        shutil.copyfileobj(resp, fp)
    src_dir = dest_dir / "bundle"
    src_dir.mkdir(parents=True, exist_ok=True)
    with tarfile.open(tgz, "r:gz") as tf:
        tf.extractall(src_dir)
    if (src_dir / INSTALLER_NAME).is_file():
        return src_dir
    for child in src_dir.iterdir():
        if child.is_dir() and (child / INSTALLER_NAME).is_file():
            return child
    raise FileNotFoundError(f"Downloaded archive missing {INSTALLER_NAME}")


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(
        description="Interactive installer for OpenHome OS on OpenWrt routers."
    )
    parser.add_argument("--host", help="Target OpenWrt router IP/hostname (prompted if omitted)")
    parser.add_argument("--user", default="root", help="SSH username (default: root)")
    parser.add_argument("--port", type=int, default=22, help="SSH port (default: 22)")
    parser.add_argument("--bundle", type=Path, default=DEFAULT_BUNDLE, help="Path to github-openhome-os bundle")
    parser.add_argument("--features", help="Comma-separated feature IDs (or 'all'), skips interactive menu")
    parser.add_argument("--profile", choices=["full", "core-node", "micro-node"], help="Hardware tier profile override (full, core-node, micro-node)")
    parser.add_argument("--list-features", action="store_true", help="Print discovered features from installer and exit")
    parser.add_argument("--no-packages", action="store_true", help="Pass --no-packages to installer")
    parser.add_argument("--dry-run", action="store_true", help="Pass --dry-run to installer")
    parser.add_argument("--tui", action="store_true", help="Force terminal UI instead of desktop GUI window")
    parser.add_argument("--plain-menu", action="store_true", help="Use numbered text menu instead of curses/GUI")
    parser.add_argument("--verbose", action="store_true", help="Stream full installer output without filtering")
    parser.add_argument("-y", "--yes", action="store_true", help="Skip final confirmation prompt")
    args = parser.parse_args(argv)

    print_banner(animate=not (args.list_features or args.yes or args.dry_run))
    temp_bundle_dir: Optional[Path] = None
    try:
        bundle_dir = args.bundle
        installer_path = bundle_dir / INSTALLER_NAME
        if not installer_path.is_file():
            temp_bundle_dir = Path(tempfile.mkdtemp(prefix="openhome-bundle-"))
            bundle_dir = download_remote_bundle(temp_bundle_dir)
            installer_path = bundle_dir / INSTALLER_NAME

        try:
            features, flags = parse_installer_metadata(installer_path)
        except Exception as exc:
            print(f"xx {exc}", file=sys.stderr)
            return 1

        if args.list_features:
            print(f"Discovered {len(features)} features and flags {flags} from {installer_path}:")
            for f in features:
                tag = "required" if f.required else ("default-on" if f.enabled else "optional")
                pkgs = ", ".join(f.packages) if f.packages else "-"
                print(f"  - {f.id} [{tag}]: {f.label} | pkgs: {pkgs}")
                print(f"      {f.description}")
            return 0

        print(f"Bundle: {bundle_dir} ({len(features)} functions discovered)")
        interactive_requested = (
            not args.tui and not args.plain_menu and not args.yes and not args.dry_run
            and not args.no_packages and not args.features and not args.profile
        )
        gui_ok, gui_reason = gui_display_available()
        if not args.list_features and not args.yes:
            if interactive_requested and gui_ok:
                ui_mode_txt = "Desktop App Window (tkinter)"
            elif interactive_requested:
                ui_mode_txt = f"Interactive CLI (headless: {gui_reason})"
            elif curses is not None and not args.plain_menu:
                ui_mode_txt = "Clickable Terminal (curses)"
            else:
                ui_mode_txt = "Numbered Menu"
            ssh_ok = bool(shutil.which("ssh"))
            print(">> System check:")
            print(f"   [OK] Python 3 ({sys.version.split()[0]})")
            print(f"   [{'OK' if ssh_ok else '!!'}] SSH Client ({'ssh ready' if ssh_ok else 'missing ssh'})")
            print(f"   [OK] Installer UI: {ui_mode_txt}")
            print("   Note: Any temporary helpers added by the one-liner are removed automatically on finish.\n")

        # Launch native mouse+keyboard desktop window when GUI display + tkinter exist.
        # On Termux / headless terminals, print a clean banner and use the CLI instead.
        interactive_cli = False
        if interactive_requested:
            if gui_ok:
                if sys.stdin.isatty():
                    print(">> Opening OpenHome OS Setup Window...")
                    sys.stdout.flush()
                    gui_rc = run_tkinter_wizard(features, bundle_dir, prefill_host=args.host or "")
                    if gui_rc is not None:
                        return gui_rc
                    print_headless_banner("the desktop window could not start")
                    mode = choose_headless_mode()
                    if mode == "flags":
                        print_direct_cli_help()
                        return 0
                    if mode == "quit":
                        return 0
                    interactive_cli = True
                # else: display exists but stdin is not a TTY -> fall through to terminal prompts
            else:
                print_headless_banner(gui_reason)
                mode = choose_headless_mode()
                if mode == "flags":
                    print_direct_cli_help()
                    return 0
                if mode == "quit":
                    return 0
                interactive_cli = True

        if not args.yes and not args.dry_run and not args.no_packages:
            if not early_wan_port_warning():
                return 0

        cli_tier: Optional[str] = None
        ssh_password_prompt: Optional[Callable[[], str]] = None
        dns_cfg = DnsConfig(mode="isp")

        if interactive_cli:
            try:
                raw_host = args.host or input("\nTarget OpenWrt router IP (e.g. 192.168.1.1): ")
                host = validate_host(raw_host)
            except (ValueError, EOFError, KeyboardInterrupt) as exc:
                print(f"\nAborted: {exc}", file=sys.stderr)
                return 1
            cli_tier = prompt_tier_interactive()
            if cli_tier is None:
                print("Cancelled.")
                return 0
            ssh_password_prompt = prompt_ssh_credentials(args.user, host)
            chosen = select_features_for_tier_interactive(features, cli_tier)
            if chosen is None:
                print("Cancelled.")
                return 0
            dns_cfg = select_dns_interactive(cli_tier)
        else:
            try:
                raw_host = args.host or input("\nTarget OpenWrt router IP (e.g. 192.168.1.1): ")
                host = validate_host(raw_host)
            except (ValueError, EOFError, KeyboardInterrupt) as exc:
                print(f"\nAborted: {exc}", file=sys.stderr)
                return 1

            if args.features:
                if args.features.strip().lower() == "all":
                    for f in features:
                        f.enabled = True
                else:
                    wanted = {x.strip() for x in args.features.split(",") if x.strip()}
                    known = {f.id for f in features}
                    unknown = sorted(wanted - known)
                    if unknown:
                        print(f"xx Unknown feature ID(s): {', '.join(unknown)}", file=sys.stderr)
                        return 1
                    for f in features:
                        f.enabled = f.required or (f.id in wanted)
            else:
                chosen = select_features_interactive(features, force_plain=args.plain_menu)
                if chosen is None:
                    print("Cancelled.")
                    return 0

            if not args.yes and not args.dry_run and sys.stdin.isatty():
                dns_cfg = select_dns_interactive()

        selected_ids = [f.id for f in features if f.enabled]
        print("\nSelected functions:")
        for f in features:
            if f.enabled:
                print(f"  [x] {f.label} ({f.id})")

        session = RouterSession(host=host, user=args.user, port=args.port)
        try:
            print(f"\n>> Connecting to {args.user}@{host}:{args.port} (trying key auth first)...")
            if ssh_password_prompt is not None:
                session.connect(ssh_password_prompt)
            else:
                session.connect(lambda: getpass.getpass(f"SSH password for {args.user}@{host} (Enter if blank): "))
            print(f">> Connected via {session.mode}.")

            info = fetch_preflight(session)
            print(
                f">> Target: {info.get('MODEL', '?')} | OpenWrt {info.get('RELEASE', '?')} "
                f"({info.get('TARGET', '?')}) | pkg={info.get('PM', '?')} | "
                f"free={info.get('OVERLAY_FREE', '?')} | wan={info.get('WAN_ROUTE', '?')} | "
                f"existing_ui={info.get('EXISTING_UI', '?')}"
            )
            effective_no_packages = args.no_packages
            if not effective_no_packages and not args.dry_run:
                ok_wan, skip_pkgs = confirm_wan_before_packages(info.get("WAN_ROUTE", "unknown"), args.yes)
                if not ok_wan:
                    return 0
                if skip_pkgs:
                    effective_no_packages = True

            env_vars: Dict[str, str] = {}
            head_sha = fetch_main_commit_sha()
            if head_sha:
                env_vars["OPENHOME_TARGET_SHA"] = head_sha
            if dns_cfg.mode == "adguard-vps" and dns_cfg.vps_host:
                env_vars["JIO_WG_IP"] = dns_cfg.vps_host
            if not args.yes and sys.stdin.isatty():
                if dns_cfg.mode != "adguard-vps":
                    env_vars.update(prompt_optional_placeholders())
                else:
                    ont_ip = input("  ISP/ONT gateway IP for failover check (optional, press Enter to skip): ").strip()
                    if ont_ip:
                        env_vars["JIO_ONT_IP"] = ont_ip
                ans = input(f"\nProceed with install on {host}? [y/N]: ").strip().lower()
                if ans not in ("y", "yes"):
                    print("Cancelled.")
                    return 0

            print(">> Packing and uploading OpenHome OS bundle...")
            tar_bytes = build_tar_gz_bytes(bundle_dir, include_deploy_conf=False)
            session.upload_bundle(tar_bytes, REMOTE_STAGE)

            env_prefix = " ".join(f"{k}={shlex.quote(v)}" for k, v in env_vars.items())
            inst_args = ["--features", ",".join(selected_ids)]
            effective_profile = cli_tier or args.profile
            if effective_profile:
                inst_args.extend(["--profile", effective_profile])
            if effective_no_packages:
                inst_args.append("--no-packages")
            if args.dry_run:
                inst_args.append("--dry-run")
            args_str = " ".join(shlex.quote(a) for a in inst_args)
            remote_exec = (
                f"{env_prefix} sh {shlex.quote(REMOTE_STAGE + '/' + INSTALLER_NAME)} {args_str}"
            ).strip()

            print(">> Running installer on router...")
            last_line = ""

            def _stream(line: str, is_err: bool) -> None:
                nonlocal last_line
                clean = re.sub(r"\x1b\[[0-9;]*m", "", line).strip()
                if not clean:
                    return
                if args.verbose or is_err or clean.startswith(("*", ">>", "!!", "xx", "Open:", "LuCI:", "Check:", "[dry-run]", "[staged]")):
                    if clean != last_line:
                        print(f"   {clean}")
                        last_line = clean

            rc, _out, _err = session.run(remote_exec, on_line=_stream, timeout=600)
            session.run(f"rm -rf {shlex.quote(REMOTE_STAGE)}", timeout=15)

            if rc != 0:
                print(f"\nxx Installer exited with code {rc}.", file=sys.stderr)
                return rc

            if args.dry_run:
                print("\n>> Dry-run completed cleanly (no changes applied).")
                return 0

            apply_dns_on_router(session, dns_cfg, lambda m: print(f">> {m}"), router_host=host)
            ok, msg = verify_web_ui(host, session)
            print(f"\n{'>>' if ok else '!!'} {msg}")
            if ok:
                print("!! Tip: You can change your DNS anytime from the Security tab -> DNS & Ad Blocking.")
                print("\n" + "+" + "-" * 64 + "+")
                print("| Thank you for installing OpenHome OS!                          |")
                print("| Please rate my project on GitHub if you like it:               |")
                print(f"|   {GITHUB_REPO:<61}|")
                print("| And please share it with your OpenWrt friends!                 |")
                print("+" + "-" * 64 + "+")
            return 0 if ok else 2
        except KeyboardInterrupt:
            print("\nInterrupted.", file=sys.stderr)
            return 130
        except Exception as exc:
            print(f"\nxx Error: {exc}", file=sys.stderr)
            return 1
        finally:
            session.close()
    finally:
        if temp_bundle_dir is not None:
            shutil.rmtree(temp_bundle_dir, ignore_errors=True)


if __name__ == "__main__":
    raise SystemExit(main())
