import { useRef } from 'react';
import { X, CheckCircle2, Eraser } from 'lucide-react';
import { Button } from '@/app/components/ui/button';
import { toast } from 'sonner';
import { mobileIconPlainButton } from '@/app/pages/technician/visits/visitUi';
import SignatureCanvas from 'react-signature-canvas';
export function SignaturePad({ onClose, onSave }: { onClose: () => void; onSave: (blob: Blob) => void }) {
  const sigCanvas = useRef<SignatureCanvas>(null);
  const saveSignature = () => {
    const pad = sigCanvas.current;
    if (!pad) return;
    if (pad.isEmpty()) {
      toast.error('Mohon isi tanda tangan pelanggan.');
      return;
    }
    pad.getCanvas().toBlob((blob: Blob | null) => {
      if (sigCanvas.current !== pad) return;
      if (!blob) {
        toast.error('Tanda tangan gagal disimpan. Coba lagi.');
        return;
      }
      onSave(blob);
    }, 'image/png');
  };
  return (
    <div className="visitSignature">
      <div className="bg-white rounded-xl overflow-hidden flex flex-col border border-slate-200">
        <div className="p-2 border-b border-slate-100 flex justify-between items-center bg-slate-50">
          <h3 className="font-bold text-slate-900">Tanda Tangan</h3>
          <button
            type="button"
            className={mobileIconPlainButton}
            onClick={onClose}
            aria-label="Tutup tanda tangan"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
        <div className="h-[clamp(136px,27vh,240px)] bg-white relative">
          <SignatureCanvas
            ref={sigCanvas}
            canvasProps={{ className: 'w-full h-full touch-none' }}
            backgroundColor="white"
          />
          <div className="absolute bottom-2 left-2 text-[10px] text-slate-300 pointer-events-none">
            Area Tanda Tangan
          </div>
        </div>
        <div className="p-2 border-t border-slate-100 flex gap-3">
          <Button variant="outline" className="flex-1" onClick={() => sigCanvas.current?.clear()}>
            <Eraser className="w-4 h-4 mr-2" />
            Hapus
          </Button>
          <Button className="flex-1 bg-blue-600 text-white" onClick={saveSignature}>
            <CheckCircle2 className="w-4 h-4 mr-2" />
            Simpan
          </Button>
        </div>
      </div>
    </div>
  );
}
