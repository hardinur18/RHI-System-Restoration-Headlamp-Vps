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
    if (!response.ok && response.status < 500) {
      throw new VisitRejected(
        response.status === 409
          ? 'Pesanan berubah. Periksa jadwal terbaru sebelum mencoba lagi.'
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
