import { useState, useCallback } from 'react';
import { toast } from 'sonner';
import { Order, ServiceType, User } from '../../master-data/data';
import { isReasonRequiredStatus } from '../cancelReasonOptions';
import { getOrderCrudErrorMessage } from '../orderCrudErrors';
import { logActivity } from '@/app/services/auditService';
import { removeOrderMedia } from '@/app/services/orderMediaService';

interface UseOrderBulkActionsParams {
  orders: Order[];
  services: ServiceType[];
  selectedIds: Set<string>;
  setSelectedIds: (ids: Set<string>) => void;
  updateOrder: (order: Order) => Promise<unknown> | unknown;
  deleteOrder: (id: string) => Promise<void>;
  currentUser: User | null;
  buildStatusUpdatePayload: (order: Order, nextStatus: Order['status'], reason?: string, reasonNote?: string) => Order;
  canApplyBulkUpdate?: (order: Order, field: string, value: string) => boolean;
}

type OrderPhotosWithPaymentDeletion = NonNullable<Order['photos']> & {
  paymentDeleted?: boolean;
  paymentDeletedAt?: string;
};

const ORDER_PAYMENT_STATUSES: Order['paymentStatus'][] = ['Unpaid', 'Down Payment', 'Paid'];

const isOrderPaymentStatus = (value: string): value is Order['paymentStatus'] =>
  ORDER_PAYMENT_STATUSES.includes(value as Order['paymentStatus']);

