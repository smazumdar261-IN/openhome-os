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
import os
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
import urllib.error
import urllib.request
from dataclasses import dataclass
from pathlib import Path
from typing import Callable, Dict, List, Optional, Tuple


_HERE = Path(__file__).resolve().parent
INSTALLER_NAME = "openhome-os-smazumdar261-IN.sh"
DEFAULT_BUNDLE = _HERE if (_HERE / INSTALLER_NAME).is_file() else (_HERE / "github-jiohome-os")
REMOTE_TARBALL_URL = "https://github.com/smazumdar261-IN/openhome-os/archive/refs/heads/main.tar.gz"
REMOTE_STAGE = "/tmp/jiohome-bundle"
GITHUB_PROFILE = "https://github.com/smazumdar261-IN"
GITHUB_REPO = "https://github.com/smazumdar261-IN/openhome-os"


def print_banner() -> None:
    """Display the OpenHome OS attribution banner cleanly."""
    tty = sys.stdout.isatty()
    c_cyan = "\033[1;36m" if tty else ""
    c_bold = "\033[1m" if tty else ""
    c_gold = "\033[1;33m" if tty else ""
    c_dim = "\033[2m" if tty else ""
    c_rst = "\033[0m" if tty else ""
    w = 64
    top = "+" + "-" * w + "+"
    def row(text: str, color: str = "") -> str:
        pad = max(0, w - 2 - len(text))
        return f"| {color}{text}{c_rst if color else ''}{' ' * pad} |"
    print(f"{c_cyan}{top}{c_rst}")
    print(row("OpenHome OS  -  OpenWrt Router Installer", c_bold + c_cyan))
    print(row(f"Developed by : {GITHUB_PROFILE}"))
    print(row(f"Project Link : {GITHUB_REPO}"))
    print(row("If you like it, please rate / star my project on GitHub!", c_gold))
    print(f"{c_cyan}{top}{c_rst}")
    if tty:
        print(f"{c_dim}  Runs locally on your router. No telemetry, automatic DNS failover.{c_rst}\n")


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


