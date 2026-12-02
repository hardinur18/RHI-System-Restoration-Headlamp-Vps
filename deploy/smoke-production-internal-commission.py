#!/usr/bin/env python3
"""Read-only production smoke test for the Owner internal-commission API."""

import json
import os
from pathlib import Path
import secrets
import socket
import uuid

import requests


assert socket.gethostname().split(".")[0] == "srv2126686" and os.geteuid() == 0
os.umask(0o077)
env = dict(
    line.split("=", 1)
    for line in Path("/opt/rhi/supabase/.env").read_text().splitlines()
    if "=" in line and not line.startswith("#")
)
base = "https://api-rhi.polesheadlamp.id"
prefix = "/functions/v1/make-server-f781cd00/internal-commissions"
admin = {
    "apikey": env["SERVICE_ROLE_KEY"],
    "Authorization": "Bearer " + env["SERVICE_ROLE_KEY"],
}
anon = {"apikey": env["ANON_KEY"], "Authorization": "Bearer " + env["ANON_KEY"]}
marker = "rhi-commission-production-smoke-" + uuid.uuid4().hex
users = []
checks = []


def request(method, path, headers, expected=range(200, 300), **kwargs):
    response = requests.request(method, base + path, headers=headers, timeout=120, **kwargs)
    assert response.status_code in expected, (method, path, response.status_code)
    return response.json() if response.content else None


def check(name, condition):
    assert condition, name
    checks.append(name)
    print("PASS " + name, flush=True)


def create_user(role):
    email = marker + "-" + role.lower().replace(" ", "-") + "@example.invalid"
    password = secrets.token_urlsafe(36)
    created = request(
        "POST",
        "/auth/v1/admin/users",
        admin,
        json={
            "email": email,
            "password": password,
            "email_confirm": True,
            "user_metadata": {"name": marker, "role": role},
        },
    )
    user_id = (created.get("user") or created)["id"]
    users.append(user_id)
    request(
        "POST",
        "/rest/v1/profiles",
        {**admin, "Prefer": "resolution=merge-duplicates"},
        json={
            "id": user_id,
            "email": email,
            "name": marker,
            "role": role,
            "status": "active",
            "employment_status": "permanent",
        },
    )
    token = request(
        "POST",
        "/auth/v1/token?grant_type=password",
        anon,
        json={"email": email, "password": password},
    )["access_token"]
    return {**anon, "Authorization": "Bearer " + token, "x-client-token": token}


try:
    anonymous = requests.get(base + prefix + "/history", headers=anon, timeout=30)
    check("anonymous access denied", anonymous.status_code in (401, 403))

    owner = create_user("Owner")
    finance = create_user("Finance")
    denied = requests.get(base + prefix + "/history", headers=finance, timeout=30)
    check("non-Owner access denied", denied.status_code == 403)

    history = request("GET", prefix + "/history", owner)
    check("Owner history endpoint is healthy", isinstance(history.get("runs"), list))

    data = request(
        "GET",
        prefix + "/data?periodStart=2026-10-28&periodEnd=2026-11-27",
        owner,
    )
    agreement = data.get("agreement") or {}
    preview = data.get("preview") or {}
    metrics = preview.get("metrics") or {}
    check(
        "production agreement is configured",
        float(agreement.get("avitRate") or 0) == 2
        and float(agreement.get("nidaRate") or 0) == 1
        and len(agreement.get("aditTiers") or []) == 5,
    )
    check(
        "production commission preview is calculable",
        float(metrics.get("eligibleRevenue") or 0) > 0
        and int(metrics.get("aditDealCount") or 0) > 0
        and float(preview.get("grandTotal") or 0) > 0,
    )
    check("read-only smoke created no saved run", data.get("run") is None)

    report = {
        "passed": True,
        "checks": checks,
        "period": ["2026-10-28", "2026-11-27"],
        "metrics": {
            "eligibleRevenue": metrics.get("eligibleRevenue"),
            "aditDealCount": metrics.get("aditDealCount"),
            "aditSpendDashboard": metrics.get("aditSpendDashboard"),
            "aditRate": metrics.get("aditRate"),
            "grandTotal": preview.get("grandTotal"),
        },
        "writes": "temporary Auth/profile smoke identities only; commission ledger unchanged",
    }
    report_path = Path("/opt/rhi/migration/internal-commission-production-smoke.json")
    report_path.write_text(json.dumps(report, indent=2) + "\n")
    report_path.chmod(0o600)
    print(json.dumps(report))
finally:
    for user_id in users:
        request("DELETE", "/rest/v1/profiles?id=eq." + user_id, admin)
        request("DELETE", "/auth/v1/admin/users/" + user_id, admin)
