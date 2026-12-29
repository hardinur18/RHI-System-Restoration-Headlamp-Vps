import { useEffect, useState } from 'react';

const labels = {
  load: 'Muat data jadwal',
  tap: 'Respons sentuhan (estimasi)',
  otw: 'Konfirmasi OTW',
  report: 'Pengiriman foto dan status',
};
type Metric = keyof typeof labels;
const metrics = Object.keys(labels) as Metric[];
const samples: Record<Metric, number[]> = { load: [], tap: [], otw: [], report: [] };
const listeners = new Set<() => void>();

// Keep only timings from this tab, without customer, location or account data.
export function recordVisitTiming(metric: Metric, ms: number) {
  if (!Number.isFinite(ms) || ms < 0) return;
  const values = samples[metric];
  values.push(Math.round(ms));
  if (values.length > 20) values.shift();
  listeners.forEach((listener) => listener());
}

export function VisitPerformance() {
  const [, redraw] = useState(0);
  useEffect(() => {
    const refresh = () => redraw((value) => value + 1);
    listeners.add(refresh);
    return () => {
      listeners.delete(refresh);
    };
  }, []);
  return (
    <details className="text-xs text-slate-600 dark:text-slate-300">
      <summary className="py-3 cursor-pointer">Performa perangkat</summary>
      <p>Pengukuran di tab ini. Durasi terakhir dan jumlah sampel, maksimal 20 per aktivitas.</p>
      <dl className="py-2">
        {metrics.map((key) => {
          const values = samples[key];
          return (
            <div className="flex justify-between gap-2 py-1" key={key}>
              <dt>{labels[key]}</dt>
              <dd>
                {values.length ? values[values.length - 1] + ' ms · ' + values.length + '×' : 'Belum diukur'}
              </dd>
            </div>
          );
        })}
      </dl>
    </details>
  );
}
