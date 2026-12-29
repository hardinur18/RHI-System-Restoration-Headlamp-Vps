import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { getSilentLocation, type TechnicianOrder, type UpdateVisit } from './visitModel';
import { UnconfirmedVisit, verifyQueuedVisit, visitErrorMessage } from './visitService';
import { submitVisitPhotos, clearUnusedUploads, type PartialUploads } from './visitMedia';
import {
  deleteDraft,
  emptyReport,
  readDraft,
  writeDraft,
  type PendingReport,
  type ReportForm,
} from './visitDraft';
import { todayWib } from './visitClock';
import { recordVisitTiming } from './VisitPerformance';

type Kind = 'start' | 'finish' | 'edit';
type Context = {
  order: TechnicianOrder;
  stage: string;
  draftId: string;
  scope: string;
  techId: string;
  date: string;
  offline: boolean;
  blocked: boolean;
  canWork: boolean;
  onUpdateStatus: UpdateVisit;
  onRefresh: () => void;
};

function retryable(error: unknown) {
  if (error instanceof UnconfirmedVisit || error instanceof TypeError) return true;
  if (!(error instanceof Error)) return false;
  const status = (error as Error & { status?: number }).status;
  return (
    error.name === 'AbortError' ||
    (error.name === 'ApiClientError' && (!status || status === 408 || status === 429 || status >= 500))
  );
}

