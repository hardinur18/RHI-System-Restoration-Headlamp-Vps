"""Run the real checker against a temporary directory and mocked system services."""
import datetime
import json
from pathlib import Path
import runpy
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest.mock import patch

check = runpy.run_path(str(Path(__file__).with_name('check-scheduled-backup.py')))['check']
now = datetime.datetime.now(datetime.timezone.utc)
with TemporaryDirectory() as tmp, patch('subprocess.run') as run, patch('shutil.disk_usage') as disk:
    root = Path(tmp) / 'migration'
    root.mkdir()
    auth = root / 'backup-authorization.py'
    auth.write_text("def authorization_status(root, now): return dict(valid=False, durable=False)")
    run.return_value = SimpleNamespace(stdout='active')
    disk.return_value = SimpleNamespace(used=92, free=8)
    failed = check(root)
    assert set(failed['problems']) == {'oauth_missing_or_expired', 'drive_low_space', 'vps_low_space',
                                      'offsite_backup_missing_or_stale', 'local_backup_missing_or_stale'}
    auth.write_text("def authorization_status(root, now): return dict(valid=True, durable=False, hours_remaining=48)")
    (root / 'scheduled-backup-latest.json').write_text(json.dumps({'completed_utc': now.isoformat()}))
    (root / 'scheduled-backup-retention.json').write_text(json.dumps({'drive_free_bytes': 4*1024**3}))
    daily = root.parent / 'backups' / 'daily-database' / now.strftime('%Y%m%dT%H%M%SZ')
    daily.mkdir(parents=True)
    (daily / 'SHA256SUMS').write_text('fixture')
    disk.return_value = SimpleNamespace(used=70, free=30)
    assert check(root)['healthy']
    print(run.call_args.kwargs['input'])
    run.side_effect = [SimpleNamespace(stdout='active'), OSError()]
    assert check(root)['problems'] == ['summary_publish_failed']
