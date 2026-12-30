import { canCompleteManually, hasPaymentPhoto, isReviewable, visitStatus } from '../../../src/app/data/visitPolicy.ts';
import type { RequesterAccessContext } from './requester_access.ts';

type Row = Record<string, any>;
type Decision = { patch: Row } | { error: string; code: 403 | 409 | 422 };

export function orderWrite(old: Row | null, input: Row, actor?: RequesterAccessContext | null): Decision {
  const { revision, qcReview, ...patch } = input;
  const conflict = {
    error: 'Pesanan berubah. Periksa ulang jadwal dan dokumentasi terbaru.',
    code: 409,
  } as const;
  if (old && revision !== undefined && revision !== old.revision) return conflict;
  if (qcReview !== undefined) {
    if (
      !actor?.profile?.role ||
      actor.profile.id !== actor.authUser.id ||
      actor.role !== 'Admin PIC' ||
      !actor.permissions.has('order.status.mark_done') ||
      !actor.permissions.has('order.status.edit')
    ) {
      return { error: 'Hanya PIC yang dapat memvalidasi QC.', code: 403 };
    }
    if (!old || revision == null || revision !== old.revision) return conflict;
    if (qcReview?.decision === 'manual') {
      if (!canCompleteManually(old)) return conflict;
      const withPaymentPhoto = hasPaymentPhoto(old);
      const reason = typeof qcReview.note === 'string' ? qcReview.note.trim() : '';
      if (!withPaymentPhoto && !reason)
        return { error: 'Bukti pembayaran belum tersedia. Isi alasan penyelesaian.', code: 422 };
      if (reason && qcReview.note.length > 500)
        return { error: 'Alasan maksimal 500 karakter.', code: 422 };
      // Keep a server-generated audit note for one-click completion, without marking the order paid.
      const note = reason || 'Foto bukti pembayaran terlampir (catatan otomatis).';
      const photos = { ...old.photos };
      delete photos._status;
      const at = new Date().toISOString();
      // Only use the stored row. Payment data and the identity of the PIC never come from the form.
      return {
        patch: {
          status: 'done',
          photos,
          payload: {
            ...old.payload,
            technicianStatus: 'done',
            qcReview: { decision: 'manual', note, withPaymentPhoto, by: actor.authUser.id, at, revision },
          },
        },
      };
    }
    if (!isReviewable(old)) return conflict;
    const approve = qcReview?.decision === 'approve';
    if (
      !approve &&
      (qcReview?.decision !== 'correct' ||
        typeof qcReview.note !== 'string' ||
        !qcReview.note.trim() ||
        qcReview.note.length > 500)
    )
      return { error: 'Tuliskan bagian yang perlu diperbaiki.', code: 422 };
    const status = approve ? 'done' : 'qc';
    const photos = { ...old.photos };
    delete photos._status;
    return {
      patch: {
        status,
        photos,
        payload: {
          ...old.payload,
          technicianStatus: status,
          qcReview: {
            by: actor.authUser.id,
            at: new Date().toISOString(),
            decision: approve ? 'approved' : 'correction',
            note: approve ? '' : qcReview.note.trim(),
          },
        },
      },
    };
  }
  const next = { ...old, ...patch };
  const previous = old && visitStatus(old);
  if (visitStatus(next) === 'done' && previous !== 'done')
    return { error: 'Gunakan pemeriksaan QC atau konfirmasi manual oleh PIC.', code: 403 };
  if (previous === 'qc' && visitStatus(next) !== 'qc')
    return { error: 'Pesanan menunggu pemeriksaan PIC.', code: 409 };
  if (isReviewable(next) && previous !== 'qc')
    return { error: 'Teknisi perlu mengirim laporan pekerjaan terlebih dahulu.', code: 422 };
  if (
    old &&
    revision === undefined &&
    ('status' in patch ||
      'technician_id' in patch ||
      'service_date' in patch ||
      'service_time' in patch ||
      'payload' in patch ||
      'photos' in patch)
  )
    return conflict;
  if (patch.payload && typeof patch.payload === 'object') {
    patch.payload = {
      ...patch.payload,
      qcReview: old?.payload?.qcReview,
      deferredByTechnicianAt: old?.payload?.deferredByTechnicianAt,
    };
  }
  const reassigned = old && old.technician_id !== next.technician_id;
  const moved = old && (old.service_date !== next.service_date || old.service_time !== next.service_time);
  if (
    old &&
    (reassigned || moved) &&
    ['otw', 'working'].includes(previous || '') &&
    ['otw', 'working'].includes(visitStatus(next))
  ) {
    if (previous === 'working')
      return {
        error:
          'Pengerjaan sudah dimulai. Koordinasikan dengan teknisi dan tunda sebelum memindahkan pekerjaan.',
        code: 409,
      };
    patch.status = 'pending';
    patch.payload = { ...next.payload, technicianStatus: 'pending' };
    patch.photos = { ...next.photos };
    delete patch.photos._status;
    patch.start_travel_at = null;
  }
  return { patch };
}
