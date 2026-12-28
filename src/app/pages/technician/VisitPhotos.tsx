import { useEffect, useState, type Dispatch, type SetStateAction } from 'react';
import { Camera, Trash2 } from 'lucide-react';

export type VisitPhoto = { file: File; url?: never } | { url: string; file?: never };

// Only resize large camera JPEGs. Other formats, signatures and payment proofs
// keep their own upload paths. If resizing fails, retain the original file.
async function preparePhoto(file: File) {
  if (file.type !== 'image/jpeg' || file.size <= 900 * 1024) return file;
  const src = URL.createObjectURL(file);
  const image = new Image();
  const canvas = document.createElement('canvas');
  try {
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = reject;
      image.src = src;
    });
    const scale = Math.min(1, 2048 / Math.max(image.naturalWidth, image.naturalHeight));
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = canvas.getContext('2d');
    if (!context) return file;
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.88));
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

  return (
    <div className="grid grid-cols-2 gap-3">
      {[0, 1].map(index => (
        <div key={index} className="aspect-square relative group">
          {photos[index] ? (
            <>
              <PhotoPreview photo={photos[index]} label={`Foto ${index + 1}`} />
              <button type="button" disabled={busy} aria-label={`Hapus foto ${index + 1}`}
                className="absolute top-1 right-1 bg-black/50 text-white p-2 rounded-full hover:bg-red-500"
                onClick={() => setPhotos(prev => prev.filter((photo, i) => photo && i !== index))}>
                <Trash2 className="w-4 h-4" />
              </button>
            </>
          ) : (
            <label className="w-full h-full rounded-xl border-2 border-dashed border-slate-300 flex flex-col items-center justify-center cursor-pointer hover:bg-white hover:border-blue-400 bg-white/50">
              <Camera className="w-6 h-6 text-slate-300 mb-2" />
              <span className="text-[10px] font-bold text-slate-500" role="status">
                {pending === index ? 'Menyiapkan foto…' : `Foto ${index + 1}`}
              </span>
              <input type="file" accept="image/*" className="hidden" disabled={busy}
                onChange={event => {
                  const file = event.target.files?.[0];
                  if (file) void select(file, index);
                }} />
            </label>
          )}
        </div>
      ))}
    </div>
  );
}
