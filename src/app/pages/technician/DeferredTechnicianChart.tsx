import { useEffect, useRef, useState, type ComponentType } from 'react';
import type { ChartProps } from './TechnicianChart';

export function DeferredTechnicianChart(props: ChartProps) {
  const container = useRef<HTMLDivElement>(null);
  const [Chart, setChart] = useState<ComponentType<ChartProps>>();
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (Chart || failed) return;
    let disposed = false;
    function load() {
      void import('./TechnicianChart').then(module => {
        if (!disposed) setChart(() => module.default);
      }).catch(() => {
        if (!disposed) setFailed(true);
      });
    }
    let observer: IntersectionObserver | undefined;
    if (container.current && typeof IntersectionObserver !== 'undefined') {
      observer = new IntersectionObserver(entries => {
        if (entries.some(entry => entry.isIntersecting)) {
          observer?.disconnect();
          load();
        }
      }, { rootMargin: '80px' });
      observer.observe(container.current);
    } else {
      load();
    }
    return () => {
      disposed = true;
      observer?.disconnect();
    };
  }, [Chart, failed]);

  if (Chart) return <Chart {...props} />;
  return (
    <div className="flex h-full items-center justify-center text-sm text-slate-500" ref={container}>
      {failed ? <button type="button" onClick={() => setFailed(false)}>Coba muat grafik lagi</button> : 'Menyiapkan grafik…'}
    </div>
  );
}
