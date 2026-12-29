import { useEffect, useState } from 'react';
import { getSessionApiHeaders } from '@/app/services/internal/sessionApiHeaders';
import { buildRhiApiUrl } from '@/app/services/internal/rhiApiBaseUrl';
import { describeChange, type VisitChange } from '../technician/visitChanges';
import type { User } from '../master-data/data';

type Pending = VisitChange & { technician_id: string; created_at: string };

export function PendingVisitChanges({ users }: { users: User[] }) {
  const [state, setState] = useState<{ pending: Pending[]; now: number }>();
  const [error, setError] = useState(false);
  useEffect(() => {
    let disposed = false;
    let busy = false;
    async function refresh() {
      if (busy || document.hidden) return;
      busy = true;
      try {
        const headers = await getSessionApiHeaders();
        const result = await fetch(buildRhiApiUrl('/operations/visit-changes'), {
          headers,
          cache: 'no-store',
          signal: AbortSignal.timeout(15000),
        });
        if (!result.ok) throw Error();
        const data = await result.json();
        if (!Array.isArray(data.pending)) throw Error();
        if (!disposed) {
          setState(data);
          setError(false);
        }
      } catch {
        if (!disposed) setError(true);
      } finally {
        busy = false;
      }
    }
    void refresh();
    const timer = setInterval(refresh, 30000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      disposed = true;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, []);
  if (!error && !state?.pending.length) return null;
  return (
    <section
      aria-live="polite"
      className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950"
    >
      <strong>Perubahan saat OTW atau bekerja · {state?.pending.length ?? '—'} belum dikonfirmasi</strong>
      {error && <p>Konfirmasi terbaru belum dapat dimuat.</p>}
      {state?.pending.map((item) => {
        const minutes = Math.max(0, Math.floor((state.now - Date.parse(item.created_at)) / 60000));
        return (
          <p key={item.id} className="mt-1">
            {users.find((u) => u.id === item.technician_id)?.name || item.technician_id} ·{' '}
            {describeChange(item)} · {minutes} menit
            {minutes >= 5 && <strong className="text-red-700"> · Hubungi teknisi</strong>}
          </p>
        );
      })}
    </section>
  );
}
