import { useLayoutEffect, useRef } from 'react';
import { dragLabel } from '../lib/drag';
import { onDragMove, useActiveDrag } from '../hooks/useTrackDrag';
import { MusicNoteIcon } from '../icons';

/** The label that follows the cursor while tracks are dragged. */
export function DragLabel() {
  const drag = useActiveDrag();
  const ref = useRef<HTMLDivElement>(null);
  const active = drag !== null;

  // Moved directly in the DOM: no React render per pointer event.
  useLayoutEffect(() => {
    if (!active) return;
    return onDragMove((x, y) => {
      if (ref.current) ref.current.style.transform = position(x, y);
    });
  }, [active]);

  if (!drag) return null;
  return (
    <div
      ref={ref}
      aria-hidden="true"
      className="pointer-events-none fixed left-0 top-0 z-50 flex max-w-60 items-center gap-2 rounded-md border bg-popover px-2 py-1 text-xs text-foreground shadow-lg"
      style={{ transform: position(drag.x, drag.y) }}
    >
      <MusicNoteIcon size={13} className="shrink-0 text-primary" />
      <span className="truncate">{dragLabel(drag.tracks)}</span>
    </div>
  );
}

function position(x: number, y: number): string {
  return `translate(${x + 12}px, ${y + 12}px)`;
}
