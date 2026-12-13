import type { PlaybackMode } from '../types';

/** Returns a float in [0, 1). Injected so the ordering logic is testable. */
export type Rng = () => number;

/** A random index in [0, len) different from `cur` (requires len > 1). */
function randomOther(len: number, cur: number, rng: Rng): number {
  let r = cur;
  while (r === cur) r = Math.floor(rng() * len);
  return r;
}

/**
 * The track to preroll after `cur` for gapless playback, or `null` at the end
 * of a non-repeating queue.
 */
export function prerollIndex(
  len: number,
  cur: number,
  mode: PlaybackMode,
  rng: Rng = Math.random,
): number | null {
  if (len === 0 || cur < 0 || cur >= len) return null;
  if (mode === 'shuffle' && len > 1) return randomOther(len, cur, rng);
  if (mode === 'repeat-one') return cur;
  const n = cur + 1;
  if (n >= len) return mode === 'repeat' ? 0 : null;
  return n;
}

/**
 * The track the Next button plays, or `null` when there is nothing to do.
 * Unlike preroll, repeat-one does not pin Next to the current track.
 */
export function nextIndex(
  len: number,
  cur: number,
  mode: PlaybackMode,
  rng: Rng = Math.random,
): number | null {
  if (len === 0) return null;
  if (cur < 0) return 0;
  if (mode === 'shuffle' && len > 1) return randomOther(len, cur, rng);
  const n = cur + 1;
  if (n >= len) return mode === 'repeat' ? 0 : null;
  return n;
}

/** The track the Previous button plays (wraps from the first to the last). */
export function prevIndex(len: number, cur: number): number | null {
  if (len === 0) return null;
  return cur <= 0 ? len - 1 : cur - 1;
}

const MODE_ORDER: PlaybackMode[] = ['normal', 'shuffle', 'repeat', 'repeat-one'];

/** The mode after `mode` in the toolbar cycle. */
export function cycleMode(mode: PlaybackMode): PlaybackMode {
  return MODE_ORDER[(MODE_ORDER.indexOf(mode) + 1) % MODE_ORDER.length];
}

/** Maps the OS widget's repeat setting to a playback mode. */
export function modeFromRepeat(repeat: string): PlaybackMode {
  return repeat === 'one' ? 'repeat-one' : repeat === 'all' ? 'repeat' : 'normal';
}
