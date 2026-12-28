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

export function useTechnicianDay(userId: string, date: string, editing: boolean) {
  const [shift, setShift] = useState(idle);
  const [orders, setOrders] = useState<TechnicianOrder[]>([]);
  const [attempt, setAttempt] = useState(0);
  const [loadedDate, setLoadedDate] = useState('');
  const [load, setLoad] = useState<LoadState>('loading');
  const [attendance, setAttendance] = useState<LoadState>('loading');
  const [stale, setStale] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const manualRefresh = useRef<() => void>(() => {});
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!userId) return;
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
      const response = await fetch(buildRhiApiUrl(path), { headers: auth, signal });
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

    const visitsRequest = read(`/mobile/technician-orders/${userId}?date=${date}`)
      .then((data) => {
        if (signal.aborted) return;
        if (!Array.isArray(data)) throw new Error('Jadwal tidak lengkap');
        setOrders(data);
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

  // Never replace an open job or an unsaved report on resume.
  useEffect(() => {
    if (editing || saving || load !== 'ready' || loadedDate !== date || !userId) return;
    let active: AbortController | undefined;
    let timer: number | undefined;
    let disposed = false;
    async function reload(manual = false) {
      if (disposed || active || (!manual && document.hidden)) return;
      const ctrl = new AbortController();
      active = ctrl;
      setRefreshing(true);
      timer = window.setTimeout(() => ctrl.abort(), 15000);
      try {
        const headers = await getSessionApiHeaders();
        const result = await fetch(buildRhiApiUrl('/mobile/technician-orders/' + userId + '?date=' + date), {
          headers,
          signal: ctrl.signal,
        });
        if (!result.ok) throw Error();
        const rows = await result.json();
        if (!Array.isArray(rows)) throw Error();
        if (!disposed) {
          setOrders(rows);
          setStale(false);
        }
      } catch {
        if (!disposed) setStale(true);
      } finally {
        clearTimeout(timer);
        active = undefined;
        if (!disposed) setRefreshing(false);
      }
    }
    const refresh = () => void reload();
    manualRefresh.current = () => void reload(true);
    const interval = window.setInterval(refresh, 60000);
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('online', refresh);
    return () => {
      disposed = true;
      active?.abort();
      clearTimeout(timer);
      clearInterval(interval);
      setRefreshing(false);
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('online', refresh);
    };
  }, [date, loadedDate, userId, editing, saving, load]);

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
    setOrders,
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
