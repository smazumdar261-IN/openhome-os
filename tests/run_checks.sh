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

echo "ALL_OPENHOME_CHECKS_OK"
