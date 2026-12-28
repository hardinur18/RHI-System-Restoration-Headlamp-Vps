import { useEffect, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { buildRhiApiUrl } from '@/app/services/internal/rhiApiBaseUrl';
import { getSessionApiHeaders } from '@/app/services/internal/sessionApiHeaders';

const labels: Record<string, string> = {
  oauth_missing_or_expired: 'Hubungkan kembali akun Google Drive.',
  oauth_renewal_due_within_24_hours: 'Perbarui izin Google Drive dalam 24 jam.',
  offsite_backup_missing_or_stale: 'Salinan Drive belum diperbarui.',
  offsite_timer_inactive: 'Jadwal backup Drive tidak aktif.',
  latest_run_failed: 'Backup Drive terakhir gagal.',
  drive_low_space: 'Ruang Drive menipis.',
  local_backup_missing_or_stale: 'Backup database lokal belum diperbarui.',
};
type Health = {
  checked_at: string;
  problems: string[];
  disk_used_percent: number;
  last_offsite_at: string | null;
};
export function backupWarning(data: Health | null) {
  if (
    !data ||
    !Array.isArray(data.problems) ||
    !Number.isFinite(Date.parse(data.checked_at)) ||
    Math.abs(Date.now() - Date.parse(data.checked_at)) > 2 * 3600000
  )
    return 'Status backup belum terkonfirmasi. Periksa pemantauan VPS.';
  const issues = data.problems.filter(
    (p) => p !== 'latest_run_failed' || !data.problems.includes('offsite_backup_missing_or_stale'),
  );
  const messages = issues.map((p) =>
    p === 'vps_low_space'
      ? 'Disk VPS terpakai ' + data.disk_used_percent + '%.'
      : labels[p] || 'Periksa backup VPS.',
  );
  if (
    issues.includes('offsite_backup_missing_or_stale') &&
    data.last_offsite_at &&
    Number.isFinite(Date.parse(data.last_offsite_at))
  ) {
    messages.push(
      'Salinan Drive terakhir ' +
        new Date(data.last_offsite_at).toLocaleDateString('id-ID', {
          dateStyle: 'medium',
          timeZone: 'Asia/Jakarta',
        }) +
        '.',
    );
  }
  return messages.join(' ');
}
export default function BackupHealthNotice() {
  const [message, setMessage] = useState('');
  useEffect(() => {
    let disposed = false,
      busy = false;
    let request: AbortController | undefined;
    async function check() {
      if (document.hidden || busy) return;
      busy = true;
      const ctrl = (request = new AbortController());
      const timeout = setTimeout(() => ctrl.abort(), 15000);
      try {
        const headers = await getSessionApiHeaders();
        const res = await fetch(buildRhiApiUrl('/operations/backup-health'), {
          headers,
          signal: ctrl.signal,
          cache: 'no-store',
        });
        const data = res.ok ? await res.json() : null;
        if (!disposed) setMessage(backupWarning(data));
      } catch {
        if (!disposed) setMessage(backupWarning(null));
      } finally {
        clearTimeout(timeout);
        busy = false;
      }
    }
    void check();
    const timer = setInterval(check, 30 * 60000);
    document.addEventListener('visibilitychange', check);
    return () => {
      disposed = true;
      clearInterval(timer);
      request?.abort();
      document.removeEventListener('visibilitychange', check);
    };
  }, []);
  if (!message) return null;
  return (
    <div
      role="status"
      className="mb-3 flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950"
    >
      <AlertTriangle aria-hidden className="mt-0.5 size-4 shrink-0" />
      <div>
        <strong>Backup perlu diperiksa</strong>
        <p>{message}</p>
      </div>
    </div>
  );
}
