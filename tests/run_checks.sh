#!/bin/sh
# OpenHome OS automated sanity & regression checker (run before every push).
set -eu
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

echo "[1/5] Checking JS syntax & static traps..."
for f in files/www/claudejioidu/*.js files/www/claudejioidu/pages/*.js luci-backups/claudejioidu/*.js luci-backups/claudejioidu/pages/*.js; do
    [ -f "$f" ] && node --check "$f"
done
for f in files/www/claudejioidu/pages/*.js luci-backups/claudejioidu/pages/*.js; do
    [ -f "$f" ] || continue
    if grep -q '\bico(' "$f"; then
        grep -qE '\bico\b.*icons\.js|function ico|const ico' "$f" || { echo "FAIL: undefined ico() in $f" >&2; exit 1; }
    fi
done
! grep -rn "= *openModal(" files/www/claudejioidu/ luci-backups/claudejioidu/ || { echo "FAIL: openModal() returns undefined; use 4th onMount callback" >&2; exit 1; }

echo "[2/5] Checking shell scripts..."
for f in go openhome-os-smazumdar261-IN.sh files/etc/init.d/* files/etc/hotplug.d/*/* files/usr/bin/* files/usr/libexec/*.sh files/usr/libexec/rpcd/* files/usr/local/sbin/* files/usr/sbin/* luci-backups/rpcd/*; do
    [ -f "$f" ] || continue
    head -n 1 "$f" | grep -q 'lua' && continue
    sh -n "$f"
done
for f in luci-backups/*; do
    [ -f "$f" ] || continue
    head -n 1 "$f" | grep -qE '^#!.*sh' || continue
    sh -n "$f"
done

echo "[3/5] Checking Python & JSON..."
python3 -m py_compile install_openhome_router.py
for f in files/usr/share/rpcd/acl.d/*.json luci-backups/acl/*.json; do
    [ -f "$f" ] && python3 -c "import json,sys; json.load(open(sys.argv[1]))" "$f"
done

echo "[4/5] Checking installer --dry-run..."
sh openhome-os-smazumdar261-IN.sh --dry-run >/dev/null

echo "[5/5] Checking Windows NTFS +x restoration & macOS ._ filter..."
python3 - <<'PY'
import io, os, shutil, stat, subprocess, tarfile, tempfile
from pathlib import Path
import install_openhome_router as mod

with tempfile.TemporaryDirectory() as td:
    td_p = Path(td)
    stripped = td_p / "win_sim"
    shutil.copytree(".", stripped, ignore=shutil.ignore_patterns(".git", "__pycache__", "screenshots"))
    for r, _, fs in os.walk(stripped):
        for fn in fs:
            os.chmod(Path(r) / fn, 0o644)
    (stripped / "files/usr/libexec/rpcd/._jiohome").write_bytes(b"junk")
    tgz = mod.build_tar_gz_bytes(stripped)
    with tarfile.open(fileobj=io.BytesIO(tgz), mode="r:gz") as tf:
        modes = {m.name: stat.S_IMODE(m.mode) for m in tf.getmembers()}
    assert "files/usr/libexec/rpcd/._jiohome" not in modes
    for p in ["files/usr/libexec/rpcd/jiohome", "luci-backups/rpcd/openwrt.services", "files/etc/init.d/rogue-dhcp-guard", "files/etc/hotplug.d/iface/97-openhome-mesh-failover", "files/usr/sbin/openhome-led-sync", "files/www/cgi-bin/openhome-mesh-announce"]:
        assert modes.get(p) == 0o755, f"tar mode wrong for {p}: {oct(modes.get(p, 0))}"
    stage = td_p / "stage"
    subprocess.run(["sh", str(stripped / "openhome-os-smazumdar261-IN.sh"), "--destdir", str(stage), "--no-packages"], check=True, stdout=subprocess.DEVNULL)
    for rp in ["usr/libexec/rpcd/jiohome", "usr/libexec/rpcd/openwrt.services", "usr/sbin/openhome-led-sync", "etc/hotplug.d/iface/97-openhome-mesh-failover", "www/cgi-bin/openhome-mesh-announce"]:
        assert stat.S_IMODE(os.stat(stage / rp).st_mode) == 0o755, f"stage mode wrong: {rp}"
PY

echo "[6/6] Checking Lua syntax (if luac) & undefined helper globals..."
python3 - <<'PY'
import glob, re, shutil, subprocess, sys

HELPERS = ("file_exists", "read_file", "write_file", "cmd_out", "parse_ubus_json", "trim", "valid_token", "uci_get")
luac = shutil.which("luac")
files = sorted(set(glob.glob("files/usr/libexec/*.lua") + glob.glob("luci-backups/*.lua")))
errs = []
for path in files:
    if luac:
        r = subprocess.run([luac, "-p", path], capture_output=True, text=True)
        if r.returncode != 0:
            errs.append(f"{path}: luac syntax error: {r.stderr.strip()}")
    raw = open(path, encoding="utf-8", errors="replace").read()
    # Single-pass strip of Lua comments and quoted strings to avoid false positives
    cleaned = re.sub(
        r"--\[\[.*?\]\]|--[^\n]*|\"(?:\\.|[^\"\\])*\"|'(?:\\.|[^'\\])*'",
        lambda m: "" if m.group(0).startswith("--") else '""',
        raw,
        flags=re.S,
    )
    for h in HELPERS:
        defined = re.search(rf"\b(?:local\s+)?function\s+{h}\s*\(|\b(?:local\s+)?{h}\s*=", cleaned)
        called = re.search(rf"(?<![.\w:])\b{h}\s*\(", cleaned)
        if called and not defined:
            errs.append(f"{path}: calls undefined helper {h}()")
if errs:
    print("FAIL:\n  " + "\n  ".join(errs), file=sys.stderr)
    sys.exit(1)
PY

echo "[7/7] Checking mirror parity & single shared.js?v= version..."
diff -rq files/www/claudejioidu luci-backups/claudejioidu >/dev/null || { echo "FAIL: files/www/claudejioidu != luci-backups/claudejioidu" >&2; exit 1; }
for pair in \
    "files/usr/sbin/wg-watchdog.sh:luci-backups/wg-watchdog.sh" \
    "files/etc/init.d/wg-watchdog:luci-backups/wg-watchdog" \
    "files/usr/libexec/openhome-backend.lua:luci-backups/openhome-backend.lua"
do
    a="${pair%%:*}"; b="${pair#*:}"
    diff -q "$a" "$b" >/dev/null || { echo "FAIL: mirror drift $a != $b" >&2; exit 1; }
done
python3 - <<'PY'
import glob, re, sys
vers = set()
for p in glob.glob("files/www/claudejioidu/*.js") + glob.glob("files/www/claudejioidu/pages/*.js") + glob.glob("luci-backups/claudejioidu/*.js") + glob.glob("luci-backups/claudejioidu/pages/*.js"):
    for m in re.findall(r"shared\.js\?v=([0-9]+)", open(p, encoding="utf-8", errors="replace").read()):
        vers.add(m)
if len(vers) != 1:
    print(f"FAIL: mixed shared.js?v= versions found: {sorted(vers)}", file=sys.stderr)
    sys.exit(1)
PY

echo "ALL_OPENHOME_CHECKS_OK"
