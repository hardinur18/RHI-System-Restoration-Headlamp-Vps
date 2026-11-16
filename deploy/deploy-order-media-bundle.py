#!/usr/bin/env python3
"""Atomically deploy a verified order-media ESZIP to UAT or production."""

import argparse
import datetime
import hashlib
import json
import os
from pathlib import Path
import shutil
import socket
import subprocess
import time

import requests

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("environment", choices=("uat", "production"))
parser.add_argument("candidate")
parser.add_argument("--commit", required=True)
args = parser.parse_args()

assert os.geteuid() == 0 and socket.gethostname().split(".")[0] == "srv2126686"
candidate = Path(args.candidate).resolve()
receipt_path = candidate.with_suffix(".receipt.json")
receipt = json.loads(receipt_path.read_text())
digest = lambda path: hashlib.sha256(path.read_bytes()).hexdigest()
assert receipt["official_parser_verified"] and receipt["all_module_bytes_and_maps_verified"]
assert digest(candidate) == receipt["patched_sha256"]

if args.environment == "uat":
    root = Path("/opt/rhi/uat-20261106")
    container_name = "rhi-uat-functions"
    bundle_root = root / "functions/bundles"
    endpoint = "http://127.0.0.1:18080/functions/v1/make-server-f781cd00/app-data/orders"
    keys = json.loads((root / "keys.json").read_text())
    anon_key = keys["ANON_KEY"]
    inspect = json.loads(subprocess.check_output(["docker", "inspect", container_name]))[0]
    assert inspect["Config"]["Labels"].get("rhi.purpose") == "disposable-uat"
    assert set(inspect["NetworkSettings"]["Networks"]) == {"rhi_uat_isolated", "supabase_function_egress"}
    backup_prefix = "order-media-before-"
    report_path = root / "order-media-release.json"
else:
    root = Path("/opt/rhi/migration")
    container_name = "supabase-edge-functions"
    bundle_root = Path("/opt/rhi/supabase/volumes/functions/bundles")
    endpoint = "https://api-rhi.polesheadlamp.id/functions/v1/make-server-f781cd00/app-data/orders"
    api_env = dict(
        line.split("=", 1)
        for line in Path("/opt/rhi/supabase/.env").read_text().splitlines()
        if "=" in line and not line.startswith("#")
    )
    anon_key = api_env["ANON_KEY"]
    inspect = json.loads(subprocess.check_output(["docker", "inspect", container_name]))[0]
    env = dict(item.split("=", 1) for item in inspect["Config"]["Env"])
    assert env.get("RHI_DEPLOYMENT_MODE") == "production"
    assert set(inspect["NetworkSettings"]["Networks"]) == {
        "supabase_function_isolation",
        "supabase_function_egress",
    }
    backup_prefix = "order-media-production-before-"
    report_path = root / "order-media-production-release.json"

bundle = bundle_root / "make-server-f781cd00.eszip"
manifest = bundle_root / "manifest.json"
records = json.loads(manifest.read_text())
record = next(row for row in records if row["slug"] == "make-server-f781cd00")
assert digest(bundle) == receipt["original_sha256"] == record["sha256"]

stamp = datetime.datetime.now(datetime.timezone.utc).strftime("%Y%m%dT%H%M%SZ")
backup = root / f"{backup_prefix}{stamp}"
backup.mkdir(mode=0o700)
shutil.copy2(bundle, backup / bundle.name)
shutil.copy2(manifest, backup / manifest.name)

try:
    subprocess.run(["docker", "stop", container_name], check=True, stdout=subprocess.DEVNULL)
    shutil.copyfile(candidate, bundle.with_suffix(".pending"))
    bundle.with_suffix(".pending").replace(bundle)
    record["sha256"] = receipt["patched_sha256"]
    record["bytes"] = candidate.stat().st_size
    record["version"] = int(record.get("version") or 0) + 1
    manifest.with_suffix(".pending").write_text(json.dumps(records, indent=2))
    manifest.with_suffix(".pending").replace(manifest)
    subprocess.run(["docker", "start", container_name], check=True, stdout=subprocess.DEVNULL)

    headers = {"apikey": anon_key, "Authorization": "Bearer " + anon_key}
    for _ in range(30):
        try:
            response = requests.get(endpoint, headers=headers, timeout=5)
            if response.status_code == 401:
                break
        except requests.RequestException:
            pass
        time.sleep(1)
    else:
        raise RuntimeError(f"{args.environment} worker did not become ready")
except Exception:
    subprocess.run(["docker", "stop", container_name], check=False, stdout=subprocess.DEVNULL)
    shutil.copy2(backup / bundle.name, bundle)
    shutil.copy2(backup / manifest.name, manifest)
    subprocess.run(["docker", "start", container_name], check=True, stdout=subprocess.DEVNULL)
    raise

report = {
    "state": f"{args.environment}-active",
    "commit": args.commit,
    "sha256": digest(bundle),
    "version": record["version"],
    "rollback": str(backup),
    "deployed_at": datetime.datetime.now(datetime.timezone.utc).isoformat(),
}
report_path.write_text(json.dumps(report, indent=2) + "\n")
print(json.dumps(report))
