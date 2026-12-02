#!/usr/bin/env python3
"""Atomically promote a verified Owner internal-commission frontend release."""

import argparse
import datetime
import fcntl
import hashlib
import json
import os
from pathlib import Path
import shutil
import socket
import subprocess
import tarfile

import requests


parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--commit", required=True)
parser.add_argument("--previous-commit", required=True)
parser.add_argument("--archive-sha256", required=True)
args = parser.parse_args()

assert socket.gethostname().split(".")[0] == "srv2126686" and os.geteuid() == 0
os.umask(0o077)
lock = open("/run/lock/rhi-frontend-deploy.lock", "w")
fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)

commit = args.commit.lower()
previous_commit = args.previous_commit.lower()
expected_archive_sha256 = args.archive_sha256.lower()
assert len(commit) == 40 and all(character in "0123456789abcdef" for character in commit)
assert len(previous_commit) == 40 and all(character in "0123456789abcdef" for character in previous_commit)
assert len(expected_archive_sha256) == 64 and all(character in "0123456789abcdef" for character in expected_archive_sha256)
short = commit[:12]
migration = Path("/opt/rhi/migration")
archive = migration / f"frontend-{short}.tgz"
staged = migration / f"frontend-{short}"
web = Path("/var/www/rhi")
current = web / "current"
release = web / "releases" / f"production-{short}"
digest = lambda path: hashlib.sha256(path.read_bytes()).hexdigest()

assert digest(archive) == expected_archive_sha256
assert not staged.exists() and not release.exists()
assert current.is_symlink()
old_release = current.resolve()
old_manifest = json.loads((old_release / "release.json").read_text())
assert old_manifest["commit"] == previous_commit
assert old_manifest["purpose"] == "production"

staged.mkdir(mode=0o700)
with tarfile.open(archive, "r:gz") as bundle:
    members = bundle.getmembers()
    safe_members = []
    for member in members:
        relative = Path(member.name)
        assert not relative.is_absolute()
        assert ".." not in relative.parts
        assert not member.issym() and not member.islnk()
        # BSD tar stores macOS extended attributes as AppleDouble sidecars.
        # They are not application assets and nginx deliberately blocks them.
        if any(part.startswith("._") for part in relative.parts):
            continue
        safe_members.append(member)
    bundle.extractall(staged, members=safe_members, filter="data")

candidate_manifest = json.loads((staged / "release.json").read_text())
assert candidate_manifest["commit"] == commit
assert candidate_manifest["read_only"] is False
assert candidate_manifest["purpose"] == "cutover-candidate-not-deployed"
for name, sha256 in candidate_manifest["files"].items():
    assert digest(staged / name) == sha256, name

files = {
    str(path.relative_to(staged)): digest(path)
    for path in sorted(staged.rglob("*"))
    if path.is_file() and path.name != "release.json"
}
assert "index.html" in files and "sw.js" in files and "manifest.webmanifest" in files
commission_assets = sorted((staged / "assets").glob("InternalCommissionPage-*.js"))
schedule_assets = sorted((staged / "assets").glob("Schedule-*.js"))
assert len(commission_assets) == 1, commission_assets
assert len(schedule_assets) == 1, schedule_assets
assert b"Komisi Internal & Rekonsiliasi" in commission_assets[0].read_bytes()
assert b"Riwayat rekap komisi" in commission_assets[0].read_bytes()
assert b"Booking terhubung ke prospek WhatsApp yang sudah ada" in schedule_assets[0].read_bytes()
assert b"Nomor ini sudah memiliki booking aktif" in schedule_assets[0].read_bytes()

subprocess.run(["nginx", "-t"], check=True, capture_output=True)
shutil.copytree(staged, release)
now = datetime.datetime.now(datetime.timezone.utc).isoformat()
production_manifest = {
    **candidate_manifest,
    "purpose": "production",
    "deployed_at": now,
    "change": "owner internal commission ledger with saved recap and reconciliation",
    "previous_release": str(old_release),
    "files": files,
}
(release / "release.json").write_text(json.dumps(production_manifest, indent=2) + "\n")
for path in [release, *release.rglob("*")]:
    path.chmod(0o755 if path.is_dir() else 0o644)

retained = web / "retained" / "assets"
retained.mkdir(parents=True, exist_ok=True)
for path in (old_release / "assets").iterdir():
    target = retained / path.name
    if target.exists():
        assert digest(target) == digest(path)
    else:
        shutil.copy2(path, target)

pending = web / "internal-commission-release-pending"
assert not pending.exists() and not pending.is_symlink()


def point_current_to(target):
    if pending.exists() or pending.is_symlink():
        pending.unlink()
    pending.symlink_to(target)
    pending.replace(current)


point_current_to(release)
try:
    for route in ["/", "/login/", "/schedule/", "/finance/internal-commission"]:
        response = requests.get(f"https://rhi.polesheadlamp.id{route}", timeout=30)
        assert response.status_code == 200, (route, response.status_code)
        assert hashlib.sha256(response.content).hexdigest() == files["index.html"], route
    for asset in [commission_assets[0], schedule_assets[0]]:
        response = requests.get(
            "https://rhi.polesheadlamp.id/assets/" + asset.name,
            timeout=30,
        )
        assert response.status_code == 200, asset.name
        assert hashlib.sha256(response.content).hexdigest() == files[
            "assets/" + asset.name
        ]
    subprocess.run(["nginx", "-t"], check=True, capture_output=True)
except BaseException:
    point_current_to(old_release)
    raise

report = {
    "commit": commit,
    "deployed_at": now,
    "previous_release": str(old_release),
    "release": str(release),
    "files_verified": len(files),
    "commission_asset": commission_assets[0].name,
    "schedule_asset": schedule_assets[0].name,
    "rollback_ready": True,
    "production_routes_verified": [
        "/",
        "/login/",
        "/schedule/",
        "/finance/internal-commission",
    ],
}
report_path = migration / "internal-commission-frontend-release.json"
report_path.write_text(json.dumps(report, indent=2) + "\n")
report_path.chmod(0o600)
print(json.dumps(report, indent=2))
