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
  pending: 'TERJADWAL',
  otw: 'DI PERJALANAN',
  working: 'PENGERJAAN',
  qc: 'MENUNGGU QC',
  done: 'SELESAI',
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
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const dateKey = format(selectedDate, 'yyyy-MM-dd');
  const {
    orders: serverOrders,
    setOrders: setServerOrders,
    shift: shiftData,
    saveShift,
    saving: isShiftLoading,
    retry,
    load,
    attendance,
    refresh,
    stale,
    refreshing,
  } = useTechnicianDay(techId, dateKey, !!selectedId);

  const visits = useMemo(() => buildItinerary(serverOrders), [serverOrders]);
  const { distance, legs } = useVisitRoutes(visits);
  const selected = visits.find(({ order }) => order.id === selectedId);
  const [confirmState, setConfirmState] = useState<Confirmation | null>(null);
  const { open: isSheetOpen, setOpen: setIsSheetOpen, panel, handle } = useVisitSheet();
  const isToday = isSameDay(selectedDate, new Date());

  async function changeShift(status: 'active' | 'completed') {
    try {
      await saveShift(status);
      toast.success(status === 'active' ? 'Shift Dimulai!' : 'Shift Selesai!');
    } catch {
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

    if (visits.some((visit) => ['otw', 'working', 'processing'].includes(visit.effectiveStatus))) {
      toast.error('Gagal Mengakhiri Shift', {
        description:
          'Masih ada pekerjaan yang statusnya Berjalan (OTW/Working). Harap selesaikan atau Lapor Kendala (Tunda) terlebih dahulu.',
      });
      return;
    }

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
    if (!selected) throw new Error('Kunjungan belum dipilih');
    const location = ['working', 'qc', 'done'].includes(status) ? await getSilentLocation() : null;
    const updated = await saveVisit(selected.order, status, report, location);
    setServerOrders((prev) => prev.map((o) => (o.id === updated.id ? updated : o)));
    if (status === 'reschedule') setSelectedId(null);
    toast.success('Status diperbarui menjadi ' + statusLabels[status]);
  };
  const shiftProps = { shiftData, isToday, isShiftLoading };
  return (
    <div className="technicianMobilePage relative w-full h-full flex flex-col overflow-hidden bg-slate-100 dark:bg-slate-950 font-sans">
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
              <div className="flex justify-end">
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
                onSelect={setSelectedId}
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
          onClose={() => setSelectedId(null)}
          onUpdateStatus={onUpdateStatus}
          onConfirm={setConfirmState}
        />
      )}
    </div>
  );
}
