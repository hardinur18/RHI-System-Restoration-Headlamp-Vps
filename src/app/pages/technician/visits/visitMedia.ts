import { UnconfirmedVisit } from './visitService';
import { removeOrderMedia, uploadOrderMedia } from '@/app/services/orderMediaService';
import type { VisitPhoto } from '../VisitPhotos';
import type { UpdateVisit } from './visitModel';

type Submission =
  | { kind: 'start' }
  | { kind: 'finish'; signature: Blob; notes: string }
  | { kind: 'edit'; previous: string[] };

async function discard(orderId: string, category: 'before' | 'after' | 'signature', urls: string[]) {
  if (!urls.length) return;
  try {
    await removeOrderMedia(orderId, category, urls);
  } catch (error) {
    console.error('Gagal membersihkan foto pekerjaan', error);
  }
}

// Only retain uploads whose status write has NOT been attempted, scoped to one mounted report.
export type PartialUploads = Map<File, { category: 'before' | 'after'; url: string }>;

export function clearUnusedUploads(orderId: string, pending: PartialUploads, photos: VisitPhoto[]) {
  for (const [file, { category, url }] of pending) {
    if (photos.some((photo) => photo?.file === file)) continue;
    pending.delete(file);
    void discard(orderId, category, [url]);
  }
}

// Process one file at a time. Keep original photos until the status update succeeds.
export async function submitVisitPhotos(
  orderId: string,
  photos: VisitPhoto[],
  submission: Submission,
  update: UpdateVisit,
  progress: (message: string) => void,
  pending: PartialUploads,
  location: Parameters<UpdateVisit>[2],
) {
  const category = submission.kind === 'start' ? 'before' : 'after';
  const uploaded: string[] = [];
  const urls: string[] = [];
  let signature: string | undefined;
  clearUnusedUploads(orderId, pending, photos);
  for (const photo of photos) {
    if (!photo.file) {
      urls.push(photo.url);
      continue;
    }
    let saved = pending.get(photo.file);
    if (!saved) {
      progress('Mengunggah foto ' + (urls.length + 1) + ' dari ' + photos.length + '…');
      const result = await uploadOrderMedia(orderId, category, photo.file);
      saved = { category, url: result.url };
      pending.set(photo.file, saved);
    }
    uploaded.push(saved.url);
    urls.push(saved.url);
  }
  if (submission.kind === 'finish') {
    progress('Mengunggah tanda tangan…');
    signature = (await uploadOrderMedia(orderId, 'signature', submission.signature)).url;
  }
  pending.clear();
  progress('Menyimpan status…');
  try {
    if (submission.kind === 'start') {
      await update('working', { beforePhotos: urls }, location);
    } else if (submission.kind === 'finish') {
      await update('qc', { afterPhotos: urls, signature, notes: submission.notes }, location);
    } else {
      await update('qc', { afterPhotos: urls }, location);
    }
  } catch (error) {
    // A lost response can follow a committed write. Never remove its evidence.
    if (error instanceof UnconfirmedVisit) throw error;
    await discard(orderId, category, uploaded);
    if (signature) await discard(orderId, 'signature', [signature]);
    throw error;
  }
  if (submission.kind === 'edit') {
    await discard(
      orderId,
      'after',
      submission.previous.filter((url) => !urls.includes(url)),
    );
  }
}
