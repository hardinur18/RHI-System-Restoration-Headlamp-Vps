import type { Order } from '../pages/master-data/data';
import { normalizeOrderTime } from './orderTime.ts';
import { selectVerifiedMapCoordinate, type MapCoordinate } from '../../utils/mapCoordinates.ts';

export const MAX_TRAVEL_MINUTES = 45;
export type TravelStop = Partial<Pick<Order,
  'serviceTime' | 'technicianId' | 'serviceDate' | 'mapsUrl' | 'lat' | 'lng' |
  'mapsCoordinateConfidence' | 'mapsCoordinateSource' | 'mapsCoordinateVerifiedUrl'
>>;
export type TravelReview = (target: TravelStop, active: TravelStop[]) => Promise<string | null>;
export type TravelLeg = {
  from: string;
  to: string;
  minutes: number | null;
  distance?: number;
};

type Route = (from: MapCoordinate, to: MapCoordinate) => Promise<{ duration: number; distance: number } | undefined>;
type Resolve = (link: string) => Promise<MapCoordinate | null>;

function slotTime(value?: string) {
  const time = normalizeOrderTime(value?.trim().replace(/^(\d{1,2}:\d{2}):00$/, '$1'));
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(time) ? time : '';
}

async function locate(stop: TravelStop, resolve: Resolve) {
  const pin = selectVerifiedMapCoordinate({
    mapsUrl: stop.mapsUrl,
    storedLat: stop.lat ?? undefined, storedLng: stop.lng ?? undefined,
    storedConfidence: stop.mapsCoordinateConfidence, storedSource: stop.mapsCoordinateSource,
    storedVerifiedUrl: stop.mapsCoordinateVerifiedUrl,
  });
  if (pin) return pin;
  return stop.mapsUrl ? resolve(stop.mapsUrl).catch(() => null) : null;
}

// The caller has already excluded inactive slots, the edited row and converted bookings.
export async function assessScheduleTravel(
  target: TravelStop, active: TravelStop[], resolve: Resolve, route: Route,
): Promise<TravelLeg[]> {
  const time = slotTime(target.serviceTime);
  if (!time || !target.technicianId || !target.serviceDate) return [];
  const stops = active.filter(stop =>
    stop.technicianId === target.technicianId && stop.serviceDate === target.serviceDate
  ).map(stop => ({ stop, time: slotTime(stop.serviceTime) })).filter(item => item.time);
  const before = stops.filter(item => item.time < time);
  const after = stops.filter(item => item.time > time);
  const prev = before.reduce((latest, item) => item.time > latest ? item.time : latest, '');
  const next = after.reduce((earliest, item) => item.time < earliest ? item.time : earliest, '24:00');
  const adjacent = [...before.filter(item => item.time === prev), ...after.filter(item => item.time === next)];
  if (!adjacent.length) return [];

  const here = locate(target, resolve);
  // Calculate each direction separately. One unknown pin must not mask a long trip on the other side.
  return Promise.all(adjacent.map(async (item): Promise<TravelLeg> => {
    const inbound = item.time < time;
    const times = { from: inbound ? item.time : time, to: inbound ? time : item.time };
    const [a, b] = await Promise.all([here, locate(item.stop, resolve)]);
    if (a && b) {
      if (a.lat === b.lat && a.lng === b.lng) return { ...times, minutes: 0, distance: 0 };
      const leg = await (inbound ? route(b, a) : route(a, b)).catch(() => undefined);
      if (leg && Number.isFinite(leg.duration) && leg.duration >= 0 && Number.isFinite(leg.distance) && leg.distance >= 0) {
        return { ...times, minutes: Math.ceil(leg.duration / 60), distance: leg.distance };
      }
    }
    return { ...times, minutes: null };
  }));
}

export function exceedsTravelLimit(leg: TravelLeg) {
  return leg.minutes !== null && leg.minutes > MAX_TRAVEL_MINUTES;
}

export function travelLabel(leg: TravelLeg) {
  const time = leg.from + ' → ' + leg.to;
  if (leg.minutes === null || leg.distance == null) return time + ' · Rute belum terverifikasi';
  const km = (leg.distance / 1000).toLocaleString('id-ID', { maximumFractionDigits: 1 });
  return time + ' · ' + km + ' km · ± ' + leg.minutes + ' menit';
}

export function travelDecision(legs: TravelLeg[], canConfirm: boolean, confirm: (message: string) => boolean) {
  const long = legs.filter(exceedsTravelLimit);
  const warning = legs.filter(leg => leg.minutes === null).map(travelLabel).join('\n');
  if (!long.length) return { warning, error: null };
  const message = [
    'Perjalanan melebihi batas ' + MAX_TRAVEL_MINUTES + ' menit.',
    ...long.map(travelLabel),
  ].join('\n');
  if (!canConfirm) return { warning, error: message + '\nPilih jam atau teknisi lain.' };
  const accepted = confirm([message, warning, 'Sebagai Admin PIC, tetap simpan jadwal ini?'].filter(Boolean).join('\n'));
  return { warning, error: accepted ? null : 'Jadwal belum disimpan. Pilih jam atau teknisi lain.' };
}
