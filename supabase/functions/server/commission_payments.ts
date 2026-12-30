// A saved review applies only to the amounts actually shown to the owner.
export function sameCommissionDeltas(saved: any[], live: any[]) {
  return (
    saved.length === live.length &&
    live.every((group) => {
      const previous = saved.find((item) => item.sourcePeriodStart === group.sourcePeriodStart);
      return (
        previous &&
        previous.canInclude === group.canInclude &&
        ['avitCommission', 'nidaCommission', 'aditCommission'].every(
          (key) =>
            previous.delta?.[key] === group.delta?.[key] && previous.locked?.[key] === group.locked?.[key],
        )
      );
    })
  );
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function paymentError(input: any) {
  if (
    !uuid.test(input?.requestId) ||
    !['avit', 'nida', 'adit'].includes(input?.key) ||
    typeof input.user !== 'string' ||
    !input.user ||
    typeof input.account !== 'string' ||
    !input.account ||
    typeof input.note !== 'string' ||
    input.note.length > 500 ||
    !/^\d{4}-\d{2}-\d{2}$/.test(input.date)
  )
    return 'Periksa penerima, rekening dan tanggal pembayaran.';
  if (
    ![input.amount, input.expectedPaid].every(
      (n) => Number.isFinite(n) && n >= 0 && n < 1e13 && Number(n.toFixed(2)) === n,
    ) ||
    !input.amount
  )
    return 'Periksa nominal pembayaran.';
  if (input.proof != null) {
    const proof = input.proof;
    const invalid = 'Gunakan foto JPG atau PNG maksimal 1,5 MB.';
    if (
      typeof proof !== 'string' ||
      proof.length > 2097200 ||
      !/^data:image\/(jpeg|png);base64,[A-Za-z0-9+/]+={0,2}$/.test(proof)
    )
      return invalid;
    try {
      const bytes = atob(proof.split(',')[1]);
      if (
        bytes.length > 1572864 ||
        bytes.length < 16 ||
        !bytes.startsWith(proof.startsWith('data:image/png') ? '\x89PNG\r\n\x1a\n' : '\xff\xd8\xff')
      )
        return invalid;
    } catch {
      return invalid;
    }
  }
  return '';
}
