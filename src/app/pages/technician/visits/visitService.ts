import { useState, useEffect } from 'react';
import { getRoadRouteUrl, requestCarRoute } from '@/app/components/ui/roadRoute';
import { getSessionApiHeaders } from '@/app/services/internal/sessionApiHeaders';
import { buildRhiApiUrl } from '@/app/services/internal/rhiApiBaseUrl';
import { routeSections } from './visitModel';
import type { Visit, TechnicianOrder, UpdateVisit } from './visitModel';

const km = (meters: number) => (meters / 1000).toLocaleString('id-ID', { maximumFractionDigits: 1 }) + ' km';

// Do not bridge an unknown pin. Load after the list is visible, never on the login path.
export function useVisitRoutes(visits: Visit[]) {
  const key = JSON.stringify(visits.map((v) => v.point));
  const [result, setResult] = useState<{ key: string; legs: string[]; distance: string }>();
  useEffect(() => {
    const points: Array<Visit['point']> = JSON.parse(key);
    if (points.length < 2) return;
    const controller = new AbortController();
    const endpoint = getRoadRouteUrl();
    let disposed = false;
    const timeout = setTimeout(() => controller.abort(), 12000);
    async function load() {
      const legs = Array<string>(points.length - 1).fill('Rute belum terverifikasi');
      let total = 0,
        resolved = 0;
      for (const section of routeSections(points)) {
        if (!endpoint || controller.signal.aborted) break;
        if (section.points.length < 2) continue;
        const route = await requestCarRoute(endpoint, section.points, controller.signal).catch(
          () => undefined,
        );
        if (disposed) return;
        if (!route) continue;
        total += route.distance;
        route.legs.forEach((leg, i) => {
          legs[section.start + i] = km(leg.distance) + ' · ± ' + Math.ceil(leg.duration / 60) + ' menit';
          resolved++;
        });
      }
      clearTimeout(timeout);
      if (!disposed) setResult({ key, legs, distance: resolved === legs.length ? km(total) : '' });
    }
    void load();
    return () => {
      disposed = true;
      clearTimeout(timeout);
      controller.abort();
    };
  }, [key]);
  return result?.key === key ? result : { legs: visits.slice(1).map(() => 'Menghitung rute…'), distance: '' };
}

export async function saveVisit(
  order: TechnicianOrder,
  status: Parameters<UpdateVisit>[0],
  report: Parameters<UpdateVisit>[1],
  location: { lat: number; lng: number } | null,
): Promise<TechnicianOrder> {
  const headers = await getSessionApiHeaders({ includeJsonContentType: true });
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 25000);
  try {
    const response = await fetch(buildRhiApiUrl('/mobile/visit-status'), {
      method: 'POST',
      headers,
      signal: controller.signal,
      body: JSON.stringify({
        id: order.id,
        revision: order.revision,
        technicianId: order.technicianId,
        status,
        report,
        location,
      }),
    });
    if (!response.ok && response.status < 500) {
      throw new VisitRejected(
        response.status === 409
          ? 'Pesanan berubah. Tutup detail dan perbarui jadwal sebelum mencoba lagi.'
          : '',
      );
    }
    const row = await response.json();
    if (!response.ok || row.status !== status || row.revision !== order.revision + 1) throw Error();
    return { ...order, ...row };
  } catch (e) {
    if (e instanceof VisitRejected) throw e;
    throw new UnconfirmedVisit();
  } finally {
    clearTimeout(timeout);
  }
}
class VisitRejected extends Error {}
export class UnconfirmedVisit extends Error {}
export function visitErrorMessage(error: unknown, fallback: string) {
  if (error instanceof UnconfirmedVisit)
    return 'Server belum mengonfirmasi penyimpanan. Periksa status pesanan sebelum mengirim ulang.';
  return error instanceof VisitRejected && error.message ? error.message : fallback;
}
