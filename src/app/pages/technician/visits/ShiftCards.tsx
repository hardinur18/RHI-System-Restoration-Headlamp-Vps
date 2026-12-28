import { format, parseISO } from 'date-fns';
import { CheckCircle2, LogIn, LogOut } from 'lucide-react';
import { Button } from '@/app/components/ui/button';
import { Card, CardContent } from '@/app/components/ui/card';
import { Badge } from '@/app/components/ui/badge';
import type { TechnicianShift } from '../useTechnicianDay';
type ShiftCardProps = {
  shiftData: TechnicianShift;
  isToday: boolean;
  isShiftLoading: boolean;
  onConfirm: () => void;
};

export function StartShiftCard({ shiftData, isToday, isShiftLoading, onConfirm }: ShiftCardProps) {
  return (
    <Card className="border border-slate-100 dark:border-slate-800 shadow-sm bg-white dark:bg-slate-900 overflow-hidden rounded-xl">
      <CardContent className="p-3">
        <div className="flex justify-between items-center mb-3">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-full bg-blue-50 flex items-center justify-center text-blue-600">
              <LogIn className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">Absensi Masuk</h3>
              <p className="text-[10px] text-slate-500 font-medium">
                {shiftData.startTime
                  ? `Tercatat: ${format(parseISO(shiftData.startTime), 'HH:mm')}`
                  : 'Mulai aktivitas Anda'}
              </p>
            </div>
          </div>
          {shiftData.startTime && (
            <Badge variant="outline" className="bg-emerald-50 text-emerald-600 border-emerald-100 h-6 px-2">
              <CheckCircle2 className="w-3.5 h-3.5 mr-1" /> Sukses
            </Badge>
          )}
        </div>

        {shiftData.status === 'idle' &&
          (isToday ? (
            <Button
              className="w-full font-bold bg-emerald-600 text-white hover:bg-emerald-700 h-9 rounded-lg shadow-sm text-xs"
              onClick={onConfirm}
              disabled={isShiftLoading}
            >
              {isShiftLoading ? '...' : 'MULAI SHIFT'}
            </Button>
          ) : (
            <div className="w-full h-9 rounded-lg border border-dashed border-slate-200 dark:border-slate-700 flex items-center justify-center bg-slate-50 dark:bg-slate-800">
              <span className="text-[10px] text-slate-400">Absen hanya tersedia hari ini</span>
            </div>
          ))}
      </CardContent>
    </Card>
  );
}
export function EndShiftCard({ shiftData, isToday, isShiftLoading, onConfirm }: ShiftCardProps) {
  if (shiftData.status === 'idle') return null;
  return (
    <Card className="border border-slate-100 dark:border-slate-800 shadow-sm bg-white dark:bg-slate-900 overflow-hidden rounded-xl">
      <CardContent className="p-3">
        <div className="flex justify-between items-center mb-3">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-full bg-orange-50 flex items-center justify-center text-orange-600">
              <LogOut className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">Absensi Pulang</h3>
              <p className="text-[10px] text-slate-500 font-medium">
                {shiftData.endTime
                  ? `Tercatat: ${format(parseISO(shiftData.endTime), 'HH:mm')}`
                  : 'Selesaikan pekerjaan'}
              </p>
            </div>
          </div>
          {shiftData.endTime && (
            <Badge variant="outline" className="bg-emerald-50 text-emerald-600 border-emerald-100 h-6 px-2">
              <CheckCircle2 className="w-3.5 h-3.5 mr-1" /> Sukses
            </Badge>
          )}
        </div>

        {shiftData.status === 'active' && isToday && (
          <Button
            variant="outline"
            className="w-full font-bold h-9 rounded-lg text-xs border-red-200 text-red-600 hover:bg-red-50 hover:text-red-700 hover:border-red-300 shadow-sm"
            onClick={onConfirm}
            disabled={isShiftLoading}
          >
            {isShiftLoading ? '...' : 'SELESAI SHIFT'}
          </Button>
        )}
      </CardContent>
    </Card>
  );
}
