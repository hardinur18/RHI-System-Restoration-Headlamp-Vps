import { useState } from 'react';
import {
  AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '../../components/ui/alert-dialog';
import { Button } from '../../components/ui/button';
import { Textarea } from '../../components/ui/textarea';
import type { Order } from '../master-data/data';
import { getStatusLabel } from './orderHelpers';

export function ManualCompletionDialog({ order, onClose, onConfirm }: {
  order: Order;
  onClose: () => void;
  onConfirm: (note: string) => Promise<void>;
}) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const note = reason.trim();

  async function confirm() {
    if (!note || busy) return;
    setBusy(true);
    setError('');
    try {
      await onConfirm(note);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Pesanan belum tersimpan. Periksa kembali datanya.');
      setBusy(false);
    }
  }

  return (
    <AlertDialog open onOpenChange={open => { if (!open && !busy) onClose(); }}>
      <AlertDialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md">
        <AlertDialogHeader>
          <AlertDialogTitle>Bukti pembayaran belum tersedia</AlertDialogTitle>
          <AlertDialogDescription>
            Isi alasan untuk menyelesaikan pesanan tanpa foto bukti pembayaran. Status pembayaran tidak berubah.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <div className="min-w-0 rounded-lg bg-slate-50 p-3 text-sm dark:bg-slate-800">
          <strong className="break-words">{order.customerName}</strong>
          <div className="break-words text-xs text-slate-500">#{order.id} · {getStatusLabel(order.status)}</div>
        </div>
        <div className="space-y-2">
          <label htmlFor="manual-order-reason" className="text-sm font-semibold">Alasan wajib</label>
          <Textarea
            id="manual-order-reason" required maxLength={500} rows={3} disabled={busy}
            placeholder="Contoh, bukti diterima lewat WhatsApp dan belum diunggah."
            value={reason} onChange={event => setReason(event.target.value)}
          />
          <p className="text-xs text-slate-500">Alasan, nama PIC, dan waktu akan tercatat di log aktivitas.</p>
          {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
        </div>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={busy}>Batal</AlertDialogCancel>
          <Button disabled={!note || busy} onClick={confirm}>
            {busy ? 'Menyimpan…' : 'Konfirmasi selesai'}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
