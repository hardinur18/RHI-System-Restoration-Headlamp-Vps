import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { describeChange, type VisitChange } from './visitChanges';

export function VisitAlert({
  item,
  acknowledge,
}: {
  item: VisitChange;
  acknowledge: (id: string) => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!('Notification' in window) || Notification.permission !== 'granted' || !navigator.serviceWorker)
      return;
    void navigator.serviceWorker
      .getRegistration()
      .then((reg) =>
        reg?.showNotification('Jadwal berubah', {
          body: 'Berhenti di tempat aman dan periksa jadwal teknisi sebelum melanjutkan.',
          tag: 'visit-' + item.id,
        }),
      )
      .catch(() => undefined);
  }, [item.id]);
  return (
    <div
      role="alert"
      className="absolute inset-x-3 top-2 z-[65] mx-auto max-w-lg rounded-2xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 shadow-md"
    >
      <strong>{describeChange(item)}</strong>
      <div className="flex items-center gap-2">
        <p className="flex-1 text-xs">Berhenti di tempat aman. Cek jadwal terbaru sebelum melanjutkan.</p>
        <button
          className="min-h-11 rounded-lg bg-amber-900 px-3 text-xs font-semibold text-white"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              await acknowledge(item.id);
            } catch {
              toast.error('Konfirmasi belum terkirim. Coba lagi.');
            } finally {
              setBusy(false);
            }
          }}
        >
          {busy ? 'Mengirim…' : 'Saya mengerti'}
        </button>
      </div>
    </div>
  );
}