def build_tar_gz_bytes(bundle_dir: Path, include_deploy_conf: bool = False) -> bytes:
    """Pack bundle_dir into an in-memory .tar.gz archive (excluding .git and junk)."""
    buf = io.BytesIO()
    skip_names = {".git", "__pycache__", ".DS_Store", "screenshots"}
    with tarfile.open(fileobj=buf, mode="w:gz") as tf:
        for root, dirs, files in os.walk(bundle_dir):
            dirs[:] = sorted(d for d in dirs if d not in skip_names)
            for fname in sorted(files):
                if fname in skip_names:
                    continue
                if fname == "deploy.conf" and not include_deploy_conf:
                    continue
                fpath = Path(root) / fname
                rel = fpath.relative_to(bundle_dir).as_posix()
                tf.add(fpath, arcname=rel, recursive=False)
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
            if "timed out" in stderr_l or "no route" in stderr_l or "refused" in stderr_l:
                raise ConnectionError(f"Cannot reach {self.user}@{self.host}:{self.port}: {probe.stderr.strip()}")

        # Key auth did not succeed; ask for password only now.
        self.password = prompt_password_fn()
        if not self.password:
            raise PermissionError("No SSH password provided.")

        # Try standard OpenSSH + SSH_ASKPASS first (works on Linux, macOS, Termux & Windows without third-party packages)
        if shutil.which("ssh"):
            try:
                self._prepare_askpass()
                self.mode = "ssh_askpass"
                rc, out, err = self.run("echo __JIO_SSH_OK__", timeout=15)
                if rc == 0 and "__JIO_SSH_OK__" in out:
                    return
                if "permission denied" in (err or "").lower():
                    raise PermissionError(f"SSH password rejected for {self.user}@{self.host}.")
            except PermissionError:
                self.mode = None
                raise
            except Exception:
                self.mode = None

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
            ap.write_text("@echo off\necho %OPENHOME_SSH_PW%\n", encoding="utf-8")
        else:
            ap = d / "ap.sh"
            ap.write_text("#!/bin/sh\nprintf '%s\\n' \"$OPENHOME_SSH_PW\"\n", encoding="utf-8")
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
    """Interactive arrow-key + Space checklist using curses. Returns None if cancelled."""
    selected = [f.enabled for f in features]

    def _ui(stdscr) -> Optional[List[bool]]:
        curses.curs_set(0)
        stdscr.keypad(True)
        idx = 0
        scroll = 0
        while True:
            stdscr.erase()
            max_y, max_x = stdscr.getmaxyx()
            header = "OpenHome OS Feature Selector  [Up/Down: move | Space: toggle | a: all | n: minimal | Enter: install | q: quit]"
            stdscr.addnstr(0, 0, header, max_x - 1, curses.A_BOLD)
            stdscr.addnstr(1, 0, "-" * min(len(header), max_x - 1), max_x - 1)

            footer_rows = 6
            list_rows = max(4, max_y - 2 - footer_rows)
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
                req_tag = " (required)" if f.required else ""
                line = f" {mark} {f.label}{req_tag}"
                attr = curses.A_REVERSE if fi == idx else curses.A_NORMAL
                stdscr.addnstr(2 + row_i, 0, line.ljust(max_x - 1), max_x - 1, attr)

            cur = features[idx]
            fy = 2 + list_rows
            stdscr.addnstr(fy, 0, "-" * (max_x - 1), max_x - 1)
            pkgs = ", ".join(cur.packages) if cur.packages else "(scripts & settings only)"
            stdscr.addnstr(fy + 1, 0, f"{cur.label} ({cur.id})  |  Packages: {pkgs}", max_x - 1, curses.A_BOLD)
            wrapped = textwrap.wrap(cur.description, max(20, max_x - 2))[:2]
            for wi, wline in enumerate(wrapped):
                stdscr.addnstr(fy + 2 + wi, 0, wline, max_x - 1)
            cnt = sum(1 for v in selected if v)
            stdscr.addnstr(fy + 4, 0, f"Selected: {cnt}/{len(features)} features", max_x - 1)
            stdscr.refresh()

            ch = stdscr.getch()
            if ch in (curses.KEY_UP, ord("k")):
                idx = (idx - 1) % len(features)
            elif ch in (curses.KEY_DOWN, ord("j")):
                idx = (idx + 1) % len(features)
            elif ch == ord(" "):
                if not features[idx].required:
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
    """Numbered toggle checklist fallback for non-curses terminals."""
    while True:
        print("\nAvailable OpenHome OS Functions:")
        for i, f in enumerate(features, 1):
            mark = "[*]" if f.required else ("[x]" if f.enabled else "[ ]")
            req_tag = " (required)" if f.required else ""
            print(f"  {i:2d}. {mark} {f.label}{req_tag}")
            print(f"      {f.description}")
        print("\nCommands: enter numbers (e.g. '3,14') to toggle, 'all', 'min', 'q' to quit, or Enter to continue:")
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
                    print(f"  '{f.label}' is required and stays enabled.")
                else:
                    f.enabled = not f.enabled
            else:
                print(f"Number out of range: {num}")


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

    if jio_url:
        root_note = f"{reachable_scheme}://{host}/ -> /openhomeos/" if root_ok else f"check root {reachable_scheme}://{host}/"
        luci_note = "LuCI fallback /cgi-bin/luci/ OK" if luci_ok else "LuCI fallback check inconclusive"
        ubus_note = "ubus 'jiohome' registered" if ubus_ok else "ubus 'jiohome' empty (check rpcd)"
        return True, f"Web UI reachable at {jio_url} ({root_note}; {luci_note}; {ubus_note})."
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
    parser.add_argument("--plain-menu", action="store_true", help="Use numbered text menu instead of curses")
    parser.add_argument("--verbose", action="store_true", help="Stream full installer output without filtering")
    parser.add_argument("-y", "--yes", action="store_true", help="Skip final confirmation prompt")
    args = parser.parse_args(argv)

    print_banner()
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

        print(f"Bundle: {bundle_dir} ({len(features)} functions discovered)\n")

        if not args.yes and not args.dry_run and not args.no_packages:
            if not early_wan_port_warning():
                return 0

        try:
            raw_host = args.host or input("\nTarget OpenWrt router IP: ")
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

        selected_ids = [f.id for f in features if f.enabled]
        print("\nSelected functions:")
        for f in features:
            if f.enabled:
                print(f"  [x] {f.label} ({f.id})")

        session = RouterSession(host=host, user=args.user, port=args.port)
        try:
            print(f"\n>> Connecting to {args.user}@{host}:{args.port} (trying key auth first)...")
            session.connect(lambda: getpass.getpass(f"SSH password for {args.user}@{host}: "))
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
            if not args.yes and sys.stdin.isatty():
                env_vars = prompt_optional_placeholders()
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

            ok, msg = verify_web_ui(host, session)
            print(f"\n{'>>' if ok else '!!'} {msg}")
            if ok:
                print("\n" + "+" + "-" * 64 + "+")
                print("| Thank you for installing OpenHome OS!                          |")
                print("| Please rate / star my project on GitHub if you like it:        |")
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
