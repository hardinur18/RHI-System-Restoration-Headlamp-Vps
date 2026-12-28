import type { WATemplate } from '../../master-data/data';
import type { TechnicianOrder } from './visitModel';
import { toast } from 'sonner';
export const mobileIconPlainButton =
  'inline-flex h-9 w-9 items-center justify-center rounded-full border-0 bg-transparent p-0 text-slate-500 shadow-none transition-colors hover:bg-transparent hover:text-blue-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/25 dark:text-slate-400 dark:hover:text-blue-300';

export function visitTemplates(templates: WATemplate[]) {
  return templates.filter(
    (t) =>
      typeof t.message === 'string' &&
      t.message.trim() &&
      (t.category === 'Teknisi' || t.category === 'General' || !t.category),
  );
}
export const handleWhatsApp = (order: TechnicianOrder, template?: WATemplate) => {
  if (!order.customerPhone) {
    toast.error('Nomor telepon tidak tersedia');
    return;
  }

  let phone = order.customerPhone.replace(/\D/g, '');
  if (phone.startsWith('0')) phone = '62' + phone.substring(1);

  let message = '';

  if (template) {
    // Replace Variables
    message = template.message
      .replace(/\[Nama\]/g, order.customerName || '')
      .replace(/\[Mobil\]/g, order.vehicleType || '')
      .replace(/\[Order ID\]/g, `\`\`\`${order.id || ''}\`\`\``)
      .replace(/\[Alamat\]/g, order.address || '')
      .replace(/\[Tanggal\]/g, order.serviceDate || '')
      .replace(/\[Jam\]/g, order.serviceTime || '')
      .replace(/\[Layanan\]/g, order.serviceType || 'Service');
  }

  const url = `https://wa.me/${phone}?text=${encodeURIComponent(message)}`;
  window.open(url, '_blank');
};
