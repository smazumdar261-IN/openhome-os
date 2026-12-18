#!/usr/bin/env python3
"""
Interactive OpenHome OS installer wrapper for fresh OpenWrt / JIDU6801 routers.

Discovers available functions and flags directly from:
  github-jiohome-os/openhome-os-smazumdar261-IN.sh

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
DEFAULT_BUNDLE = _HERE if (_HERE / INSTALLER_NAME).is_file() else (_HERE / "github-jiohome-os")
REMOTE_TARBALL_URL = "https://github.com/smazumdar261-IN/openhome-os/archive/refs/heads/main.tar.gz"
REMOTE_STAGE = "/tmp/jiohome-bundle"
GITHUB_PROFILE = "https://github.com/smazumdar261-IN"
GITHUB_REPO = "https://github.com/smazumdar261-IN/openhome-os"

DNS_OPTIONS = [
    ("adguard", "AdGuard Ad-Blocking (Recommended, Free)", "Blocks most ads & trackers automatically for every device — no account needed."),
    ("nextdns", "NextDNS (Free Account + Stats + Quota Cache)", "Cloud ad/tracker blocker (300k/mo free at my.nextdns.io). Auto-enables dnsmasq cache to stretch free quota + Overview analytics."),
    ("quad9", "Quad9 Security (Malware & Scam Protection)", "Blocks dangerous phishing, virus, and scam websites automatically."),
    ("cloudflare", "Cloudflare Fast (Speed & Privacy)", "Fast, private encrypted DNS for faster browsing (does not block ads)."),
    ("adguard-local", "AdGuard Home (Local on This Router)", "Auto-installs AdGuard Home on the router + shows analytics on Overview (setup at http://<router>:3000, DNS port 5335)."),
    ("adguard-vps", "AdGuard Home (Free VPS — DNS Only via WireGuard)", "Routes ONLY DNS queries (not full traffic, saving VPS quota) to a free Oracle VPS (YouTube: Oracle Free VPS + WireGuard OpenWrt)."),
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
        "jiohome-check", "jiohome-netcheck", "openhome-led-sync", "98-openhome-led", "97-openhome-mesh-failover", "jiohome-qos", "jiohome-qos-apply",
        "jiohome-sysopt", "jiohome-sysoptd", "jiohome-monitor.sh", "openhome-version-check",
        "wg-dns-init", "wg-watchdog", "wg-watchdog.sh",
        "40-jiohome-qos", "99-wg-dns-failover",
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


def select_dns_interactive() -> DnsConfig:
    """Beginner-friendly interactive DNS selection & NextDNS/AdGuard setup wizard."""
    print("\n=== Choose Your Router's DNS (Privacy & Ad Blocking) ===")
    print("Not sure? Pick 1 (AdGuard Ad-Blocking) or press Enter for ISP Default.")
    print("(You can change or switch your DNS anytime later under Security -> DNS & Ad Blocking.)\n")
    for idx, (_key, title, desc) in enumerate(DNS_OPTIONS, 1):
        print(f"  {idx}. {title}")
        print(f"     {desc}")

    while True:
        raw = input("\nChoose DNS option [1-7, or Enter for 7 (ISP Default)]: ").strip()
        if raw == "":
            mode = "isp"
            break
        if raw.isdigit() and 1 <= int(raw) <= len(DNS_OPTIONS):
            mode = DNS_OPTIONS[int(raw) - 1][0]
            break
        print("Please enter a number from 1 to 7.")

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
        rc2, out2, err2 = session.run("ubus call jiohome dns_apply '{\"preset\":\"nextdns\"}'", timeout=60)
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
            f"ubus call jiohome dns_apply {shlex.quote(json.dumps({'preset': dns_cfg.mode}))}",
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
        session.run(f"ubus call jiohome adguard_home_save {shlex.quote(save_arg)}", timeout=20)
        if "ADG_BIN_OK" in iout:
            log_fn("AdGuard Home installed on router!")
            _rdy_rc, rdy_out, _ = session.run(
                "(grep -q 'port: 5335' /etc/adguardhome.yaml 2>/dev/null || "
                "(netstat -tuln 2>/dev/null || ss -tuln 2>/dev/null) | grep -q ':5335 ') "
                "&& echo ADG_5335_READY || echo ADG_NEEDS_WIZARD",
                timeout=15,
            )
            if "ADG_5335_READY" in rdy_out:
                rc2, out2, _ = session.run("ubus call jiohome dns_apply '{\"preset\":\"adguard-home\"}'", timeout=30)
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
            rc, out, err = session.run(f"ubus call jiohome adguard_home_save {shlex.quote(save_arg)}", timeout=20)
            if rc == 0:
                log_fn("VPS AdGuard host saved. Configure DNS-only wg_vps in VPN & Tailscale, then activate under Security -> DNS & Ad Blocking (Overview analytics load automatically!).")
            else:
                log_fn(f"!! Could not save VPS AdGuard host: {(err or out).strip()}")
        else:
            log_fn("VPS AdGuard skipped for now — set your VPS IP anytime under Security -> DNS & Ad Blocking.")


def run_tkinter_wizard(features: List[Feature], bundle_dir: Path, prefill_host: str = "") -> Optional[int]:
    """
    Launch an enhanced single-window split-pane Matrix-themed desktop installer (tkinter).
    Features on the left, DNS + guided config on the right, pinned footer + collapsible live log.
    Returns exit code int, or None if tkinter cannot initialize a display.
    """
    try:
        import tkinter as tk
        from tkinter import messagebox, scrolledtext
    except Exception:
        return None

    try:
        root = tk.Tk()
    except Exception:
        return None

    BG = "#060e0a"
    PANEL = "#0b1711"
    CARD = "#0e1d15"
    CARD_SEL = "#11281b"
    FG = "#d1fae5"
    SUB = "#94a3b8"
    ACC = "#22c55e"
    ACC_BRT = "#4ade80"
    MUTED = "#86efac"
    WARN = "#fbbf24"
    BORDER = "#14532d"

    root.title("OpenHome OS — OpenWrt Router Installer")
    root.configure(bg=BG)
    sw = max(860, root.winfo_screenwidth() - 40)
    sh = max(620, root.winfo_screenheight() - 70)
    root.geometry(f"{min(1220, sw)}x{min(820, sh)}")
    root.minsize(min(960, sw), min(640, sh))

    exit_code_holder = {"code": 0}
    log_q: "queue.Queue[Tuple[str, object]]" = queue.Queue()
    dns_short = {
        "adguard": ("AdGuard Public DNS", "AD BLOCK"),
        "nextdns": ("NextDNS (Free Account)", "CUSTOM STATS"),
        "adguard-local": ("AdGuard Home (This Router)", "LOCAL HOSTED"),
        "adguard-vps": ("AdGuard Home (Free VPS + WG)", "VPS TUNNEL"),
        "quad9": ("Quad9 Security (9.9.9.9)", "SECURITY"),
        "cloudflare": ("Cloudflare Speed (1.1.1.1)", "FASTEST"),
        "isp": ("ISP Default DNS", "DEFAULT"),
    }

    # --- 1. Compact Header Banner ---
    hdr = tk.Frame(root, bg=PANEL, highlightbackground=ACC, highlightthickness=2, padx=16, pady=10)
    hdr.pack(fill="x", padx=14, pady=(12, 6))
    hdr_l = tk.Frame(hdr, bg=PANEL)
    hdr_l.pack(side="left", fill="x", expand=True)
    tk.Label(hdr_l, text="[ OPENHOME OS ]  Consumer OpenWrt Dashboard Installer", fg=ACC_BRT, bg=PANEL, font=("Monospace", 14, "bold")).pack(anchor="w")
    tk.Label(hdr_l, text="100% local on your router  ·  Zero telemetry  ·  Automatic loop-free DNS failover", fg=MUTED, bg=PANEL, font=("Sans", 9)).pack(anchor="w", pady=(2, 0))
    hdr_r = tk.Frame(hdr, bg=PANEL)
    hdr_r.pack(side="right", anchor="e")
    tk.Label(hdr_r, text=f"{GITHUB_REPO}", fg=MUTED, bg=PANEL, font=("Monospace", 9)).pack(anchor="e")
    tk.Label(hdr_r, text="If you like it, please rate my project on GitHub!", fg=WARN, bg=PANEL, font=("Sans", 10, "bold")).pack(anchor="e", pady=(2, 0))

    # --- 2. Compact Cables + Target Router Bar ---
    s1 = tk.Frame(root, bg=PANEL, highlightbackground=BORDER, highlightthickness=1, padx=14, pady=8)
    s1.pack(fill="x", padx=14, pady=(0, 8))
    cables_var = tk.BooleanVar(value=True)
    tk.Checkbutton(
        s1,
        text="1. LAN (PC <-> Router) & WAN (Internet <-> Router) cables connected",
        variable=cables_var,
        fg=ACC_BRT,
        bg=PANEL,
        selectcolor=BG,
        activebackground=PANEL,
        activeforeground=ACC_BRT,
        highlightthickness=0,
        bd=0,
        font=("Sans", 10, "bold"),
        cursor="hand2",
    ).pack(side="left")

    row_ip = tk.Frame(s1, bg=PANEL)
    row_ip.pack(side="right")
    tk.Label(row_ip, text="Router IP:", fg=FG, bg=PANEL, font=("Sans", 10, "bold")).pack(side="left")
    host_var = tk.StringVar(value=prefill_host or "192.168.1.1")
    tk.Entry(row_ip, textvariable=host_var, width=16, font=("Monospace", 10), bg=BG, fg=ACC_BRT, insertbackground=ACC_BRT, relief="flat", highlightbackground=BORDER, highlightthickness=1).pack(side="left", padx=(6, 14), ipady=3)
    tk.Label(row_ip, text="SSH Password (blank if fresh):", fg=FG, bg=PANEL, font=("Sans", 10)).pack(side="left")
    pw_var = tk.StringVar(value="")
    tk.Entry(row_ip, textvariable=pw_var, show="*", width=16, font=("Monospace", 10), bg=BG, fg=ACC_BRT, insertbackground=ACC_BRT, relief="flat", highlightbackground=BORDER, highlightthickness=1).pack(side="left", padx=(6, 0), ipady=3)

    # --- 3. Pinned Bottom Footer + Collapsible Log (pack side='bottom' before center pane!) ---
    footer = tk.Frame(root, bg=PANEL, highlightbackground=BORDER, highlightthickness=1, padx=14, pady=10)
    footer.pack(side="bottom", fill="x", padx=14, pady=(6, 12))

    summary_var = tk.StringVar(value="")
    tk.Label(footer, textvariable=summary_var, fg=MUTED, bg=PANEL, font=("Sans", 10, "bold")).pack(side="left")

    log_drawer = tk.Frame(root, bg=BG, padx=14, pady=0)
    log_box = scrolledtext.ScrolledText(log_drawer, height=9, bg="#030a06", fg=ACC_BRT, font=("Monospace", 9), relief="flat", highlightbackground=BORDER, highlightthickness=1)
    log_box.pack(fill="both", expand=True)
    log_open = {"shown": False}

    def _toggle_log(force: Optional[bool] = None) -> None:
        show = (not log_open["shown"]) if force is None else force
        if show == log_open["shown"]:
            return
        log_open["shown"] = show
        if show:
            log_drawer.pack(side="bottom", fill="x", padx=0, pady=(0, 4), before=footer)
            log_btn.configure(text="Hide Log")
        else:
            log_drawer.pack_forget()
            log_btn.configure(text="Show Log")

    install_btn = tk.Button(footer, text="Install OpenHome OS Now", bg=ACC, fg="#031208", activebackground=ACC_BRT, font=("Sans", 10, "bold"), relief="flat", padx=18, pady=7, cursor="hand2")
    install_btn.pack(side="right", padx=(8, 0))
    close_btn = tk.Button(footer, text="Quit", bg=CARD, fg=FG, activebackground=BORDER, font=("Sans", 10), relief="flat", padx=12, pady=7, command=root.destroy, cursor="hand2")
    close_btn.pack(side="right", padx=(8, 0))
    log_btn = tk.Button(footer, text="Show Log", bg=CARD, fg=MUTED, activebackground=BORDER, font=("Sans", 10), relief="flat", padx=12, pady=7, command=lambda: _toggle_log(), cursor="hand2")
    log_btn.pack(side="right")

    # --- 4. Center Two-Column Workspace (Features Left | DNS + Guided Setup Right) ---
    split = tk.Frame(root, bg=BG)
    split.pack(fill="both", expand=True, padx=14, pady=0)
    split.grid_columnconfigure(0, weight=11, uniform="pane")
    split.grid_columnconfigure(1, weight=10, uniform="pane")
    split.grid_rowconfigure(0, weight=1)

    # LEFT PANE: Features
    left_pane = tk.Frame(split, bg=PANEL, highlightbackground=BORDER, highlightthickness=1, padx=12, pady=10)
    left_pane.grid(row=0, column=0, sticky="nsew", padx=(0, 6))

    l_hdr = tk.Frame(left_pane, bg=PANEL)
    l_hdr.pack(fill="x", pady=(0, 8))
    tk.Label(l_hdr, text="2. Router Features", fg=ACC_BRT, bg=PANEL, font=("Sans", 12, "bold")).pack(side="left")
    feat_count_lbl = tk.Label(l_hdr, text="", fg=WARN, bg=PANEL, font=("Sans", 9, "bold"))
    feat_count_lbl.pack(side="left", padx=10)

    feat_vars: List[Tuple[Feature, tk.BooleanVar]] = []

    def _update_summary(*_a) -> None:
        sel_n = sum(1 for f, v in feat_vars if f.required or v.get())
        feat_count_lbl.configure(text=f"({sel_n}/{len(feat_vars)} selected — keep all if unsure)")
        d_title = dns_short.get(dns_var.get(), (dns_var.get(), ""))[0]
        summary_var.set(f"Ready: {sel_n} features  ·  DNS: {d_title}  ·  Auto Failover: ON")

    def _set_all_features(include_optional: bool) -> None:
        for f, v in feat_vars:
            v.set(True if f.required else include_optional)
        _update_summary()

    tk.Button(l_hdr, text="Minimal", bg=CARD, fg=SUB, activebackground=BORDER, relief="flat", font=("Sans", 9), padx=8, pady=3, command=lambda: _set_all_features(False), cursor="hand2").pack(side="right", padx=(4, 0))
    tk.Button(l_hdr, text="Select All", bg=CARD, fg=ACC_BRT, activebackground=BORDER, relief="flat", font=("Sans", 9, "bold"), padx=8, pady=3, command=lambda: _set_all_features(True), cursor="hand2").pack(side="right")

    f_canvas = tk.Canvas(left_pane, bg=PANEL, highlightthickness=0)
    f_vbar = tk.Scrollbar(left_pane, orient="vertical", command=f_canvas.yview)
    f_inner = tk.Frame(f_canvas, bg=PANEL)
    f_inner_id = f_canvas.create_window((0, 0), window=f_inner, anchor="nw")
    f_canvas.configure(yscrollcommand=f_vbar.set)
    f_vbar.pack(side="right", fill="y")
    f_canvas.pack(side="left", fill="both", expand=True)

    f_desc_labels: List[tk.Label] = []

    def _on_f_cfg(_e=None) -> None:
        f_canvas.configure(scrollregion=f_canvas.bbox("all"))
        cw = max(360, f_canvas.winfo_width() - 8)
        f_canvas.itemconfig(f_inner_id, width=cw)
        for dl in f_desc_labels:
            dl.configure(wraplength=max(280, cw - 52))

    f_inner.bind("<Configure>", _on_f_cfg)
    f_canvas.bind("<Configure>", _on_f_cfg)

    def _wheel_scroll(event) -> None:
        if getattr(event, "num", None) == 4:
            f_canvas.yview_scroll(-2, "units")
        elif getattr(event, "num", None) == 5:
            f_canvas.yview_scroll(2, "units")
        elif getattr(event, "delta", 0):
            f_canvas.yview_scroll(int(-1 * (event.delta / 120)), "units")

    def _bind_wheel(_e=None) -> None:
        f_canvas.bind_all("<MouseWheel>", _wheel_scroll)
        f_canvas.bind_all("<Button-4>", _wheel_scroll)
        f_canvas.bind_all("<Button-5>", _wheel_scroll)

    def _unbind_wheel(_e=None) -> None:
        f_canvas.unbind_all("<MouseWheel>")
        f_canvas.unbind_all("<Button-4>")
        f_canvas.unbind_all("<Button-5>")

    f_canvas.bind("<Enter>", _bind_wheel)
    f_canvas.bind("<Leave>", _unbind_wheel)

    for f in features:
        v = tk.BooleanVar(value=f.enabled)
        feat_vars.append((f, v))
        card = tk.Frame(f_inner, bg=CARD, highlightbackground=BORDER, highlightthickness=1, padx=10, pady=6)
        card.pack(fill="x", pady=3, padx=(0, 4))
        top_r = tk.Frame(card, bg=CARD)
        top_r.pack(fill="x")
        cb = tk.Checkbutton(
            top_r,
            text=f.label,
            variable=v,
            command=_update_summary,
            state="disabled" if f.required else "normal",
            disabledforeground=FG,
            fg=ACC_BRT if f.required else FG,
            bg=CARD,
            selectcolor=BG,
            activebackground=CARD,
            activeforeground=ACC_BRT,
            highlightthickness=0,
            bd=0,
            font=("Sans", 10, "bold"),
            cursor="arrow" if f.required else "hand2",
        )
        cb.pack(side="left", anchor="w")
        badge_txt = "REQUIRED" if f.required else "OPTIONAL"
        badge_bg = "#14532d" if f.required else "#1e293b"
        badge_fg = ACC_BRT if f.required else "#cbd5e1"
        tk.Label(top_r, text=badge_txt, bg=badge_bg, fg=badge_fg, font=("Monospace", 8, "bold"), padx=6, pady=1).pack(side="right")
        dl = tk.Label(card, text=f.description, fg=SUB, bg=CARD, font=("Sans", 9), justify="left", wraplength=460)
        dl.pack(anchor="w", padx=(22, 4), pady=(2, 0))
        f_desc_labels.append(dl)
        if not f.required:
            def _toggle_card(_ev, var=v):
                var.set(not var.get())
                _update_summary()
            dl.bind("<Button-1>", _toggle_card)
            card.bind("<Button-1>", _toggle_card)

    # RIGHT PANE: DNS & Ad Blocking + Dynamic Setup Drawer
    right_pane = tk.Frame(split, bg=PANEL, highlightbackground=BORDER, highlightthickness=1, padx=12, pady=10)
    right_pane.grid(row=0, column=1, sticky="nsew", padx=(6, 0))

    tk.Label(right_pane, text="3. Internet DNS & Ad Blocking", fg=ACC_BRT, bg=PANEL, font=("Sans", 12, "bold")).pack(anchor="w")
    tk.Label(right_pane, text="Pick how your router blocks ads. Switch anytime later in Security -> DNS & Ad Blocking.", fg=WARN, bg=PANEL, font=("Sans", 9)).pack(anchor="w", pady=(1, 8))

    dns_var = tk.StringVar(value="adguard")
    dns_cards: Dict[str, Tuple[tk.Frame, tk.Widget]] = {}
    nd_label_var = tk.StringVar(value="Home")
    nd_prof_var = tk.StringVar(value="")
    nd_key_var = tk.StringVar(value="")
    vps_ip_var = tk.StringVar(value="")

    dns_list_frame = tk.Frame(right_pane, bg=PANEL)
    dns_list_frame.pack(fill="x")
    extra_frame = tk.Frame(right_pane, bg=BG, highlightbackground=ACC, highlightthickness=1, padx=12, pady=10)
    extra_frame.pack(fill="both", expand=True, pady=(8, 0))

    def _refresh_dns_extra(*_args) -> None:
        sel = dns_var.get()
        for k, (cframe, rbtn) in dns_cards.items():
            is_sel = (k == sel)
            cframe.configure(
                bg=CARD_SEL if is_sel else CARD,
                highlightbackground=ACC if is_sel else BORDER,
                highlightthickness=2 if is_sel else 1,
            )
            for ch in cframe.winfo_children():
                try:
                    if isinstance(ch, tk.Frame):
                        ch.configure(bg=CARD_SEL if is_sel else CARD)
                        for sub in ch.winfo_children():
                            if isinstance(sub, (tk.Radiobutton, tk.Label)) and sub.cget("font") != "Monospace 8 bold":
                                if sub.cget("bg") in (CARD, CARD_SEL):
                                    sub.configure(bg=CARD_SEL if is_sel else CARD)
                    elif ch.cget("bg") in (CARD, CARD_SEL):
                        ch.configure(bg=CARD_SEL if is_sel else CARD)
                except Exception:
                    pass
            if isinstance(rbtn, tk.Radiobutton):
                rbtn.configure(bg=CARD_SEL if is_sel else CARD, activebackground=CARD_SEL if is_sel else CARD)

        for child in extra_frame.winfo_children():
            child.destroy()

        if sel == "nextdns":
            tk.Label(extra_frame, text="NextDNS Free Guided Setup (No VPS Needed)", fg=ACC_BRT, bg=BG, font=("Sans", 10, "bold")).pack(anchor="w")
            tk.Label(
                extra_frame,
                text="1. Open https://my.nextdns.io (free: 300,000 queries/month).\n"
                     "2. Setup tab -> copy your 6-character 'ID'.\n"
                     "3. Optional (for Overview analytics): Email -> Account -> API -> copy API Key.\n"
                     "Quota Saver: 10,000-entry router dnsmasq cache turns on automatically!",
                fg=FG,
                bg=BG,
                font=("Sans", 9),
                justify="left",
                wraplength=480,
            ).pack(anchor="w", pady=(4, 8))
            g = tk.Frame(extra_frame, bg=BG)
            g.pack(fill="x")
            tk.Label(g, text="Label:", fg=FG, bg=BG, font=("Sans", 9), width=11, anchor="w").grid(row=0, column=0, sticky="w", pady=3)
            tk.Entry(g, textvariable=nd_label_var, width=16, font=("Monospace", 10), bg=PANEL, fg=ACC_BRT, insertbackground=ACC_BRT, relief="flat", highlightbackground=BORDER, highlightthickness=1).grid(row=0, column=1, sticky="w", padx=6, pady=3, ipady=2)
            tk.Label(g, text="Profile ID:", fg=FG, bg=BG, font=("Sans", 9), width=11, anchor="w").grid(row=1, column=0, sticky="w", pady=3)
            tk.Entry(g, textvariable=nd_prof_var, width=16, font=("Monospace", 10), bg=PANEL, fg=ACC_BRT, insertbackground=ACC_BRT, relief="flat", highlightbackground=BORDER, highlightthickness=1).grid(row=1, column=1, sticky="w", padx=6, pady=3, ipady=2)
            tk.Label(g, text="API Key (opt):", fg=FG, bg=BG, font=("Sans", 9), width=11, anchor="w").grid(row=2, column=0, sticky="w", pady=3)
            tk.Entry(g, textvariable=nd_key_var, show="*", width=26, font=("Monospace", 10), bg=PANEL, fg=ACC_BRT, insertbackground=ACC_BRT, relief="flat", highlightbackground=BORDER, highlightthickness=1).grid(row=2, column=1, sticky="w", padx=6, pady=3, ipady=2)
        elif sel == "adguard-local":
            tk.Label(extra_frame, text="AdGuard Home (Auto-Installed Locally on Router)", fg=ACC_BRT, bg=BG, font=("Sans", 10, "bold")).pack(anchor="w")
            tk.Label(
                extra_frame,
                text="• Installs 'adguardhome' automatically on OpenWrt and wires Overview analytics.\n"
                     "• After install, open http://<ROUTER_IP>:3000 -> finish wizard:\n"
                     "  Web Port = 3000  |  DNS Port = 5335\n"
                     "• Then click 'Use this AdGuard' in Security -> DNS & Ad Blocking.",
                fg=MUTED,
                bg=BG,
                font=("Sans", 9),
                justify="left",
                wraplength=480,
            ).pack(anchor="w", pady=(6, 0))
        elif sel == "adguard-vps":
            tk.Label(extra_frame, text="AdGuard Home on Free VPS + WireGuard (DNS-Only Mode)", fg=ACC_BRT, bg=BG, font=("Sans", 10, "bold")).pack(anchor="w")
            tk.Label(
                extra_frame,
                text="• Search YouTube: \"How to install AdGuard Home on Oracle Free VPS and connect WireGuard to OpenWrt\".\n"
                     "• Quota Guard: Route ONLY DNS over wg_vps (AllowedIPs = <VPS_IP>/32, NOT 0.0.0.0/0 all traffic) so free VPS bandwidth isn't wasted.",
                fg=FG,
                bg=BG,
                font=("Sans", 9),
                justify="left",
                wraplength=480,
            ).pack(anchor="w", pady=(4, 8))
            r2 = tk.Frame(extra_frame, bg=BG)
            r2.pack(fill="x")
            tk.Label(r2, text="VPS Tunnel IP (opt):", fg=FG, bg=BG, font=("Sans", 9)).pack(side="left")
            tk.Entry(r2, textvariable=vps_ip_var, width=20, font=("Monospace", 10), bg=PANEL, fg=ACC_BRT, insertbackground=ACC_BRT, relief="flat", highlightbackground=BORDER, highlightthickness=1).pack(side="left", padx=8, ipady=2)
        else:
            short_name, _b = dns_short.get(sel, (sel, ""))
            tk.Label(extra_frame, text=f"{short_name} — Ready Out of the Box", fg=ACC_BRT, bg=BG, font=("Sans", 10, "bold")).pack(anchor="w")
            tk.Label(
                extra_frame,
                text="• No account, API key, or VPS required.\n"
                     "• Automatic ISP backup failover activates if upstream DNS stops responding.",
                fg=MUTED,
                bg=BG,
                font=("Sans", 9),
                justify="left",
                wraplength=480,
            ).pack(anchor="w", pady=(6, 0))
        _update_summary()

    for key, _long_title, desc in DNS_OPTIONS:
        short_title, tag_lbl = dns_short.get(key, (key, ""))
        dc = tk.Frame(dns_list_frame, bg=CARD, highlightbackground=BORDER, highlightthickness=1, padx=8, pady=3, cursor="hand2")
        dc.pack(fill="x", pady=2)
        top_d = tk.Frame(dc, bg=CARD)
        top_d.pack(fill="x")
        rb = tk.Radiobutton(
            top_d,
            text=short_title,
            variable=dns_var,
            value=key,
            command=_refresh_dns_extra,
            fg=FG,
            bg=CARD,
            selectcolor=BG,
            activebackground=CARD,
            activeforeground=ACC_BRT,
            highlightthickness=0,
            bd=0,
            font=("Sans", 9, "bold"),
            cursor="hand2",
        )
        rb.pack(side="left", anchor="w")
        tk.Label(top_d, text=tag_lbl, bg="#14532d", fg=ACC_BRT, font=("Monospace", 8, "bold"), padx=6, pady=1).pack(side="right")
        dlbl = tk.Label(dc, text=desc, fg=SUB, bg=CARD, font=("Sans", 8), justify="left", wraplength=480)
        dlbl.pack(anchor="w", padx=(22, 4))

        def _pick_dns(_ev, k=key):
            dns_var.set(k)
            _refresh_dns_extra()

        dc.bind("<Button-1>", _pick_dns)
        dlbl.bind("<Button-1>", _pick_dns)
        dns_cards[key] = (dc, rb)

    _refresh_dns_extra()
    _update_summary()

    def _append_log(txt: str) -> None:
        log_box.insert("end", txt + "\n")
        log_box.see("end")

    def _poll_q() -> None:
        try:
            while True:
                kind, payload = log_q.get_nowait()
                if kind == "log":
                    _append_log(str(payload))
                elif kind == "done":
                    ok_res, msg_res = payload  # type: ignore
                    install_btn.configure(state="normal", text="Install OpenHome OS Now")
                    exit_code_holder["code"] = 0 if ok_res else 2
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
        if root.winfo_exists():
            root.after(120, _poll_q)

    def _start_install() -> None:
        if not cables_var.get():
            messagebox.showwarning("Connect Cables First", "Please plug LAN (PC <-> Router) and WAN (Internet <-> Router) cables before installing.")
            return
        try:
            target_host = validate_host(host_var.get())
        except ValueError as exc:
            messagebox.showerror("Invalid Router IP", str(exc))
            return

        sel_ids = [f.id for f, v in feat_vars if f.required or v.get()]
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

        _toggle_log(True)
        install_btn.configure(state="disabled", text="Installing...")
        log_box.delete("1.0", "end")

        def _worker() -> None:
            session = RouterSession(host=target_host, user="root", port=22)
            try:
                log_q.put(("log", f">> Connecting to root@{target_host}:22 ..."))
                session.connect(lambda: pw_var.get())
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
                    env_parts.append(f"JIOHOME_TARGET_SHA={shlex.quote(head_sha)}")
                env_prefix = (" ".join(env_parts) + " ") if env_parts else ""
                remote_exec = f"{env_prefix}sh {shlex.quote(REMOTE_STAGE + '/' + INSTALLER_NAME)} --features {shlex.quote(','.join(sel_ids))}"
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

    install_btn.configure(command=_start_install)
    root.after(120, _poll_q)
    root.mainloop()
    return exit_code_holder["code"]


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
    """Check /openhomeos (and /jiohomeos alias), root / redirect, /cgi-bin/luci/ fallback, and ubus jiohome."""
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

    rc, out, _ = session.run("ubus -v list jiohome 2>/dev/null | head -n 5", timeout=10)
    ubus_ok = rc == 0 and "jiohome" in out
    rc_s, out_s, _ = session.run("ubus -v list openwrt.services 2>/dev/null | head -n 5", timeout=10)
    svc_ok = rc_s == 0 and "openwrt.services" in out_s

    if jio_url and ubus_ok and svc_ok:
        root_note = f"{reachable_scheme}://{host}/ -> /openhomeos/" if root_ok else f"check root {reachable_scheme}://{host}/"
        luci_note = "LuCI fallback /cgi-bin/luci/ OK" if luci_ok else "LuCI fallback check inconclusive"
        return True, f"Web UI reachable at {jio_url} ({root_note}; {luci_note}; ubus jiohome + openwrt.services OK)."
    if jio_url:
        missing = [n for n, ok_v in (("jiohome", ubus_ok), ("openwrt.services", svc_ok)) if not ok_v]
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
        description="Interactive installer for OpenHome OS on OpenWrt / JIDU6801 routers."
    )
    parser.add_argument("--host", help="Target OpenWrt router IP/hostname (prompted if omitted)")
    parser.add_argument("--user", default="root", help="SSH username (default: root)")
    parser.add_argument("--port", type=int, default=22, help="SSH port (default: 22)")
    parser.add_argument("--bundle", type=Path, default=DEFAULT_BUNDLE, help="Path to github-jiohome-os bundle")
    parser.add_argument("--features", help="Comma-separated feature IDs (or 'all'), skips interactive menu")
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
        if not args.list_features and not args.yes:
            has_tk = False
            try:
                import tkinter  # noqa: F401
                has_tk = True
            except Exception:
                pass
            ui_mode_txt = "Desktop App Window (tkinter)" if (has_tk and not args.tui and not args.plain_menu) else ("Clickable Terminal (curses)" if curses is not None and not args.plain_menu else "Numbered Menu")
            ssh_ok = bool(shutil.which("ssh"))
            print(">> System check:")
            print(f"   [OK] Python 3 ({sys.version.split()[0]})")
            print(f"   [{'OK' if ssh_ok else '!!'}] SSH Client ({'ssh ready' if ssh_ok else 'missing ssh'})")
            print(f"   [OK] Installer UI: {ui_mode_txt}")
            print("   Note: Any temporary helpers added by the one-liner are removed automatically on finish.\n")

        # Launch native mouse+keyboard desktop window when GUI display + tkinter exist
        if (
            not args.tui
            and not args.plain_menu
            and not args.yes
            and not args.dry_run
            and not args.no_packages
            and not args.features
            and sys.stdin.isatty()
        ):
            print(">> Opening OpenHome OS Setup Window...")
            sys.stdout.flush()
            gui_rc = run_tkinter_wizard(features, bundle_dir, prefill_host=args.host or "")
            if gui_rc is not None:
                return gui_rc

        if not args.yes and not args.dry_run and not args.no_packages:
            if not early_wan_port_warning():
                return 0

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

        dns_cfg = DnsConfig(mode="isp")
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
                env_vars["JIOHOME_TARGET_SHA"] = head_sha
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
