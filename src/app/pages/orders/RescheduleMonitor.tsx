import React, { useState } from 'react';
import { ArrowLeft, CalendarClock, ChevronLeft, ChevronRight, Search } from 'lucide-react';
import { toast } from 'sonner';
import { rhiVpsClient } from '@/lib/rhiVpsClient';
import { Modal } from '../../components/ui/Modal';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Textarea } from '../../components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../components/ui/select';
import type { Order } from '../master-data/data';
import { formatWib, inputWib, outcomes, parseWib, summarize, type FollowUpRow } from './rescheduleFollowUp';
import { RescheduleHistory } from './RescheduleHistory';
import type { useRescheduleQueue } from './useRescheduleQueue';

type Queue = ReturnType<typeof useRescheduleQueue>;
type Action = 'edit' | 'cancel' | 'detail';
interface Props {
  queue: Queue;
  canEdit: boolean;
  canCancel: boolean;
  canView: boolean;
  loadOrder: (id: string) => Promise<Order | undefined>;
  onAction: (order: Order, action: Action) => void;
}

const rupiah = new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 });
const csLabel = (row: FollowUpRow) => !row.cs_name ? 'Tanpa CS' : row.cs_name + (row.cs_status === 'active' ? '' : ' · nonaktif');
const csGroup = (row: FollowUpRow) => (row.cs_name && row.cs_id) || 'unassigned';
const appointment = (row: FollowUpRow) => row.service_date
  ? new Date(row.service_date + 'T00:00:00+07:00').toLocaleDateString('id-ID', {
    day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Jakarta',
  }) + ' ' + (row.service_time?.slice(0, 5) || '') : 'Tanpa tanggal';

export function FollowUpIndicator({ queue, id }: { queue: Queue; id: string }) {
  const row = queue.byId.get(id);
  if (!row) return null;
  const description = row.label + ' · ' + row.detail;
  const label = row.level === 'planned' ? 'Hubungi' :
    row.level === 'due' && row.shortTime ? 'Follow-up' : row.label;
  return (
    <button
      type="button"
      title={description}
      aria-label={description + '. Buka follow-up pesanan ' + id}
      onClick={event => { event.stopPropagation(); queue.open(row); }}
      className="inline-flex items-baseline justify-center gap-1 whitespace-nowrap rounded-sm text-[11px] leading-4 hover:underline focus-visible:ring-2 focus-visible:ring-blue-500"
    >
      <span className={'font-semibold ' + row.color}>{label}</span>
      {row.shortTime && (
        <span className="font-medium tabular-nums text-slate-500 dark:text-slate-400">· {row.shortTime}</span>
      )}
    </button>
  );
}

