import { visitErrorMessage } from './visitService';
import { useState, useEffect } from 'react';
import { Navigation, X, Clock, CheckCircle2, MapPin, Car, AlertTriangle, PenTool, Edit2 } from 'lucide-react';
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
import { VisitContact } from './VisitContact';
import { toast } from 'sonner';
import type { WATemplate } from '../../master-data/data';
import { mobileIconPlainButton } from '@/app/pages/technician/visits/visitUi';
import { VisitPhotos } from '../VisitPhotos';
import { SignatureDialog } from './SignatureDialog';
import { VisitTimeline } from './VisitTimeline';
import { stageOf, type Visit, type UpdateVisit, type Confirmation } from './visitModel';
import { useJobReport } from './useJobReport';

const reportCard =
  'space-y-4 rounded-2xl border border-slate-200 bg-white px-4 pb-4 pt-2 dark:border-slate-700 dark:bg-slate-900';
const reportHeading = 'text-[15px] font-semibold leading-5 text-slate-900 dark:text-slate-100';
const reportHint = 'block text-[13px] leading-5 text-slate-600 dark:text-slate-300';
const reportLabel = 'block text-[13px] font-medium leading-5 text-slate-700 dark:text-slate-200';
const reportCancel = 'min-h-[44px] min-w-[44px] text-[13px] font-medium text-slate-600 dark:text-slate-300';

