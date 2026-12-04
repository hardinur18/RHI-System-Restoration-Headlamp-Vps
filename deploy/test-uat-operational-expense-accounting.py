#!/usr/bin/env python3
"""Backtest the complete operational-expense accounting workflow on disposable UAT."""

import base64
import hashlib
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
prefix = '/functions/v1/make-server-f781cd00'
admin = {'apikey': keys['SERVICE_ROLE_KEY'], 'Authorization': 'Bearer ' + keys['SERVICE_ROLE_KEY']}
anon = {'apikey': keys['ANON_KEY'], 'Authorization': 'Bearer ' + keys['ANON_KEY']}
marker = 'rhi-operational-expense-uat-' + uuid.uuid4().hex
checks = []
state = {'user_id': None, 'finance_user_id': None, 'expense_ids': [], 'proof_reference': '', 'recurring_id': None,
         'payroll_run_id': None, 'commission_run_id': None}

spec = importlib.util.spec_from_file_location('delta', '/opt/rhi/migration/plan-delta.py')
delta = importlib.util.module_from_spec(spec)
spec.loader.exec_module(delta)
db = delta.connection_target(admin=True, database='rhi_uat_20261106')


def call(method, path, headers, expected=range(200, 300), **kwargs):
    response = requests.request(method, base + path, headers=headers, timeout=120, **kwargs)
    assert response.status_code in expected, (method, path, response.status_code, response.text[:800])
    if not response.content:
        return None
    return response.json()


def check(name, condition):
    assert condition, name
    checks.append(name)
    print('PASS ' + name, flush=True)


with db, db.cursor() as cur:
    cur.execute('select current_database(), current_setting(%s)', ('cron.launch_active_jobs',))
    database, cron_enabled = cur.fetchone()
    cur.execute("select count(*) from pg_extension where extname='pg_cron'")
    cron_extension_count = cur.fetchone()[0]
    assert database == 'rhi_uat_20261106'
    assert cron_enabled == 'off' or cron_extension_count == 0
worker = json.loads(subprocess.check_output(['docker', 'inspect', 'rhi-uat-functions']))[0]
assert worker['Config']['Labels'].get('rhi.purpose') == 'disposable-uat'

