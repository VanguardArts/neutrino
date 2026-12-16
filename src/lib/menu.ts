/** The item or point a menu opens next to, in viewport pixels. */
export interface MenuAnchor {
  left: number;
  right: number;
  top: number;
}

const MARGIN = 8;

/**
 * Where to put a menu of `size`: to the right of its anchor, or to the left if
 * it does not fit there, and always inside the window.
 */
export function placeMenu(
  anchor: MenuAnchor,
  size: { width: number; height: number },
  viewport: { width: number; height: number },
): { x: number; y: number } {
  const maxX = viewport.width - size.width - MARGIN;
  const maxY = viewport.height - size.height - MARGIN;
  const leftSide = anchor.left - size.width;
  const x = anchor.right > maxX && leftSide >= MARGIN ? leftSide : anchor.right;
  return {
    x: Math.max(MARGIN, Math.min(x, maxX)),
    y: Math.max(MARGIN, Math.min(anchor.top, maxY)),
  };
}