const pageSize = 15;
function QueueList({ queue }: { queue: Queue }) {
  const [cs, setCs] = useState('all');
  const [filter, setFilter] = useState('all');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const groups = new Map<string, { name: string; count: number; due: number; critical: number }>();
  for (const row of queue.rows) {
    const key = csGroup(row);
    const group = groups.get(key) || { name: csLabel(row), count: 0, due: 0, critical: 0 };
    group.count++;
    if (row.needsAction) group.due++;
    if (row.level === 'critical') group.critical++;
    groups.set(key, group);
  }
  const selectedCs = groups.has(cs) ? cs : 'all';
  const search = query.trim().toLowerCase();
  const scoped = queue.rows.filter(row => (selectedCs === 'all' || csGroup(row) === selectedCs)
    && ('#' + row.id + ' ' + row.customer_name).toLowerCase().includes(search));
  const summary = summarize(scoped);
  const overdue = scoped.filter(row => row.next_at && row.needsAction);
  const list = filter === 'overdue' ? overdue :
    scoped.filter(row => filter === 'all' || (filter === 'due' ? row.needsAction : row.level === filter));
  const pages = Math.max(1, Math.ceil(list.length / pageSize));
  const index = Math.min(page, pages - 1);
  return <>
    <div className="grid gap-2 sm:grid-cols-2">
      <Input aria-label="Cari pesanan" icon={<Search className="size-4" />} placeholder="Cari pelanggan atau ID pesanan"
        value={query} onChange={e => { setQuery(e.target.value); setPage(0); }} />
      {queue.manager && <Select value={selectedCs} onValueChange={value => { setCs(value); setPage(0); }}>
        <SelectTrigger aria-label="Filter CS" className="w-full min-w-0 [&>span]:truncate"><SelectValue>{groups.get(selectedCs)?.name || "Semua CS (" + queue.rows.length + ")"}</SelectValue></SelectTrigger>
        <SelectContent>
          <SelectItem value="all">Semua CS ({queue.rows.length})</SelectItem>
          {[...groups].sort((a, b) => b[1].due - a[1].due).map(([id, group]) =>
            <SelectItem key={id} value={id} textValue={group.name}>
              <span className="block whitespace-normal break-words">{group.name} ({group.count})</span>
              <span className="block text-xs text-slate-500">{group.due} perlu follow-up · {group.critical} kritis</span>
            </SelectItem>)}
        </SelectContent>
      </Select>}
    </div>
    <div className="my-4 flex flex-wrap gap-1.5 text-xs">
      {Object.entries({ all: 'Semua (' + scoped.length + ')', due: 'Perlu follow-up (' + summary.due + ')',
        critical: 'Kritis (' + summary.critical + ')', overdue: 'Janji lewat (' + overdue.length + ')', planned: 'Terencana', fresh: 'Baru' }).map(([key, label]) =>
        <button key={key} type="button" aria-pressed={filter === key} onClick={() => { setFilter(key); setPage(0); }}
          className={'rounded-full border px-3 py-2 font-medium ' + (filter === key
            ? 'border-blue-600 bg-blue-600 text-white' : 'border-slate-200 dark:border-slate-700')}>{label}</button>)}
    </div>
    <div className="text-xs leading-5 text-slate-500">
      Semua tanggal · Potensi dari {summary.due} pesanan yang perlu follow-up <strong>{rupiah.format(summary.amount)}</strong>
      <p>“Est.” memakai jadwal layanan karena waktu perubahan status belum tercatat.</p>
    </div>
    <div key={index} className="mt-3 divide-y divide-slate-200 dark:divide-slate-700">
      {list.slice(index * pageSize, (index + 1) * pageSize).map(row =>
        <button key={row.id} type="button" onClick={() => queue.open(row)}
          className="flex w-full items-center gap-2 px-1 py-3 text-left text-xs hover:bg-slate-50 dark:hover:bg-slate-800">
          <div className="grid min-w-0 flex-1 gap-2 sm:grid-cols-2 sm:items-center">
            <div className="min-w-0 space-y-1 break-words">
              <div className="font-semibold text-sm">{row.customer_name} <span className="font-normal text-xs text-slate-500">#{row.id}</span></div>
              <p className="text-slate-500">{appointment(row)} · {rupiah.format(row.price)}</p>
              {queue.manager && <p>{csLabel(row)}</p>}
            </div>
            <div className="space-y-1">
              <p className={row.color}><strong>{row.label}</strong> · {row.detail}</p>
              <p className="text-slate-500 break-words">{row.outcome ? outcomes[row.outcome] : row.cancel_reason || 'Belum ada catatan'}</p>
            </div>
          </div>
          <ChevronRight className="size-4 shrink-0 text-slate-400" />
        </button>)}
      {!list.length && <p className="py-6 text-center text-sm text-slate-500">Tidak ada pesanan yang sesuai.</p>}
    </div>
    {pages > 1 && <div className="flex items-center justify-end gap-3 text-xs">
      <Button variant="outline" size="icon" aria-label="Sebelumnya" disabled={!index} onClick={e => { setPage(index - 1); e.currentTarget.closest('.appModalBody')?.scrollTo(0, 0); }}><ChevronLeft /></Button>
      {index + 1} / {pages}
      <Button variant="outline" size="icon" aria-label="Berikutnya" disabled={index + 1 === pages} onClick={e => { setPage(index + 1); e.currentTarget.closest('.appModalBody')?.scrollTo(0, 0); }}><ChevronRight /></Button>
    </div>}
  </>;
}

