import { useEffect, useState, type Dispatch, type SetStateAction } from 'react';
import { Camera, Image as ImageIcon, Trash2 } from 'lucide-react';

export type VisitPhoto = { file: File; url?: never } | { url: string; file?: never };

// Only resize large camera JPEGs. Other formats, signatures and payment proofs
// keep their own upload paths. If resizing fails, retain the original file.
async function preparePhoto(file: File) {
  if (file.type !== 'image/jpeg' || file.size <= 520 * 1024) return file;
  const src = URL.createObjectURL(file);
  const image = new Image();
  image.decoding = 'async';
  const canvas = document.createElement('canvas');
  try {
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = reject;
      image.src = src;
    });
    const scale = Math.min(1, 1600 / Math.max(image.naturalWidth, image.naturalHeight));
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = canvas.getContext('2d');
    if (!context) return file;
    // Let capable browsers downsample while decoding. Older WebViews may
    // ignore resize options or reject bitmaps, so keep the canvas fallback.
    let bitmap: ImageBitmap | undefined;
    if (scale < 1 && typeof createImageBitmap === 'function') {
      try {
        bitmap = await createImageBitmap(file, {
          resizeWidth: canvas.width,
          resizeHeight: canvas.height,
          resizeQuality: 'medium',
          imageOrientation: 'from-image',
        });
      } catch {
        // The image element already has the correct display orientation.
      }
    }
    try {
      const source = bitmap && bitmap.width === canvas.width && bitmap.height === canvas.height
        ? bitmap
        : image;
      context.drawImage(source, 0, 0, canvas.width, canvas.height);
    } finally {
      bitmap?.close();
      image.removeAttribute('src');
    }
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.82));
    if (!blob || blob.size >= file.size || blob.type !== 'image/jpeg') return file;
    return new File([blob], file.name, { type: blob.type, lastModified: file.lastModified });
  } catch {
    return file;
  } finally {
    image.removeAttribute('src');
    canvas.width = canvas.height = 0;
    URL.revokeObjectURL(src);
  }
}

function PhotoPreview({ photo, label }: { photo: VisitPhoto; label: string }) {
  const [src, setSrc] = useState(photo.url);
  useEffect(() => {
    if (!photo.file) {
      setSrc(photo.url);
      return;
    }
    const url = URL.createObjectURL(photo.file);
    setSrc(url);
    return () => URL.revokeObjectURL(url);
  }, [photo]);
  return <img src={src} decoding="async" alt={label} className="w-full h-full object-cover rounded-xl border border-slate-200" />;
}

export function VisitPhotos({ photos, setPhotos, busy, setPreparing }: {
  photos: VisitPhoto[];
  setPhotos: Dispatch<SetStateAction<VisitPhoto[]>>;
  busy: boolean;
  setPreparing: (value: boolean) => void;
}) {
  const [pending, setPending] = useState<number | null>(null);
  async function select(file: File, index: number) {
    setPending(index);
    setPreparing(true);
    try {
      const prepared = await preparePhoto(file);
      setPhotos(prev => {
        const next = [...prev];
        next[index] = { file: prepared };
        return next;
      });
    } finally {
      setPreparing(false);
      setPending(null);
    }
  }

  const available = [0, 1].find(index => !photos[index]);

  function picker(index: number, source: 'camera' | 'gallery') {
    const camera = source === 'camera';
    return (
      <input
        type="file"
        accept="image/*"
        capture={camera ? 'environment' : undefined}
        aria-label={camera ? `Ambil foto ${index + 1} dengan kamera` : 'Pilih dari galeri'}
        className="sr-only"
        disabled={busy}
        onChange={event => {
          const input = event.currentTarget;
          const file = input.files?.[0];
          // The same gallery input can serve both slots, including a retry of the same file.
          input.value = '';
          if (file) void select(file, index);
        }}
      />
    );
  }

  return (
    <div className="space-y-2" aria-busy={pending !== null}>
      <div className="grid grid-cols-2 gap-3">
        {[0, 1].map(index => (
          <div key={index} className="visitPhotoSlot relative min-w-0 h-[clamp(86px,24vw,132px)]">
            {photos[index] ? (
              <>
                <PhotoPreview photo={photos[index]} label={`Foto ${index + 1}`} />
                <button
                  type="button"
                  disabled={busy}
                  aria-label={`Hapus foto ${index + 1}`}
                  className="absolute top-0 right-0 grid size-[44px] place-items-center rounded-xl focus-visible:ring-2 focus-visible:ring-blue-500"
                  onClick={() => setPhotos(prev => prev.filter((photo, i) => photo && i !== index))}
                >
                  <span className="rounded-full bg-slate-950/75 p-2 text-white">
                    <Trash2 className="size-4" aria-hidden="true" />
                  </span>
                </button>
              </>
            ) : (
              <label className="flex h-full cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-blue-300 bg-blue-50/60 px-1 text-center text-blue-700 focus-within:ring-2 focus-within:ring-blue-500 active:bg-blue-100 dark:border-blue-700 dark:bg-blue-950/40 dark:text-blue-200">
                <Camera className="size-6" aria-hidden="true" />
                <span className="text-[13px] leading-5 font-semibold" role="status">
                  {pending === index ? 'Menyiapkan foto…' : `Ambil foto ${index + 1}`}
                </span>
                {picker(index, 'camera')}
              </label>
            )}
          </div>
        ))}
      </div>
      {available !== undefined && (
        <label className="flex min-h-[44px] cursor-pointer items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white text-[13px] leading-5 font-medium text-slate-700 focus-within:ring-2 focus-within:ring-blue-500 active:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200">
          <ImageIcon className="size-4" aria-hidden="true" />
          Pilih dari galeri
          {picker(available, 'gallery')}
        </label>
      )}
    </div>
  );
}
