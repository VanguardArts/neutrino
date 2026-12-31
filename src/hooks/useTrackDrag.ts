import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import type { Track } from '../types';
import { edgeScrollStep, encodeDropTarget, exceedsThreshold, parseDropTarget } from '../lib/drag';
import { gapAt } from '../lib/rows';
import type { DropTarget } from '../lib/drag';
import { useLatest } from './useLatest';

export interface TrackDrag {
  tracks: Track[];
  /** Where the drag started being shown; later moves go to `onDragMove`. */
  x: number;
  y: number;
  /** Encoded drop target under the pointer (see `encodeDropTarget`). */
  over: string | null;
}

// The drag lives outside React state so that only the components showing it
// (sidebar, cursor label) re-render, not the whole app and its track list.
let current: TrackDrag | null = null;
const listeners = new Set<() => void>();
const moveListeners = new Set<(x: number, y: number) => void>();

function setDrag(next: TrackDrag | null) {
  current = next;
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** The drag in progress, or `null`. Updates when it starts, ends, or changes target. */
export function useActiveDrag(): TrackDrag | null {
  return useSyncExternalStore(subscribe, () => current);
}

/** Calls `listener` with every pointer position during a drag. */
export function onDragMove(listener: (x: number, y: number) => void): () => void {
  moveListeners.add(listener);
  return () => void moveListeners.delete(listener);
}

export type StartTrackDrag = (e: ReactPointerEvent, getTracks: () => Track[]) => void;

/**
 * Dragging tracks onto `data-drop-target` elements, or between the rows of a
 * `data-drop-rows` element, with pointer events. HTML5
 * drag and drop is not used because Tauri's native file-drop handler disables
 * it in the Windows webview.
 *
 * Returns the `onPointerDown` handler for a row. The press stays an ordinary
 * click until the pointer has moved a few pixels.
 */
export function useTrackDrag(
  onDrop: (tracks: Track[], target: DropTarget) => void,
): StartTrackDrag {
  const latestDrop = useLatest(onDrop);
  const cancelRef = useRef<(() => void) | null>(null);
  useEffect(() => () => cancelRef.current?.(), []);

  return useCallback(
    (e, getTracks) => {
      // Touch keeps scrolling the list.
      if (e.button !== 0 || e.pointerType === 'touch') return;
      cancelRef.current?.();

      const { pointerId, clientX: startX, clientY: startY } = e;
      let x = startX;
      let y = startY;
      let frame = 0;

      const updateTarget = () => {
        const el = document.elementFromPoint(x, y);
        const over = targetAt(el, y);
        if (current && current.over !== over) setDrag({ ...current, over });
      };

      const scrollAtEdges = () => {
        const area = document.elementFromPoint(x, y)?.closest('[data-drag-scroll]');
        if (area) {
          const { top, bottom } = area.getBoundingClientRect();
          const step = edgeScrollStep(y, top, bottom);
          if (step !== 0) {
            area.scrollTop += step;
            updateTarget();
          }
        }
        frame = requestAnimationFrame(scrollAtEdges);
      };

      const finish = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onCancel);
        window.removeEventListener('blur', finish);
        window.removeEventListener('keydown', onKey, true);
        cancelAnimationFrame(frame);
        document.documentElement.classList.remove('track-dragging');
        cancelRef.current = null;
        if (current) setDrag(null);
      };

      const onMove = (ev: PointerEvent) => {
        if (ev.pointerId !== pointerId) return;
        // The button was released where we could not see it.
        if (ev.buttons === 0) return finish();
        x = ev.clientX;
        y = ev.clientY;
        if (!current) {
          if (!exceedsThreshold(x - startX, y - startY)) return;
          const tracks = getTracks();
          if (tracks.length === 0) return finish();
          document.documentElement.classList.add('track-dragging');
          setDrag({ tracks, x, y, over: null });
          frame = requestAnimationFrame(scrollAtEdges);
        }
        updateTarget();
        moveListeners.forEach((l) => l(x, y));
      };

      const onUp = (ev: PointerEvent) => {
        if (ev.pointerId !== pointerId) return;
        x = ev.clientX;
        y = ev.clientY;
        if (current) {
          updateTarget();
          suppressNextClick();
        }
        const dropped = current;
        finish();
        const target = parseDropTarget(dropped?.over);
        if (dropped && target) latestDrop.current(dropped.tracks, target);
      };

      const onCancel = (ev: PointerEvent) => {
        if (ev.pointerId === pointerId) finish();
      };

      const onKey = (ev: KeyboardEvent) => {
        if (ev.key !== 'Escape' || !current) return;
        ev.preventDefault();
        ev.stopPropagation();
        finish();
        // The button is still down; its release must not count as a click.
        window.addEventListener('pointerup', suppressNextClick, { once: true });
      };

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onCancel);
      window.addEventListener('blur', finish);
      window.addEventListener('keydown', onKey, true);
      cancelRef.current = finish;
    },
    [latestDrop],
  );
}

/** The encoded drop target at an element, or the gap between two of its rows. */
function targetAt(el: Element | null, y: number): string | null {
  const target = el?.closest<HTMLElement>('[data-drop-target], [data-drop-rows]');
  if (!target) return null;
  const { dropTarget, dropRows, rowHeight } = target.dataset;
  if (dropRows === undefined) return dropTarget ?? null;
  const top = target.getBoundingClientRect().top;
  return encodeDropTarget({
    kind: 'row',
    index: gapAt(y - top, Number(dropRows), Number(rowHeight)),
  });
}

/** Swallows the click the browser fires right after a drag's button release. */
function suppressNextClick() {
  const swallow = (e: MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
  };
  window.addEventListener('click', swallow, { capture: true, once: true });
  setTimeout(() => window.removeEventListener('click', swallow, true), 0);
}