try:
    password = secrets.token_urlsafe(36)
    email = marker + '@example.invalid'
    created = call('POST', '/auth/v1/admin/users', admin, json={
        'email': email,
        'password': password,
        'email_confirm': True,
        'user_metadata': {'name': marker, 'role': 'Owner'},
    })
    state['user_id'] = (created.get('user') or created)['id']
    call('POST', '/rest/v1/profiles', {**admin, 'Prefer': 'resolution=merge-duplicates'}, json={
        'id': state['user_id'], 'email': email, 'name': marker, 'role': 'Owner',
        'status': 'active', 'employment_status': 'permanent',
    })
    token = call('POST', '/auth/v1/token?grant_type=password', anon,
                 json={'email': email, 'password': password})['access_token']
    headers = {**anon, 'Authorization': 'Bearer ' + token, 'x-client-token': token}

    finance_password = secrets.token_urlsafe(36)
    finance_email = marker + '-finance@example.invalid'
    finance_created = call('POST', '/auth/v1/admin/users', admin, json={
        'email': finance_email, 'password': finance_password, 'email_confirm': True,
        'user_metadata': {'name': marker + '-finance', 'role': 'Finance'},
    })
    state['finance_user_id'] = (finance_created.get('user') or finance_created)['id']
    call('POST', '/rest/v1/profiles', {**admin, 'Prefer': 'resolution=merge-duplicates'}, json={
        'id': state['finance_user_id'], 'email': finance_email, 'name': marker + '-finance',
        'role': 'Finance', 'status': 'active', 'employment_status': 'permanent',
    })
    finance_token = call('POST', '/auth/v1/token?grant_type=password', anon,
                         json={'email': finance_email, 'password': finance_password})['access_token']
    finance_headers = {**anon, 'Authorization': 'Bearer ' + finance_token, 'x-client-token': finance_token}

    denied = requests.get(base + prefix + '/finance/operational-expenses', headers=anon, timeout=30)
    check('anonymous operational expense access denied', denied.status_code in (401, 403))
    finance_export = requests.get(base + prefix + '/finance/operational-expenses/export',
                                  headers=finance_headers, timeout=30)
    finance_lock = requests.post(base + prefix + '/finance/operational-expense-periods/2096-04/lock',
                                 headers=finance_headers, json={}, timeout=30)
    check('Finance may export but only Owner may lock a period',
          finance_export.status_code == 200 and finance_lock.status_code == 403)

    mappings = call('GET', '/rest/v1/operational_expense_categories'
                    '?is_active=eq.true&finance_account_id=not.is.null&account_type=in.(expense,cogs)'
                    '&select=*&order=sort_order.asc&limit=1', admin)
    assert mappings, 'No active chart-of-accounts bridge is available'
    mapping = mappings[0]
    period = '2096-04'
    payload = {
        'expense_date': period + '-10',
        'payment_date': period + '-10',
        'category': mapping['category'],
        'subcategory': mapping['subcategory'],
        'finance_account_id': mapping['finance_account_id'],
        'vendor_name': marker,
        'description': 'UAT accounting workflow',
        'amount': 123456,
        'payment_source': 'UAT',
        'source_type': 'manual',
        'source_ref': marker,
        'notes': marker,
    }

    created_expense = call('POST', prefix + '/finance/operational-expenses', headers, json=payload)['data']
    expense_id = created_expense['id']
    state['expense_ids'].append(expense_id)
    check('manual expense starts as mapped draft',
          created_expense['approval_status'] == 'draft'
          and created_expense['finance_account_id'] == mapping['finance_account_id']
          and created_expense['account_code'])

    png = base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zl1sAAAAASUVORK5CYII=')
    proof = call('POST', prefix + '/finance/operational-expense-proof/upload', headers,
                 files={'file': ('uat-proof.png', png, 'image/png')})
    state['proof_reference'] = proof['reference']
    check('proof stored as private storage reference', proof['reference'].startswith('storage://operational-expense-proofs/'))
    payload['proof_url'] = proof['reference']
    updated = call('PUT', prefix + '/finance/operational-expenses/' + expense_id, headers, json=payload)['data']
    check('private proof reference persists on the ledger', updated['proof_url'] == proof['reference'])
    signed = call('POST', prefix + '/finance/operational-expense-proof/view', headers,
                  json={'reference': proof['reference']})
    check('proof opens through a short-lived signed URL', signed['url'] and signed['expiresIn'] == 300)

    submitted = call('POST', prefix + '/finance/operational-expenses/' + expense_id + '/submit', headers, json={})['data']
    rejected = call('POST', prefix + '/finance/operational-expenses/' + expense_id + '/reject', headers,
                    json={'reason': 'UAT rejection reason'})['data']
    resubmitted = call('POST', prefix + '/finance/operational-expenses/' + expense_id + '/submit', headers, json={})['data']
    approved = call('POST', prefix + '/finance/operational-expenses/' + expense_id + '/approve', headers, json={})['data']
    check('draft review reject resubmit approve workflow is enforced',
          submitted['approval_status'] == 'pending_review'
          and rejected['approval_status'] == 'rejected'
          and resubmitted['approval_status'] == 'pending_review'
          and approved['approval_status'] == 'approved')

    history = call('GET', prefix + '/finance/operational-expenses/' + expense_id + '/history', headers)['data']
    event_types = {event['event_type'] for event in history}
    check('immutable transaction history records every workflow stage',
          {'created', 'submitted', 'rejected', 'approved'}.issubset(event_types))

    params = f'?startDate={period}-01&endDate={period}-30&status=active'
    summary = call('GET', prefix + '/finance/operational-expenses/summary' + params, headers)
    check('approved summary is accounting-ready',
          float(summary['approvedAmount']) == 123456
          and int(summary['approvedTransactionCount']) == 1
          and float(summary['draftAmount']) == 0)
    exported = call('GET', prefix + '/finance/operational-expenses/export' + params, headers)
    check('filtered export returns the complete transaction',
          exported['meta']['total'] == 1 and exported['data'][0]['id'] == expense_id)

    premature = requests.post(base + prefix + f'/finance/operational-expense-periods/{period}/lock',
                              headers=headers, json={}, timeout=30)
    check('period cannot skip review', premature.status_code == 400)
    reviewed = call('POST', prefix + f'/finance/operational-expense-periods/{period}/review', headers,
                    json={'notes': marker})['data']
    locked = call('POST', prefix + f'/finance/operational-expense-periods/{period}/lock', headers,
                  json={'notes': marker})['data']
    locked_row = call('GET', '/rest/v1/operational_expense_ledger?id=eq.' + expense_id + '&select=*', admin)[0]
    check('reviewed period locks approved postings atomically',
          reviewed['status'] == 'review' and locked['status'] == 'locked'
          and locked_row['approval_status'] == 'locked')
    blocked_edit = requests.put(base + prefix + '/finance/operational-expenses/' + expense_id,
                                headers=headers, json={**payload, 'amount': 999999}, timeout=30)
    blocked_create = requests.post(base + prefix + '/finance/operational-expenses',
                                  headers=headers, json={**payload, 'source_ref': marker + '-late'}, timeout=30)
    check('locked period blocks edits and late postings', blocked_edit.status_code == 400 and blocked_create.status_code == 400)
    reopened = call('POST', prefix + f'/finance/operational-expense-periods/{period}/reopen', headers,
                    json={'reason': 'UAT correction'})['data']
    check('period reopen requires and preserves a reason',
          reopened['status'] == 'open' and reopened['reopen_reason'] == 'UAT correction')

    no_reason = requests.delete(base + prefix + '/finance/operational-expenses/' + expense_id,
                                headers=headers, json={}, timeout=30)
    check('void without reason is rejected', no_reason.status_code == 400)
    voided = call('DELETE', prefix + '/finance/operational-expenses/' + expense_id, headers,
                  json={'reason': 'UAT cleanup'})['data']
    active_summary = call('GET', prefix + '/finance/operational-expenses/summary' + params, headers)
    void_summary = call('GET', prefix + '/finance/operational-expenses/summary'
                        + f'?startDate={period}-01&endDate={period}-30&status=void', headers)
    check('void entries leave active totals but remain auditable',
          voided['status'] == 'void' and float(active_summary['totalAmount']) == 0
          and int(void_summary['transactionCount']) == 1)

    recurring_period = '2096-05'
    recurring = call('POST', '/rest/v1/recurring_expenses', {**admin, 'Prefer': 'return=representation'}, json={
        'name': marker, 'category': mapping['category'], 'amount': 222222,
        'cycle': 'monthly', 'due_date': 5, 'status': 'active', 'description': marker,
    })
    state['recurring_id'] = recurring[0]['id'] if isinstance(recurring, list) else recurring['id']
    recurring_result = call('POST', '/rest/v1/rpc/pay_recurring_expense', admin, json={
        'p_recurring_expense_id': state['recurring_id'], 'p_period_key': recurring_period,
        'p_due_date': recurring_period + '-05', 'p_paid_at': recurring_period + '-05',
        'p_amount': 222222, 'p_payment_source': 'UAT',
        'p_operational_category': mapping['category'], 'p_operational_subcategory': mapping['subcategory'],
        'p_vendor_name': marker, 'p_description': marker, 'p_branch_id': '', 'p_notes': marker,
        'p_proof_url': 'https://example.invalid/uat-proof', 'p_paid_by': state['user_id'],
        'p_paid_by_name': marker,
    })
    recurring_ledger_id = recurring_result[0]['operational_expense_id']
    state['expense_ids'].append(recurring_ledger_id)
    recurring_ledger = call('GET', '/rest/v1/operational_expense_ledger?id=eq.' + recurring_ledger_id + '&select=*', admin)[0]
    check('recurring payment posts an approved mapped ledger row with proof',
          recurring_ledger['source_type'] == 'recurring'
          and recurring_ledger['approval_status'] == 'approved'
          and recurring_ledger['proof_url'] == 'https://example.invalid/uat-proof')

    payroll_period = '2096-06'
    payroll_created = call('POST', prefix + '/payroll/runs', headers, json={
        'run': {
            'period_key': payroll_period, 'period_label': 'UAT Jun 2096',
            'cutoff_start': payroll_period + '-01', 'cutoff_end': payroll_period + '-30',
            'employee_count': 1, 'take_home_total': 333333, 'grand_total': 333333,
            'notes': marker,
        },
        'items': [{
            'user_id': state['user_id'], 'employee_name': marker, 'employee_role': 'UAT',
            'basic_salary': 333333, 'take_home_pay': 333333,
        }],
    })['run']
    state['payroll_run_id'] = payroll_created['id']
    payroll_posted = call('POST', prefix + '/payroll/runs/' + state['payroll_run_id'] + '/post', headers, json={})
    payroll_ledger_id = payroll_posted['operationalExpenseId']
    state['expense_ids'].append(payroll_ledger_id)
    payroll_ledger = call('GET', '/rest/v1/operational_expense_ledger?id=eq.' + payroll_ledger_id + '&select=*', admin)[0]
    check('posted payroll links to one approved mapped ledger row',
          payroll_ledger['source_type'] == 'payroll'
          and payroll_ledger['approval_status'] == 'approved'
          and payroll_ledger['finance_account_id'])

    commission_period = '2096-07'
    commission = call('POST', '/rest/v1/internal_commission_runs', {**admin, 'Prefer': 'return=representation'}, json={
        'period_start': commission_period + '-01', 'period_end': commission_period + '-31',
        'status': 'draft', 'grand_total': 444444, 'notes': marker,
        'calculated_by': state['user_id'], 'calculated_by_name': marker,
    })
    state['commission_run_id'] = commission[0]['id'] if isinstance(commission, list) else commission['id']
    call('PATCH', '/rest/v1/internal_commission_runs?id=eq.' + state['commission_run_id'], admin, json={
        'status': 'locked', 'locked_at': '2096-08-01T00:00:00Z',
        'locked_by': state['user_id'], 'locked_by_name': marker,
    })
    commission_rows = call('GET', '/rest/v1/operational_expense_ledger?source_ref=eq.internal_commission:'
                           + state['commission_run_id'] + '&select=*', admin)
    assert len(commission_rows) == 1
    commission_ledger_id = commission_rows[0]['id']
    state['expense_ids'].append(commission_ledger_id)
    call('PATCH', '/rest/v1/internal_commission_runs?id=eq.' + state['commission_run_id'], admin, json={
        'status': 'paid', 'paid_at': '2096-08-02T00:00:00Z',
        'paid_by': state['user_id'], 'paid_by_name': marker,
    })
    commission_rows = call('GET', '/rest/v1/operational_expense_ledger?source_ref=eq.internal_commission:'
                           + state['commission_run_id'] + '&select=*', admin)
    check('internal commission posts once and updates its payment date',
          len(commission_rows) == 1 and commission_rows[0]['payment_date'] == '2096-08-02'
          and commission_rows[0]['approval_status'] == 'approved')

    report = {
        'passed': True,
        'checks': checks,
        'check_count': len(checks),
        'provider_actions_sent': False,
        'database': 'rhi_uat_20261106',
        'bundle_sha256': hashlib.sha256(
            (root / 'functions/bundles/make-server-f781cd00.eszip').read_bytes()
        ).hexdigest(),
    }
    (root / 'operational-expense-verification.json').write_text(json.dumps(report, indent=2) + '\n')
    print(json.dumps(report), flush=True)