export function useJobReport(context: Context) {
  const { order, stage, scope, draftId, date, techId, offline, blocked, canWork, onUpdateStatus, onRefresh } =
    context;
  const [form, setForm] = useState<ReportForm>(emptyReport);
  const lastForm = useRef(form);
  const [showBeforeUpload, setShowBeforeUpload] = useState(false);
  const [reportStep, setReportStep] = useState<'photos' | 'review' | 'sign'>('photos');
  const [issueOpen, setIssueOpen] = useState(false);
  const [queued, setQueued] = useState<PendingReport>();
  const [errorMessage, setErrorMessage] = useState('');
  const [progress, setProgress] = useState('');
  const [preparing, setPreparing] = useState(false);
  const [signaturePreview, setSignaturePreview] = useState<string>();
  const [storage, setStorage] = useState<'loading' | 'saved' | 'saving' | 'unavailable' | 'empty'>('loading');
  const partial = useRef<PartialUploads>(new Map());
  const submitting = useRef(false);
  const mounted = useRef(true);
  const latest = useRef(context);
  latest.current = context;
  const sequence = useRef(0);
  const [retryAt, setRetryAt] = useState(0);
  const attempts = useRef(0);
  const { before, after, signature, editing, note, issueText, isReschedule } = form;
  const dirty =
    before.some(Boolean) ||
    after.some(Boolean) ||
    !!note ||
    !!signature ||
    editing ||
    !!issueText ||
    isReschedule;
  const loading = storage === 'loading' && stage !== 'pending' && stage !== 'done';

  useEffect(() => {
    mounted.current = true;
    let disposed = false;
    const uploads = partial.current;
    const needsDraft = latest.current.stage !== 'pending' && latest.current.stage !== 'done';
    (needsDraft ? readDraft(draftId) : Promise.resolve(undefined))
      .then((saved) => {
        if (disposed) return;
        if (!saved) {
          setStorage('empty');
          return;
        }
        const current = latest.current;
        if (saved.revision !== current.order.revision || saved.stage !== current.stage) {
          setStorage('empty');
          setErrorMessage('Pesanan berubah. Draf lama tidak dikirim. Periksa status terbaru.');
          return;
        }
        lastForm.current = saved.form;
        setForm(saved.form);
        setShowBeforeUpload(saved.form.before.some(Boolean));
        if (saved.form.signature) setReportStep('review');
        setIssueOpen(!!saved.form.issueText || saved.form.isReschedule);
        setQueued(saved.pending);
        setStorage('saved');
      })
      .catch(() => {
        if (!disposed) setStorage('unavailable');
      });
    return () => {
      disposed = true;
      mounted.current = false;
      if (!submitting.current) clearUnusedUploads(order.id, uploads, []);
    };
  }, [draftId, order.id]);

  useEffect(() => {
    if (!signature) {
      setSignaturePreview(undefined);
      return;
    }
    const src = URL.createObjectURL(signature);
    setSignaturePreview(src);
    return () => URL.revokeObjectURL(src);
  }, [signature]);

  useEffect(() => {
    clearUnusedUploads(order.id, partial.current, [...before, ...after]);
  }, [order.id, before, after]);

  // Save only local report fields. No customer profile or login credentials in IndexedDB.
  async function persist(pending?: PendingReport) {
    const version = ++sequence.current;
    setStorage('saving');
    try {
      await writeDraft({
        key: draftId,
        revision: order.revision,
        stage,
        form,
        pending,
        queuedFor: pending ? scope : undefined,
        savedAt: Date.now(),
      });
      if (version === sequence.current) setStorage('saved');
      return true;
    } catch {
      if (version === sequence.current) setStorage('unavailable');
      return false;
    }
  }

  useLayoutEffect(() => {
    if (loading || lastForm.current === form) return;
    lastForm.current = form;
    if (dirty) void persist();
    else void clearSaved();
  }, [form, loading]);

  async function clearSaved() {
    const version = ++sequence.current;
    try {
      await deleteDraft(draftId);
      if (version === sequence.current) setStorage('empty');
    } catch {
      if (version === sequence.current) setStorage('unavailable');
    }
  }
  function resetReport() {
    setForm(emptyReport);
    setShowBeforeUpload(false);
    setIssueOpen(false);
    setQueued(undefined);
    setReportStep('photos');
    setErrorMessage('');
  }
  function patch(fields: Partial<ReportForm>) {
    setForm((current) => ({ ...current, ...fields }));
  }

  async function send(kind: Kind, retry?: PendingReport) {
    if (submitting.current || blocked || loading || (kind !== 'edit' && !canWork)) return;
    const photos = (kind === 'start' ? before : after).filter(Boolean);
    if (photos.length < (kind === 'start' ? 1 : 2) || (kind === 'finish' && !signature)) return;
    if (kind === 'start' && offline) {
      setErrorMessage('Mulai pengerjaan memerlukan koneksi. Foto tetap di draf.');
      return;
    }
    submitting.current = true;
    setErrorMessage('');
    setProgress(retry ? 'Memeriksa jadwal…' : 'Menyiapkan unggahan…');
    const start = performance.now();
    const location = retry
      ? Promise.resolve(retry.location)
      : offline
        ? Promise.resolve(null)
        : getSilentLocation();
    const request: PendingReport | undefined =
      kind === 'start'
        ? undefined
        : (retry ?? {
            kind,
            location: null,
            requestedAt: Date.now(),
          });
    const valid = () =>
      mounted.current &&
      !latest.current.blocked &&
      latest.current.order.revision === order.revision &&
      latest.current.order.id === order.id &&
      (kind === 'edit' || (latest.current.canWork && todayWib() === date));
    try {
      if (retry) {
        const stored = await readDraft(draftId);
        if (!valid()) return;
        if (
          stored?.pending?.requestedAt !== retry.requestedAt ||
          Date.now() - retry.requestedAt >= 86400000
        ) {
          setQueued(undefined);
          setErrorMessage('Antrean sudah berubah atau kedaluwarsa. Periksa kembali jadwal.');
          onRefresh();
          return;
        }
        if (!(await verifyQueuedVisit(order, date, techId))) {
          setQueued(undefined);
          await persist();
          setErrorMessage(
            'Antrean dihentikan. Periksa jadwal, penugasan, dan absensi sebelum mengirim lagi.',
          );
          onRefresh();
          return;
        }
      } else if (request) {
        // Commit the intent before uploading so a killed tab can recover it.
        const ok = await persist(request);
        if (!ok && offline) {
          setErrorMessage('Antrean gagal disimpan. Jangan tutup halaman ini.');
          return;
        }
      }
      if (!valid()) {
        if (request && mounted.current) {
          setQueued(undefined);
          await persist();
          setErrorMessage('Jadwal berubah. Periksa kembali sebelum mengirim laporan.');
        }
        return;
      }
      if ((offline || latest.current.offline) && request) {
        setQueued(request);
        setRetryAt(0);
        return;
      }
      const submission: Parameters<typeof submitVisitPhotos>[2] =
        kind === 'start'
          ? { kind }
          : kind === 'edit'
            ? { kind, previous: order.photos?.after ?? [] }
            : { kind, signature: signature!, notes: note };
      await submitVisitPhotos(
        order.id,
        photos,
        submission,
        async (...args) => {
          if (!valid()) throw new Error('Pesanan berubah');
          await onUpdateStatus(...args);
        },
        setProgress,
        partial.current,
        location,
      );
      recordVisitTiming('report', performance.now() - start);
      attempts.current = 0;
      lastForm.current = emptyReport;
      resetReport();
      await clearSaved();
      if (kind === 'edit') toast.success('Foto berhasil diperbarui');
      else if (retry) toast.success('Laporan dalam antrean sudah terkirim.');
    } catch (error) {
      if (request && retryable(error) && valid()) {
        // Never substitute the location of a later retry for the original one.
        const pending = { ...request, location: await location };
        if (valid() && (await persist(pending))) {
          setQueued(pending);
          setRetryAt(offline ? 0 : Date.now() + Math.min(120000, 5000 * 2 ** attempts.current++));
          return;
        }
      }
      if (request) {
        setQueued(undefined);
        await persist();
      }
      setErrorMessage(
        visitErrorMessage(
          error,
          kind === 'finish'
            ? 'Laporan belum terkirim. Periksa koneksi lalu coba lagi.'
            : kind === 'edit'
              ? 'Gagal menyimpan perubahan foto'
              : 'Foto atau status belum tersimpan. Silakan coba lagi.',
        ),
      );
    } finally {
      submitting.current = false;
      setProgress('');
      if (!mounted.current) clearUnusedUploads(order.id, partial.current, []);
    }
  }

  const retryNow = useRef(() => {});
  retryNow.current = () => {
    if (!queued || !canWork || offline || blocked || submitting.current || document.hidden) return;
    const run = () => {
      if (mounted.current && !latest.current.offline && !document.hidden) return send(queued.kind, queued);
    };
    if (navigator.locks)
      void navigator.locks
        .request('rhi:report:' + draftId, run)
        .catch(() => setErrorMessage('Coba lagi saat koneksi stabil.'));
    else void run();
  };
  useEffect(() => {
    if (offline) {
      setRetryAt(0);
      return;
    }
    if (!queued || !canWork || blocked) return;
    const retry = () => retryNow.current();
    const timer = window.setTimeout(retry, Math.max(0, retryAt - Date.now()));
    document.addEventListener('visibilitychange', retry);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', retry);
    };
  }, [queued, canWork, blocked, offline, retryAt]);

  return {
    form,
    patch,
    showBeforeUpload,
    setShowBeforeUpload,
    issueOpen,
    setIssueOpen,
    reportStep,
    setReportStep,
    signaturePreview,
    dirty,
    storage,
    queued,
    progress,
    preparing,
    setPreparing,
    errorMessage,
    isUploading: !!progress,
    loading,
    setBeforePhotos: (update: React.SetStateAction<ReportForm['before']>) =>
      setForm((prev) => ({ ...prev, before: typeof update === 'function' ? update(prev.before) : update })),
    setAfterPhotos: (update: React.SetStateAction<ReportForm['after']>) =>
      setForm((prev) => ({ ...prev, after: typeof update === 'function' ? update(prev.after) : update })),
    startEditing: () =>
      patch({ editing: true, after: (order.photos?.after ?? []).map((url: string) => ({ url })) }),
    cancelEditing: resetReport,
    resetReport,
    retry: () => retryNow.current(),
    cancelQueue: async () => {
      if (submitting.current) return;
      submitting.current = true;
      try {
        if (await persist()) setQueued(undefined);
        else setErrorMessage('Antrean belum bisa dibatalkan. Periksa penyimpanan HP.');
      } finally {
        submitting.current = false;
      }
    },
    handleStartWork: () => send('start'),
    handleFinishWork: () => send('finish'),
    handleSaveEditedPhotos: () => send('edit'),
  };
}
