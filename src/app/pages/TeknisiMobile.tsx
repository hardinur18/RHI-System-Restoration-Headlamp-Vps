import { todayWib, useTodayWib } from './technician/visits/visitClock';
import { draftKey, deleteDraft, queuedDrafts } from './technician/visits/visitDraft';
import { VisitPerformance, recordVisitTiming } from './technician/visits/VisitPerformance';
import { VisitAlert } from './technician/VisitAlert';
import type { Visit } from './technician/visits/visitModel';
import { saveVisit } from './technician/visits/visitService';
import { useState, useMemo } from 'react';
import { format, addDays } from 'date-fns';
import { id as localeId } from 'date-fns/locale';
import { ChevronLeft, ChevronRight, RefreshCw, Map as MapIcon } from 'lucide-react';
import { Button } from '@/app/components/ui/button';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/app/components/ui/alert-dialog';
import { toast } from 'sonner';
import { useMasterData } from '@/app/pages/master-data/context';
import React from 'react';
import { visitTemplates } from '@/app/pages/technician/visits/visitUi';
import { isTechnicianRole } from '@/app/data/roleHelpers';
import { useTechnicianDay } from './technician/useTechnicianDay';

import { VisitMap } from './technician/visits/VisitMap';
import { VisitList } from './technician/visits/VisitList';
import { ShiftSummary } from './technician/visits/ShiftCards';
import { VisitCard } from './technician/visits/VisitCard';
import {
  buildItinerary,
  getSilentLocation,
  type UpdateVisit,
  type Confirmation,
} from './technician/visits/visitModel';

// Some mobile browsers delay :active while deciding whether the gesture is a scroll.
// Paint only the pressed state here. A cancelled gesture must never submit a visit.
function showTouchFeedback(event: React.PointerEvent<HTMLDivElement>) {
  if (event.pointerType !== 'touch' || !event.isPrimary) return;
  const button = (event.target as Element).closest('button.visitPrimary');
  if (!button || button.matches(':disabled')) return;
  button.setAttribute('data-touch-pressed', '');
  const start = event.timeStamp;
  requestAnimationFrame(() =>
    window.setTimeout(() => {
      if (!document.hidden && button.isConnected) recordVisitTiming('tap', performance.now() - start);
    }, 0),
  );
}

function clearTouchFeedback(event: React.PointerEvent<HTMLDivElement>) {
  if (event.pointerType !== 'touch' || !event.isPrimary) return;
  event.currentTarget.querySelector('[data-touch-pressed]')?.removeAttribute('data-touch-pressed');
}

