#!/usr/bin/env python3
"""Backtest Meta billing monitoring against the disposable RHI UAT stack."""

import importlib.util
import json
import os
from pathlib import Path
import secrets
import socket
import subprocess
import uuid

import requests


assert socket.gethostname().split('.')[0] == 'srv2126686' and os.geteuid() == 0
os.umask(0o077)
root = Path('/opt/rhi/uat-20261106')
keys = json.loads((root / 'keys.json').read_text())
base = 'http://127.0.0.1:18080'
prefix = '/functions/v1/make-server-f781cd00/meta/billing'
admin = {'apikey': keys['SERVICE_ROLE_KEY'], 'Authorization': 'Bearer ' + keys['SERVICE_ROLE_KEY']}
anon = {'apikey': keys['ANON_KEY'], 'Authorization': 'Bearer ' + keys['ANON_KEY']}
marker = 'rhi-meta-billing-uat-' + uuid.uuid4().hex
created_users = []
created_account_ids = []
checks = []

spec = importlib.util.spec_from_file_location('delta', '/opt/rhi/migration/plan-delta.py')
delta = importlib.util.module_from_spec(spec)
spec.loader.exec_module(delta)
db = delta.connection_target(admin=True, database='rhi_uat_20261106')


def call(method, path, headers, expected=range(200, 300), **kwargs):
    response = requests.request(method, base + path, headers=headers, timeout=180, **kwargs)
    assert response.status_code in expected, (method, path, response.status_code, response.text[:1200])
    return response.json() if response.content else None


def check(name, condition):
    assert condition, name
    checks.append(name)
    print('PASS ' + name, flush=True)


def create_user(role):
    password = secrets.token_urlsafe(36)
    email = f'{marker}-{role.lower()}@example.invalid'
    created = call('POST', '/auth/v1/admin/users', admin, json={
        'email': email,
        'password': password,
        'email_confirm': True,
        'user_metadata': {'name': marker + '-' + role, 'role': role},
    })
    user_id = (created.get('user') or created)['id']
    created_users.append(user_id)
    call('POST', '/rest/v1/profiles', {**admin, 'Prefer': 'resolution=merge-duplicates'}, json={
        'id': user_id,
        'email': email,
        'name': marker + '-' + role,
        'role': role,
        'status': 'active',
        'employment_status': 'permanent',
    })
    token = call('POST', '/auth/v1/token?grant_type=password', anon,
                 json={'email': email, 'password': password})['access_token']
    return {**anon, 'Authorization': 'Bearer ' + token, 'x-client-token': token}


worker = json.loads(subprocess.check_output(['docker', 'inspect', 'rhi-uat-functions']))[0]
assert worker['Config']['Labels'].get('rhi.purpose') == 'disposable-uat'
with db, db.cursor() as cur:
    cur.execute('select current_database(), current_setting(%s)', ('cron.launch_active_jobs',))
    database, cron_enabled = cur.fetchone()
    cur.execute("select count(*) from pg_extension where extname='pg_cron'")
    cron_extension_count = cur.fetchone()[0]
    assert database == 'rhi_uat_20261106'
    assert cron_enabled == 'off' or cron_extension_count == 0
    cur.execute('select id from meta_billing_snapshots')
    initial_snapshot_ids = {str(row[0]) for row in cur.fetchall()}

