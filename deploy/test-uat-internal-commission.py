#!/usr/bin/env python3
"""Backtest the Owner-only internal commission ledger on disposable UAT."""

import json
import os
from pathlib import Path
import secrets
import socket
import uuid

import requests

assert socket.gethostname().split('.')[0] == 'srv2126686' and os.geteuid() == 0
os.umask(0o077)
root = Path('/opt/rhi/uat-20261106')
keys = json.loads((root / 'keys.json').read_text())
base = 'http://127.0.0.1:18080'
prefix = '/functions/v1/make-server-f781cd00/internal-commissions'
admin = {'apikey': keys['SERVICE_ROLE_KEY'], 'Authorization': 'Bearer ' + keys['SERVICE_ROLE_KEY']}
anon = {'apikey': keys['ANON_KEY'], 'Authorization': 'Bearer ' + keys['ANON_KEY']}
marker = 'rhi-commission-test-' + uuid.uuid4().hex
user_id = None
future_run_ids = []
fixture_order_ids = []
checks = []


def call(method, path, headers, expected=range(200, 300), **kwargs):
    response = requests.request(method, base + path, headers=headers, timeout=120, **kwargs)
    assert response.status_code in expected, (method, path, response.status_code, response.text[:500])
    return response.json() if response.content else None


def check(name, condition):
    assert condition, name
    checks.append(name)
    print('PASS ' + name, flush=True)


