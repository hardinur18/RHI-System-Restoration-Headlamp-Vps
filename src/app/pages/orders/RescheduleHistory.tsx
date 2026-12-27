import React, { useEffect, useState } from 'react';
import { rhiVpsClient } from '@/lib/rhiVpsClient';
import { formatWib, outcomes } from './rescheduleFollowUp';

interface Entry {
  id: string;
  cycle_id: string;
  actor_name: string;
  recorded_at: string;
  outcome: keyof typeof outcomes;
  next_at: string;
  note: string | null;
}

export function RescheduleHistory({ orderId, cycleId }: { orderId: string; cycleId?: string }) {
  const [entries, setEntries] = useState<Entry[]>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const { data, error } = await rhiVpsClient.rpc('rhi_reschedule_history', { p_order_id: orderId });
        if (error || !Array.isArray(data)) throw new Error('history');
        if (active) setEntries(data);
      } catch {
        if (active) setFailed(true);
      }
    }
    void load();
    return () => { active = false; };
  }, [orderId]);
  if (failed) return <p role="alert" className="text-xs text-amber-700">Riwayat follow-up gagal dimuat.</p>;
  if (!entries) return <p className="text-xs text-slate-500">Memuat riwayat…</p>;
  if (!entries.length) return cycleId ? <p className="text-xs text-slate-500">Belum ada riwayat follow-up di sini.</p> : null;
  return <details open={!!cycleId} className="text-xs leading-5">
    <summary className="cursor-pointer font-semibold">Riwayat follow-up jadwal ulang ({entries.length})</summary>
    {entries.map(entry => <div key={entry.id} className="mt-3 border-l-2 border-blue-200 pl-3 break-words">
      <div className="font-medium">{outcomes[entry.outcome]} · {entry.actor_name}</div>
      <div className="text-slate-500">{formatWib(entry.recorded_at)}{cycleId && entry.cycle_id !== cycleId && ' · Jadwal sebelumnya'}</div>
      {entry.note && <p className="whitespace-pre-wrap">{entry.note}</p>}
      <div className="text-slate-500">Rencana kontak {formatWib(entry.next_at)}</div>
    </div>)}
  </details>;
}
