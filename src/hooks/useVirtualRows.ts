import { useCallback, useLayoutEffect, useState } from 'react';
import type { RefObject } from 'react';
import { visibleRange } from '../lib/rows';

/**
 * Which rows of a list with a fixed row height to render, following the scroll
 * position and size of `scroller`. Call `update` after scrolling from code, to
 * not wait for the scroll event.
 */
export function useVirtualRows(
  scroller: RefObject<HTMLElement | null>,
  count: number,
  rowHeight: number,
  overscan?: number,
) {
  const [range, setRange] = useState({ start: 0, end: 0 });

  const update = useCallback(() => {
    const el = scroller.current;
    if (!el) return;
    const next = visibleRange(el.scrollTop, el.clientHeight, count, rowHeight, overscan);
    setRange((r) => (r.start === next.start && r.end === next.end ? r : next));
  }, [scroller, count, rowHeight, overscan]);

  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    update();
    el.addEventListener('scroll', update, { passive: true });
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => {
      el.removeEventListener('scroll', update);
      observer.disconnect();
    };
  }, [scroller, update]);

  // The list may have become shorter since the range was measured.
  const end = Math.min(range.end, count);
  return { start: Math.min(range.start, end), end, update };
}
