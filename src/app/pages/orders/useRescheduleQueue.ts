import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { rhiVpsClient } from '@/lib/rhiVpsClient';
import type { Order } from '../master-data/data';
import { prioritize, type FollowUpOrder, type FollowUpRow } from './rescheduleFollowUp';

export function useRescheduleQueue(userId: string | undefined, manager: boolean, orders: Order[]) {
  const scope = userId ? userId + (manager ? '/all' : '/own') : '';
  const [snapshot, setSnapshot] = useState<{ scope: string; data: FollowUpOrder[]; now: number }>();
  const [error, setError] = useState(false);
  const [selected, setSelected] = useState<{ scope: string; row?: FollowUpRow }>();
  const request = useRef(0);
  const refresh = useCallback(async () => {
    if (!scope) return;
    const id = ++request.current;
    try {
      const { data, error } = await rhiVpsClient.rpc('rhi_reschedule_queue');
      if (error || !Array.isArray(data)) throw new Error('queue');
      if (id !== request.current) return;
      setSnapshot({ scope, data: manager ? data : data.filter(row => row.cs_id === userId), now: Date.now() });
      setError(false);
    } catch {
      if (id === request.current) setError(true);
    }
  }, [scope, userId, manager]);

  // The page only loads the selected dates. Watch local changes, but keep the queue independent.
  const changes = useMemo(() => !scope ? '' : JSON.stringify(orders.filter(o => o.status === 'reschedule')
    .map(o => [o.id, o.csId, o.serviceDate, o.serviceTime, o.price, o.customerName, o.cancelReason])), [scope, orders]);
  useEffect(() => {
    if (!scope) return;
    const timer = window.setTimeout(refresh, 250);
    return () => window.clearTimeout(timer);
  }, [changes, refresh, scope]);
  useEffect(() => {
    if (!scope) return;
    const whenVisible = () => { if (!document.hidden) void refresh(); };
    const timer = window.setInterval(whenVisible, 60000);
    document.addEventListener('visibilitychange', whenVisible);
    window.addEventListener('online', whenVisible);
    return () => {
      request.current++;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', whenVisible);
      window.removeEventListener('online', whenVisible);
    };
  }, [refresh, scope]);

  const rows = useMemo(() => snapshot?.scope === scope ? prioritize(snapshot.data, snapshot.now) : [], [snapshot, scope]);
  const byId = useMemo(() => new Map(rows.map(row => [row.id, row])), [rows]);
  return {
    scope, rows, byId, refresh, error, manager,
    visible: !!scope && selected?.scope === scope,
    selected: selected?.scope === scope ? selected.row : undefined,
    open: (row?: FollowUpRow) => setSelected({ scope, row }),
    returnAfterSave: (row: FollowUpRow) => setSelected(active =>
      active?.scope === scope && active.row === row ? { scope } : active),
    close: () => setSelected(undefined),
  };
}
