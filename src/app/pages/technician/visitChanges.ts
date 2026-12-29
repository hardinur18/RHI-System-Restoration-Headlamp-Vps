export type VisitChange = {
  id: string;
  order_id: string;
  kind: string;
  visit_time: string;
  visit_date: string;
};

const labels: Record<string, string> = {
  cancelled: 'Dibatalkan',
  reschedule: 'Dijadwalkan ulang',
  reassigned: 'Dialihkan ke teknisi lain',
  removed: 'Dihapus dari jadwal',
  moved: 'Waktu kunjungan berubah',
  address: 'Lokasi berubah',
};

export function describeChange(change: VisitChange) {
  return [
    labels[change.kind] || 'Jadwal berubah',
    change.order_id,
    change.visit_date,
    change.visit_time?.slice(0, 5),
  ]
    .filter(Boolean)
    .join(' · ');
}
