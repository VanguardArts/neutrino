/**
 * True when the user is typing in a text/select field (where global transport
 * shortcuts must not fire). Range inputs are excluded so sliders stay usable.
 */
export function isTextEntry(el: HTMLElement | null): boolean {
  if (!el) return false;
  if (el.isContentEditable) return true;
  const tag = el.tagName.toUpperCase();
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (tag === 'INPUT') return (el as HTMLInputElement).type.toLowerCase() !== 'range';
  return false;
}