try:
    password = secrets.token_urlsafe(36)
    email = marker + '@example.invalid'
    created = call('POST', '/auth/v1/admin/users', admin, json={
        'email': email, 'password': password, 'email_confirm': True,
        'user_metadata': {'name': marker, 'role': 'Owner'},
    })
    user_id = (created.get('user') or created)['id']
    call('POST', '/rest/v1/profiles', {**admin, 'Prefer': 'resolution=merge-duplicates'}, json={
        'id': user_id, 'email': email, 'name': marker, 'role': 'Owner',
        'status': 'active', 'employment_status': 'permanent',
    })
    token = call('POST', '/auth/v1/token?grant_type=password', anon, json={
        'email': email, 'password': password,
    })['access_token']
    headers = {**anon, 'Authorization': 'Bearer ' + token, 'x-client-token': token}

    denied = requests.get(base + prefix + '/data?periodStart=2026-10-28&periodEnd=2026-11-27', headers=anon, timeout=30)
    check('anonymous access denied', denied.status_code in (401, 403))

    agreement = {
        'effectiveFrom': '2026-01-01',
        'avitUserId': '0341a98c-1695-4d06-9572-69ca21b20d35',
        'nidaUserId': '47a10ec8-8668-4829-beed-8c728b61d7e4',
        'aditAdvertiserId': 'f4aa6b43-64e2-4db9-957d-d2e01613b078',
        'avitRate': 2,
        'nidaRate': 1,
        'aditTiers': [
            {'min': 100000, 'max': None, 'rate': 1},
            {'min': 80000, 'max': 100000, 'rate': 2},
            {'min': 60000, 'max': 80000, 'rate': 3},
            {'min': 30000, 'max': 60000, 'rate': 4, 'minExclusive': True},
            {'min': 0, 'max': 30000, 'rate': 5, 'maxInclusive': True},
        ],
    }
    saved = call('PUT', prefix + '/agreement', headers, json=agreement)['agreement']
    check('agreement persisted centrally', saved['avitRate'] == 2 and saved['nidaRate'] == 1)

    historical = call('POST', prefix + '/runs/calculate', headers, json={
        'periodStart': '2026-10-28', 'periodEnd': '2026-11-27',
    })
    metrics = historical['run']['metrics']
    check('eligible revenue matches operational database', float(metrics['eligibleRevenue']) == 225575000)
    check('Adit CPR Deal denominator matches 576 attributed deals', int(metrics['aditDealCount']) == 576)
    check('Adit dashboard spend excludes tax and fee', float(metrics['aditSpendDashboard']) == 59840678)
    check('CPR Deal selects contractual 1 percent tier', int(metrics['aditRate']) == 1)
    check('base commission matches Avit, Nida and Adit contract', float(historical['run']['base_commission_total']) == 8433000)

    snapshot = call('GET', prefix + '/data?periodStart=2026-10-28&periodEnd=2026-11-27', headers)
    check('saved snapshot returns every auditable order item beyond the 1000-row API limit', len(snapshot['items']) > 1700)
    check('saved snapshot remains draft until Owner review', snapshot['run']['status'] == 'draft')

    order_template = call('GET', '/rest/v1/orders?select=*&limit=1', admin)[0]
    late_order_id = marker + '-late-order'
    fixture_order_ids.append(late_order_id)
    late_order = {
        **order_template,
        'id': late_order_id,
        'lead_id': None,
        'lead_date': '2097-01-28',
        'service_date': '2097-02-05',
        'status': 'pending',
        'finished_at': None,
        'customer_name': marker,
        'customer_phone': '080000000000',
        'advertiser_id': None,
        'income': 100000,
        'price': 100000,
    }
    call('POST', '/rest/v1/orders', admin, json=late_order)
    source = call('POST', prefix + '/runs/calculate', headers, json={
        'periodStart': '2097-01-28', 'periodEnd': '2097-02-27',
    })['run']
    future_run_ids.append(source['id'])
    call('POST', prefix + '/runs/' + source['id'] + '/transition', headers, json={'action': 'review'})
    call('POST', prefix + '/runs/' + source['id'] + '/transition', headers, json={'action': 'lock'})
    call('POST', prefix + '/runs/' + source['id'] + '/transition', headers, json={'action': 'paid'})
    call('PATCH', '/rest/v1/orders?id=eq.' + late_order_id, admin, json={
        'status': 'done', 'finished_at': '2097-03-05T10:00:00+07:00',
    })

    reconciliation = call(
        'GET',
        prefix + '/data?periodStart=2097-02-28&periodEnd=2097-03-27',
        headers,
    )['reconciliationGroups']
    check(
        'late completion is summarized as one aggregate source period',
        len(reconciliation) == 1
        and reconciliation[0]['sourcePeriodStart'] == '2097-01-28'
        and float(reconciliation[0]['delta']['totalCommission']) == 3000,
    )
    check('positive aggregate reconciliation may be included', reconciliation[0]['canInclude'] is True)
    missing_decision = requests.post(base + prefix + '/runs/calculate', headers=headers, json={
        'periodStart': '2097-02-28', 'periodEnd': '2097-03-27',
    }, timeout=30)
    check('aggregate reconciliation requires explicit Owner validation', missing_decision.status_code == 409)
    included = call('POST', prefix + '/runs/calculate', headers, json={
        'periodStart': '2097-02-28', 'periodEnd': '2097-03-27',
        'reconciliationDecisions': [{
            'sourcePeriodStart': '2097-01-28', 'decision': 'include', 'note': '',
        }],
    })['run']
    future_run_ids.append(included['id'])
    check('aggregate difference is saved once as the current reconciliation total', float(included['reconciliation_total']) == 3000)
    included_items = call(
        'GET',
        '/rest/v1/internal_commission_run_items?run_id=eq.' + included['id'] + '&item_kind=eq.reconciliation&select=*',
        admin,
    )
    check(
        'aggregate ledger keeps recipient totals without exposing customer rows',
        len(included_items) == 2
        and all(str(item['order_id']).startswith('recon:2097-01-28:') for item in included_items),
    )
    call('POST', prefix + '/runs/' + included['id'] + '/transition', headers, json={'action': 'review'})
    call('POST', prefix + '/runs/' + included['id'] + '/transition', headers, json={'action': 'lock'})
    call('POST', prefix + '/runs/' + included['id'] + '/transition', headers, json={'action': 'paid'})

    future = call('POST', prefix + '/runs/calculate', headers, json={
        'periodStart': '2098-01-28', 'periodEnd': '2098-02-27',
    })['run']
    future_run_id = future['id']
    future_run_ids.append(future_run_id)
    fixture_item = {
        'run_id': future_run_id, 'recipient_key': 'avit',
        'recipient_user_id': agreement['avitUserId'], 'recipient_name': 'Avit',
        'order_id': marker + '-order', 'item_kind': 'base',
        'source_period_start': '2098-01-28', 'source_period_end': '2098-02-27',
        'lead_date': '2098-02-01', 'order_status': 'done', 'basis_amount': 100000,
        'rate': 2, 'commission_amount': 2000, 'calculation_basis': 'UAT anti-duplikasi',
    }
    call('POST', '/rest/v1/internal_commission_run_items', admin, json=fixture_item)
    reviewed = call('POST', prefix + '/runs/' + future_run_id + '/transition', headers, json={'action': 'review'})['run']
    locked = call('POST', prefix + '/runs/' + future_run_id + '/transition', headers, json={'action': 'lock'})['run']
    paid = call('POST', prefix + '/runs/' + future_run_id + '/transition', headers, json={'action': 'paid'})['run']
    check('review lock and paid workflow is enforced', reviewed['status'] == 'review' and locked['status'] == 'locked' and paid['status'] == 'paid')

    duplicate = call('POST', prefix + '/runs/calculate', headers, json={
        'periodStart': '2098-02-28', 'periodEnd': '2098-03-27',
        'reconciliationDecisions': [{
            'sourcePeriodStart': '2098-01-28',
            'decision': 'defer',
            'note': 'UAT koreksi negatif ditunda',
        }],
    })['run']
    duplicate_run_id = duplicate['id']
    future_run_ids.append(duplicate_run_id)
    call('POST', '/rest/v1/internal_commission_run_items', admin, json={
        **fixture_item, 'run_id': duplicate_run_id,
        'source_period_start': '2098-02-28', 'source_period_end': '2098-03-27',
    })
    call('POST', prefix + '/runs/' + duplicate_run_id + '/transition', headers, json={'action': 'review'})
    duplicate_lock = requests.post(base + prefix + '/runs/' + duplicate_run_id + '/transition', headers=headers, json={'action': 'lock'}, timeout=30)
    print('Duplicate lock response', duplicate_lock.status_code, duplicate_lock.text[:500], flush=True)
    check('duplicate settlement is rejected before lock', duplicate_lock.status_code == 500 and 'sudah pernah dikunci' in duplicate_lock.text)

    report = {'passed': True, 'checks': checks, 'historical_run_id': historical['run']['id']}
    (root / 'internal-commission-verification.json').write_text(json.dumps(report, indent=2) + '\n')
    print(json.dumps(report))
finally:
    for future_run_id in future_run_ids:
        call('DELETE', '/rest/v1/internal_commission_settlements?run_id=eq.' + future_run_id, admin)
        call('DELETE', '/rest/v1/internal_commission_run_events?run_id=eq.' + future_run_id, admin)
        call('DELETE', '/rest/v1/internal_commission_run_items?run_id=eq.' + future_run_id, admin)
        call('DELETE', '/rest/v1/internal_commission_runs?id=eq.' + future_run_id, admin)
    for fixture_order_id in fixture_order_ids:
        call('DELETE', '/rest/v1/orders?id=eq.' + fixture_order_id, admin)
    if user_id:
        call('DELETE', '/rest/v1/profiles?id=eq.' + user_id, admin)
        call('DELETE', '/auth/v1/admin/users/' + user_id, admin)
