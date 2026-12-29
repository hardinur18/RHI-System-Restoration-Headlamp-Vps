import { draftKey } from './visitDraft';
import { useState, useEffect, useLayoutEffect } from 'react';
import { Navigation, Clock, ChevronDown, MapPin, Car, AlertTriangle, Edit2 } from 'lucide-react';
import { toast } from 'sonner';
import type { WATemplate } from '../../master-data/data';
import { VisitPhotos } from '../VisitPhotos';
import { visitErrorMessage } from './visitService';
import { VisitContact } from './VisitContact';
import { stageLabels } from './VisitList';
import { SignaturePad } from './SignaturePad';
import { stageOf, type Visit, type UpdateVisit } from './visitModel';
import { useJobReport } from './useJobReport';

export function VisitCard({
  templates,
  scope,
  date,
  techId,
  offline,
  visit,
  count,
  blocked,
  changed,
  canWork,
  canContact,
  onRefresh,
  onGuard,
  onDiscard,
  onUpdateStatus,
  onMap,
  openingMap,
  onNext,
}: {
  templates: WATemplate[];
  scope: string;
  date: string;
  techId: string;
  offline: boolean;
  visit: Visit;
  count: number;
  blocked: boolean;
  changed: boolean;
  canWork: boolean;
  canContact: boolean;
  onRefresh: () => void;
  onGuard: (guard: 'busy' | 'draft' | null) => void;
  onDiscard: () => void;
  onUpdateStatus: UpdateVisit;
  onMap?: () => void;
  openingMap: boolean;
  onNext?: () => void;
}) {
  const { order, effectiveStatus } = visit;
  const status = stageOf(effectiveStatus);
  const {
    dirty,
    progress,
    errorMessage,
    isUploading,
    preparing,
    setPreparing,
    form,
    patch,
    resetReport,
    queued,
    storage,
    loading,
    retry,
    cancelQueue,
    issueOpen,
    setIssueOpen,
    reportStep,
    setReportStep,
    setBeforePhotos,
    setAfterPhotos,
    signaturePreview,
    showBeforeUpload,
    setShowBeforeUpload,
    cancelEditing,
    startEditing,
    handleStartWork,
    handleFinishWork,
    handleSaveEditedPhotos,
  } = useJobReport({
    order,
    stage: status,
    draftId: draftKey(scope, order),
    scope,
    techId,
    date,
    offline,
    blocked,
    canWork,
    onUpdateStatus,
    onRefresh,
  });
  const {
    before: beforePhotos,
    after: afterPhotos,
    signature,
    editing: isEditing,
    issueText,
    isReschedule,
    note,
  } = form;
  const allowOffline = !blocked && canWork && ['otw', 'working', 'qc'].includes(status);
  useEffect(() => {
    const sync = () => {
      window.dispatchEvent(new Event('rhi:visit-editor'));
    };
    sync();
    return sync;
  }, [allowOffline]);
  const [isLoading, setIsLoading] = useState(false);
  const busy = isLoading || isUploading || preparing || loading;
  const [details, setDetails] = useState(false);
  const [failure, setFailure] = useState('');
  const draft = dirty || isEditing || issueOpen || !!issueText.trim() || reportStep === 'sign';
  const editing = showBeforeUpload || status === 'working' || isEditing;
  const showPhotos = editing && (status !== 'working' || reportStep === 'photos');
  const photoCount = afterPhotos.filter(Boolean).length;
  const guard = busy ? 'busy' : draft ? 'draft' : null;

  useLayoutEffect(() => {
    onGuard(guard);
  }, [guard, onGuard]);
  useEffect(() => {
    if (!guard) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = true;
    };
    const leave = (event: Event) => {
      if (
        guard === 'busy' ||
        (storage !== 'saved' && !window.confirm('Keluar dari jadwal? Isian yang belum dikirim akan hilang.'))
      ) {
        event.preventDefault();
      }
    };
    window.addEventListener('beforeunload', warn);
    window.addEventListener('rhi:leave-visits', leave);
    return () => {
      window.removeEventListener('beforeunload', warn);
      window.removeEventListener('rhi:leave-visits', leave);
    };
  }, [guard, storage]);

  async function travelOrReport(issue = false) {
    if (busy || blocked || offline || !canWork) return;
    setIsLoading(true);
    setFailure('');
    try {
      if (!issue) {
        await onUpdateStatus('otw');
        return;
      }
      const target = isReschedule ? 'reschedule' : status === 'otw' ? 'otw' : 'working';
      await onUpdateStatus(target, {
        notes: '[KENDALA' + (isReschedule ? ' - TUNDA' : '') + ']: ' + issueText.trim(),
      });
      if (isReschedule) resetReport();
      else patch({ issueText: '', isReschedule: false });
      setIssueOpen(false);
      toast.info(isReschedule ? 'Pekerjaan ditunda' : 'Kendala dilaporkan');
    } catch (error) {
      setFailure(visitErrorMessage(error, 'Belum tersimpan. Periksa koneksi lalu coba lagi.'));
    } finally {
      setIsLoading(false);
    }
  }

  return (
    <section
      data-visit-offline-editor={allowOffline ? '' : undefined}
      className="visitCard"
      aria-label="Kunjungan terpilih"
    >
      <div className="visitMeta">
        <time>
          <Clock size={15} />
          {order.serviceTime || '—'}
        </time>
        {!changed && (
          <span>
            {visit.orderIndex} dari {count}
          </span>
        )}
        <span role="status" className="visitStage" data-stage={status}>
          {changed ? 'Jadwal berubah' : stageLabels[status]}
        </span>
      </div>
      <div className="visitTitle">
        <h2>{order.customerName}</h2>
        {editing && !issueOpen && reportStep !== 'sign' && (
          <button
            className="visitLink"
            type="button"
            disabled={busy || blocked}
            onClick={() => setDetails(!details)}
            aria-expanded={details}
          >
            {details ? 'Tutup detail' : 'Alamat & kontak'} <ChevronDown size={15} />
          </button>
        )}
      </div>
      {blocked && (
        <div role="alert" className="visitWarning">
          {changed
            ? 'Kunjungan berubah atau keluar dari jadwal. Isian lama tidak bisa dikirim.'
            : 'Periksa koneksi dan konfirmasi perubahan jadwal sebelum melanjutkan.'}
          <button type="button" disabled={busy} onClick={changed ? onDiscard : onRefresh}>
            {changed ? 'Kembali ke jadwal' : 'Periksa ulang'}
          </button>
        </div>
      )}
      {queued && !blocked ? (
        <div role="status" className="visitWarning">
          {isUploading
            ? progress
            : !canWork
              ? 'Antrean tertahan. Periksa tanggal dan shift aktif.'
              : 'Laporan tersimpan di HP. Buka jadwal ini saat online untuk mengirim otomatis.'}
          {!offline && canWork && (
            <button type="button" disabled={busy} onClick={retry}>
              Coba sekarang
            </button>
          )}
          <button type="button" disabled={busy} onClick={cancelQueue}>
            Batalkan antrean
          </button>
        </div>
      ) : (
        dirty &&
        !blocked && (
          <p
            role="status"
            className={
              storage === 'unavailable' ? 'visitWarning' : 'text-xs text-slate-500 dark:text-slate-300'
            }
          >
            {storage === 'saved'
              ? 'Draf tersimpan di HP hingga 24 jam'
              : storage === 'unavailable'
                ? 'Draf belum tersimpan. Jangan tutup halaman ini.'
                : 'Menyimpan draf…'}
          </p>
        )
      )}
      <fieldset className="min-w-0" disabled={blocked || openingMap || !!queued || loading}>
        {(!editing || details) && !issueOpen && (
          <div className="visitInfo">
            <p>
              <Car size={16} />
              {[order.vehicleType, order.serviceType].filter(Boolean).join(' · ') || 'Kendaraan belum diisi'}
            </p>
            <p>
              <MapPin size={16} />
              {order.address || 'Alamat belum tersedia'}
            </p>
            <div className="visitLinks">
              <button
                className="visitContact"
                type="button"
                disabled={busy || offline || !onMap}
                onClick={onMap}
              >
                <Navigation size={16} />
                {openingMap ? 'Memeriksa…' : 'Buka Maps'}
              </button>
              <VisitContact order={order} templates={templates} disabled={!canContact || offline || busy} />
            </div>
          </div>
        )}

        {(failure || errorMessage) && (
          <p className="visitWarning" role="alert">
            {failure || errorMessage}
          </p>
        )}
        {progress && (
          <span role="status" className="sr-only">
            {progress}
          </span>
        )}
        {issueOpen ? (
          <div className="visitForm">
            <label htmlFor="visit-issue">Lapor kendala</label>
            <textarea
              id="visit-issue"
              placeholder="Jelaskan kendala di lokasi"
              rows={3}
              disabled={busy}
              value={issueText}
              onChange={(e) => patch({ issueText: e.target.value })}
            />
            <label className="flex items-center gap-2 min-h-11">
              <input
                type="checkbox"
                className="size-5"
                checked={isReschedule}
                disabled={busy}
                onChange={(e) => patch({ isReschedule: e.target.checked })}
              />{' '}
              Jadwal ulang dan teruskan ke CS
            </label>
            {isReschedule && dirty && (
              <p className="visitWarning">Jika ditunda, foto dan isian yang belum dikirim akan dihapus.</p>
            )}
            <div className="visitActions">
              <button
                className="visitLink"
                type="button"
                disabled={busy}
                onClick={() => {
                  setIssueOpen(false);
                  patch({ issueText: '', isReschedule: false });
                }}
              >
                Batal
              </button>
              <button
                className="visitPrimary"
                type="button"
                disabled={busy || offline || !issueText.trim()}
                onClick={() => travelOrReport(true)}
              >
                {busy ? 'Mengirim…' : 'Kirim laporan'}
              </button>
            </div>
          </div>
        ) : status === 'pending' ? (
          canWork && (
            <button className="visitPrimary" disabled={busy || offline} onClick={() => travelOrReport()}>
              <Navigation size={18} />
              {isLoading ? 'Menyimpan OTW…' : 'Mulai OTW'}
            </button>
          )
        ) : status === 'otw' && !showBeforeUpload ? (
          <button
            className="visitPrimary"
            disabled={busy || !canWork}
            onClick={() => {
              setFailure('');
              setShowBeforeUpload(true);
            }}
          >
            <MapPin size={18} />
            Sudah sampai
          </button>
        ) : showPhotos ? (
          <div className="visitForm">
            <h3>
              {showBeforeUpload ? 'Foto sebelum kerja' : isEditing ? 'Ubah foto bukti' : 'Foto hasil kerja'}
            </h3>
            <p>
              {showBeforeUpload
                ? 'Ambil minimal 1 foto sebelum pengerjaan.'
                : isEditing
                  ? 'Hapus foto yang ingin diganti. Simpan 2 foto.'
                  : 'Ambil 2 foto setelah pengerjaan.'}
            </p>
            <VisitPhotos
              photos={showBeforeUpload ? beforePhotos : afterPhotos}
              setPhotos={showBeforeUpload ? setBeforePhotos : setAfterPhotos}
              busy={busy || (!canWork && !isEditing)}
              setPreparing={setPreparing}
            />
            <div className="visitActions">
              {(showBeforeUpload || isEditing || dirty) && (
                <button
                  type="button"
                  className="visitLink"
                  disabled={busy}
                  onClick={() =>
                    dirty ? onDiscard() : isEditing ? cancelEditing() : setShowBeforeUpload(false)
                  }
                >
                  Batal
                </button>
              )}
              {showBeforeUpload ? (
                <button
                  className="visitPrimary"
                  disabled={busy || offline || !canWork || !beforePhotos.some(Boolean)}
                  onClick={handleStartWork}
                >
                  {progress || 'Mulai pengerjaan'}
                </button>
              ) : isEditing ? (
                <button
                  className="visitPrimary"
                  disabled={busy || (offline && !canWork) || photoCount < 2}
                  onClick={handleSaveEditedPhotos}
                >
                  {progress || (offline ? 'Antrekan perubahan' : 'Simpan perubahan')}
                </button>
              ) : (
                <button
                  className="visitPrimary"
                  disabled={busy || !canWork || photoCount < 2}
                  onClick={() => {
                    setDetails(false);
                    setReportStep(signature ? 'review' : 'sign');
                  }}
                >
                  {signature ? 'Periksa laporan' : 'Tanda tangan pelanggan'}
                </button>
              )}
            </div>
          </div>
        ) : status === 'working' ? (
          <div className="visitForm">
            {reportStep === 'sign' ? (
              <SignaturePad
                onSave={(blob) => {
                  patch({ signature: blob });
                  setReportStep('review');
                }}
                onClose={() => setReportStep(signature ? 'review' : 'photos')}
              />
            ) : (
              <>
                <h3>Periksa laporan</h3>
                <div className="flex items-center justify-between">
                  <span>2 foto hasil kerja</span>
                  <button
                    type="button"
                    disabled={busy}
                    className="visitLink"
                    onClick={() => setReportStep('photos')}
                  >
                    Periksa foto
                  </button>
                </div>
                <button
                  type="button"
                  disabled={busy}
                  className="visitSignaturePreview"
                  onClick={() => setReportStep('sign')}
                >
                  <img src={signaturePreview} alt="Signature" />
                  Ubah tanda tangan
                </button>
                <details>
                  <summary>Catatan teknisi (opsional)</summary>
                  <textarea
                    rows={2}
                    aria-label="Catatan teknisi"
                    disabled={busy}
                    value={note}
                    onChange={(e) => patch({ note: e.target.value })}
                  />
                </details>
                <div className="visitActions">
                  <button
                    className="visitPrimary"
                    disabled={busy || !canWork || photoCount < 2 || !signature}
                    onClick={handleFinishWork}
                  >
                    {progress || (offline ? 'Antrekan laporan' : 'Kirim untuk QC')}
                  </button>
                </div>
              </>
            )}
          </div>
        ) : (
          <div className="visitForm">
            {status === 'qc' && order.payload?.qcReview?.decision === 'correction' ? (
              <p className="visitWarning">
                <strong>Perbaikan dari PIC</strong>
                <br />
                {order.payload.qcReview.note}
              </p>
            ) : (
              <p>
                {status === 'qc'
                  ? 'Laporan terkirim. Kamu bisa lanjut tanpa menunggu QC.'
                  : 'Kunjungan sudah selesai.'}
              </p>
            )}
            {onNext && (
              <button className="visitPrimary" disabled={busy} onClick={onNext}>
                Lihat kunjungan berikutnya
              </button>
            )}
            {status === 'qc' && (
              <button className="visitLink" disabled={busy} onClick={startEditing}>
                <Edit2 size={15} />
                Edit Foto Bukti
              </button>
            )}
          </div>
        )}
        {canWork && !issueOpen && (status === 'otw' || status === 'working') && reportStep !== 'sign' && (
          <button
            className="visitLink text-red-700 dark:text-red-300"
            type="button"
            disabled={busy}
            onClick={() => {
              setIssueOpen(true);
              setFailure('');
            }}
          >
            <AlertTriangle size={15} />
            Lapor kendala
          </button>
        )}
      </fieldset>
    </section>
  );
}
