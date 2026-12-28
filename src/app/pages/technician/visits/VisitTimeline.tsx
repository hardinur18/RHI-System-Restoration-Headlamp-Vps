import { Navigation, Clock, CheckCircle2, MapPin } from 'lucide-react';
import { stages, type VisitStage } from './visitModel';
const labels = { pending: 'JADWAL', otw: 'OTW', working: 'KERJA', qc: 'QC', done: 'SELESAI' };
export function VisitTimeline({ status }: { status: VisitStage }) {
  const currentIdx = stages.indexOf(status);
  return (
    <div className="flex items-center justify-between mb-8 px-2 overflow-x-auto">
      {stages.map((step, idx) => {
        const isCompleted = idx <= currentIdx;
        return (
          <div key={step} className="flex flex-col items-center relative z-10 min-w-[50px]">
            <div
              className={`w-8 h-8 rounded-full flex items-center justify-center border-2 transition-colors ${
                isCompleted
                  ? 'bg-blue-600 border-blue-600 text-white'
                  : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-300 dark:text-slate-500'
              }`}
            >
              {step === 'pending' && <Clock className="w-3 h-3" />}
              {step === 'otw' && <Navigation className="w-3 h-3" />}
              {step === 'working' && <MapPin className="w-3 h-3" />}
              {step === 'qc' && <CheckCircle2 className="w-3 h-3" />}
              {step === 'done' && <CheckCircle2 className="w-3 h-3" />}
            </div>
            {idx !== stages.length - 1 && (
              <div
                className={`absolute top-4 left-1/2 w-full h-0.5 -z-10 ${
                  idx < currentIdx ? 'bg-blue-600' : 'bg-slate-200'
                }`}
              />
            )}
            <span
              className={`text-[9px] font-bold mt-1 uppercase ${
                isCompleted ? 'text-blue-600' : 'text-slate-300'
              }`}
            >
              {labels[step]}
            </span>
          </div>
        );
      })}
    </div>
  );
}
