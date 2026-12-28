import { useState, useMemo } from 'react';
import { format, isSameDay, addDays, subDays } from 'date-fns';
import { ChevronRight, ChevronLeft, Map, MapPinOff } from 'lucide-react';
import { Button } from '@/app/components/ui/button';
import React from 'react';
import { id as localeId } from 'date-fns/locale';
import { mobileIconPlainButton } from '@/app/pages/technician/visits/visitUi';
import { routeSections, type Visit } from './visitModel';
const LazyMapCard = React.lazy(() =>
  import('@/app/components/ui/MapCard').then((module) => ({ default: module.MapCard })),
);

export function VisitMap({
  visits,
  selectedDate,
  setSelectedDate,
  locked,
  listOpen,
  onShowMap,
}: {
  visits: Visit[];
  selectedDate: Date;
  setSelectedDate: React.Dispatch<React.SetStateAction<Date>>;
  locked: boolean;
  listOpen: boolean;
  onShowMap: () => void;
}) {
  const [showMap, setShowMap] = useState(false);
  const mapVisible = showMap && !listOpen;
  const groups = useMemo(() => {
    if (!mapVisible) return [];
    const pins = visits.map(({ order, point, mapStatus, orderIndex }) =>
      point
        ? {
            id: order.id,
            name: order.customerName,
            address: order.address,
            ...point,
            status: mapStatus,
            orderIndex,
            iconType: 'building' as const,
          }
        : null,
    );
    return routeSections(pins).map(({ start, points }) => ({
      id: 'visit-' + start,
      technicianName: 'Rute',
      color: '#0E7490',
      points,
      hidePolyline: points.length < 2,
    }));
  }, [visits, mapVisible]);
  const handlePrevDay = () => setSelectedDate((prev) => subDays(prev, 1));
  const handleNextDay = () => setSelectedDate((prev) => addDays(prev, 1));
  return (
    <>
      {/* 1. Map Background */}
      <div className="technicianMobileMapLayer absolute inset-0 z-0 bg-slate-100 dark:bg-slate-950">
        {mapVisible ? (
          <React.Suspense fallback={<div className="technicianMobileMapFallback" />}>
            <LazyMapCard
              groups={groups}
              hideControls={true}
              showLegend={false}
              showLocationControl={true}
              showTravelLegs={true}
              height="100%"
              className="w-full h-full"
            />
          </React.Suspense>
        ) : (
          <div className="w-full h-full flex flex-col items-center justify-center p-6 text-center opacity-40 select-none">
            <div className="bg-slate-200 p-4 rounded-full mb-3">
              <Map className="w-8 h-8 text-slate-400" />
            </div>
            <h3 className="text-sm font-bold text-slate-500">Peta Disembunyikan</h3>
            <p className="text-xs text-slate-400 mt-1 max-w-[200px]">
              Mode hemat daya & performa. Klik tombol di atas untuk menampilkan peta.
            </p>
          </div>
        )}
      </div>

      {/* 2. Top Floating Controls */}
      <div className="technicianMobileFloatingControls absolute top-2 left-2 right-2 z-10 flex flex-col items-center pointer-events-none">
        <div className="technicianMobileControlCard bg-white/95 dark:bg-slate-900/95 backdrop-blur rounded-xl shadow-sm border border-slate-200 dark:border-slate-800 pointer-events-auto overflow-hidden w-full max-w-[340px]">
          <div className="flex items-center justify-between px-2 py-1 border-b border-slate-100">
            <button
              type="button"
              className={`${mobileIconPlainButton} min-h-11 min-w-11`}
              disabled={locked}
              onClick={handlePrevDay}
              aria-label="Hari sebelumnya"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>

            <div className="text-center flex flex-col items-center">
              <span className="text-xs font-medium text-slate-600 leading-none mb-0.5">Jadwal Kunjungan</span>
              <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100 leading-tight">
                {isSameDay(selectedDate, new Date())
                  ? `Hari Ini, ${format(selectedDate, 'd MMM', { locale: localeId })}`
                  : format(selectedDate, 'EEEE, d MMM', { locale: localeId })}
              </h2>
            </div>

            <button
              type="button"
              className={`${mobileIconPlainButton} min-h-11 min-w-11`}
              disabled={locked}
              onClick={handleNextDay}
              aria-label="Hari berikutnya"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          {!listOpen && (
            <div className="px-3 py-2 border-b border-slate-50">
              <div className="flex items-center justify-between">
                <LegendItem color="bg-yellow-500" label="Terjadwal" />
                <LegendItem color="bg-blue-500" label="Proses" />
                <LegendItem color="bg-emerald-500" label="Selesai" />
              </div>
            </div>
          )}

          <div className="px-3 py-1 bg-slate-50/50 dark:bg-slate-800/50 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <div className="w-8 h-1 bg-[#0E7490] rounded-full"></div>
              <span className="text-xs font-medium text-slate-600">
                {visits.some((v) => !v.point) ? 'Lokasi belum lengkap' : 'Rute non-tol'}
              </span>
            </div>

            <Button
              variant="ghost"
              size="sm"
              className={`min-h-11 px-2 text-xs font-medium gap-1.5 rounded-full transition-colors ${mapVisible ? 'bg-blue-100 text-blue-700 hover:bg-blue-200' : 'bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-700 shadow-sm'}`}
              onClick={() => {
                setShowMap(!mapVisible);
                if (!mapVisible) onShowMap();
              }}
            >
              {mapVisible ? (
                <>
                  <MapPinOff className="w-3 h-3" /> Sembunyikan
                </>
              ) : (
                <>
                  <Map className="w-3 h-3" /> Tampilkan Peta
                </>
              )}
            </Button>
          </div>
        </div>
      </div>
    </>
  );
}
// Subcomponent for Legend Item
function LegendItem({ color, label }: { color: string; label: string }) {
  return (
    <div className="flex items-center gap-1.5">
      <div className={`w-2 h-2 rounded-full shadow-sm ring-1 ring-white ${color}`} />
      <span className="text-xs font-medium text-slate-600">{label}</span>
    </div>
  );
}
