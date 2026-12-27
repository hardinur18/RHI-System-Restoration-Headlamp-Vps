import { useEffect, useState } from 'react';
import type { Order, ProspectBooking } from '../../pages/master-data/data';
import { validateOrderScheduleFromDB, validateProspectBookingScheduleFromDB } from '../../services/orderScheduleValidation';
import { exceedsTravelLimit, MAX_TRAVEL_MINUTES, travelLabel, type TravelLeg, type TravelReview } from '../../services/scheduleTravel';
import { canConfirmTravel, checkTravel } from '../../services/scheduleTravelReview';

type Props = { role?: string } & (
  { order: Partial<Order>; booking?: never } | { booking: ProspectBooking; order?: never }
);

export function ScheduleTravelNotice({ order, booking, role }: Props) {
  const [result, setResult] = useState<{ legs: TravelLeg[]; error?: string } | null>(null);
  // Only the slot and pin affect routing. Editing notes or payment must not repeat requests.
  const id = order?.id ?? booking?.id;
  const leadId = order?.leadId ?? booking?.leadId;
  const technicianId = order?.technicianId ?? booking?.technicianId;
  const date = order?.serviceDate ?? booking?.scheduleDate;
  const time = order?.serviceTime ?? booking?.scheduleTime;
  const mapsUrl = order?.mapsUrl ?? booking?.mapsUrl;
  const { lat, lng, mapsCoordinateConfidence, mapsCoordinateSource, mapsCoordinateVerifiedUrl } = order || {};
  const isBooking = !!booking;

  useEffect(() => {
    setResult(null);
    const controller = new AbortController();
    const { signal } = controller;
    const timer = setTimeout(async () => {
      const slot = { id, leadId, technicianId, mapsUrl };
      let legs: TravelLeg[] = [];
      const reviewTravel: TravelReview = async (target, active) => {
        if (!signal.aborted) legs = await checkTravel(target, active, signal);
        return null;
      };
      const error = isBooking
        ? await validateProspectBookingScheduleFromDB({ ...slot, scheduleDate: date, scheduleTime: time }, [], { reviewTravel })
        : await validateOrderScheduleFromDB({
            ...slot, serviceDate: date, serviceTime: time, lat, lng,
            mapsCoordinateConfidence, mapsCoordinateSource, mapsCoordinateVerifiedUrl,
          }, [], { reviewTravel });
      if (!signal.aborted) setResult({ legs, error: error || undefined });
    }, 450);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [id, leadId, technicianId, date, time, mapsUrl, isBooking, lat, lng,
    mapsCoordinateConfidence, mapsCoordinateSource, mapsCoordinateVerifiedUrl]);

  const over = result?.legs.some(exceedsTravelLimit);
  return (
    <div role="status" className="space-y-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs leading-relaxed text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300">
      <p className="font-medium">Perjalanan tanpa tol · maks. {MAX_TRAVEL_MINUTES} menit per ruas</p>
      {!result && <p>Memeriksa jadwal teknisi…</p>}
      {result?.error && <p className="text-amber-700 dark:text-amber-300">{result.error}</p>}
      {result && !result.error && !result.legs.length && <p>Belum ada jadwal lain untuk teknisi ini pada tanggal tersebut.</p>}
      {result?.legs.map((leg, index) => (
        <p key={index} className={exceedsTravelLimit(leg) ? 'font-medium text-red-700 dark:text-red-300'
          : leg.minutes === null ? 'text-amber-700 dark:text-amber-300' : ''}>
          {travelLabel(leg)}{exceedsTravelLimit(leg) && ' · Melebihi batas'}
        </p>
      ))}
      {over && <p>{canConfirmTravel(role) ? 'Perlu konfirmasi Admin PIC saat menyimpan.' : 'Pilih jam atau teknisi lain sebelum menyimpan.'}</p>}
    </div>
  );
}
