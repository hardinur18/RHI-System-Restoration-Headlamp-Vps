import { lazy, Suspense, useMemo, useState } from 'react';
import type { RouteMetric } from '@/app/components/ui/MapCard';
import { routeSections, type Visit } from './visitModel';

const LazyMapCard = lazy(() =>
  import('@/app/components/ui/MapCard').then((module) => ({ default: module.MapCard })),
);

// Leaflet owns the only route request. Unknown coordinates split the journey.
export function VisitMap({ visits }: { visits: Visit[] }) {
  const [metrics, setMetrics] = useState<Record<string, RouteMetric>>({});
  const groups = useMemo(() => {
    const pins = visits.map(
      ({ order, point, mapStatus, orderIndex }) =>
        point && {
          id: order.id,
          name: order.customerName,
          address: order.address,
          ...point,
          status: mapStatus,
          orderIndex,
          iconType: 'building' as const,
        },
    );
    return routeSections(pins).map(({ start, points }) => ({
      id: 'visit-' + start,
      technicianName: 'Rute',
      color: '#0E7490',
      points,
      hidePolyline: points.length < 2,
    }));
  }, [visits]);
  if (!groups.length) return <p role="status">Belum ada titik yang terverifikasi.</p>;
  const total =
    groups.length === 1 && groups[0].points.length === visits.length ? metrics[groups[0].id] : undefined;
  return (
    <section className="space-y-2 text-sm" aria-label="Peta rute kunjungan">
      <Suspense fallback={<p role="status">Memuat peta…</p>}>
        <LazyMapCard
          groups={groups}
          hideControls
          showLegend={false}
          showTravelLegs
          height="min(50vh, 410px)"
          onRouteMetricsChange={setMetrics}
        />
      </Suspense>
      {visits.some((v) => !v.point) && (
        <p>Lokasi belum lengkap. Rute terputus di titik yang belum terverifikasi.</p>
      )}
      {total?.source === 'road' && total.distanceMeters != null && (
        <strong>
          Rute non-tol · {(total.distanceMeters / 1000).toLocaleString('id-ID', { maximumFractionDigits: 1 })}{' '}
          km
        </strong>
      )}
      {groups.map((group) => {
        if (group.hidePolyline) return null;
        const metric = metrics[group.id];
        return (
          <div key={group.id}>
            {group.points.slice(1).map((point, i) => {
              const leg = metric?.legs?.[i];
              return (
                <div key={point.id} className="flex justify-between gap-2 py-1">
                  <span>
                    {group.points[i].orderIndex} → {point.orderIndex}
                  </span>
                  <span>
                    {leg
                      ? (leg.distance / 1000).toLocaleString('id-ID', { maximumFractionDigits: 1 }) +
                        ' km · ± ' +
                        Math.ceil(leg.duration / 60) +
                        ' menit'
                      : metric?.source === 'unavailable'
                        ? 'Rute belum terverifikasi'
                        : 'Menghitung rute…'}
                  </span>
                </div>
              );
            })}
          </div>
        );
      })}
    </section>
  );
}
