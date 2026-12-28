import { visitErrorMessage } from './visitService';
import { useState, useEffect } from 'react';
import { toast } from 'sonner';
import type { VisitPhoto } from '../VisitPhotos';
import type { TechnicianOrder, UpdateVisit } from './visitModel';
import { submitVisitPhotos } from './visitMedia';

export function useJobReport(order: TechnicianOrder, onUpdateStatus: UpdateVisit) {
  const [isUploading, setIsUploading] = useState(false);

  const [preparing, setPreparing] = useState(false);
  const [beforePhotos, setBeforePhotos] = useState<VisitPhoto[]>([]);
  const [afterPhotos, setAfterPhotos] = useState<VisitPhoto[]>([]);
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

    setIsUploading(true);

    try {
      await submitVisitPhotos(order.id, validPhotos, { kind: 'start' }, onUpdateStatus);
      setShowBeforeUpload(false);
      setBeforePhotos([]); // Clear local state after success
    } catch (error) {
      toast.error(visitErrorMessage(error, 'Gagal upload foto/update status'));
    } finally {
      setIsUploading(false);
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

    setIsUploading(true);

    try {
      await submitVisitPhotos(
        order.id,
        validPhotos,
        { kind: 'finish', signature, notes: note },
        onUpdateStatus,
      );
      setAfterPhotos([]);
      setSignature(null);
      setNote('');
    } catch (error) {
      toast.error(visitErrorMessage(error, 'Gagal submit laporan'));
    } finally {
      setIsUploading(false);
    }
  };

  const handleSaveEditedPhotos = async () => {
    const validPhotos = afterPhotos.filter(Boolean);
    if (validPhotos.length < 2) {
      toast.error('Minimal 2 foto bukti pekerjaan');
      return;
    }

    setIsUploading(true);

    try {
      await submitVisitPhotos(
        order.id,
        validPhotos,
        { kind: 'edit', previous: order.photos?.after ?? [] },
        onUpdateStatus,
      );
      setIsEditing(false);
      setAfterPhotos([]);
      toast.success('Foto berhasil diperbarui');
    } catch (error) {
      toast.error(visitErrorMessage(error, 'Gagal menyimpan perubahan foto'));
    } finally {
      setIsUploading(false);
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
    setIsEditing(false);
    setAfterPhotos([]);
  }
  const dirty =
    (showBeforeUpload && beforePhotos.some(Boolean)) ||
    (isEditing
      ? afterPhotos.some((p) => !!p.file) || afterPhotos.length !== (order.photos?.after?.length ?? 0)
      : afterPhotos.some(Boolean) || !!note || !!signature);
  return {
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
  };
}
