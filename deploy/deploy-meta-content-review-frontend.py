#!/usr/bin/env python3
"""Atomically deploy the verified Meta content-review frontend release."""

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
assert len(commit) == 40 and all(value in "0123456789abcdef" for value in commit)
assert len(previous_commit) == 40 and all(
    value in "0123456789abcdef" for value in previous_commit
)
assert len(expected_archive_sha256) == 64 and all(
    value in "0123456789abcdef" for value in expected_archive_sha256
)

short = commit[:12]
migration = Path("/opt/rhi/migration")
archive = migration / f"frontend-{short}.tgz"
staged = migration / f"frontend-{short}"
web = Path("/var/www/rhi")
current = web / "current"
release = web / "releases" / f"production-{short}-meta-content-review"
digest = lambda path: hashlib.sha256(path.read_bytes()).hexdigest()

assert digest(archive) == expected_archive_sha256
assert not staged.exists() and not release.exists()
assert current.is_symlink()
old_release = current.resolve()
assert old_release.parent == web / "releases"
old_manifest = json.loads((old_release / "release.json").read_text())
assert old_manifest["commit"] == previous_commit
assert old_manifest["read_only"] is False

staged.mkdir(mode=0o700)
with tarfile.open(archive, "r:gz") as bundle:
    members = []
    for member in bundle.getmembers():
        relative = Path(member.name)
        assert not relative.is_absolute() and ".." not in relative.parts
        assert not member.issym() and not member.islnk()
        if any(part.startswith("._") for part in relative.parts):
            continue
        members.append(member)
    bundle.extractall(staged, members=members, filter="data")

candidate = json.loads((staged / "release.json").read_text())
assert candidate["commit"] == commit
assert candidate["read_only"] is False
assert candidate["purpose"] == "cutover-candidate-not-deployed"
for name, expected in candidate["files"].items():
    path = staged / name
    assert path.is_file() and digest(path) == expected, name

files = {
    str(path.relative_to(staged)): digest(path)
    for path in sorted(staged.rglob("*"))
    if path.is_file() and path.name != "release.json"
}
assert set(files) == set(candidate["files"])
assert "index.html" in files and "sw.js" in files and "manifest.webmanifest" in files
review_assets = sorted((staged / "assets").glob("MetaContentReviewPage-*.js"))
assert len(review_assets) == 1, review_assets
review_bundle = review_assets[0].read_bytes()
assert b"Meta Content & Insights" in review_bundle
assert b"owned-asset review" in review_bundle
assert b"content-review" in review_bundle

subprocess.run(["nginx", "-t"], check=True, capture_output=True)
shutil.copytree(staged, release)
now = datetime.datetime.now(datetime.timezone.utc).isoformat()
production_manifest = {
    **candidate,
    "purpose": "production",
    "deployed_at": now,
    "change": "read-only Meta owned content, insights, comments, and catalog review",
    "previous_release": str(old_release),
    "files": files,
}
(release / "release.json").write_text(
    json.dumps(production_manifest, indent=2) + "\n"
)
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

pending = web / "meta-content-review-release-pending"
assert not pending.exists() and not pending.is_symlink()


def point_current_to(target):
    if pending.exists() or pending.is_symlink():
        pending.unlink()
    pending.symlink_to(target)
    pending.replace(current)


point_current_to(release)
try:
    for route in ["/", "/login/", "/ads/meta-content-review"]:
        response = requests.get(f"https://rhi.polesheadlamp.id{route}", timeout=30)
        assert response.status_code == 200, (route, response.status_code)
        assert hashlib.sha256(response.content).hexdigest() == files["index.html"]
    asset = review_assets[0]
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
    "review_asset": review_assets[0].name,
    "rollback_ready": True,
    "production_routes_verified": [
        "/",
        "/login/",
        "/ads/meta-content-review",
    ],
}
report_path = migration / "meta-content-review-frontend-release.json"
report_path.write_text(json.dumps(report, indent=2) + "\n")
report_path.chmod(0o600)
print(json.dumps(report, indent=2))
