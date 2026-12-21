import type { Order, PaymentMethod } from '../master-data/data';

export const ORDER_PAYMENT_CHANNELS = ['bank_transfer', 'qris', 'cash'] as const;

export type OrderPaymentChannel = (typeof ORDER_PAYMENT_CHANNELS)[number];

export const ORDER_PAYMENT_CHANNEL_LABELS: Record<OrderPaymentChannel, string> = {
  bank_transfer: 'Transfer Bank',
  qris: 'QRIS',
  cash: 'Cash',
};

export function isOrderPaymentChannel(value: string): value is OrderPaymentChannel {
  return ORDER_PAYMENT_CHANNELS.includes(value as OrderPaymentChannel);
}

export function getOrderPaymentMethod(
  order: Partial<Pick<Order, 'paymentMethodId'>>,
  payments: PaymentMethod[],
): PaymentMethod | undefined {
  return order.paymentMethodId
    ? payments.find((payment) => payment.id === order.paymentMethodId)
    : undefined;
}

export function getOrderPaymentChannel(
  order: Partial<Pick<Order, 'paymentType' | 'paymentMethodId'>>,
  payments: PaymentMethod[],
): OrderPaymentChannel {
  if (order.paymentType === 'Cash') return 'cash';
  return getOrderPaymentMethod(order, payments)?.accountType === 'qris'
    ? 'qris'
    : 'bank_transfer';
}

export function getOrderPaymentAccountCaption(
  order: Partial<Pick<Order, 'paymentType' | 'paymentMethodId'>>,
  payments: PaymentMethod[],
): string | null {
  const channel = getOrderPaymentChannel(order, payments);
  if (channel === 'cash') return null;

  const paymentMethod = getOrderPaymentMethod(order, payments);
  if (!paymentMethod) return null;

  if (channel === 'qris') {
    return paymentMethod.bankName || paymentMethod.accountHolder || 'Akun QRIS';
  }

  const accountDigits = paymentMethod.accountNumber.replace(/\D/g, '');
  const accountSuffix = accountDigits ? ` • ${accountDigits.slice(-4)}` : '';
  return `${paymentMethod.bankName}${accountSuffix}`;
}

export function getActivePaymentMethods(
  payments: PaymentMethod[],
  channel: Exclude<OrderPaymentChannel, 'cash'>,
): PaymentMethod[] {
  return payments.filter((payment) => {
    if (payment.status !== 'active') return false;
    return channel === 'qris'
      ? payment.accountType === 'qris'
      : payment.accountType !== 'qris';
  });
}

export function getPreferredPaymentMethod(
  payments: PaymentMethod[],
  channel: Exclude<OrderPaymentChannel, 'cash'>,
  currentPaymentMethodId?: string,
): PaymentMethod | undefined {
  const availableMethods = getActivePaymentMethods(payments, channel);
  return availableMethods.find((payment) => payment.id === currentPaymentMethodId)
    ?? availableMethods[0];
}

export function buildOrderPaymentChannelPatch(
  channel: OrderPaymentChannel,
  payments: PaymentMethod[],
  currentPaymentMethodId?: string,
): Partial<Pick<Order, 'paymentType' | 'paymentMethodId'>> | null {
  if (channel === 'cash') {
    return { paymentType: 'Cash', paymentMethodId: undefined };
  }

  if (channel === 'qris') {
    const qrisMethod = getPreferredPaymentMethod(payments, 'qris', currentPaymentMethodId);
    return qrisMethod
      ? { paymentType: 'Transfer', paymentMethodId: qrisMethod.id }
      : null;
  }

  const currentMethod = payments.find((payment) => payment.id === currentPaymentMethodId);
  return {
    paymentType: 'Transfer',
    paymentMethodId: currentMethod?.accountType === 'qris' ? undefined : currentPaymentMethodId,
  };
}
