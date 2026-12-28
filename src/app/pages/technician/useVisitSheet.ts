import { useRef, useState, type PointerEvent } from 'react';

// Leave the handle and list toggle above the fixed navigation dock.
const visibleHeight = 164;
const collapsed = `translateY(max(0px, calc(100% - ${visibleHeight}px - env(safe-area-inset-bottom, 0px))))`;

export function useVisitSheet() {
  const [open, setOpen] = useState(true);
  const sheet = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: number; start: number; time: number; height: number } | null>(null);

  function start(event: PointerEvent<HTMLDivElement>) {
    if (!event.isPrimary || event.button !== 0 || !sheet.current) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = {
      id: event.pointerId, start: event.clientY, time: event.timeStamp,
      height: Math.max(0, sheet.current.offsetHeight - visibleHeight),
    };
    sheet.current.style.transition = 'none';
  }

  function move(event: PointerEvent<HTMLDivElement>) {
    const active = drag.current;
    if (active?.id !== event.pointerId || !sheet.current) return;
    const y = (open ? 0 : active.height) + event.clientY - active.start;
    // Drag only the composited panel, without rendering the visits on every move.
    sheet.current.style.transform = `translateY(${Math.max(0, Math.min(active.height, y))}px)`;
  }

  function finish(event: PointerEvent<HTMLDivElement>) {
    const active = drag.current;
    if (active?.id !== event.pointerId || !sheet.current) return;
    drag.current = null;
    const delta = event.clientY - active.start;
    const speed = Math.abs(delta) / Math.max(event.timeStamp - active.time, 1);
    const swipe = Math.abs(delta) > 100 || (Math.abs(delta) > 14 && speed > 0.5);
    const next = event.type === 'pointerup' && swipe ? delta < 0 : open;
    sheet.current.style.transition = '';
    sheet.current.style.transform = next ? 'translateY(0)' : collapsed;
    setOpen(next);
  }

  return {
    open, setOpen,
    panel: { ref: sheet, style: { transform: open ? 'translateY(0)' : collapsed } },
    handle: { onPointerDown: start, onPointerMove: move, onPointerUp: finish, onPointerCancel: finish, onLostPointerCapture: finish },
  };
}
