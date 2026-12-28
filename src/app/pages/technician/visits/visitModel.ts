import type { Order } from '../../master-data/data';
import { getDistance } from '@/utils/mapUtils';

export type TechnicianOrder = Order & { vehicleType?: string; serviceType?: string };
export const stages = ['pending', 'otw', 'working', 'qc', 'done'] as const;
export type VisitStage = (typeof stages)[number];
export type VisitReport = {
  beforePhotos?: string[];
  afterPhotos?: string[];
  signature?: string;
  notes?: string;
};
export type UpdateVisit = (stage: VisitStage, report?: VisitReport) => Promise<void>;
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
  const sorted = [...orders].sort((a, b) =>
    (a.serviceTime || '00:00').localeCompare(b.serviceTime || '00:00'),
  );
  let previous: { lat: number; lng: number } | undefined;
  let totalDistance = 0;
  const visits = sorted.map((order, index) => {
    const { lat, lng } = order;
    const point =
      lat != null && lng != null && Number.isFinite(Number(lat)) && Number.isFinite(Number(lng))
        ? { lat: Number(lat), lng: Number(lng) }
        : undefined;
    const distanceFromPrev =
      previous && point ? getDistance(previous.lat, previous.lng, point.lat, point.lng) : 0;
    totalDistance += distanceFromPrev;
    if (point) previous = point;

    const legacyStatus = order.payload?.technicianStatus;
    const effectiveStatus =
      order.status === 'processing' && typeof legacyStatus === 'string' && legacyStatus
        ? legacyStatus
        : order.status;
    return {
      order,
      point,
      distanceFromPrev,
      orderIndex: index + 1,
      effectiveStatus,
      mapStatus: pinStatus(effectiveStatus),
    };
  });
  return { visits, distance: totalDistance.toFixed(1) };
}

export type Visit = ReturnType<typeof buildItinerary>['visits'][number];

export function getSilentLocation(): Promise<{ lat: number; lng: number } | null> {
  return new Promise((resolve) => {
    if (!navigator.geolocation) return resolve(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
      () => resolve(null),
      { enableHighAccuracy: true, timeout: 5000 },
    );
  });
}

export function applyVisitUpdate(
  order: TechnicianOrder,
  status: VisitStage,
  report: VisitReport,
  now: Date,
  location: Awaited<ReturnType<typeof getSilentLocation>>,
): TechnicianOrder {
  const photos = { ...order.photos };
  if (report.beforePhotos) photos.before = report.beforePhotos;
  if (report.afterPhotos) photos.after = report.afterPhotos;
  if (report.signature) photos.signature = [report.signature];

  const payload = { ...order.payload, technicianStatus: status };
  if (report.notes) payload.completionNotes = report.notes;
  if (status === 'working') {
    payload.startedAt = now.toISOString();
    payload.startLocation = location;
  } else if (status === 'qc' || status === 'done') {
    payload.finishedAt = now.toISOString();
    payload.endLocation = location;
    const started = Date.parse(order.payload?.startedAt);
    payload.durationMinutes = Number.isFinite(started)
      ? Math.max(0, Math.floor((now.getTime() - started) / 60000))
      : 0;
  }
  const notes =
    report.notes && order.notes
      ? order.notes + '\n\n[Teknisi]: ' + report.notes
      : report.notes || order.notes;
  return { ...order, status, notes, photos, payload };
}