function ContactForm({ row, queue, canEdit, canCancel, canView, loadOrder, onAction }: Props & { row: FollowUpRow }) {
  const [outcome, setOutcome] = useState('');
  const [next, setNext] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const panel = React.useRef<HTMLDivElement>(null);
  React.useLayoutEffect(() => {
    panel.current?.closest('.appModalBody')?.scrollTo(0, 0);
  }, []);
  const [error, setError] = useState('');
  const latest = queue.byId.get(row.id);
  const stale = !latest || row.cycle_id !== latest.cycle_id || row.latest_id !== latest.latest_id;
  const openOrder = async (action: Action) => {
    if (busy || stale) return;
    setBusy(true);
    try {
      const order = await loadOrder(row.id);
      if (!order || order.status !== 'reschedule' || (order.csId ?? null) !== row.cs_id) {
        setError('Pesanan berubah. Buka ulang dari daftar.');
        void queue.refresh();
        return;
      }
      queue.close();
      onAction(order, action);
    } catch {
      setError('Pesanan belum bisa dibuka. Coba lagi.');
    } finally { setBusy(false); }
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || stale) return;
    const at = parseWib(next);
    if (!outcome || !Number.isFinite(at) || at <= Date.now()) {
      setError('Pilih hasil dan waktu kontak berikutnya setelah sekarang (WIB).');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const { error } = await rhiVpsClient.rpc('rhi_record_reschedule_contact', {
        p_order_id: row.id, p_cycle_id: row.cycle_id, p_latest_id: row.latest_id,
        p_outcome: outcome, p_next_at: new Date(at).toISOString(), p_note: note.trim(),
      });
      if (error) {
        if (error.message.includes('RHI_STALE_ORDER')) {
          setError('Pesanan sudah berubah. Buka kembali daftar sebelum melanjutkan.');
          void queue.refresh();
          return;
        }
        throw error;
      }
      toast.success('Follow-up tersimpan. Pengingat berikutnya ' + formatWib(new Date(at).toISOString()));
      await queue.refresh();
      queue.returnAfterSave(row);
    } catch {
      setError('Penyimpanan belum terkonfirmasi. Periksa riwayat sebelum mencoba lagi.');
    } finally { setBusy(false); }
  };

  return <div ref={panel} className="space-y-4 text-sm">
    <button type="button" disabled={busy} className="flex items-center gap-1.5 text-xs text-blue-600" onClick={() => queue.open()}>
      <ArrowLeft className="size-4" /> Kembali ke daftar
    </button>
    <div className="space-y-1.5 rounded-xl bg-slate-50 p-4 dark:bg-slate-800 break-words">
      <div className="font-semibold">{row.customer_name} · #{row.id}</div>
      <p className="text-xs">{appointment(row)} · {csLabel(row)} · {rupiah.format(row.price)}</p>
      <p className={'text-xs font-medium ' + row.color}>{row.label} · {row.detail}</p>
      {row.cancel_reason && <p className="text-xs text-slate-500">{[row.cancel_reason, row.cancel_reason_note].filter(Boolean).join(' · ')}</p>}
      <div className="flex flex-wrap gap-2 pt-2">
        {canView && <Button size="sm" variant="outline" disabled={busy || stale} onClick={() => openOrder('detail')}>Detail pesanan</Button>}
        {canEdit && <Button size="sm" variant="outline" disabled={busy || stale} onClick={() => openOrder('edit')}>Atur jadwal</Button>}
        {canCancel && <Button size="sm" variant="ghost" disabled={busy || stale} onClick={() => openOrder('cancel')}>Batalkan pesanan</Button>}
      </div>
      {canEdit && <p className="text-xs text-slate-500">Jika pelanggan sudah setuju, atur tanggal dan jam baru lalu pilih status Terjadwal.</p>}
    </div>
    {stale && <p role="alert" className="text-amber-700">Data berubah. Buka ulang pesanan dari daftar.</p>}
    {error && <p role="alert" className="text-red-600">{error}</p>}
    {canEdit && <form onSubmit={save} className="space-y-4">
      <div className="space-y-1.5">
        <label htmlFor="follow-outcome" className="font-medium">Hasil follow-up</label>
        <Select value={outcome} onValueChange={setOutcome} required>
          <SelectTrigger id="follow-outcome" className="w-full"><SelectValue placeholder="Pilih hasil kontak" /></SelectTrigger>
          <SelectContent>{Object.entries(outcomes).map(([key, label]) => <SelectItem key={key} value={key}>{label}</SelectItem>)}</SelectContent>
        </Select>
      </div>
      <Input type="datetime-local" label="Hubungi kembali (WIB)" id="follow-time" required
        min={inputWib(Date.now() + 60000)} value={next} onChange={e => setNext(e.target.value)} />
      <div className="space-y-1.5">
        <label htmlFor="follow-note" className="font-medium">Catatan (opsional)</label>
        <Textarea id="follow-note" value={note} onChange={e => setNote(e.target.value)} maxLength={500} rows={2} />
      </div>
      <Button type="submit" fullWidth disabled={busy || stale || !outcome || !next}>Simpan follow-up</Button>
    </form>}
    <RescheduleHistory key={row.id} orderId={row.id} cycleId={row.cycle_id} />
  </div>;
}