export function useOrderBulkActions({
  orders,
  services,
  selectedIds,
  setSelectedIds,
  updateOrder,
  deleteOrder,
  currentUser,
  buildStatusUpdatePayload,
  canApplyBulkUpdate,
}: UseOrderBulkActionsParams) {
  const [isBulkEditOpen, setIsBulkEditOpen] = useState(false);
  const [bulkField, setBulkField] = useState<string>('');
  const [bulkValue, setBulkValue] = useState<string>('');
  const [bulkStatusReason, setBulkStatusReason] = useState('');
  const [bulkStatusReasonNote, setBulkStatusReasonNote] = useState('');
  const [isMassDeleteOpen, setIsMassDeleteOpen] = useState(false);

  const resetBulkEditor = useCallback(() => {
    setIsBulkEditOpen(false);
    setBulkField('');
    setBulkValue('');
    setBulkStatusReason('');
    setBulkStatusReasonNote('');
  }, []);

  const handleBulkUpdate = useCallback(async () => {
    if (!bulkField || !bulkValue) {
      toast.error("Mohon pilih field dan nilai yang akan diupdate");
      return;
    }

    if (bulkField === 'status' && isReasonRequiredStatus(bulkValue) && !bulkStatusReason) {
      toast.error(`Mohon pilih alasan ${bulkValue === 'cancelled' ? 'pembatalan' : 'jadwal ulang'}`);
      return;
    }

    if (bulkField === 'status' && bulkStatusReason === 'Lainnya' && !bulkStatusReasonNote.trim()) {
      toast.error("Mohon jelaskan alasan lainnya");
      return;
    }

    const toastId = toast.loading(`Mengupdate ${selectedIds.size} pesanan...`);

    let successCount = 0;
    const selectedOrders = orders.filter(o => selectedIds.has(o.id));
    const failedIds = new Set<string>();
    const failureDetails: string[] = [];
    let skippedCount = 0;

    for (const order of selectedOrders) {
      try {
        if (bulkField === 'status') {
          await updateOrder(
            buildStatusUpdatePayload(
              order,
              bulkValue as Order['status'],
              bulkStatusReason,
              bulkStatusReasonNote,
            ),
          );
          successCount++;
          continue;
        }

        if (canApplyBulkUpdate && !canApplyBulkUpdate(order, bulkField, bulkValue)) {
          skippedCount++;
          continue;
        }

        const updates: Partial<Order> = {};
        let paymentProofFilesToRemove: string[] = [];
        if (bulkField === 'technicianId') updates.technicianId = bulkValue;
        else if (bulkField === 'csId') updates.csId = bulkValue;
        else if (bulkField === 'advertiserId') updates.advertiserId = bulkValue;
        else if (bulkField === 'branchId') updates.branchId = bulkValue;
        else if (bulkField === 'paymentStatus' && isOrderPaymentStatus(bulkValue)) updates.paymentStatus = bulkValue;
        else if (bulkField === 'serviceId') {
          updates.serviceId = bulkValue;
          const service = services.find(s => s.id === bulkValue);
          if (service) updates.price = service.price;
        }
        else if (bulkField === 'deletePaymentProof' && bulkValue === 'confirm') {
          const currentPhotos: OrderPhotosWithPaymentDeletion = order.photos || {};
          const paymentPhotos = currentPhotos.payment || [];

          if (paymentPhotos.length > 0) {
            paymentProofFilesToRemove = [...paymentPhotos];
          }
          updates.photos = { ...currentPhotos, payment: [], paymentDeleted: true, paymentDeletedAt: new Date().toISOString() };
        }

        await updateOrder({ ...order, ...updates });
        if (paymentProofFilesToRemove.length > 0) {
          await removeOrderMedia(order.id, 'payment', paymentProofFilesToRemove).catch((storageError) => {
            console.warn('Failed to remove detached payment proof files:', storageError);
          });
        }
        successCount++;
      } catch (error: unknown) {
        console.error(error);
        failedIds.add(order.id);
        failureDetails.push(`${order.customerName}: ${getOrderCrudErrorMessage(error, 'Gagal diperbarui')}`);
      }
    }

    toast.dismiss(toastId);
    if (successCount > 0) {
      toast.success(`${successCount} pesanan berhasil diperbarui`, {
        description: [
          failureDetails.length > 0 ? `${failureDetails.length} pesanan gagal disimpan.` : '',
          skippedCount > 0 ? `${skippedCount} pesanan dilewati karena tidak sesuai Master Data Akun Iklan.` : '',
        ].filter(Boolean).join(' '),
      });
    } else if (skippedCount > 0) {
      toast.warning('Tidak ada pesanan yang cocok dengan mapping akun iklan', {
        description: `${skippedCount} pesanan dilewati. Pilih kombinasi advertiser, platform, sub channel, dan CS yang sesuai.`,
      });
    }
    if (failureDetails.length > 0) {
      toast.error(`${failureDetails.length} pesanan gagal diperbarui`, {
        description: failureDetails.slice(0, 2).join(' | '),
      });
      setSelectedIds(failedIds);
      return;
    }
    if (currentUser && successCount > 0) {
      logActivity(
        { id: currentUser.id, name: currentUser.name, role: currentUser.role },
        'UPDATE',
        'Pesanan',
        `Memperbarui ${successCount} pesanan secara massal`,
        '',
        { count: successCount, skipped: skippedCount }
      );
    }
    resetBulkEditor();
    setSelectedIds(new Set());
  }, [bulkField, bulkValue, bulkStatusReason, bulkStatusReasonNote, selectedIds, orders, services, updateOrder, deleteOrder, currentUser, buildStatusUpdatePayload, setSelectedIds, resetBulkEditor, canApplyBulkUpdate]);

  const handleMassDelete = useCallback(() => {
    setIsMassDeleteOpen(true);
  }, []);

  const confirmMassDelete = useCallback(async () => {
    const ids = Array.from(selectedIds);
    const count = ids.length;
    if (count === 0) return;

    let successCount = 0;
    const failedIds = new Set<string>();
    const failureDetails: string[] = [];
    const toastId = toast.loading(`Menghapus ${count} pesanan...`);

    for (const id of ids) {
      const order = orders.find(o => o.id === id);
      try {
        await deleteOrder(id);
        successCount++;
      } catch (error: unknown) {
        console.error(error);
        failedIds.add(id);
        const message = error instanceof Error ? error.message : 'Gagal dihapus';
        failureDetails.push(`${order?.customerName || id}: ${message}`);
      }
    }

    toast.dismiss(toastId);
    if (successCount > 0) {
      toast.success(`${successCount} pesanan berhasil dihapus`, {
        description: failureDetails.length > 0 ? `${failureDetails.length} pesanan gagal dihapus.` : undefined,
      });
    }
    if (failureDetails.length > 0) {
      toast.error(`${failureDetails.length} pesanan gagal dihapus`, {
        description: failureDetails.slice(0, 2).join(' | '),
      });
      setSelectedIds(failedIds);
    } else {
      setSelectedIds(new Set());
    }
    if (currentUser && successCount > 0) {
      logActivity(
        { id: currentUser.id, name: currentUser.name, role: currentUser.role },
        'DELETE',
        'Pesanan',
        `Menghapus ${successCount} pesanan secara massal`,
        '',
        { count: successCount }
      );
    }
    setIsMassDeleteOpen(false);
  }, [selectedIds, orders, deleteOrder, currentUser, setSelectedIds]);

  return {
    isBulkEditOpen, setIsBulkEditOpen,
    bulkField, setBulkField,
    bulkValue, setBulkValue,
    bulkStatusReason, setBulkStatusReason,
    bulkStatusReasonNote, setBulkStatusReasonNote,
    isMassDeleteOpen, setIsMassDeleteOpen,
    resetBulkEditor,
    handleBulkUpdate,
    handleMassDelete,
    confirmMassDelete,
  };
}