function destination({ order, point }: Visit) {
  if (/^https?:\/\//i.test(order.mapsUrl || '')) return order.mapsUrl;
  const target = point ? point.lat + ',' + point.lng : order.address?.trim();
  return target
    ? 'https://www.google.com/maps/dir/?api=1&avoid=tolls&destination=' + encodeURIComponent(target)
    : null;
}

export function TeknisiMobile() {
  const { currentUser, users } = useMasterData();
  const [selectedDate, setSelectedDate] = useState(() => new Date(todayWib() + 'T12:00:00'));
  const techId = isTechnicianRole(currentUser?.role)
    ? currentUser?.id
    : users?.find((user) => isTechnicianRole(user.role))?.id;

  if (!currentUser || !techId)
    return (
      <div role="status" className="p-4">
        Menunggu data teknisi…
      </div>
    );
  return (
    <TechnicianVisits
      key={JSON.stringify([currentUser.id, techId])}
      techId={techId}
      selectedDate={selectedDate}
      setSelectedDate={setSelectedDate}
    />
  );
}

function TechnicianVisits({
  techId,
  selectedDate,
  setSelectedDate,
}: {
  techId: string;
  selectedDate: Date;
  setSelectedDate: React.Dispatch<React.SetStateAction<Date>>;
}) {
  const { currentUser, waTemplates = [] } = useMasterData();
  const templates = useMemo(() => visitTemplates(waTemplates), [waTemplates]);
  const [opened, setOpened] = useState<Visit | null>(null);
  const [canNotify, setCanNotify] = useState(
    () => 'Notification' in window && Notification.permission === 'default' && !!navigator.serviceWorker,
  );
  const dateKey = format(selectedDate, 'yyyy-MM-dd');
  const today = useTodayWib();
  const previousDay = React.useRef(today);
  const scope = JSON.stringify([currentUser?.id, techId, dateKey]);
  const {
    orders: serverOrders,
    applySaved,
    alerts,
    acknowledge,
    shift: shiftData,
    saveShift,
    saving: isShiftLoading,
    retry,
    load,
    attendance,
    refresh,
    stale,
    refreshing,
  } = useTechnicianDay(techId, dateKey);

  const visits = useMemo(() => buildItinerary(serverOrders), [serverOrders]);
  const [guard, setGuard] = useState<'busy' | 'draft' | null>(null);
  const [showMap, setShowMap] = useState(false);
  const [reset, setReset] = useState(0);
  const [openingMap, setOpeningMap] = useState(false);
  const page = React.useRef<HTMLDivElement>(null);
  const [confirmState, setConfirmState] = useState<Confirmation | null>(null);
  const live = visits.find((v) => v.order.id === opened?.order.id);
  // Preserve an unfinished form against its original assignment until explicitly discarded.
  const changed =
    !!guard &&
    !!opened &&
    (!live ||
      opened.order.revision !== live.order.revision ||
      opened.order.technicianId !== live.order.technicianId ||
      opened.effectiveStatus !== live.effectiveStatus ||
      opened.order.serviceTime !== live.order.serviceTime ||
      opened.order.address !== live.order.address ||
      opened.order.mapsUrl !== live.order.mapsUrl ||
      opened.order.lat !== live.order.lat ||
      opened.order.lng !== live.order.lng ||
      opened.order.customerName !== live.order.customerName ||
      JSON.stringify(opened.order.photos?.after) !== JSON.stringify(live.order.photos?.after));
  const active = visits.find((v) => ['otw', 'working'].includes(v.effectiveStatus));
  const pending = visits.filter((v) => v.effectiveStatus === 'pending');
  const selected = changed ? opened : (live ?? active ?? pending[0] ?? visits[0]);
  const next =
    (active && active !== selected ? active : undefined) ??
    pending.find((v) => v.orderIndex > (selected?.orderIndex ?? 0)) ??
    pending[0];
  const blocked = changed || alerts.some((item) => item.order_id === selected?.order.id);
  const busy = guard === 'busy' || isShiftLoading || openingMap;
  const isToday = dateKey === today;
  const canWork = attendance === 'ready' && shiftData.status === 'active' && isToday;

  React.useLayoutEffect(() => {
    if (!guard && selected !== opened) setOpened(selected ?? null);
  }, [guard, selected, opened]);

  React.useEffect(() => {
    if (previousDay.current === today || busy || guard) return;
    if (dateKey === previousDay.current) {
      setOpened(null);
      setShowMap(false);
      setConfirmState(null);
      setSelectedDate(new Date(today + 'T12:00:00'));
    }
    previousDay.current = today;
  }, [today, dateKey, guard, busy, setSelectedDate]);

  const waiting = React.useRef<IDBValidKey[]>([]);
  const [queueScope, setQueueScope] = useState('');
  React.useEffect(() => {
    let disposed = false;
    waiting.current = [];
    queuedDrafts(scope)
      .then((keys) => {
        if (!disposed) {
          waiting.current = keys;
          setQueueScope(scope);
        }
      })
      .catch(() => {});
    return () => {
      disposed = true;
    };
  }, [scope]);
  React.useEffect(() => {
    if (queueScope !== scope || load !== 'ready' || guard === 'busy' || !waiting.current.length) return;
    const priority = visits.find((v) => waiting.current.includes(draftKey(scope, v.order)));
    waiting.current = [];
    if (priority && !guard) setOpened(priority);
  }, [scope, queueScope, visits, load, guard]);

  function leaveDraft(action: () => void) {
    if (busy) return;
    if (!guard) return action();
    setConfirmState({
      title: 'Hapus isian yang belum dikirim?',
      description:
        'Draf foto, tanda tangan, catatan dan antrean pengiriman kunjungan ini akan dihapus dari HP.',
      confirmLabel: 'Keluar & Hapus',
      isDestructive: true,
      action: async () => {
        if (selected) {
          try {
            await deleteDraft(draftKey(scope, selected.order));
          } catch {
            toast.info('Penyimpanan HP tidak dapat diperiksa.');
          }
        }
        setGuard(null);
        setReset((value) => value + 1);
        action();
      },
    });
  }
  function selectVisit(visit: Visit | null) {
    leaveDraft(() => {
      setOpened(visit);
      setShowMap(false);
      if (page.current) page.current.scrollTop = 0;
    });
  }
  function moveDate(delta: number) {
    leaveDraft(() => {
      setOpened(null);
      setShowMap(false);
      setSelectedDate((day) => addDays(day, delta));
      if (page.current) page.current.scrollTop = 0;
    });
  }

  async function openMap(visit: Visit) {
    if (blocked || stale || busy) return;
    const url = destination(visit);
    if (!url) return;
    setOpeningMap(true);
    // Reserve the tab only on an explicit Maps tap, then recheck the assignment.
    const tab = window.open('about:blank', '_blank');
    if (tab) tab.opener = null;
    try {
      const rows = await refresh();
      const match = rows && buildItinerary(rows).find((v) => v.order.id === visit.order.id);
      if (!match || match.order.revision !== visit.order.revision || destination(match) !== url) {
        tab?.close();
        toast.error('Rute belum dibuka. Periksa kembali jadwal terbaru.');
        return;
      }
      if (tab) tab.location.replace(url);
      else toast.info('Izinkan tab baru untuk membuka Maps.');
    } finally {
      setOpeningMap(false);
    }
  }
  async function changeShift(status: 'active' | 'completed') {
    if (stale || dateKey !== todayWib()) return;
    try {
      if (status === 'completed') {
        const rows = await refresh();
        if (!rows) {
          toast.error('Jadwal belum dapat diverifikasi.');
          return;
        }
        if (buildItinerary(rows).some((v) => ['otw', 'working'].includes(v.effectiveStatus))) {
          toast.error(
            'Masih ada perjalanan atau pengerjaan aktif. Ajukan QC atau laporkan kendala untuk menunda.',
          );
          return;
        }
      }
      await saveShift(status);
      toast.success(status === 'active' ? 'Shift Dimulai!' : 'Shift Selesai!');
    } catch (error) {
      if (error instanceof Error && error.message === 'shift-conflict') {
        void refresh();
        toast.error('Jadwal berubah. Periksa perjalanan atau pengerjaan yang masih aktif.');
        return;
      }
      toast.error('Absensi gagal disimpan. Periksa koneksi dan coba lagi.');
    }
  }
  const handleStartShift = () => {
    if (!isToday) return;
    setConfirmState({
      title: 'Mulai Shift Hari Ini',
      description:
        'Pastikan tidak ada peralatan yang tertinggal, jangan lupa berdoa, dan hati-hati di jalan.',
      confirmLabel: 'Mulai Shift',
      isDestructive: false,
      action: () => changeShift('active'),
    });
  };

  const handleEndShift = () => {
    if (!isToday) return;

    setConfirmState({
      title: 'Akhiri Shift Kerja',
      description:
        'Terima kasih atas kerja kerasnya hari ini! Pastikan kamu sudah sampai di rumah atau kost dengan selamat sebelum mengakhiri shift ya. Selamat beristirahat.',
      confirmLabel: 'Selesaikan Shift',
      isDestructive: true,
      action: () => changeShift('completed'),
    });
  };
  const onUpdateStatus: UpdateVisit = async (status, report = {}, provided) => {
    const start = performance.now();
    if (stale || blocked || !selected || (!canWork && selected.effectiveStatus !== 'qc'))
      throw new Error('Kunjungan belum dipilih');
    const location = ['working', 'qc'].includes(status) ? await (provided ?? getSilentLocation()) : null;
    if (dateKey !== todayWib() && selected.effectiveStatus !== 'qc') throw new Error('Tanggal berubah');
    const updated = await saveVisit(selected.order, status, report, location).catch((error) => {
      void refresh();
      throw error;
    });
    if (status === 'otw' && selected.effectiveStatus === 'pending')
      recordVisitTiming('otw', performance.now() - start);
    applySaved(updated);
    setOpened(buildItinerary([updated])[0] ?? null);
    if (status === 'reschedule' && page.current) page.current.scrollTop = 0;
  };
  return (
    <div className="technicianMobilePage">
      {alerts[0] && <VisitAlert key={alerts[0].id} item={alerts[0]} acknowledge={acknowledge} />}
      <div className="visitScroll" ref={page}>
        <div
          className="visitContent"
          onPointerDownCapture={showTouchFeedback}
          onPointerUpCapture={clearTouchFeedback}
          onPointerCancelCapture={clearTouchFeedback}
          onLostPointerCapture={clearTouchFeedback}
        >
          <header className="visitDate">
            <button type="button" aria-label="Hari sebelumnya" disabled={busy} onClick={() => moveDate(-1)}>
              <ChevronLeft size={20} />
            </button>
            <div>
              <h1>{isToday ? 'Jadwal hari ini' : 'Jadwal kunjungan'}</h1>
              <p>{format(selectedDate, 'EEEE, d MMM yyyy', { locale: localeId })}</p>
            </div>
            <button type="button" aria-label="Hari berikutnya" disabled={busy} onClick={() => moveDate(1)}>
              <ChevronRight size={20} />
            </button>
          </header>
          {!isToday && (
            <button
              className="visitSecondary"
              type="button"
              disabled={busy}
              onClick={() =>
                leaveDraft(() => {
                  setOpened(null);
                  setShowMap(false);
                  setSelectedDate(new Date(today + 'T12:00:00'));
                })
              }
            >
              Kembali ke hari ini
            </button>
          )}
          {load === 'error' ? (
            <div role="alert">
              Jadwal belum dapat dimuat. <Button onClick={retry}>Coba lagi</Button>
            </div>
          ) : load === 'loading' ? (
            <p role="status">Memuat jadwal dan absensi…</p>
          ) : (
            <>
              <div className="visitSummary">
                <span className="font-semibold">{visits.length} lokasi</span>
                {attendance === 'error' ? (
                  <p role="alert">
                    Absensi belum terbaca. <Button onClick={retry}>Coba lagi</Button>
                  </p>
                ) : attendance === 'loading' ? (
                  <span>Memuat absensi…</span>
                ) : (
                  <ShiftSummary
                    shift={shiftData}
                    isToday={isToday}
                    saving={isShiftLoading}
                    disabled={stale}
                    onStart={handleStartShift}
                  />
                )}
                <button
                  type="button"
                  aria-label="Perbarui jadwal"
                  className="visitRefresh"
                  disabled={refreshing || busy}
                  onClick={refresh}
                >
                  <RefreshCw size={17} className={refreshing ? 'animate-spin' : ''} />
                </button>
              </div>
              {stale && (
                <p role="alert" className="visitWarning">
                  Jadwal belum terverifikasi. {canWork && active ? 'Kamu tetap bisa mengisi draf. ' : ''}
                  Periksa koneksi sebelum mengubah status.
                </p>
              )}
              {selected ? (
                <VisitCard
                  key={JSON.stringify([scope, selected.order.id, reset])}
                  scope={scope}
                  date={dateKey}
                  techId={techId}
                  offline={stale}
                  templates={templates}
                  visit={selected}
                  count={visits.length}
                  blocked={blocked}
                  changed={changed}
                  canWork={canWork}
                  canContact={canWork || ['done', 'qc'].includes(selected.effectiveStatus)}
                  onGuard={setGuard}
                  onRefresh={refresh}
                  onUpdateStatus={onUpdateStatus}
                  onDiscard={() => selectVisit(changed ? null : selected)}
                  onMap={destination(selected) ? () => openMap(selected) : undefined}
                  openingMap={openingMap}
                  onNext={next && next !== selected ? () => selectVisit(next) : undefined}
                />
              ) : (
                <p className="visitEmpty">Jadwal kosong</p>
              )}
              <VisitList visits={visits} selectedId={selected?.order.id} onSelect={selectVisit} busy={busy} />
              {visits.length > 0 && (
                <button
                  className="visitSecondary"
                  type="button"
                  aria-expanded={showMap}
                  disabled={busy || stale}
                  onClick={() => setShowMap((value) => !value)}
                >
                  <MapIcon size={17} />
                  {showMap ? 'Tutup peta' : 'Tampilkan peta rute'}
                </button>
              )}
              {showMap && <VisitMap visits={visits} />}
              {canNotify && (
                <button
                  type="button"
                  className="visitSecondary"
                  onClick={async () => {
                    try {
                      await Notification.requestPermission();
                      setCanNotify(Notification.permission === 'default');
                    } catch {
                      toast.info('Notifikasi perangkat belum tersedia.');
                    }
                  }}
                >
                  Aktifkan notifikasi
                </button>
              )}
              {canWork && (
                <button
                  className="visitSecondary"
                  type="button"
                  disabled={busy || stale || !!guard}
                  onClick={handleEndShift}
                >
                  {isShiftLoading ? 'Menyimpan…' : 'Akhiri shift'}
                </button>
              )}
              <VisitPerformance />
            </>
          )}
        </div>
      </div>
      {confirmState && (
        <AlertDialog
          open
          onOpenChange={(open) => {
            if (!open) setConfirmState(null);
          }}
        >
          <AlertDialogContent className="technicianMobileConfirmDialog bg-white dark:bg-slate-900 border-none shadow-xl max-w-[90%] rounded-2xl w-[90%] sm:max-w-lg p-6">
            <AlertDialogHeader>
              <AlertDialogTitle className="text-slate-900 dark:text-slate-100 text-lg font-bold">
                {confirmState.title}
              </AlertDialogTitle>
              <AlertDialogDescription className="text-slate-500 text-sm">
                {confirmState.description}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter className="flex flex-row gap-3 mt-4 sm:justify-end">
              <AlertDialogCancel className="flex-1 sm:flex-none mt-0 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 h-10 rounded-xl hover:bg-slate-50 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100 transition-colors">
                Batal
              </AlertDialogCancel>
              <AlertDialogAction
                className={`flex-1 sm:flex-none h-10 rounded-xl font-bold shadow-sm transition-all ${
                  confirmState.isDestructive
                    ? 'bg-red-500 hover:bg-red-600 text-white ring-red-200'
                    : 'bg-blue-600 hover:bg-blue-700 text-white ring-blue-200'
                }`}
                onClick={confirmState.action}
              >
                {confirmState.confirmLabel ?? 'Ya, Lanjutkan'}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
    </div>
  );
}