export function RescheduleMonitor(props: Props) {
  const { queue } = props;
  if (!queue.scope) return null;
  const { due, critical, amount } = summarize(queue.rows);
  if (!queue.error && !queue.rows.length && !queue.visible) return null;
  return <>
    {queue.error && <div className="flex items-center gap-3 text-xs text-amber-700" role="alert">
      Pengingat jadwal ulang belum dapat diperbarui.
      <Button size="sm" variant="outline" onClick={() => queue.refresh()}>Coba lagi</Button>
    </div>}
    {!!queue.rows.length && <section aria-label="Pengingat jadwal ulang"
      className="flex flex-wrap items-center gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-3 dark:bg-slate-900 dark:border-slate-700">
      <CalendarClock className="size-5 text-blue-600" />
      <div className="min-w-[180px] flex-1 space-y-1">
        <div className="text-sm font-semibold">Jadwal ulang · {due} perlu follow-up
          {critical > 0 && <span className="text-red-700 dark:text-red-400"> · {critical} kritis</span>}
        </div>
        <p className="text-xs leading-5 text-slate-500">Semua tanggal · {queue.rows.length} pesanan terbuka
          {due > 0 && ' · Potensi yang perlu ditindaklanjuti ' + rupiah.format(amount)}
          {queue.rows.some(r => !r.started_at && !r.next_at) && ' · Termasuk estimasi dari jadwal lama'}
        </p>
      </div>
      <Button variant="outline" size="sm" onClick={() => queue.open()}>Lihat pesanan <ChevronRight className="size-4" /></Button>
    </section>}
    <Modal isOpen={queue.visible} onClose={queue.close} title={queue.selected ? 'Catat follow-up' : 'Tindak lanjut jadwal ulang'}
      size={queue.selected ? 'md' : 'lg'} preventOutsideClose={!!queue.selected}>
      <div hidden={!!queue.selected}><QueueList queue={queue} /></div>
      {queue.selected && <ContactForm key={queue.selected.id} {...props} row={queue.selected} />}
    </Modal>
  </>;
}