finally:
    with db, db.cursor() as cur:
        cur.execute("set local session_replication_role = 'replica'")
        cur.execute('delete from public.operational_expense_events where operational_expense_id in '
                    '(select id from public.operational_expense_ledger where source_ref like %s or vendor_name=%s)',
                    (marker + '%', marker))
        cur.execute('delete from public.operational_expense_events where operational_expense_id = any(%s::uuid[])',
                    (state['expense_ids'] or [str(uuid.uuid4())],))
        cur.execute('delete from public.recurring_expense_payments where recurring_expense_id::text=%s',
                    (state['recurring_id'] or '',))
        if state['payroll_run_id']:
            cur.execute('delete from public.payroll_run_items where payroll_run_id=%s', (state['payroll_run_id'],))
            cur.execute('delete from public.payroll_runs where id=%s', (state['payroll_run_id'],))
        if state['commission_run_id']:
            cur.execute('delete from public.internal_commission_run_events where run_id=%s', (state['commission_run_id'],))
            cur.execute('delete from public.internal_commission_run_items where run_id=%s', (state['commission_run_id'],))
            cur.execute('delete from public.internal_commission_settlements where run_id=%s', (state['commission_run_id'],))
            cur.execute('delete from public.internal_commission_runs where id=%s', (state['commission_run_id'],))
        cur.execute('delete from public.operational_expense_ledger where id = any(%s::uuid[]) or source_ref like %s',
                    (state['expense_ids'] or [str(uuid.uuid4())], marker + '%'))
        cur.execute('delete from public.finance_period_closes where period_key between %s and %s', ('2096-04', '2096-07'))
        if state['recurring_id']:
            cur.execute('delete from public.recurring_expenses where id=%s', (state['recurring_id'],))
        cur.execute("set local session_replication_role = 'origin'")
    if state['proof_reference']:
        storage_prefix = 'storage://operational-expense-proofs/'
        object_path = state['proof_reference'][len(storage_prefix):]
        requests.delete(base + '/storage/v1/object/operational-expense-proofs/' + object_path,
                        headers=admin, timeout=30)
    if state['user_id']:
        requests.delete(base + '/rest/v1/profiles?id=eq.' + state['user_id'], headers=admin, timeout=30)
        requests.delete(base + '/auth/v1/admin/users/' + state['user_id'], headers=admin, timeout=30)
    if state['finance_user_id']:
        requests.delete(base + '/rest/v1/profiles?id=eq.' + state['finance_user_id'], headers=admin, timeout=30)
        requests.delete(base + '/auth/v1/admin/users/' + state['finance_user_id'], headers=admin, timeout=30)
    with db, db.cursor() as cur:
        for table in ('operational_expense_ledger', 'operational_expense_events', 'recurring_expenses',
                      'recurring_expense_payments', 'payroll_runs', 'internal_commission_runs', 'profiles'):
            cur.execute('select count(*) from public.' + table + ' t where to_jsonb(t)::text like %s', ('%' + marker + '%',))
            assert cur.fetchone()[0] == 0, 'Fixture cleanup incomplete: ' + table
    print('UAT fixtures cleaned', flush=True)
