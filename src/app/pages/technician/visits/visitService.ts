import { visitStatus } from '@/app/data/visitPolicy';
import { todayWib } from './visitClock';
import { getSessionApiHeaders } from '@/app/services/internal/sessionApiHeaders';
import { buildRhiApiUrl } from '@/app/services/internal/rhiApiBaseUrl';
import type { TechnicianOrder, UpdateVisit } from './visitModel';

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
    if (!response.ok && response.status < 500 && ![408, 429].includes(response.status)) {
      throw new VisitRejected(
        response.status === 409 ? 'Pesanan berubah. Periksa jadwal terbaru sebelum mencoba lagi.' : '',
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

// A queued report must be checked against a fresh inbox, never a cached itinerary.
export async function verifyQueuedVisit(order: TechnicianOrder, date: string, technicianId: string) {
  if (todayWib() !== date || technicianId !== order.technicianId) return false;
  const headers = await getSessionApiHeaders();
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 15000);
  try {
    const read = async (path: string) => {
      const response = await fetch(buildRhiApiUrl(path), {
        headers,
        cache: 'no-store',
        signal: controller.signal,
      });
      if (response.status >= 500 || response.status === 429) throw new TypeError('Jaringan belum siap');
      if (!response.ok) return null;
      return response.json();
    };
    const [inbox, shift] = await Promise.all([
      read('/mobile/technician-orders/' + technicianId + '?date=' + date + '&inbox=1'),
      read('/shifts/' + technicianId + '/' + date),
    ]);
    if (!Array.isArray(inbox?.orders) || !Array.isArray(inbox.alerts) || shift?.status !== 'active')
      return false;
    const fresh = inbox.orders.find((row: TechnicianOrder) => row.id === order.id);
    return (
      !!fresh &&
      fresh.technicianId === technicianId &&
      fresh.serviceDate === date &&
      Number.isSafeInteger(fresh.revision) &&
      fresh.revision === order.revision &&
      visitStatus(fresh) === visitStatus(order) &&
      !inbox.alerts.some((alert: { order_id: string }) => alert.order_id === order.id)
    );
  } finally {
    window.clearTimeout(timer);
  }
}
