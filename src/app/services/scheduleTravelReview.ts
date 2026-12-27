import { toast } from 'sonner';
import { isRole } from '../data/roleHelpers';
import { getRoadRouteUrl, requestCarRoute } from '../components/ui/roadRoute';
import { resolveCoordinatesFromMapsUrl } from '@/utils/mapUtils';
import { assessScheduleTravel, travelDecision, type TravelReview, type TravelStop } from './scheduleTravel';

export const canConfirmTravel = (role?: string) => isRole(role, 'Admin PIC');

export async function checkTravel(target: TravelStop, stops: TravelStop[], signal?: AbortSignal) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal?.addEventListener('abort', abort);
  const timeout = setTimeout(abort, 10000);
  const cancelled = new Promise<null>(resolve => {
    controller.signal.addEventListener('abort', () => resolve(null), { once: true });
  });
  const endpoint = getRoadRouteUrl();
  try {
    return await assessScheduleTravel(target, stops,
      url => Promise.race([resolveCoordinatesFromMapsUrl(url), cancelled]),
      async (from, to) => {
        if (!endpoint || controller.signal.aborted) return;
        return requestCarRoute(endpoint, [from, to], controller.signal);
      });
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener('abort', abort);
  }
}

export function reviewTravelOnSave(role?: string): TravelReview {
  return async (target, stops) => {
    const legs = await checkTravel(target, stops);
    const { warning, error } = travelDecision(legs, canConfirmTravel(role), message => window.confirm(message));
    if (warning) toast.warning(warning, { description: 'Cek lokasi dan waktu perjalanan sebelum mengonfirmasi janji.' });
    return error;
  };
}
