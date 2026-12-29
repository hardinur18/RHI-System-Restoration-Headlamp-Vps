import { VisitAlert } from './technician/VisitAlert';
import type { Visit } from './technician/visits/visitModel';
import { useVisitRoutes, saveVisit } from './technician/visits/visitService';
import { useState, useMemo } from 'react';
import { format, isSameDay } from 'date-fns';
import { X, ChevronUp } from 'lucide-react';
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
import { mobileIconPlainButton, visitTemplates } from '@/app/pages/technician/visits/visitUi';
import { isTechnicianRole } from '@/app/data/roleHelpers';
import { useTechnicianDay } from './technician/useTechnicianDay';

import { useVisitSheet } from './technician/useVisitSheet';
import { VisitMap } from './technician/visits/VisitMap';
import { VisitList } from './technician/visits/VisitList';
import { StartShiftCard, EndShiftCard } from './technician/visits/ShiftCards';
import { JobDetailSheet } from './technician/visits/JobDetailSheet';
import {
  buildItinerary,
  getSilentLocation,
  type UpdateVisit,
  type Confirmation,
} from './technician/visits/visitModel';

const statusLabels = {
  reschedule: 'JADWAL ULANG',
  otw: 'DI PERJALANAN',
  working: 'PENGERJAAN',
  qc: 'MENUNGGU QC',
};
export function TeknisiMobile() {
  const { currentUser, users } = useMasterData();
  const [selectedDate, setSelectedDate] = useState(() => new Date());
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
      key={techId}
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
  const { waTemplates = [] } = useMasterData();
  const templates = useMemo(() => visitTemplates(waTemplates), [waTemplates]);
  const [opened, setOpened] = useState<Visit | null>(null);
  const [canNotify, setCanNotify] = useState(
    () => 'Notification' in window && Notification.permission === 'default' && !!navigator.serviceWorker,
  );
  const dateKey = format(selectedDate, 'yyyy-MM-dd');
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
  const { distance, legs } = useVisitRoutes(visits);
  const live = visits.find(({ order }) => order.id === opened?.order.id);
  // Allow unrelated edits (e.g. payment) without resetting the local photo form.
  const changed =
    !!opened &&
    (!live ||
      opened.effectiveStatus !== live.effectiveStatus ||
      opened.order.serviceTime !== live.order.serviceTime ||
      opened.order.address !== live.order.address ||
      opened.order.mapsUrl !== live.order.mapsUrl ||
      opened.order.lat !== live.order.lat ||
      opened.order.lng !== live.order.lng ||
      opened.order.customerName !== live.order.customerName ||
      JSON.stringify(opened.order.photos?.after) !== JSON.stringify(live.order.photos?.after));
  const selected = changed ? opened : live;
  const blocked = stale || changed || alerts.some((item) => item.order_id === selected?.order.id);
  async function openMap(order: Visit['order']) {
    if (!/^https?:\/\//i.test(order.mapsUrl || '')) return;
    const tab = window.open('about:blank', '_blank');
    if (tab) tab.opener = null;
    const rows = await refresh();
    const match = rows && buildItinerary(rows).find((v) => v.order.id === order.id)?.order;
    if (!match?.mapsUrl || match.revision !== order.revision || match.mapsUrl !== order.mapsUrl) {
      tab?.close();
      toast.error('Rute belum dibuka. Periksa kembali jadwal terbaru.');
      return;
    }
    if (tab) tab.location.replace(match.mapsUrl);
    else toast.info('Izinkan tab baru untuk membuka Maps.');
  }
  const [confirmState, setConfirmState] = useState<Confirmation | null>(null);
  React.useEffect(() => {
    if (blocked && opened) setConfirmState(null);
  }, [blocked, opened]);
  const { open: isSheetOpen, setOpen: setIsSheetOpen, panel, handle } = useVisitSheet();
  const isToday = isSameDay(selectedDate, new Date());

  async function changeShift(status: 'active' | 'completed') {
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
  const checkShiftActive = () => {
    if (shiftData.status !== 'active') {
      toast.error('Silakan melakukan Absensi Masuk (Mulai Shift) terlebih dahulu untuk memulai pekerjaan.');
      // Scroll to top to show attendance card
      window.scrollTo({ top: 0, behavior: 'smooth' });
      setIsSheetOpen(true);
      return false;
    }
    return true;
  };

  const onUpdateStatus: UpdateVisit = async (status, report = {}) => {
    if (blocked || !selected) throw new Error('Kunjungan belum dipilih');
    const location = ['working', 'qc'].includes(status) ? await getSilentLocation() : null;
    const updated = await saveVisit(selected.order, status, report, location).catch((error) => {
      void refresh();
      throw error;
    });
    applySaved(updated);
    setOpened(buildItinerary([updated])[0] ?? null);
    toast.success('Status diperbarui menjadi ' + statusLabels[status]);
  };
  const shiftProps = { shiftData, isToday, isShiftLoading };
  return (
    <div className="technicianMobilePage relative w-full h-full flex flex-col overflow-hidden bg-slate-100 dark:bg-slate-950 font-sans">
      {alerts[0] && <VisitAlert key={alerts[0].id} item={alerts[0]} acknowledge={acknowledge} />}
      <VisitMap
        visits={visits}
        selectedDate={selectedDate}
        setSelectedDate={setSelectedDate}
        locked={isShiftLoading || !!selected}
        listOpen={isSheetOpen}
        onShowMap={() => setIsSheetOpen(false)}
      />
      <div
        {...panel}
        className="technicianMobileVisitSheet absolute bottom-0 left-0 right-0 z-20 bg-white dark:bg-slate-900 rounded-t-[32px] shadow-[0_-8px_30px_rgba(0,0,0,0.12)] flex flex-col border-t border-slate-100 dark:border-slate-800"
      >
        <div
          {...handle}
          className="technicianMobileSheetHandle w-full flex justify-center pt-3 pb-2 cursor-grab active:cursor-grabbing touch-none z-30 bg-white dark:bg-slate-900 rounded-t-[32px]"
        >
          <div className="w-12 h-1.5 bg-slate-200 rounded-full" />
        </div>

        <div className="technicianMobileSheetHeader px-6 pb-4 flex items-center justify-between bg-white dark:bg-slate-900 z-20">
          <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">Daftar Kunjungan</h2>
          <div className="flex items-center gap-1">
            <div className="flex items-center gap-2 text-xs text-slate-600" role="status">
              {load === 'ready' ? (
                <>
                  <span className="font-bold">{visits.length} Lokasi</span>
                  {distance && <span>{distance}</span>}
                </>
              ) : load === 'loading' ? (
                'Memuat…'
              ) : (
                'Gagal memuat'
              )}
            </div>
            <button
              type="button"
              className={`${mobileIconPlainButton} -mr-2 ${isSheetOpen ? 'text-slate-500 dark:text-slate-400' : 'text-blue-600 dark:text-blue-300'}`}
              onClick={() => setIsSheetOpen(!isSheetOpen)}
              aria-expanded={isSheetOpen}
              aria-label={isSheetOpen ? 'Tutup daftar kunjungan' : 'Buka daftar kunjungan'}
            >
              {isSheetOpen ? <X className="w-5 h-5" /> : <ChevronUp className="w-6 h-6" />}
            </button>
          </div>
        </div>

        <div className="technicianMobileSheetBody flex-1 overflow-y-auto overscroll-y-none px-5 py-2 space-y-4 bg-white dark:bg-slate-900">
          {load === 'error' ? (
            <div role="alert" className="space-y-3 py-6 text-center text-sm">
              <p>Jadwal belum dapat dimuat.</p>
              <Button onClick={retry}>Coba lagi</Button>
            </div>
          ) : load === 'loading' ? (
            <p className="py-6 text-center text-sm">Memuat jadwal dan absensi…</p>
          ) : (
            <>
              {attendance === 'error' ? (
                <div role="alert" className="space-y-2 text-center text-sm">
                  <p>Absensi belum terbaca. Jadwal tetap bisa dilihat.</p>
                  <Button onClick={retry}>Coba lagi</Button>
                </div>
              ) : attendance === 'loading' ? (
                <p className="text-center text-sm">Memuat absensi…</p>
              ) : (
                <StartShiftCard {...shiftProps} onConfirm={handleStartShift} />
              )}
              {stale && (
                <p role="alert" className="text-sm text-amber-800">
                  Jadwal terakhir ditampilkan. Perbarui sebelum melanjutkan.
                </p>
              )}
              <div className="flex items-center justify-end gap-2">
                {canNotify && (
                  <button
                    className="mr-auto min-h-11 text-xs font-medium text-blue-700"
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
                <Button
                  size="sm"
                  className="min-h-11"
                  variant="ghost"
                  onClick={refresh}
                  disabled={refreshing || isShiftLoading}
                >
                  {refreshing ? 'Memperbarui…' : 'Perbarui jadwal'}
                </Button>
              </div>
              <VisitList
                templates={templates}
                visits={visits}
                legs={legs}
                disabled={attendance !== 'ready' || isShiftLoading || stale}
                checkShiftActive={checkShiftActive}
                onSelect={(id) => setOpened(visits.find((v) => v.order.id === id) ?? null)}
                onOpenMap={openMap}
                alerts={alerts}
              />
              <EndShiftCard {...shiftProps} onConfirm={handleEndShift} />

              <div className="h-24" />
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
      {selected && (
        <JobDetailSheet
          templates={templates}
          key={selected.order.id}
          visit={selected}
          onClose={() => {
            setOpened(null);
            void refresh();
          }}
          blocked={blocked}
          changed={changed}
          onRefresh={refresh}
          onUpdateStatus={onUpdateStatus}
          onConfirm={setConfirmState}
        />
      )}
    </div>
  );
}
