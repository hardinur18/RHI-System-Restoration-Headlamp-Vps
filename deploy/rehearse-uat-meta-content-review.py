#!/usr/bin/env python3
"""Run the Meta content review test with production Meta credentials on isolated UAT.

Only Meta read credentials are mirrored temporarily. The production worker and
database are never changed. The original UAT container and environment are
restored even when the test fails.
"""

import datetime
import json
import os
from pathlib import Path
import socket
import subprocess
import time

import requests


assert socket.gethostname().split(".")[0] == "srv2126686" and os.geteuid() == 0
os.umask(0o077)

root = Path("/opt/rhi/uat-20261106")
name = "rhi-uat-functions"
production_name = "supabase-edge-functions"
test_script = Path("/opt/rhi/migration/test-uat-meta-content-review.py")
assert test_script.exists()

stamp = datetime.datetime.now(datetime.timezone.utc).strftime("%Y%m%dT%H%M%SZ")
old_name = f"{name}-before-content-review-{stamp.lower()}"
temporary_env = root / f"rhi-uat-functions-content-review-{stamp}.env"
report_path = root / "meta-content-review-rehearsal.json"

uat = json.loads(subprocess.check_output(["docker", "inspect", name]))[0]
production = json.loads(
    subprocess.check_output(["docker", "inspect", production_name])
)[0]
assert uat["Config"]["Labels"].get("rhi.purpose") == "disposable-uat"
assert set(uat["NetworkSettings"]["Networks"]) == {
    "rhi_uat_isolated",
    "supabase_function_egress",
}
assert production["State"]["Status"] == "running"

production_env = {
    item.split("=", 1)[0]: item.split("=", 1)[1]
    for item in production["Config"]["Env"]
    if "=" in item
}
mirror_keys = (
    "META_ACCESS_TOKEN",
    "META_DM_USER_TOKEN",
    "META_DM_PAGE_TOKEN_MAP",
    "META_APP_ID",
    "META_APP_SECRET",
    "META_GRAPH_VERSION",
    "META_CREATOR_PAGE_ID",
    "META_CREATOR_PAGE_ACCESS_TOKEN",
    "META_IG_ACCOUNT_ID",
    "META_IG_USER_ID",
    "META_IG_USERNAME",
    "META_BUSINESS_ID",
)
assert production_env.get("META_ACCESS_TOKEN")
assert production_env.get("META_DM_PAGE_TOKEN_MAP")
assert production_env.get("META_APP_SECRET")

uat_env_path = root / "rhi-uat-functions.env"
uat_env = {}
for line in uat_env_path.read_text().splitlines():
    if "=" in line and not line.startswith("#"):
        key, value = line.split("=", 1)
        uat_env[key] = value
for key in mirror_keys:
    if production_env.get(key):
        uat_env[key] = production_env[key]
temporary_env.write_text(
    "\n".join(f"{key}={value}" for key, value in uat_env.items()) + "\n"
)
temporary_env.chmod(0o600)

passed = False
restored = False
result = {
    "completed_utc": None,
    "passed": False,
    "uat_restored": False,
    "production_changed": False,
    "production_credentials_persisted_in_uat": False,
    "verification": str(root / "meta-content-review-verification.json"),
}

try:
    subprocess.run(["docker", "stop", name], check=True, stdout=subprocess.DEVNULL)
    subprocess.run(["docker", "rename", name, old_name], check=True)
    subprocess.run([
        "docker",
        "run",
        "-d",
        "--name",
        name,
        "--label",
        "rhi.purpose=disposable-uat",
        "--env-file",
        str(temporary_env),
        "--network",
        "rhi_uat_isolated",
        "-v",
        str(root / "functions") + ":/home/deno/functions:ro",
        "-v",
        str(root / "deno-cache") + ":/root/.cache/deno",
        "-v",
        str(root / "edge-router.ts") + ":/home/deno/functions/main/index.ts:ro",
        "supabase/edge-runtime:v1.77.4",
        "start",
        "--user-worker-request-idle-timeout",
        "150000",
        "--main-service",
        "/home/deno/functions/main",
    ], check=True, stdout=subprocess.DEVNULL)
    subprocess.run(
        ["docker", "network", "connect", "supabase_function_egress", name],
        check=True,
    )

    keys = json.loads((root / "keys.json").read_text())
    headers = {
        "apikey": keys["ANON_KEY"],
        "Authorization": "Bearer " + keys["ANON_KEY"],
    }
    ready_url = (
        "http://127.0.0.1:18080/functions/v1/"
        "make-server-f781cd00/app-data/orders"
    )
    for _ in range(30):
        try:
            if requests.get(ready_url, headers=headers, timeout=5).status_code == 401:
                break
        except requests.RequestException:
            pass
        time.sleep(1)
    else:
        raise RuntimeError("UAT worker did not become ready")

    subprocess.run(["python3", str(test_script)], check=True)
    passed = True
finally:
    subprocess.run(["docker", "rm", "-f", name], check=False, stdout=subprocess.DEVNULL)
    subprocess.run(["docker", "rename", old_name, name], check=False)
    subprocess.run(["docker", "start", name], check=False, stdout=subprocess.DEVNULL)
    temporary_env.unlink(missing_ok=True)

    current = json.loads(subprocess.check_output(["docker", "inspect", name]))[0]
    current_env = {
        item.split("=", 1)[0]: item.split("=", 1)[1]
        for item in current["Config"]["Env"]
        if "=" in item
    }
    restored = (
        current["State"]["Status"] == "running"
        and current["Id"] == uat["Id"]
        and all(current_env.get(key) != production_env.get(key) for key in (
            "META_ACCESS_TOKEN",
            "META_DM_USER_TOKEN",
            "META_DM_PAGE_TOKEN_MAP",
        ))
    )
    result.update({
        "completed_utc": datetime.datetime.now(datetime.timezone.utc).isoformat(),
        "passed": passed,
        "uat_restored": restored,
        "production_credentials_persisted_in_uat": False,
    })
    report_path.write_text(json.dumps(result, indent=2) + "\n")

assert passed and restored
print(json.dumps(result, indent=2))
