import type { VisitChange } from '../visitChanges';
import {
  Navigation,
  X,
  Clock,
  CheckCircle2,
  ChevronRight,
  MapPin,
  Car,
  Calendar as CalendarIcon,
} from 'lucide-react';
import { Button } from '@/app/components/ui/button';
import { Card, CardContent } from '@/app/components/ui/card';
import { VisitContact } from './VisitContact';
import type { WATemplate } from '../../master-data/data';
import type { Visit } from './visitModel';
const statusConfig = (s: string) => {
  switch (s) {
    case 'otw':
      return { label: 'DI PERJALANAN', color: 'bg-blue-600 hover:bg-blue-700 text-white', icon: Navigation };
    case 'working':
    case 'processing':
      return { label: 'PENGERJAAN', color: 'bg-blue-600 hover:bg-blue-700 text-white', icon: MapPin };
    case 'teknisi_completed':
    case 'qc':
      return { label: 'MENUNGGU QC', color: 'bg-yellow-500 hover:bg-yellow-600 text-white', icon: Clock };
    case 'done':
    case 'completed':
      return {
        label: 'SELESAI',
        color: 'bg-emerald-600 hover:bg-emerald-700 text-white',
        icon: CheckCircle2,
      };
    case 'reschedule':
      return {
        label: 'JADWAL ULANG',
        color: 'bg-orange-500 hover:bg-orange-600 text-white',
        icon: CalendarIcon,
      };
    default:
      return {
        label: 'TERJADWAL',
        color:
          'bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700',
        icon: CalendarIcon,
      };
  }
};