try:
    owner = create_user('Owner')
    finance = create_user('Finance')
    cs = create_user('CS')

    anonymous = requests.get(base + prefix + '/dashboard', headers=anon, timeout=30)
    denied = requests.get(base + prefix + '/dashboard', headers=cs, timeout=30)
    check('anonymous and CS access are denied',
          anonymous.status_code in (401, 403) and denied.status_code == 403)

    dashboard = call('GET', prefix + '/dashboard', owner)
    check('Owner dashboard loads a normalized Meta account registry',
          isinstance(dashboard.get('accounts'), list) and isinstance(dashboard.get('summary'), dict))
    fresh_response = requests.get(
        base + prefix + '/dashboard?fresh=1',
        headers=owner,
        timeout=180,
    )
    fresh_dashboard = fresh_response.json()
    check('forced realtime refresh bypasses provider cache and disables HTTP caching',
          fresh_response.status_code == 200
          and fresh_response.headers.get('Cache-Control') == 'private, no-store, max-age=0'
          and fresh_dashboard.get('cacheStatus') == 'miss')
    rahmansha_10 = next(
        (row for row in fresh_dashboard['accounts'] if row.get('accountId') == '1665402543989611'),
        None,
    )
    check('configured Rahmansha 10 remains visible in an actionable billing state',
          rahmansha_10 is not None
          and rahmansha_10.get('accountStatus') in (1, 3, 8, 9))
    rahmansha_9 = next(
        (row for row in fresh_dashboard['accounts'] if row.get('accountId') == '197294383351924'),
        None,
    )
    check('Rahmansha 9 uses the rahmanshafashion projection template with live Meta billing',
          rahmansha_9 is not None
          and rahmansha_9.get('accountStatus') == 1
          and rahmansha_9.get('apiBalance') is not None
          and rahmansha_9.get('monitoringReady') is True
          and rahmansha_9.get('projectionReady') is True
          and rahmansha_9.get('businessManagerName') == 'rahmanshafashion'
          and rahmansha_9.get('config', {}).get('billingThreshold') == 5_366_340
          and rahmansha_9.get('config', {}).get('billingDay') == 31
          and rahmansha_9.get('remainingAmount') == max(
              5_366_340 - rahmansha_9.get('apiBalance'), 0,
          )
          and rahmansha_9.get('healthStatus') == 'safe'
          and rahmansha_9.get('balanceSource') == 'meta_api')
    live_accounts = [row for row in fresh_dashboard['accounts'] if row.get('liveError') is None]
    print('INFO live_accounts=' + str(len(live_accounts)) + ' total_accounts=' + str(len(fresh_dashboard['accounts'])))
    if fresh_dashboard.get('providerError'):
        print('INFO provider_error=' + str(fresh_dashboard['providerError']))

    synthetic_id = '999' + ''.join(str(secrets.randbelow(10)) for _ in range(12))
    created_account_ids.append(synthetic_id)
    today = __import__('datetime').date.today().isoformat()
    saved = call('POST', prefix + '/configs/' + synthetic_id, finance, json={
        'adAccountName': 'UAT Prepaid Ledger',
        'businessManagerName': 'UAT Third Party BM',
        'billingModel': 'prepaid_third_party',
        'balanceSource': 'ledger',
        'openingBalance': 2_000_000,
        'trackingStartedAt': today,
        'minimumBalance': 750_000,
        'warningDays': 3,
        'criticalDays': 1,
        'notes': marker,
    })
    check('Finance can save an isolated prepaid ledger configuration',
          saved['config']['billingModel'] == 'prepaid_third_party')

    topup = call('POST', prefix + '/topups', finance, expected={201}, json={
        'adAccountId': synthetic_id,
        'topupDate': today,
        'amount': 1_000_000,
        'provider': 'UAT Provider',
        'reference': marker,
        'notes': marker,
    })
    check('top-up is recorded in the private server ledger',
          float(topup['topup']['amount']) == 1_000_000)

    refreshed = call('GET', prefix + '/dashboard', owner)
    prepaid = next(row for row in refreshed['accounts'] if row['accountId'] == synthetic_id)
    check('prepaid remaining balance follows opening plus top-up minus tracked spend',
          prepaid['balanceSource'] == 'ledger'
          and float(prepaid['topupTotal']) == 1_000_000
          and float(prepaid['remainingAmount']) == 3_000_000)

    threshold_candidates = [row for row in refreshed['accounts'] if row.get('apiBalance') is not None]
    if threshold_candidates:
        target = threshold_candidates[0]
        target_id = target['accountId']
        created_account_ids.append(target_id)
        threshold = float(target['apiBalance']) + 5_000_000
        call('POST', prefix + '/configs/' + target_id, owner, json={
            'adAccountName': target['accountName'],
            'businessManagerId': target.get('businessManagerId'),
            'businessManagerName': target.get('businessManagerName'),
            'billingModel': 'threshold',
            'billingThreshold': threshold,
            'trackingStartedAt': today,
            'minimumBalance': 1_000_000,
            'warningDays': 3,
            'criticalDays': 1,
            'notes': marker,
        })
        threshold_dashboard = call('GET', prefix + '/dashboard', owner)
        threshold_row = next(row for row in threshold_dashboard['accounts'] if row['accountId'] == target_id)
        check('threshold remaining balance equals manual threshold minus current Meta bill',
              abs(float(threshold_row['remainingAmount']) - 5_000_000) < 0.01)
    else:
        print('SKIP live threshold formula: Meta did not expose current bill for any UAT-visible account')

    synced = call('POST', prefix + '/sync', owner)
    history = call('GET', prefix + '/history/' + synthetic_id, owner)
    check('manual sync creates balance history and preserves top-up history',
          int(synced['snapshotCount']) >= 1
          and len(history['snapshots']) >= 1
          and any(row.get('reference') == marker for row in history['topups']))

    print(json.dumps({
        'result': 'PASS',
        'checks': checks,
        'liveAccountCount': len(live_accounts),
        'thresholdApiAvailable': bool(threshold_candidates),
    }, indent=2), flush=True)
finally:
    with db, db.cursor() as cur:
        cur.execute('delete from meta_balance_topups where reference=%s or notes=%s', (marker, marker))
        cur.execute('delete from meta_billing_configs where notes=%s', (marker,))
        cur.execute('select id from meta_billing_snapshots')
        current_snapshot_ids = {str(row[0]) for row in cur.fetchall()}
        new_snapshot_ids = list(current_snapshot_ids - initial_snapshot_ids)
        if new_snapshot_ids:
            cur.execute('delete from meta_billing_snapshots where id = any(%s::uuid[])', (new_snapshot_ids,))
        for user_id in created_users:
            cur.execute('delete from auth.users where id=%s', (user_id,))
