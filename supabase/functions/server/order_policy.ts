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
    const action = qcReview?.decision;
    if (action === 'manual' ? !canCompleteManually(old) : !isReviewable(old)) return conflict;

    // Only the persisted order, authenticated PIC and reviewed revision can supply these fields.
    const photos = { ...old.photos };
    delete photos._status;
    const note = typeof qcReview?.note === 'string' ? qcReview.note.trim() : '';
    if (note.length > 500) return { error: 'Catatan maksimal 500 karakter.', code: 422 };
    const audit = { by: actor.authUser.id, at: new Date().toISOString(), revision };
    const change = (status: string, review: Row, fields: Row = {}): Decision => ({
      patch: {
        ...fields,
        status,
        photos,
        payload: {
          ...old.payload,
          technicianStatus: status === 'processing' ? 'working' : status,
          qcReview: { ...audit, ...review },
        },
      },
    });
    if (action === 'manual' || action === 'approve') {
      const withPaymentPhoto = hasPaymentPhoto(old);
      if (!withPaymentPhoto && !note)
        return { error: 'Bukti pembayaran belum tersedia. Isi alasan penyelesaian.', code: 422 };
      return change('done', {
        decision: action === 'approve' ? 'approved' : 'manual',
        note: note || 'Foto bukti pembayaran terlampir (catatan otomatis).',
        withPaymentPhoto,
      });
    }
    if (action === 'correct') {
      if (!note) return { error: 'Tuliskan bagian yang perlu diperbaiki.', code: 422 };
      return change('qc', { decision: 'correction', note });
    }
    if (action === 'processing')
      return change(action, { decision: action }, { cancel_reason: null, cancel_reason_note: null });
    if (action === 'cancelled' || action === 'reschedule') {
      const reason = typeof qcReview.reason === 'string' ? qcReview.reason.trim() : '';
      if (!reason || reason.length > 500 || (reason === 'Lainnya' && !note))
        return { error: 'Lengkapi alasan perubahan status.', code: 422 };
      return change(action, { decision: action, reason }, {
        cancel_reason: reason,
        cancel_reason_note: reason === 'Lainnya' ? note : null,
        is_followed_up: false,
        followed_up_at: null,
        followed_up_by: null,
        follow_up_note: null,
      });
    }
    return { error: 'Tindakan QC tidak valid.', code: 422 };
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
