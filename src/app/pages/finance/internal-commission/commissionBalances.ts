import type { CommissionPayment, CommissionRunItem } from '../../../services/internalCommissionService';

export type Balance = {
  key: CommissionRunItem['recipient_key'];
  user: string;
  name: string;
  due: number;
  adjustment: number;
  paid: number;
  remaining: number;
};

const cents = (amount: number) => Math.round(Number(amount) * 100);

// An adjustment can belong to the previous recipient of the same role.
export function commissionBalances(
  items: CommissionRunItem[],
  payments: CommissionPayment[],
  legacyPaid: boolean,
) {
  const rows = new Map<string, Balance>();
  for (const item of items) {
    const id = item.recipient_key + ':' + item.recipient_user_id;
    const row = rows.get(id) ?? {
      key: item.recipient_key,
      user: item.recipient_user_id,
      name: item.recipient_name || item.recipient_key,
      due: 0,
      paid: 0,
      remaining: 0,
      adjustment: 0,
    };
    row.due += cents(item.commission_amount);
    if (item.item_kind === 'reconciliation') row.adjustment += cents(item.commission_amount);
    rows.set(id, row);
  }
  for (const payment of payments) {
    const row = rows.get(payment.recipient_key + ':' + payment.recipient_user_id);
    if (row) row.paid += cents(payment.amount);
  }
  return Array.from(rows.values(), (row) => {
    const paid = legacyPaid && !payments.length ? row.due : row.paid;
    return {
      ...row,
      due: row.due / 100,
      adjustment: row.adjustment / 100,
      paid: paid / 100,
      remaining: (row.due - paid) / 100,
    };
  });
}
