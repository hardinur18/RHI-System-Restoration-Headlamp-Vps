import { makeServerApi } from './internal/apiClient';

export type OrderMediaCategory = 'payment' | 'before' | 'after' | 'signature';

type OrderMediaUploadResponse = {
  url: string;
  path: string;
};

export async function uploadOrderMedia(
  orderId: string,
  category: OrderMediaCategory,
  file: File | Blob,
) {
  const formData = new FormData();
  const uploadFile = file instanceof File
    ? file
    : new File([file], `${category}.png`, { type: file.type || 'image/png' });
  formData.append('orderId', orderId);
  formData.append('category', category);
  formData.append('file', uploadFile);

  const result = await makeServerApi.post<OrderMediaUploadResponse, FormData>(
    '/order-media/upload',
    formData,
    {
      timeoutMs: 60_000,
      timeoutMessage: 'Upload foto terlalu lama. Periksa koneksi lalu coba lagi.',
    },
  );
  if (!result?.url) throw new Error('Upload berhasil tetapi URL foto tidak ditemukan.');
  return result;
}

export async function removeOrderMedia(
  orderId: string,
  category: OrderMediaCategory,
  files: string[],
) {
  if (files.length === 0) return;
  await makeServerApi.post('/order-media/remove', { orderId, category, files }, {
    timeoutMs: 30_000,
    timeoutMessage: 'Penghapusan foto terlalu lama. Periksa koneksi lalu coba lagi.',
  });
}

