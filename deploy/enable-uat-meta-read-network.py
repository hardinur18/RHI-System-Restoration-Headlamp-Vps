#!/usr/bin/env python3
"""Allow read-only Meta Graph checks in the disposable RHI UAT worker."""

import datetime
import json
import os
from pathlib import Path
import shutil
import socket
import subprocess
import time

import requests


assert os.geteuid() == 0 and socket.gethostname().split('.')[0] == 'srv2126686'
root = Path('/opt/rhi/uat-20261106')
name = 'rhi-uat-functions'
inspect = json.loads(subprocess.check_output(['docker', 'inspect', name]))[0]
assert inspect['Config']['Labels'].get('rhi.purpose') == 'disposable-uat'
assert set(inspect['NetworkSettings']['Networks']) == {'rhi_uat_isolated', 'supabase_function_egress'}
assert inspect['Config']['Image'] == 'supabase/edge-runtime:v1.77.4'

env_path = root / 'rhi-uat-functions.env'
stamp = datetime.datetime.now(datetime.timezone.utc).strftime('%Y%m%dT%H%M%SZ')
backup_env = root / f'rhi-uat-functions-before-meta-read-{stamp}.env'
shutil.copy2(env_path, backup_env)

lines = env_path.read_text().splitlines()
key = 'RHI_STAGING_ALLOWED_NETWORKS'
required = 'graph.facebook.com:443'
found = False
for index, line in enumerate(lines):
    if not line.startswith(key + '='):
        continue
    found = True
    values = [value.strip() for value in line.split('=', 1)[1].split(',') if value.strip()]
    if required not in values:
        values.append(required)
    lines[index] = key + '=' + ','.join(values)
if not found:
    lines.append(key + '=' + required)
env_path.write_text('\n'.join(lines) + '\n')
os.chmod(env_path, 0o600)

old_name = f'{name}-before-meta-read-{stamp.lower()}'
try:
    subprocess.run(['docker', 'stop', name], check=True, stdout=subprocess.DEVNULL)
    subprocess.run(['docker', 'rename', name, old_name], check=True)
    subprocess.run([
        'docker', 'run', '-d', '--name', name,
        '--label', 'rhi.purpose=disposable-uat',
        '--env-file', str(env_path),
        '--network', 'rhi_uat_isolated',
        '-v', str(root / 'functions') + ':/home/deno/functions:ro',
        '-v', str(root / 'deno-cache') + ':/root/.cache/deno',
        '-v', str(root / 'edge-router.ts') + ':/home/deno/functions/main/index.ts:ro',
        'supabase/edge-runtime:v1.77.4',
        'start', '--user-worker-request-idle-timeout', '150000',
        '--main-service', '/home/deno/functions/main',
    ], check=True, stdout=subprocess.DEVNULL)
    subprocess.run(['docker', 'network', 'connect', 'supabase_function_egress', name], check=True)

    keys = json.loads((root / 'keys.json').read_text())
    headers = {'apikey': keys['ANON_KEY'], 'Authorization': 'Bearer ' + keys['ANON_KEY']}
    endpoint = 'http://127.0.0.1:18080/functions/v1/make-server-f781cd00/app-data/orders'
    for _ in range(30):
        try:
            if requests.get(endpoint, headers=headers, timeout=5).status_code == 401:
                break
        except requests.RequestException:
            pass
        time.sleep(1)
    else:
        raise RuntimeError('UAT worker did not become ready')
except Exception:
    subprocess.run(['docker', 'rm', '-f', name], check=False, stdout=subprocess.DEVNULL)
    subprocess.run(['docker', 'rename', old_name, name], check=False)
    subprocess.run(['docker', 'start', name], check=False, stdout=subprocess.DEVNULL)
    shutil.copy2(backup_env, env_path)
    raise

print(json.dumps({
    'state': 'uat-meta-read-enabled',
    'allowedNetwork': required,
    'rollbackContainer': old_name,
    'environmentBackup': str(backup_env),
}))
