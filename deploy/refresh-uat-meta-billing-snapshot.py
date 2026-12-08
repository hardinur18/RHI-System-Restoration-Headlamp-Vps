#!/usr/bin/env python3
"""Copy a token-free, read-only Meta billing snapshot into disposable UAT."""

import datetime
import hashlib
import hmac
import importlib.util
import json
import os
from pathlib import Path
import socket
import subprocess

import requests


assert os.geteuid() == 0 and socket.gethostname().split('.')[0] == 'srv2126686'
root = Path('/opt/rhi/uat-20261106')
prod = json.loads(subprocess.check_output(['docker', 'inspect', 'supabase-edge-functions']))[0]
env = dict(item.split('=', 1) for item in prod['Config']['Env'] if '=' in item)
version = env.get('META_GRAPH_VERSION', 'v25.0')
app_secret = env.get('META_APP_SECRET', '').strip()
tokens = [
    ('system', env.get('META_ACCESS_TOKEN', '').strip()),
    ('dm-user', env.get('META_DM_USER_TOKEN', '').strip()),
]
tokens = [(source, token) for source, token in tokens if token]
assert tokens, 'No production Meta read token is configured'

spec = importlib.util.spec_from_file_location('delta', '/opt/rhi/migration/plan-delta.py')
delta = importlib.util.module_from_spec(spec)
spec.loader.exec_module(delta)
db = delta.connection_target(admin=True, database='postgres')
db.set_session(readonly=True)
with db, db.cursor() as cur:
    cur.execute("select value from public.kv_store_f781cd00 where key like 'meta_integration_config:%'")
    integration_configs = [row[0] for row in cur.fetchall()]
    cur.execute("select id from public.ad_accounts where status = 'active'")
    active_internal_account_ids = {str(row[0]) for row in cur.fetchall()}


def variants(value):
    text = str(value or '').strip()
    if not text:
        return set()
    bare = text[4:] if text.lower().startswith('act_') else text
    return {text, bare, 'act_' + bare}


configured_ids = set()
for config in integration_configs:
    if not isinstance(config, dict) or config.get('enabled') is False:
        continue
    if str(config.get('adAccountId') or '') not in active_internal_account_ids:
        continue
    configured_ids.update(variants(config.get('liveMetaAccountId')))


def auth_params(token):
    params = {'access_token': token}
    if app_secret:
        params['appsecret_proof'] = hmac.new(
            app_secret.encode(), token.encode(), hashlib.sha256,
        ).hexdigest()
    return params


def graph_get(path, token, params=None):
    query = {**(params or {}), **auth_params(token)}
    response = requests.get(
        f'https://graph.facebook.com/{version}{path}', params=query, timeout=45,
    )
    payload = response.json()
    if response.status_code >= 400 or payload.get('error'):
        raise RuntimeError((payload.get('error') or {}).get('message') or f'Meta HTTP {response.status_code}')
    return payload


basic_fields = 'id,account_id,name,account_status,currency,business{id,name}'
detailed_fields = basic_fields + ',is_prepay_account,balance,amount_spent,spend_cap,funding_source_details'
accounts_by_id = {}
fallback_system_ids = set()
for source, token in tokens:
    try:
        payload = graph_get('/me/adaccounts', token, {'fields': basic_fields, 'limit': '500'})
    except Exception:
        continue
    for account in payload.get('data', []):
        account_id = str(account.get('account_id') or account.get('id', '')).replace('act_', '')
        if source == 'system':
            fallback_system_ids.update(variants(account_id))
        if configured_ids and not variants(account_id).intersection(configured_ids):
            continue
        accounts_by_id.setdefault(account_id, {'basic': account, 'token': token})

if not configured_ids:
    accounts_by_id = {
        account_id: entry for account_id, entry in accounts_by_id.items()
        if variants(account_id).intersection(fallback_system_ids)
    }

today = datetime.datetime.now(datetime.timezone(datetime.timedelta(hours=7))).date()
since = today - datetime.timedelta(days=6)
zero_decimal = {
    'BIF', 'CLP', 'DJF', 'GNF', 'IDR', 'JPY', 'KMF', 'KRW', 'PYG', 'RWF', 'UGX',
    'VND', 'VUV', 'XAF', 'XOF', 'XPF',
}


def amount(value, currency):
    if value is None or value == '':
        return None
    parsed = float(value)
    return parsed if currency.upper() in zero_decimal else parsed / 100


def insight_spend(account_id, token, start, end):
    payload = graph_get(f'/act_{account_id}/insights', token, {
        'fields': 'spend',
        'level': 'account',
        'time_range': json.dumps({'since': start.isoformat(), 'until': end.isoformat()}),
        'limit': '1',
    })
    rows = payload.get('data') or []
    return float(rows[0].get('spend') or 0) if rows else 0


snapshot_accounts = []
for account_id, entry in accounts_by_id.items():
    token = entry['token']
    error = None
    try:
        account = graph_get(f'/act_{account_id}', token, {'fields': detailed_fields})
    except Exception as exc:
        account = entry['basic']
        error = str(exc)
    currency = account.get('currency') or 'IDR'
    details = account.get('funding_source_details') or {}
    stored = amount(details.get('AMOUNT', details.get('amount')), currency) \
        if int(details.get('TYPE', details.get('type', 0)) or 0) == 20 else None
    try:
        spend_7d = insight_spend(account_id, token, since, today)
        spend_today = insight_spend(account_id, token, today, today)
    except Exception as exc:
        spend_7d = 0
        spend_today = 0
        error = error or str(exc)
    business = account.get('business') or {}
    snapshot_accounts.append({
        'id': account.get('id') or 'act_' + account_id,
        'accountId': account_id,
        'name': account.get('name') or account_id,
        'businessId': business.get('id'),
        'businessName': business.get('name') or 'Tanpa BM',
        'accountStatus': account.get('account_status'),
        'currency': currency,
        'isPrepayAccount': account.get('is_prepay_account'),
        'apiBalance': amount(account.get('balance'), currency),
        'apiAmountSpent': amount(account.get('amount_spent'), currency),
        'apiSpendCap': amount(account.get('spend_cap'), currency),
        'apiStoredBalance': stored,
        'spendLast7Days': spend_7d,
        'spendToday': spend_today,
        'error': error,
    })

assert snapshot_accounts, 'No configured Meta account could be read'
snapshot = json.dumps({
    'generatedAt': datetime.datetime.now(datetime.timezone.utc).isoformat(),
    'accounts': snapshot_accounts,
}, separators=(',', ':'))
env_path = root / 'rhi-uat-functions.env'
lines = env_path.read_text().splitlines()
key = 'META_BILLING_READ_SNAPSHOT'
lines = [line for line in lines if not line.startswith(key + '=')]
lines.append(key + '=' + snapshot)
env_path.write_text('\n'.join(lines) + '\n')
os.chmod(env_path, 0o600)

enable_script = Path('/tmp/enable-uat-meta-read-network.py')
assert enable_script.exists(), 'UAT worker recreation helper is missing'
subprocess.run(['python3', str(enable_script)], check=True)
print(json.dumps({
    'state': 'uat-meta-billing-snapshot-refreshed',
    'accountCount': len(snapshot_accounts),
    'configuredIdCount': len(configured_ids),
    'generatedAt': json.loads(snapshot)['generatedAt'],
}))
