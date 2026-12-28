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
export type UpdateVisit = (stage: VisitStage | 'reschedule', report?: VisitReport) => Promise<void>;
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
  const sorted = orders
    .filter((o) => o.status !== 'cancelled' && o.status !== 'reschedule')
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
    const legacyStatus = order.payload?.technicianStatus;
    const effectiveStatus =
      order.status === 'processing' && typeof legacyStatus === 'string' && legacyStatus
        ? legacyStatus
        : order.status;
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
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
      () => resolve(null),
      { enableHighAccuracy: true, timeout: 5000 },
    );
  });
}
