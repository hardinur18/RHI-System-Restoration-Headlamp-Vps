import { ChevronRight, MapPin } from 'lucide-react';
import { stageOf, type Visit } from './visitModel';

export const stageLabels = {
  pending: 'Terjadwal',
  otw: 'Di perjalanan',
  working: 'Pengerjaan',
  qc: 'Menunggu QC',
  done: 'Selesai',
};

export function VisitList({
  visits,
  selectedId,
  onSelect,
  busy,
}: {
  visits: Visit[];
  selectedId?: string;
  busy: boolean;
  onSelect: (visit: Visit) => void;
}) {
  const others = visits.filter((v) => v.order.id !== selectedId);
  if (!others.length) return null;
  return (
    <section aria-label="Jadwal lainnya" className="visitQueue">
      <h2>
        Jadwal lainnya <span>· {others.length}</span>
      </h2>
      {others.map((v) => {
        const { order } = v;
        const stage = stageOf(v.effectiveStatus);
        return (
          <button key={order.id} type="button" onClick={() => onSelect(v)} disabled={busy}>
            <time>{order.serviceTime || '—'}</time>
            <span className="min-w-0">
              <strong className="block truncate">{order.customerName}</strong>
              <span className="flex items-center gap-1 text-xs text-slate-500 dark:text-slate-400">
                <MapPin size={12} className="shrink-0" />
                <span className="truncate">
                  {order.address || order.vehicleType || 'Alamat belum tersedia'}
                </span>
              </span>
            </span>
            <span className="visitStage" data-stage={stage}>
              {stage === 'qc' && order.payload?.qcReview?.decision === 'correction'
                ? 'Perbaikan'
                : stageLabels[stage]}
            </span>
            <ChevronRight size={15} aria-hidden />
          </button>
        );
      })}
    </section>
  );
}
