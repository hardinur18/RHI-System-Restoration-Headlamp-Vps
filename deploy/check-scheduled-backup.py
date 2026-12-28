#!/usr/bin/env python3
"""Local backup-health receipt; nonzero status is visible in systemd/journal."""
import base64
import shutil
import datetime
import importlib.util
import json
import os
from pathlib import Path
import socket
import subprocess


def check(root):
    now = datetime.datetime.now(datetime.timezone.utc)
    def read(name):
        path = root / name
        return json.loads(path.read_text()) if path.exists() else {}

    latest = read('scheduled-backup-latest.json')
    state = read('scheduled-backup-status.json')
    spec = importlib.util.spec_from_file_location('backup_auth', root / 'backup-authorization.py')
    backup_auth = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(backup_auth)
    auth = backup_auth.authorization_status(root, now)
    retention = read('scheduled-backup-retention.json')
    settings = read('scheduled-backup-settings.json')
    age = (now - datetime.datetime.fromisoformat(latest['completed_utc'])).total_seconds() / 3600 if latest else None
    active = subprocess.run(['systemctl', 'is-active', 'rhi-offsite-backup.timer'], capture_output=True, text=True).stdout.strip() == 'active'
    problems = []
    if not active: problems.append('offsite_timer_inactive')
    if not auth['valid']: problems.append('oauth_missing_or_expired')
    elif not auth['durable'] and auth['hours_remaining'] <= 24: problems.append('oauth_renewal_due_within_24_hours')
    if age is None or not 0 <= age < 26: problems.append('offsite_backup_missing_or_stale')
    if state.get('state') == 'failed': problems.append('latest_run_failed')
    if retention.get('drive_free_bytes', 0) < settings.get('reserve_bytes', 2147483648): problems.append('drive_low_space')
    local = root.parent / 'backups' / 'daily-database'
    snapshots = []
    for receipt in local.glob('*/SHA256SUMS'):
        try:
            stamp = datetime.datetime.strptime(receipt.parent.name, '%Y%m%dT%H%M%SZ')
        except ValueError:
            continue
        if receipt.is_file() and receipt.stat().st_size:
            snapshots.append(stamp.replace(tzinfo=datetime.timezone.utc))
    last_local = max(snapshots, default=None)
    if not last_local or not 0 <= (now-last_local).total_seconds() < 26*3600:
        problems.append('local_backup_missing_or_stale')
    disk = shutil.disk_usage(root)
    percent = round(100 * disk.used / (disk.used + disk.free))
    if percent >= 90:
        problems.append('vps_low_space')
    # Only these fields leave the local health checker.
    summary = dict(checked_at=now.isoformat(), problems=problems, disk_used_percent=percent,
                   last_local_at=last_local.isoformat() if last_local else None,
                   last_offsite_at=latest.get('completed_utc'))
    encoded = base64.b64encode(json.dumps(summary).encode()).decode('ascii')
    query = f'''
    insert into public.rhi_backup_health (checked_at, problems, disk_used_percent, last_local_at, last_offsite_at)
    select checked_at, problems, disk_used_percent, last_local_at, last_offsite_at
    from jsonb_populate_record(null::public.rhi_backup_health, convert_from(decode('{encoded}','base64'),'UTF8')::jsonb)
    on conflict (singleton) do update set checked_at=excluded.checked_at, problems=excluded.problems,
    disk_used_percent=excluded.disk_used_percent, last_local_at=excluded.last_local_at,
    last_offsite_at=excluded.last_offsite_at where rhi_backup_health.checked_at <= excluded.checked_at;
    '''
    try:
        subprocess.run(['docker', 'exec', '-i', 'supabase-db', 'psql', '-X', '-U', 'supabase_admin',
                        '-d', 'postgres', '-v', 'ON_ERROR_STOP=1'], input=query, text=True,
                       check=True, capture_output=True, timeout=15)
    except (OSError, subprocess.SubprocessError):
        problems.append('summary_publish_failed')
    report = {'checked_at': now.isoformat(), 'healthy': not problems, 'problems': problems,
        'latest_snapshot': latest.get('snapshot'), 'offsite_age_hours': round(age, 2) if age is not None else None,
        'timer_active': active, 'durable_oauth_confirmed': auth['durable'], 'oauth': auth,
        'drive_free_bytes': retention.get('drive_free_bytes'), 'last_local_at': summary['last_local_at'], 'disk_used_percent': percent,
        'notification_channel': 'local_systemd_journal_and_owner_dashboard'}
    (root / 'scheduled-backup-health.json').write_text(json.dumps(report, indent=2))
    return report


if __name__ == '__main__':
    assert os.geteuid() == 0 and socket.gethostname().split('.')[0] == 'srv2126686'
    os.umask(0o077)
    report = check(Path('/opt/rhi/migration'))
    print(json.dumps(report))
    raise SystemExit(0 if report['healthy'] else 1)
