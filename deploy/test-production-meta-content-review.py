#!/usr/bin/env python3
"""Read-only production smoke test for the Meta owned-content review API."""

import datetime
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
prefix = "/functions/v1/make-server-f781cd00"
route = prefix + "/meta/creator-marketplace/content-review?limit=2"
admin = {
    "apikey": env["SERVICE_ROLE_KEY"],
    "Authorization": "Bearer " + env["SERVICE_ROLE_KEY"],
}
anon = {
    "apikey": env["ANON_KEY"],
    "Authorization": "Bearer " + env["ANON_KEY"],
}
fixture = Path("/opt/rhi/migration/meta-content-review-production-fixture.json")
report_path = Path("/opt/rhi/migration/meta-content-review-production-smoke.json")
assert not fixture.exists(), "Prior production smoke fixture requires cleanup"


def call(method, path, headers, **kwargs):
    return requests.request(
        method,
        base + path,
        headers=headers,
        timeout=180,
        **kwargs,
    )


def contains_secret_key(value):
    if isinstance(value, dict):
        for key, item in value.items():
            normalized = str(key).lower()
            if (
                "access_token" in normalized
                or "app_secret" in normalized
                or "appsecret" in normalized
            ):
                return True
            if contains_secret_key(item):
                return True
    elif isinstance(value, list):
        return any(contains_secret_key(item) for item in value)
    return False


user_id = None
cleanup = False
result = {
    "completed_utc": None,
    "route": route,
    "owner_status": None,
    "anonymous_status": None,
    "pages": 0,
    "posts": 0,
    "instagram_accounts": 0,
    "instagram_media": 0,
    "catalogs": 0,
    "diagnostics": 0,
    "secret_keys_exposed": None,
    "fixture_cleaned": False,
    "business_data_writes": 0,
}

try:
    email = "rhi-meta-content-production-" + uuid.uuid4().hex + "@example.invalid"
    password = secrets.token_urlsafe(36)
    response = call(
        "POST",
        "/auth/v1/admin/users",
        admin,
        json={
            "email": email,
            "password": password,
            "email_confirm": True,
            "user_metadata": {
                "name": "Meta content review production smoke",
                "role": "Owner",
            },
        },
    )
    assert response.ok, ("fixture-user", response.status_code)
    user = response.json().get("user") or response.json()
    user_id = str(uuid.UUID(user["id"]))
    fixture.write_text(json.dumps({"id": user_id, "email": email}))
    fixture.chmod(0o600)

    response = call(
        "POST",
        "/rest/v1/profiles",
        {**admin, "Prefer": "resolution=merge-duplicates"},
        json={
            "id": user_id,
            "email": email,
            "name": "Meta content review production smoke",
            "role": "Owner",
            "status": "active",
            "branch_id": None,
            "employment_status": "permanent",
        },
    )
    assert response.ok, ("fixture-profile", response.status_code)

    response = call(
        "POST",
        "/auth/v1/token?grant_type=password",
        anon,
        json={"email": email, "password": password},
    )
    assert response.ok, ("fixture-login", response.status_code)
    token = response.json()["access_token"]
    owner = {**anon, "Authorization": "Bearer " + token, "x-client-token": token}

    owner_response = call("GET", route, owner)
    anonymous_response = call("GET", route, anon)
    result["owner_status"] = owner_response.status_code
    result["anonymous_status"] = anonymous_response.status_code
    assert owner_response.status_code == 200, owner_response.text[:500]
    assert anonymous_response.status_code in (401, 403)

    payload = owner_response.json()
    pages = payload.get("pages") or []
    catalogs = payload.get("catalogs") or []
    diagnostics = payload.get("errors") or []
    result["pages"] = len(pages)
    result["posts"] = sum(len(page.get("posts") or []) for page in pages)
    result["instagram_accounts"] = sum(
        1 for page in pages if page.get("instagram")
    )
    result["instagram_media"] = sum(
        len((page.get("instagram") or {}).get("media") or []) for page in pages
    )
    result["catalogs"] = len(catalogs)
    result["diagnostics"] = len(diagnostics)
    result["secret_keys_exposed"] = contains_secret_key(payload)

    required = set(payload.get("requiredScopes") or [])
    assert {
        "pages_read_user_content",
        "read_insights",
        "instagram_manage_insights",
        "catalog_management",
    }.issubset(required)
    assert result["pages"] > 0
    assert result["posts"] > 0
    assert result["instagram_accounts"] > 0
    assert result["instagram_media"] > 0
    assert result["catalogs"] > 0
    assert result["diagnostics"] == 0, diagnostics
    assert result["secret_keys_exposed"] is False
finally:
    if user_id:
        profile_delete = call("DELETE", "/rest/v1/profiles?id=eq." + user_id, admin)
        user_delete = call("DELETE", "/auth/v1/admin/users/" + user_id, admin)
        cleanup = profile_delete.ok and (
            user_delete.ok or user_delete.status_code == 404
        )
        if cleanup:
            fixture.unlink(missing_ok=True)
    result["completed_utc"] = datetime.datetime.now(
        datetime.timezone.utc
    ).isoformat()
    result["fixture_cleaned"] = cleanup
    report_path.write_text(json.dumps(result, indent=2) + "\n")
    report_path.chmod(0o600)

assert cleanup
print(json.dumps(result, indent=2))
