// Legacy technician completion is a hand-off for review, never a PIC approval.
export function visitStatus(order: { status?: unknown; payload?: any; photos?: any }): string {
  let value = String(order.status ?? '')
    .trim()
    .toLowerCase();
  if (value === 'processing' || value === 'pending') {
    const legacy = value === 'processing' && order.payload?.technicianStatus;
    value = String(legacy || order.photos?._status || value)
      .trim()
      .toLowerCase();
  }
  switch (value) {
    case 'teknisi_completed':
      return 'qc';
    case 'completed':
    case 'selesai':
      return 'done';
    case 'processing':
      return 'working';
    case 'waiting':
      return 'pending';
    case 'cancel':
    case 'canceled':
    case 'batal':
      return 'cancelled';
    case 'rescheduled':
    case 'jadwal ulang':
      return 'reschedule';
    default:
      return value;
  }
}

export function isReviewable(order: { status?: unknown; payload?: any; photos?: any }) {
  return visitStatus(order) === 'qc';
}

export function isInProgress(order: { status?: unknown; payload?: any; photos?: any }) {
  return ['otw', 'working'].includes(visitStatus(order));
}

// Only active visits without a submitted QC report can use the PIC exception.
export function canCompleteManually(order: Parameters<typeof visitStatus>[0]) {
  return ['pending', 'otw', 'working'].includes(visitStatus(order));
}

// Use persisted payment photos only. Older orders can hold one URL instead of an array.
export function hasPaymentPhoto(order: { photos?: { payment?: unknown; paymentDeleted?: boolean } | null }) {
  const photos = order.photos;
  if (!photos || photos.paymentDeleted) return false;
  const urls = Array.isArray(photos.payment) ? photos.payment : [photos.payment];
  return urls.some(value => {
    if (typeof value !== 'string') return false;
    try {
      const url = new URL(value.trim());
      return ['http:', 'https:'].includes(url.protocol) && url.pathname.length > 1;
    } catch {
      return false;
    }
  });
}
