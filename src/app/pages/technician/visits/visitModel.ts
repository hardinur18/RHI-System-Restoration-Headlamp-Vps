import { visitStatus } from '../../../data/visitPolicy';
import type { Order } from '../../master-data/data';
import { selectVerifiedMapCoordinate } from '@/utils/mapCoordinates';

export type TechnicianOrder = Order & { revision: number; vehicleType?: string; serviceType?: string };
export const stages = ['pending', 'otw', 'working', 'qc', 'done'] as const;
export type VisitStage = (typeof stages)[number];
export type VisitReport = {
  beforePhotos?: string[];
  afterPhotos?: string[];
  signature?: string;
  notes?: string;
};
export type UpdateVisit = (
  stage: 'otw' | 'working' | 'qc' | 'reschedule',
  report?: VisitReport,
  location?: ReturnType<typeof getSilentLocation>,
) => Promise<void>;
export type Confirmation = {
  title: string;
  description: string;
  action: () => Promise<void>;
  confirmLabel?: string;
  isDestructive?: boolean;
};

export function stageOf(status: string): VisitStage {
  switch (status) {
    case 'teknisi_completed':
      return 'qc';
    case 'completed':
    case 'done':
      return 'done';
    case 'processing':
    case 'working':
      return 'working';
    case 'qc':
      return 'qc';
    case 'otw':
      return 'otw';
    default:
      return 'pending';
  }
}

function pinStatus(status: string): 'cancelled' | 'processing' | 'done' | 'pending' {
  if (status === 'cancelled') return 'cancelled';
  const stage = stageOf(status);
  return stage === 'pending' || stage === 'done' ? stage : 'processing';
}

// Keep calculated fields off the order sent back to the server.
export function buildItinerary(orders: TechnicianOrder[]) {
  const sorted = orders
    .filter((o) => !['cancelled', 'reschedule'].includes(visitStatus(o)))
    .sort((a, b) => (a.serviceTime || '00:00').localeCompare(b.serviceTime || '00:00'));
  const visits = sorted.map((order, index) => {
    const point = selectVerifiedMapCoordinate({
      mapsUrl: order.mapsUrl,
      storedLat: order.lat,
      storedLng: order.lng,
      storedConfidence: order.mapsCoordinateConfidence,
      storedSource: order.mapsCoordinateSource,
      storedVerifiedUrl: order.mapsCoordinateVerifiedUrl,
    });
    const effectiveStatus = visitStatus(order);
    return {
      order,
      point,

      orderIndex: index + 1,
      effectiveStatus,
      mapStatus: pinStatus(effectiveStatus),
    };
  });
  return visits;
}

export type Visit = ReturnType<typeof buildItinerary>[number];

// A missing pin splits an itinerary. Preserve original positions on both sides of the gap.
export function routeSections<T>(points: (T | null | undefined)[]) {
  const sections: { start: number; points: T[] }[] = [];
  points.forEach((point, index) => {
    if (!point) return;
    const last = sections[sections.length - 1];
    if (!last || last.start + last.points.length !== index) sections.push({ start: index, points: [point] });
    else last.points.push(point);
  });
  return sections;
}

export function getSilentLocation(): Promise<{ lat: number; lng: number } | null> {
  return new Promise((resolve) => {
    if (!navigator.geolocation) return resolve(null);
    // A permission prompt can outlive the browser's acquisition timeout.
    const timer = window.setTimeout(() => resolve(null), 5000);
    const done = (value: { lat: number; lng: number } | null) => {
      window.clearTimeout(timer);
      resolve(value);
    };
    try {
      navigator.geolocation.getCurrentPosition(
        (pos) => done({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
        () => done(null),
        { enableHighAccuracy: true, timeout: 5000 },
      );
    } catch {
      done(null);
    }
  });
}

export function describeScheduleDelta(previous: TechnicianOrder[], next: TechnicianOrder[]) {
  const visible = (row: TechnicianOrder) => !['cancelled', 'reschedule'].includes(visitStatus(row));
  const before = new Map(previous.filter(visible).map((o) => [o.id, o]));
  const changes: string[] = [];
  for (const row of next) {
    const old = before.get(row.id);
    before.delete(row.id);
    if (!visible(row)) {
      if (old)
        changes.push(
          old.customerName + (visitStatus(row) === 'cancelled' ? ' dibatalkan' : ' dijadwalkan ulang'),
        );
    } else if (!old) changes.push('Kunjungan baru · ' + row.customerName);
    else if (
      row.serviceTime !== old.serviceTime ||
      row.address !== old.address ||
      row.mapsUrl !== old.mapsUrl
    )
      changes.push('Jadwal atau alamat berubah · ' + row.customerName);
    else if (
      row.payload?.qcReview?.decision === 'correction' &&
      old.payload?.qcReview?.at !== row.payload.qcReview.at
    )
      changes.push('PIC meminta perbaikan · ' + row.customerName);
  }
  for (const row of before.values()) changes.push(row.customerName + ' keluar dari jadwal');
  return changes.join(' · ');
}
