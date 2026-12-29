import React from 'react';
import { toast } from 'sonner';
import { Button } from '../../components/ui/button';
import type { Order } from '../master-data/data';

export type Review = (order: Order, decision: 'approve' | 'correct', note: string) => Promise<void>;

export function QcReview({
  order,
  onReview,
  disabled,
}: {
  order: Order;
  onReview: Review;
  disabled: boolean;
}) {
  const [checked, setChecked] = React.useState(false);
  const [note, setNote] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  async function submit(decision: 'approve' | 'correct') {
    setBusy(true);
    try {
      await onReview(order, decision, note.trim());
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'QC belum tersimpan. Periksa ulang pesanan.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <fieldset
      disabled={disabled || busy}
      className="min-w-0 shrink-0 space-y-2 border-t pt-3 text-sm break-words"
    >
      <legend className="font-semibold">
        QC · {order.customerName} · {order.paymentStatus || 'Pembayaran belum tercatat'}
      </legend>
      {order.payload?.qcReview?.note && (
        <p className="max-h-20 overflow-y-auto text-amber-700">
          {order.payload.qcReview.decision === 'resubmitted' ? 'Bukti diperbarui' : 'Menunggu perbaikan'} ·{' '}
          {order.payload.qcReview.note}
        </p>
      )}
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} />
        Saya sudah memeriksa dokumentasi dan pembayaran.
      </label>
      <input
        className="w-full rounded-lg border px-3 py-2"
        aria-label="Catatan perbaikan"
        placeholder="Catatan jika perlu perbaikan"
        value={note}
        maxLength={500}
        onChange={(e) => setNote(e.target.value)}
      />
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="outline" disabled={!note.trim()} onClick={() => submit('correct')}>
          Minta perbaikan
        </Button>
        <Button type="button" disabled={!checked || !!note.trim()} onClick={() => submit('approve')}>
          Setujui &amp; selesaikan
        </Button>
      </div>
    </fieldset>
  );
}
