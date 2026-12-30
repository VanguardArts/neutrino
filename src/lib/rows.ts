/** Rows of a long list that need to exist: those in view, plus `overscan`. */
export function visibleRange(
  scrollTop: number,
  height: number,
  count: number,
  rowHeight: number,
  overscan = 8,
): { start: number; end: number } {
  const first = Math.floor(scrollTop / rowHeight) - overscan;
  const last = Math.ceil((scrollTop + height) / rowHeight) + overscan;
  const end = Math.min(count, Math.max(0, last));
  return { start: Math.max(0, Math.min(first, end)), end };
}

/** The gap between rows nearest to `y` pixels below the top of the first row. */
export function gapAt(y: number, count: number, rowHeight: number): number {
  return Math.max(0, Math.min(count, Math.round(y / rowHeight)));
}

/**
 * The scroll position that brings row `i` into view with the least movement.
 * `inset` is the height covered by a sticky header.
 */
export function scrollToRow(
  i: number,
  scrollTop: number,
  height: number,
  rowHeight: number,
  inset = 0,
): number {
  const top = i * rowHeight;
  if (top < scrollTop) return top;
  const lowest = top + rowHeight + inset - height;
  return lowest > scrollTop ? lowest : scrollTop;
}
