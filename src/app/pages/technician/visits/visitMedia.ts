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

// Process one file at a time. Keep original photos until the status update succeeds.
export async function submitVisitPhotos(
  orderId: string,
  photos: VisitPhoto[],
  submission: Submission,
  update: UpdateVisit,
) {
  const category = submission.kind === 'start' ? 'before' : 'after';
  const uploaded: string[] = [];
  const urls: string[] = [];
  let signature: string | undefined;
  try {
    for (const photo of photos) {
      if (photo.file) {
        const result = await uploadOrderMedia(orderId, category, photo.file);
        uploaded.push(result.url);
        urls.push(result.url);
      } else {
        urls.push(photo.url);
      }
    }
    if (submission.kind === 'start') {
      await update('working', { beforePhotos: urls });
    } else if (submission.kind === 'finish') {
      signature = (await uploadOrderMedia(orderId, 'signature', submission.signature)).url;
      await update('qc', { afterPhotos: urls, signature, notes: submission.notes });
    } else {
      await update('qc', { afterPhotos: urls });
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
