import { format, parseISO, isValid } from 'date-fns';
import { CheckCircle2, LogIn } from 'lucide-react';
import type { TechnicianShift } from '../useTechnicianDay';

export function ShiftSummary({
  shift,
  isToday,
  saving,
  disabled = false,
  onStart,
}: {
  shift: TechnicianShift;
  isToday: boolean;
  saving: boolean;
  disabled?: boolean;
  onStart: () => void;
}) {
  if (shift.status === 'idle') {
    return isToday ? (
      <button type="button" className="visitPrimary" disabled={saving || disabled} onClick={onStart}>
        <LogIn size={18} />
        {saving ? 'Mencatat absensi…' : 'Mulai shift'}
      </button>
    ) : (
      <span className="text-xs">Absensi hanya untuk hari ini</span>
    );
  }
  const complete = shift.status === 'completed';
  const date = parseISO((complete ? shift.endTime : shift.startTime) || '');
  return (
    <span className="visitAttendance">
      <CheckCircle2 size={15} />
      {complete ? 'Shift selesai' : 'Sudah absen'}
      {isValid(date) && <time>{format(date, 'HH:mm')}</time>}
    </span>
  );
}
