import type { Track } from '../types';

/** Pointer travel (px) before a press on a row becomes a drag, not a click. */
export const DRAG_THRESHOLD = 5;

export function exceedsThreshold(dx: number, dy: number): boolean {
  return Math.hypot(dx, dy) >= DRAG_THRESHOLD;
}

/**
 * The tracks an action on `track` applies to: the whole selection, in list
 * order, when `track` is part of it; otherwise just that track. Selected paths
 * that are no longer shown (after a search or view change) are left out.
 */
export function tracksForAction(tracks: Track[], selected: Set<string>, track: Track): Track[] {
  if (!selected.has(track.path)) return [track];
  return tracks.filter((t) => selected.has(t.path));
}

/** "1 track" / "5 tracks". */
export function countTracks(n: number): string {
  return `${n} ${n === 1 ? 'track' : 'tracks'}`;
}

/** Text of the label that follows the cursor. */
export function dragLabel(tracks: Track[]): string {
  return tracks.length === 1 ? tracks[0].title : countTracks(tracks.length);
}

/** Confirmation after adding `requested` tracks, of which `added` were new. */
export function addedMessage(playlist: string, requested: number, added: number): string {
  const skipped = requested - added;
  if (added <= 0) {
    return requested === 1
      ? `Already in ${playlist}`
      : `All ${countTracks(requested)} are already in ${playlist}`;
  }
  const base = `Added ${countTracks(added)} to ${playlist}`;
  return skipped > 0 ? `${base} (${skipped} already there)` : base;
}

/** Where a drag can be dropped. */
export type DropTarget =
  | { kind: 'playlist'; id: string }
  | { kind: 'new' }
  /** Between two rows of the open playlist: before the row `index`. */
  | { kind: 'row'; index: number };

const NEW_TARGET = 'new';
const PLAYLIST_PREFIX = 'playlist:';
const ROW_PREFIX = 'row:';

/** Encodes a target for a `data-drop-target` attribute. */
export function encodeDropTarget(target: DropTarget): string {
  if (target.kind === 'new') return NEW_TARGET;
  if (target.kind === 'row') return `${ROW_PREFIX}${target.index}`;
  return `${PLAYLIST_PREFIX}${target.id}`;
}

export function parseDropTarget(value: string | null | undefined): DropTarget | null {
  if (value === NEW_TARGET) return { kind: 'new' };
  if (value?.startsWith(PLAYLIST_PREFIX) && value.length > PLAYLIST_PREFIX.length) {
    return { kind: 'playlist', id: value.slice(PLAYLIST_PREFIX.length) };
  }
  if (value && /^row:\d+$/.test(value)) {
    return { kind: 'row', index: Number(value.slice(ROW_PREFIX.length)) };
  }
  return null;
}

const EDGE_PX = 28;
const MAX_STEP_PX = 10;

/**
 * Pixels to scroll per frame when the pointer is at `y` in a scroll area
 * spanning `top`–`bottom`: negative near the top edge, positive near the
 * bottom, faster the closer it is, and 0 elsewhere.
 */
export function edgeScrollStep(y: number, top: number, bottom: number): number {
  if (y < top || y > bottom) return 0;
  if (y - top < EDGE_PX) return -Math.ceil(MAX_STEP_PX * (1 - (y - top) / EDGE_PX));
  if (bottom - y < EDGE_PX) return Math.ceil(MAX_STEP_PX * (1 - (bottom - y) / EDGE_PX));
  return 0;
}