export function JobDetailSheet({
  templates,
  visit,
  onClose,
  onUpdateStatus,
  onConfirm,
  blocked,
  changed,
  onRefresh,
}: {
  blocked: boolean;
  changed: boolean;
  onRefresh: () => void;
  templates: WATemplate[];
  visit: Visit;
  onClose: () => void;
  onUpdateStatus: UpdateVisit;
  onConfirm: (options: Confirmation) => void;
}) {
  const { order, effectiveStatus } = visit;
  const status = stageOf(effectiveStatus);
  const {
    dirty,
    isUploading,
    preparing,
    setPreparing,
    beforePhotos,
    setBeforePhotos,
    afterPhotos,
    setAfterPhotos,
    signature,
    signaturePreview,
    setSignature,
    note,
    setNote,
    showBeforeUpload,
    setShowBeforeUpload,
    isEditing,
    cancelEditing,
    startEditing,
    handleStartWork,
    handleFinishWork,
    handleSaveEditedPhotos,
  } = useJobReport(order, onUpdateStatus);
  const [isLoading, setIsLoading] = useState(false);
  const busy = isLoading || isUploading || preparing;
  const [showSignaturePad, setShowSignaturePad] = useState(false);
  const [isIssueModalOpen, setIsIssueModalOpen] = useState(false);
  const [issueText, setIssueText] = useState('');
  const [isReschedule, setIsReschedule] = useState(false);
  const [showCloseConfirm, setShowCloseConfirm] = useState(false);

  useEffect(() => {
    if (!dirty && !busy && !issueText.trim()) return;
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = true;
    }
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty, busy, issueText]);

  function handleClose() {
    if (busy) return;
    if (dirty || issueText.trim()) setShowCloseConfirm(true);
    else onClose();
  }
  const handleReportIssue = async () => {
    if (!issueText.trim()) {
      toast.error('Mohon jelaskan kendala');
      return;
    }
    setIsLoading(true);
    try {
      const statusToSet = isReschedule ? 'reschedule' : status === 'otw' ? 'otw' : 'working';
      const issueNote = `[KENDALA${isReschedule ? ' - TUNDA' : ''}]: ${issueText}`;
      await onUpdateStatus(statusToSet, { notes: issueNote });
      setIssueText('');
      setIsReschedule(false);
      setIsIssueModalOpen(false);
      toast.info(isReschedule ? 'Pekerjaan ditunda' : 'Kendala dilaporkan');
    } catch (error) {
      toast.error(visitErrorMessage(error, 'Kendala gagal disimpan. Silakan coba lagi.'));
    } finally {
      setIsLoading(false);
    }
  };

  const startTravel = async () => {
    setIsLoading(true);
    try {
      await onUpdateStatus('otw');
      return true;
    } catch (error) {
      toast.error(visitErrorMessage(error, 'Status gagal disimpan. Silakan coba lagi.'));
    } finally {
      setIsLoading(false);
    }
  };
  return (
    <>
      <div className="absolute inset-0 bg-black/60 z-40" onClick={handleClose} />
      <div
        className="technicianMobileDetailSheet absolute bottom-0 left-0 right-0 z-50 bg-white dark:bg-slate-900 rounded-t-[32px] shadow-2xl flex flex-col max-h-[90%] border-t border-slate-100 dark:border-slate-800"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="w-full flex justify-center pt-3 pb-2 cursor-grab active:cursor-grabbing touch-none z-30 bg-white dark:bg-slate-900 rounded-t-[32px]">
          <div className="w-12 h-1.5 bg-slate-200 rounded-full" />
        </div>

        <div className="px-6 pb-6 overflow-y-auto relative">
          <div className="sticky top-0 z-20 flex items-center justify-between gap-3 bg-white pb-2 dark:bg-slate-900">
            <div className="min-w-0">
              <div className="mb-1 flex items-center gap-1.5 text-[13px] font-medium tabular-nums text-slate-600 dark:text-slate-300">
                <Clock className="size-4" aria-hidden="true" />
                {order.serviceTime}
              </div>
              <h2 className="truncate text-[17px] font-bold leading-6 text-slate-900 dark:text-slate-100">
                {order.customerName}
              </h2>
            </div>
            <button
              type="button"
              onClick={handleClose}
              className={`${mobileIconPlainButton} -mr-2 min-h-[44px] min-w-[44px] shrink-0`}
              aria-label="Tutup detail pekerjaan"
            >
              <X className="size-5" />
            </button>
          </div>
          {blocked && (
            <div
              role="alert"
              className="sticky top-12 z-20 mb-3 rounded-xl bg-amber-100 p-3 text-sm text-amber-950"
            >
              {changed
                ? 'Kunjungan berubah atau keluar dari jadwal. Isian tetap ada sampai kamu menutup detail.'
                : 'Periksa koneksi dan konfirmasi perubahan jadwal sebelum melanjutkan.'}
              <button className="block min-h-11 font-semibold" onClick={changed ? handleClose : onRefresh}>
                {changed ? 'Kembali ke jadwal' : 'Periksa ulang'}
              </button>
            </div>
          )}
          <div className="mb-4 space-y-2 border-b border-slate-100 pb-4 dark:border-slate-800">
            {!blocked && <VisitContact order={order} templates={templates} />}
            <div className="flex items-center gap-2 text-sm text-slate-600 dark:text-slate-300">
              <Car className="size-4 shrink-0 text-blue-600" />
              <span className="font-medium capitalize">{order.vehicleType || '-'}</span>
            </div>
            <p className="text-sm text-slate-500 line-clamp-2">{order.address}</p>
          </div>

          {!showBeforeUpload && !isEditing && <VisitTimeline status={status} />}
          <fieldset className="space-y-3 min-w-0" disabled={blocked}>
            {status === 'otw' && !showBeforeUpload && (
              <button
                type="button"
                className="min-h-11 text-sm font-medium text-red-700"
                disabled={busy}
                onClick={() => setIsIssueModalOpen(true)}
              >
                Lapor kendala
              </button>
            )}
            {status === 'pending' && (
              <Button
                className="w-full h-12 bg-blue-600 hover:bg-blue-700 text-white font-bold rounded-xl shadow-lg shadow-blue-200"
                onClick={() => {
                  onConfirm({
                    title: 'Mulai Perjalanan?',
                    description:
                      "Status akan berubah menjadi 'DI PERJALANAN' dan Google Maps akan dibuka. Siap menuju tempat customer dan hati-hati di jalan.",
                    action: async () => {
                      const destination = visit.point
                        ? visit.point.lat + ',' + visit.point.lng
                        : encodeURIComponent(order.address || '');
                      const url = /^https?:\/\//i.test(order.mapsUrl || '')
                        ? order.mapsUrl
                        : destination
                          ? 'https://www.google.com/maps/dir/?api=1&destination=' + destination
                          : null;
                      // Reserve the tab during the tap on iOS, but wait for the assignment check.
                      const tab = url ? window.open('about:blank', '_blank') : null;
                      if (tab) tab.opener = null;
                      if (!(await startTravel())) {
                        tab?.close();
                        return;
                      }
                      if (tab && url) tab.location.replace(url);
                      else
                        toast.info(url ? 'Ketuk tautan Maps untuk membuka rute.' : 'Lokasi tidak tersedia.');
                    },
                  });
                }}
                disabled={isLoading}
              >
                <Navigation className="w-4 h-4 mr-2" />
                {isLoading ? 'Menyimpan...' : 'OTW JALAN'}
              </Button>
            )}

            {status === 'otw' && !showBeforeUpload && (
              <Button
                className="w-full h-12 bg-blue-600 hover:bg-blue-700 text-white font-bold rounded-xl shadow-lg shadow-blue-200"
                onClick={() => setShowBeforeUpload(true)}
                disabled={isLoading}
              >
                <MapPin className="w-4 h-4 mr-2" />
                {isLoading ? 'Menyimpan...' : 'Sampai & mulai kerja'}
              </Button>
            )}

            {status === 'otw' && showBeforeUpload && (
              <div className={reportCard}>
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <h3 className={reportHeading}>Foto sebelum kerja</h3>
                    <button type="button" className={reportCancel} onClick={handleClose} disabled={busy}>
                      Batal
                    </button>
                  </div>
                  <span className={reportHint}>Ambil 1–2 foto kondisi kendaraan.</span>
                </div>
                <VisitPhotos
                  photos={beforePhotos}
                  setPhotos={setBeforePhotos}
                  busy={busy}
                  setPreparing={setPreparing}
                />
                <Button fullWidth onClick={handleStartWork} disabled={busy || !beforePhotos.some(Boolean)}>
                  {isUploading ? 'Mengunggah foto…' : 'Mulai pengerjaan'}
                </Button>
              </div>
            )}

            {(status === 'working' || isEditing) && (
              <div className={reportCard}>
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-x-2">
                    <h3 className={reportHeading}>{isEditing ? 'Ubah foto bukti' : 'Foto hasil kerja'}</h3>
                    {isEditing ? (
                      <button type="button" className={reportCancel} disabled={busy} onClick={cancelEditing}>
                        Batal
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="inline-flex min-h-[44px] items-center gap-1.5 text-[13px] font-medium text-red-700 dark:text-red-300"
                        disabled={busy}
                        onClick={() => setIsIssueModalOpen(true)}
                      >
                        <AlertTriangle className="size-4" aria-hidden="true" />
                        Lapor kendala
                      </button>
                    )}
                  </div>
                  <span className={reportHint}>
                    {isEditing
                      ? 'Hapus foto yang ingin diganti. Simpan 2 foto.'
                      : 'Ambil 2 foto setelah pengerjaan.'}
                  </span>
                </div>
                <VisitPhotos
                  photos={afterPhotos}
                  setPhotos={setAfterPhotos}
                  busy={busy}
                  setPreparing={setPreparing}
                />

                {!isEditing && (
                  <>
                    <div className="space-y-2">
                      <label className={reportLabel} htmlFor="visit-report-note">
                        Catatan teknisi (opsional)
                      </label>
                      <textarea
                        id="visit-report-note"
                        className="w-full text-[16px] p-3 rounded-xl border border-slate-200 focus:outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100 min-h-[80px] dark:border-slate-700"
                        placeholder="Tambahkan catatan pengerjaan"
                        value={note}
                        onChange={(e) => setNote(e.target.value)}
                      />
                    </div>

                    <div className="space-y-2">
                      <span className={reportLabel}>Tanda tangan pelanggan</span>
                      <button
                        type="button"
                        disabled={busy}
                        aria-label={signature ? 'Ubah tanda tangan' : 'Buat tanda tangan'}
                        className="w-full h-24 rounded-xl border border-slate-200 bg-white flex items-center justify-center cursor-pointer hover:border-blue-300 transition-colors overflow-hidden relative"
                        onClick={() => {
                          if (!busy) setShowSignaturePad(true);
                        }}
                      >
                        {signature ? (
                          <img
                            src={signaturePreview}
                            alt="Signature"
                            className="w-full h-full object-contain p-2"
                          />
                        ) : (
                          <span className="flex flex-col items-center text-slate-600">
                            <PenTool className="w-5 h-5 mb-1" />
                            <span className="text-[13px] font-medium">Ketuk untuk tanda tangan</span>
                          </span>
                        )}
                      </button>
                    </div>

                    <Button
                      variant="success"
                      fullWidth
                      onClick={handleFinishWork}
                      disabled={busy || afterPhotos.filter(Boolean).length < 2 || !signature}
                    >
                      {isUploading ? 'Menyimpan laporan…' : 'Kirim untuk QC'}
                    </Button>
                  </>
                )}

                {isEditing && (
                  <Button
                    fullWidth
                    onClick={handleSaveEditedPhotos}
                    disabled={busy || afterPhotos.filter(Boolean).length < 2}
                  >
                    {isUploading ? 'Menyimpan…' : 'Simpan perubahan'}
                  </Button>
                )}
              </div>
            )}

            {(status === 'qc' || status === 'done') && !isEditing && (
              <div className="space-y-4">
                <div className="p-4 bg-emerald-50 rounded-xl border border-emerald-100 text-center">
                  <div className="flex justify-center mb-2">
                    <div className="w-12 h-12 rounded-full bg-emerald-100 flex items-center justify-center">
                      <CheckCircle2 className="w-6 h-6 text-emerald-600" />
                    </div>
                  </div>
                  <h3 className="font-bold text-emerald-700 text-lg mb-1">
                    {status === 'qc' ? 'Menunggu QC' : 'Pekerjaan Selesai'}
                  </h3>
                  <p className="text-xs text-emerald-600 mb-0">
                    {status === 'qc'
                      ? 'Laporan terkirim. Kamu bisa lanjut ke kunjungan berikutnya.'
                      : 'Kunjungan sudah selesai.'}
                  </p>
                </div>

                {status === 'qc' && order.payload?.qcReview?.decision === 'correction' && (
                  <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900 break-words">
                    <strong>Perbaikan dari PIC</strong>
                    <br />
                    {order.payload.qcReview.note}
                  </p>
                )}
                {status === 'qc' && (
                  <Button
                    variant="outline"
                    className="w-full h-10 border-slate-200 text-slate-600 font-medium"
                    onClick={startEditing}
                  >
                    <Edit2 className="w-4 h-4 mr-2" />
                    Edit Foto Bukti
                  </Button>
                )}
              </div>
            )}
          </fieldset>

          <div className="h-8" />
        </div>
      </div>

      {showSignaturePad && (
        <SignatureDialog onSave={setSignature} onClose={() => setShowSignaturePad(false)} />
      )}
      {/* Issue Modal */}
      <AlertDialog open={isIssueModalOpen} onOpenChange={setIsIssueModalOpen}>
        <AlertDialogContent className="technicianMobileConfirmDialog bg-white dark:bg-slate-900 border-none shadow-xl max-w-[90%] rounded-2xl p-6 z-[70]">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-red-600 flex items-center gap-2">
              <AlertTriangle className="w-5 h-5" />
              Lapor Kendala
            </AlertDialogTitle>
            <AlertDialogDescription>
              Jelaskan kendala yang terjadi di lapangan. Centang jadwal ulang jika kunjungan harus ditunda.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="py-4 space-y-4">
            <textarea
              className="w-full h-24 p-3 rounded-xl border border-slate-200 text-sm focus:ring-2 focus:ring-red-100 focus:border-red-200 outline-none resize-none"
              placeholder="Deskripsi kendala..."
              value={issueText}
              onChange={(e) => setIssueText(e.target.value)}
            />
            <div className="flex items-center gap-3 px-1">
              <input
                type="checkbox"
                id="reschedule_check"
                className="w-4 h-4 text-red-600 rounded border-gray-300 focus:ring-red-500"
                checked={isReschedule}
                onChange={(e) => setIsReschedule(e.target.checked)}
              />
              <label
                htmlFor="reschedule_check"
                className="text-sm text-slate-700 font-medium cursor-pointer select-none"
              >
                Jadwal ulang dan teruskan ke CS
              </label>
            </div>
          </div>
          <AlertDialogFooter className="flex gap-2">
            <AlertDialogCancel className="mt-0 border-slate-200 text-slate-600 h-10 rounded-xl">
              Batal
            </AlertDialogCancel>
            <AlertDialogAction
              variant="danger"
              className="bg-red-600 hover:bg-red-700 text-white h-10 rounded-xl"
              disabled={blocked || busy || !issueText.trim()}
              onClick={(event) => {
                event.preventDefault();
                void handleReportIssue();
              }}
            >
              Kirim Laporan
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Close Confirmation Modal */}
      <AlertDialog open={showCloseConfirm} onOpenChange={setShowCloseConfirm}>
        <AlertDialogContent className="technicianMobileConfirmDialog bg-white dark:bg-slate-900 border-none shadow-xl max-w-[80%] rounded-2xl p-6 z-[70]">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-slate-900 font-bold">Batalkan Proses?</AlertDialogTitle>
            <AlertDialogDescription className="text-slate-500">
              Data yang Anda masukkan (foto/teks) akan hilang jika Anda keluar sekarang.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="flex flex-col sm:flex-row gap-2 mt-2">
            <AlertDialogCancel
              className="w-full sm:w-auto border-slate-200 mt-0 h-10 rounded-xl"
              onClick={() => setShowCloseConfirm(false)}
            >
              Kembali Kerja
            </AlertDialogCancel>
            <AlertDialogAction
              variant="danger"
              className="w-full sm:w-auto bg-red-600 hover:bg-red-700 text-white h-10 rounded-xl"
              onClick={() => {
                setShowCloseConfirm(false);
                onClose();
              }}
            >
              Keluar & Hapus
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
