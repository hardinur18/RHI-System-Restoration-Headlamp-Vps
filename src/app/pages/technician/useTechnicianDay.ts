import { recordVisitTiming } from './visits/VisitPerformance';
import { toast } from 'sonner';
import type { VisitChange } from './visitChanges';
import { describeScheduleDelta } from './visits/visitModel';
import { useEffect, useState, useRef } from 'react';
import { getSessionApiHeaders } from '@/app/services/internal/sessionApiHeaders';
import { buildRhiApiUrl } from '@/app/services/internal/rhiApiBaseUrl';

import { getSilentLocation, type TechnicianOrder } from './visits/visitModel';

type LoadState = 'loading' | 'ready' | 'error';
type Location = { lat: number; lng: number } | null;
export type TechnicianShift = {
  status: 'idle' | 'active' | 'completed';
  startTime: string | null;
  endTime: string | null;
  startLocation: Location;
  endLocation: Location;
};
const idle: TechnicianShift = {
  status: 'idle',
  startTime: null,
  endTime: null,
  startLocation: null,
  endLocation: null,
};

export function useTechnicianDay(userId: string, date: string) {
  const [shift, setShift] = useState(idle);
  const [orders, setOrders] = useState<TechnicianOrder[]>([]);
  const [attempt, setAttempt] = useState(0);
  const [loadedDate, setLoadedDate] = useState('');
  const [load, setLoad] = useState<LoadState>('loading');
  const [attendance, setAttendance] = useState<LoadState>('loading');
  const [stale, setStale] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const manualRefresh = useRef<() => Promise<TechnicianOrder[] | undefined>>(async () => undefined);
  const [alerts, setAlerts] = useState<VisitChange[]>([]);
  const latest = useRef(orders);
  latest.current = orders;
  const mutation = useRef(0);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!userId) return;
    const start=performance.now();
    setLoadedDate(date);
    setStale(false);
    setLoad('loading');
    setAttendance('loading');
    setOrders([]);
    setShift(idle);
    const controller = new AbortController();
    const { signal } = controller;
    const timeout = window.setTimeout(() => {
      controller.abort();
      setLoad((value) => (value === 'loading' ? 'error' : value));
      setAttendance((value) => (value === 'loading' ? 'error' : value));
    }, 25000);

    // Share the session lookup. A slow attendance request must not hide the itinerary.
    const headers = getSessionApiHeaders();
    async function read(path: string) {
      const auth = await headers;
      if (signal.aborted) return;
      const response = await fetch(buildRhiApiUrl(path), { headers: auth, signal, cache: 'no-store' });
      if (!response.ok) throw new Error('Data tidak dapat dimuat');
      return response.json();
    }

    const shiftRequest = read(`/shifts/${userId}/${date}`)
      .then((data) => {
        if (signal.aborted) return;
        if (data !== null && !['active', 'completed', 'idle'].includes(data?.status)) {
          throw new Error('Absensi tidak lengkap');
        }
        setShift(data ?? idle);
        setAttendance('ready');
      })
      .catch(() => {
        if (!signal.aborted) setAttendance('error');
      });

    const visitsRequest = read(`/mobile/technician-orders/${userId}?date=${date}&inbox=1`)
      .then((data) => {
        if (signal.aborted) return;
        const rows = Array.isArray(data) ? data : data?.orders;
        if (!Array.isArray(rows)) throw new Error('Jadwal tidak lengkap');
        if (Array.isArray(data.alerts)) setAlerts(data.alerts);
        setOrders(rows);
        recordVisitTiming('load',performance.now()-start);
        setLoad('ready');
      })
      .catch(() => {
        if (!signal.aborted) setLoad('error');
      });

    void Promise.all([shiftRequest, visitsRequest]).finally(() => window.clearTimeout(timeout));
    return () => {
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [userId, date, attempt]);

  // The dock and the header must refresh the same scoped data, even after an initial failure.
  useEffect(() => {
    function request(event: Event) {
      event.preventDefault();
      if (load === 'error' || attendance === 'error') retry();
      else if (load === 'ready' && !refreshing) void manualRefresh.current();
    }
    window.addEventListener('rhi:refresh-visits', request);
    if (load === 'error') window.addEventListener('online', retry);
    return () => {
      window.removeEventListener('rhi:refresh-visits', request);
      window.removeEventListener('online', retry);
    };
  }, [load, attendance, refreshing]);

  // Keep the itinerary live while editing an unfinished report.
  useEffect(() => {
    if (load !== 'ready' || loadedDate !== date || !userId) return;
    let active: AbortController | undefined;
    let disposed = false;
    let queued = false;
    const url = '/mobile/technician-orders/' + userId + '?date=' + date;

    async function reload(full = false): Promise<TechnicianOrder[] | undefined> {
      if (disposed) return;
      if (active && !full) {
        queued = true;
        return;
      }
      active?.abort();
      const ctrl = new AbortController();
      active = ctrl;
      if (full) setRefreshing(true);
      const timer = window.setTimeout(() => ctrl.abort(), 15000);
      const version = mutation.current;
      try {
        const headers = await getSessionApiHeaders();
        const read = async (suffix: string) => {
          const result = await fetch(buildRhiApiUrl(url + suffix), {
            headers,
            signal: ctrl.signal,
            cache: 'no-store',
          });
          if (!result.ok) throw Error();
          return result.json();
        };
        if (!full) {
          const snapshot = await read('&sync=1').catch(() => null);
          if (disposed || active !== ctrl) return;
          if (ctrl.signal.aborted) throw Error();
          if (Array.isArray(snapshot?.alerts)) setAlerts(snapshot.alerts);
          if (Array.isArray(snapshot?.revisions)) {
            const ids = new Map<string, number>(
              snapshot.revisions.map((r: TechnicianOrder) => [r.id, r.revision]),
            );
            const previous = latest.current;
            if (
              ids.size === previous.length &&
              previous.every((o) => ids.has(o.id) && ids.get(o.id) === o.revision)
            ) {
              setStale(false);
              return previous;
            }
          }
        }
        const data = await read('&inbox=1');
        if (disposed || ctrl.signal.aborted || active !== ctrl) return;
        if (version !== mutation.current) {
          queued = true;
          return;
        }
        const rows = Array.isArray(data) ? data : data?.orders;
        if (!Array.isArray(rows)) throw Error();
        if (Array.isArray(data.alerts)) setAlerts(data.alerts);
        const message = describeScheduleDelta(latest.current, rows);
        if (message) toast.info(message, { duration: 6500 });
        setOrders(rows);
        setStale(false);
        return rows;
      } catch {
        if (!disposed && active === ctrl) setStale(true);
      } finally {
        clearTimeout(timer);
        if (!disposed && active === ctrl) {
          active = undefined;
          setRefreshing(false);
          if (queued) {
            queued = false;
            void reload();
          }
        }
      }
    }
    const refresh = () => {
      if (!document.hidden) void reload();
    };
    const resume = () => {
      if (!document.hidden) void reload(true);
    };
    const wake = () => void reload();
    const offline = () => setStale(true);
    manualRefresh.current = () => reload(true);
    const interval = window.setInterval(refresh, 30000);
    document.addEventListener('visibilitychange', resume);
    window.addEventListener('online', resume);
    window.addEventListener('pageshow', resume);
    window.addEventListener('offline', offline);
    window.addEventListener('rhi:visit-change', wake);
    return () => {
      disposed = true;
      active?.abort();
      clearInterval(interval);
      setRefreshing(false);
      document.removeEventListener('visibilitychange', resume);
      window.removeEventListener('online', resume);
      window.removeEventListener('pageshow', resume);
      window.removeEventListener('offline', offline);
      window.removeEventListener('rhi:visit-change', wake);
    };
  }, [date, loadedDate, userId, load]);

  async function acknowledge(id: string) {
    const headers = await getSessionApiHeaders();
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 15000);
    try {
      const response = await fetch(buildRhiApiUrl('/mobile/visit-changes/' + id + '/ack'), {
        method: 'POST',
        headers,
        signal: controller.signal,
      });
      if (!response.ok) throw Error();
    } finally {
      window.clearTimeout(timer);
    }
    setAlerts((prev) => prev.filter((item) => item.id !== id));
    void manualRefresh.current();
  }

  function applySaved(updated: TechnicianOrder) {
    mutation.current++;
    setOrders((prev) =>
      prev.map((o) => (o.id === updated.id && o.revision < updated.revision ? updated : o)),
    );
  }

  async function saveShift(status: 'active' | 'completed') {
    setSaving(true);
    try {
      const time = new Date().toISOString();
      const location = await getSilentLocation();
      const next: TechnicianShift =
        status === 'active'
          ? { ...idle, status, startTime: time, startLocation: location }
          : { ...shift, status, endTime: time, endLocation: location };

      const headers = await getSessionApiHeaders({ includeJsonContentType: true });
      const result = await fetch(buildRhiApiUrl('/shifts'), {
        method: 'POST',
        headers,
        body: JSON.stringify({ userId, date, data: next }),
      });
      if (result.status === 409) throw new Error('shift-conflict');
      if (!result.ok) throw new Error('Gagal menyimpan absensi');
      setShift(next);
    } finally {
      setSaving(false);
    }
  }

  function retry() {
    setLoad('loading');
    setAttempt((value) => value + 1);
  }

  return {
    orders: loadedDate === date ? orders : [],
    applySaved,
    alerts,
    acknowledge,
    shift,
    saveShift,
    retry,
    refresh: () => manualRefresh.current(),
    stale,
    refreshing,
    load: loadedDate === date ? load : 'loading',
    attendance: loadedDate === date ? attendance : 'loading',
    saving,
  };
}