export function VisitList({
  templates,
  visits,
  legs,
  disabled,
  checkShiftActive,
  onSelect,
  onOpenMap,
  alerts,
}: {
  templates: WATemplate[];
  visits: Visit[];
  legs: string[];
  disabled: boolean;
  checkShiftActive: () => boolean;
  onSelect: (id: string) => void;
  onOpenMap: (order: Visit['order']) => void;
  alerts: VisitChange[];
}) {
  return (
    <div className="space-y-0 pb-4">
      {visits.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-6 text-center border border-dashed border-slate-200 dark:border-slate-700 rounded-xl bg-slate-50 dark:bg-slate-800">
          <CalendarIcon className="w-6 h-6 text-slate-300 mb-1" />
          <p className="text-xs text-slate-500 font-medium">Jadwal kosong</p>
        </div>
      ) : (
        visits.map(({ order, mapStatus, effectiveStatus }, idx) => {
          const locked = disabled || alerts.some((a) => a.order_id === order.id);
          const config = statusConfig(effectiveStatus);
          const Icon = config.icon;
          const isDone = mapStatus === 'done';
          const isActive = mapStatus === 'processing';
          const isCancelled = mapStatus === 'cancelled';
          const isLast = idx === visits.length - 1;

          return (
            <div key={order.id} className="relative pl-10 pb-8 last:pb-0 group">
              {!isLast && (
                <div
                  className={`absolute left-[14px] top-8 bottom-0 w-[2px] ${
                    isDone
                      ? 'bg-emerald-200'
                      : isActive
                        ? 'bg-slate-200'
                        : 'bg-slate-200 border-l-[2px] border-dashed border-slate-300 bg-transparent w-0'
                  }`}
                />
              )}
              {idx > 0 && (
                <div
                  className={`absolute left-[14px] top-0 h-8 w-[2px] ${
                    visits[idx - 1].mapStatus === 'done' ? 'bg-emerald-200' : 'bg-slate-200'
                  }`}
                />
              )}

              {idx > 0 && (
                <div className="absolute left-11 -top-6 text-xs leading-5 text-slate-600">
                  {legs[idx - 1]}
                </div>
              )}

              <div
                className={`absolute left-0 top-1 w-8 h-8 rounded-full flex items-center justify-center z-10 transition-all duration-300 ${
                  isDone
                    ? 'bg-emerald-500 text-white shadow-emerald-200 shadow-md scale-100'
                    : isActive
                      ? 'bg-blue-600 text-white shadow-blue-200 shadow-lg scale-110 ring-4 ring-blue-50'
                      : isCancelled
                        ? 'bg-red-100 text-red-500 border-2 border-red-200'
                        : 'bg-white dark:bg-slate-800 border-2 border-slate-200 dark:border-slate-700 text-slate-400'
                }`}
              >
                {isDone ? (
                  <CheckCircle2 className="w-5 h-5" />
                ) : isCancelled ? (
                  <X className="w-5 h-5" />
                ) : (
                  <span className="text-xs font-bold font-mono">{idx + 1}</span>
                )}
              </div>

              <Card
                className={`border shadow-sm transition-all bg-white dark:bg-slate-900 rounded-xl overflow-hidden ${
                  isActive ? 'border-blue-200 shadow-blue-100/50 ring-1 ring-blue-100' : 'border-slate-100'
                }`}
              >
                <CardContent className="p-4">
                  <div className="flex justify-between items-center mb-2">
                    <div className="flex items-center gap-2">
                      <Clock className="w-4 h-4 text-slate-400" />
                      <span className="text-sm font-bold text-slate-600 font-mono tracking-tight">
                        {order.serviceTime}
                      </span>
                    </div>
                    <ChevronRight className="w-4 h-4 text-slate-300" />
                  </div>

                  <h3 className="text-lg font-bold text-slate-900 dark:text-slate-100 mb-3">
                    {order.customerName}
                  </h3>

                  <div className="space-y-2 mb-3">
                    <VisitContact order={order} templates={templates} checkShiftActive={checkShiftActive} />
                    <div className="flex items-center gap-2.5 text-sm text-slate-600 px-1">
                      <div className="w-5 flex justify-center">
                        <Car className="w-4 h-4 text-blue-600" />
                      </div>
                      <span className="font-medium capitalize">{order.vehicleType || '-'}</span>
                    </div>
                  </div>

                  <div className="pl-[30px] mb-4">
                    {order.mapsUrl ? (
                      <button
                        type="button"
                        disabled={locked}
                        className="flex items-start gap-1.5 group cursor-pointer text-left disabled:opacity-50"
                        onClick={() => onOpenMap(order)}
                      >
                        <MapPin className="w-4 h-4 text-red-500 mt-0.5 shrink-0" />
                        <p className="text-xs text-slate-500 leading-relaxed line-clamp-2 group-hover:text-blue-600 transition-colors underline-offset-2 group-hover:underline">
                          {order.address || 'Alamat tidak tersedia'}
                        </p>
                      </button>
                    ) : (
                      <div className="flex items-start gap-1.5">
                        <MapPin className="w-4 h-4 text-red-500 mt-0.5 shrink-0 opacity-70" />
                        <p className="text-xs text-slate-500 leading-relaxed line-clamp-2">
                          {order.address || 'Alamat tidak tersedia'}
                        </p>
                      </div>
                    )}
                  </div>

                  {!order.mapsUrl && !order.address && !order.lat && (
                    <p className="text-xs text-amber-700">Lokasi belum tersedia</p>
                  )}
                  {order.payload?.qcReview?.decision === 'correction' && (
                    <p className="text-xs mb-2 font-semibold text-amber-800">PIC meminta perbaikan</p>
                  )}
                  {!isCancelled && (
                    <Button
                      size="sm"
                      disabled={locked}
                      className={`w-full font-bold h-10 rounded-lg shadow-sm transition-colors ${config.color}`}
                      onClick={(e) => {
                        e.stopPropagation();

                        // Allow viewing 'done' orders even if shift is not active
                        if (!isDone && effectiveStatus !== 'qc' && !checkShiftActive()) return;

                        onSelect(order.id);
                      }}
                    >
                      <Icon className="w-4 h-4 mr-2" />
                      {config.label}
                    </Button>
                  )}
                </CardContent>
              </Card>
            </div>
          );
        })
      )}
    </div>
  );
}
