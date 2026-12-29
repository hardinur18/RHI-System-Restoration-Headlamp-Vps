import { visitErrorMessage } from './visitService';
import { useState, useEffect, useRef } from 'react';
import { toast } from 'sonner';
import type { VisitPhoto } from '../VisitPhotos';
import type { TechnicianOrder, UpdateVisit } from './visitModel';
import { submitVisitPhotos, clearUnusedUploads, type PartialUploads } from './visitMedia';

export function useJobReport(order: TechnicianOrder, onUpdateStatus: UpdateVisit) {
  const pending = useRef<PartialUploads>(new Map());
  const [errorMessage, setErrorMessage] = useState('');
  const [progress, setProgress] = useState('');
  const isUploading = !!progress;

  const [preparing, setPreparing] = useState(false);
  const [beforePhotos, setBeforePhotos] = useState<VisitPhoto[]>([]);
  const [afterPhotos, setAfterPhotos] = useState<VisitPhoto[]>([]);
  useEffect(() => {
    clearUnusedUploads(order.id, pending.current, [...beforePhotos, ...afterPhotos]);
  }, [order.id, beforePhotos, afterPhotos]);
  useEffect(() => {
    const partial = pending.current;
    return () => clearUnusedUploads(order.id, partial, []);
  }, [order.id]);
  const [signature, setSignature] = useState<Blob | null>(null);
  const [signaturePreview, setSignaturePreview] = useState<string>();
  useEffect(() => {
    if (!signature) {
      setSignaturePreview(undefined);
      return;
    }
    const src = URL.createObjectURL(signature);
    setSignaturePreview(src);
    return () => URL.revokeObjectURL(src);
  }, [signature]);

  const [showBeforeUpload, setShowBeforeUpload] = useState(false);
  const [note, setNote] = useState('');
  const [isEditing, setIsEditing] = useState(false);
  const handleStartWork = async () => {
    const validPhotos = beforePhotos.filter(Boolean);
    if (validPhotos.length === 0) {
      toast.error('Mohon upload minimal 1 foto sebelum pengerjaan');
      return;
    }

    setErrorMessage('');
    setProgress('Menyiapkan unggahan…');

    try {
      await submitVisitPhotos(
        order.id,
        validPhotos,
        { kind: 'start' },
        onUpdateStatus,
        setProgress,
        pending.current,
      );
      setShowBeforeUpload(false);
      setBeforePhotos([]); // Clear local state after success
    } catch (error) {
      setErrorMessage(visitErrorMessage(error, 'Foto atau status belum tersimpan. Silakan coba lagi.'));
    } finally {
      setProgress('');
    }
  };

  const handleFinishWork = async () => {
    const validPhotos = afterPhotos.filter(Boolean);
    if (validPhotos.length < 2) {
      toast.error('Mohon upload minimal 2 foto bukti pekerjaan');
      return;
    }
    if (!signature) {
      toast.error('Mohon minta tanda tangan customer');
      return;
    }

    setErrorMessage('');
    setProgress('Menyiapkan unggahan…');

    try {
      await submitVisitPhotos(
        order.id,
        validPhotos,
        { kind: 'finish', signature, notes: note },
        onUpdateStatus,
        setProgress,
        pending.current,
      );
      setAfterPhotos([]);
      setSignature(null);
      setNote('');
    } catch (error) {
      setErrorMessage(visitErrorMessage(error, 'Laporan belum terkirim. Periksa koneksi lalu coba lagi.'));
    } finally {
      setProgress('');
    }
  };

  const handleSaveEditedPhotos = async () => {
    const validPhotos = afterPhotos.filter(Boolean);
    if (validPhotos.length < 2) {
      toast.error('Minimal 2 foto bukti pekerjaan');
      return;
    }

    setErrorMessage('');
    setProgress('Menyiapkan unggahan…');

    try {
      await submitVisitPhotos(
        order.id,
        validPhotos,
        { kind: 'edit', previous: order.photos?.after ?? [] },
        onUpdateStatus,
        setProgress,
        pending.current,
      );
      setIsEditing(false);
      setAfterPhotos([]);
      toast.success('Foto berhasil diperbarui');
    } catch (error) {
      setErrorMessage(visitErrorMessage(error, 'Gagal menyimpan perubahan foto'));
    } finally {
      setProgress('');
    }
  };
  const startEditing = () => {
    if (order.photos?.after && Array.isArray(order.photos.after)) {
      const existingPhotos = order.photos.after.map((url: string) => ({ url }));
      setAfterPhotos(existingPhotos);
      setIsEditing(true);
    }
  };

  function cancelEditing() {
    setErrorMessage('');
    setIsEditing(false);
    setAfterPhotos([]);
  }
  const dirty =
    (showBeforeUpload && beforePhotos.some(Boolean)) ||
    (isEditing
      ? afterPhotos.some((p) => !!p?.file) || afterPhotos.length !== (order.photos?.after?.length ?? 0)
      : afterPhotos.some(Boolean) || !!note || !!signature);
  return {
    dirty,
    progress,
    errorMessage,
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
  };
}
