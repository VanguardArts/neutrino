import type { PlaybackMode, Track } from '../types';

/** Returns a float in [0, 1). Injected so the ordering logic is testable. */
export type Rng = () => number;

/**
 * What plays now and next. All functions here return a new queue.
 *
 * Playback walks through `list` in `order`. Tracks queued by hand (`upNext`)
 * are played first, without moving the place in the list.
 */
export interface PlayQueue {
  readonly mode: PlaybackMode;
  /** The list playback was started from. */
  readonly list: readonly Track[];
  /**
   * Indices into `list`, in play order. With shuffle, every track comes once
   * before any repeats; another round is added before the last one runs out.
   */
  readonly order: readonly number[];
  /** Position in `order` (-1 before the first track). */
  readonly pos: number;
  /** Set while a track from `upNext` plays. */
  readonly manual: Track | null;
  /** Tracks queued by hand. */
  readonly upNext: readonly Track[];
  /** Where playback was before, latest last, for Previous. */
  readonly past: readonly { pos: number; manual: Track | null }[];
}

const MAX_PAST = 200;

export const EMPTY_QUEUE: PlayQueue = {
  mode: 'normal',
  list: [],
  order: [],
  pos: -1,
  manual: null,
  upNext: [],
  past: [],
};

/** Moves to another place, remembering this one. */
function moveTo(q: PlayQueue, change: Partial<PlayQueue>): PlayQueue {
  if (!currentTrack(q)) return { ...q, ...change };
  const past = [...q.past, { pos: q.pos, manual: q.manual }].slice(-MAX_PAST);
  return { ...q, ...change, past };
}

function shuffled(indices: number[], rng: Rng): number[] {
  const a = [...indices];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

const range = (n: number) => Array.from({ length: n }, (_, i) => i);

/** Shuffle never runs out: adds a round when the last track is reached. */
function withLookahead(q: PlayQueue, rng: Rng): PlayQueue {
  const n = q.list.length;
  if (q.mode !== 'shuffle' || n < 2 || q.pos < q.order.length - 1) return q;
  const round = shuffled(range(n), rng);
  // Not the same track twice in a row.
  if (round[0] === q.order[q.pos]) [round[0], round[n - 1]] = [round[n - 1], round[0]];
  // Older rounds are only needed for Previous; keep one.
  const drop = Math.max(0, q.order.length - n);
  return {
    ...q,
    order: [...q.order.slice(drop), ...round],
    pos: q.pos - drop,
    past: q.past.map((p) => ({ ...p, pos: p.pos - drop })).filter((p) => p.pos >= 0),
  };
}

/** Rebuilds the play order for `mode`, staying on list index `at` (-1: none). */
function reorder(before: PlayQueue, mode: PlaybackMode, at: number, rng: Rng): PlayQueue {
  const q = { ...before, past: [] };
  const all = range(q.list.length);
  if (mode !== 'shuffle') return { ...q, mode, order: all, pos: at };
  const order =
    at < 0
      ? shuffled(all, rng)
      : [
          at,
          ...shuffled(
            all.filter((i) => i !== at),
            rng,
          ),
        ];
  return withLookahead({ ...q, mode, order, pos: at < 0 ? -1 : 0 }, rng);
}

/** The track that is playing, or was last. */
export function currentTrack(q: PlayQueue): Track | null {
  return q.manual ?? q.list[q.order[q.pos]] ?? null;
}

/** Plays `list` from index `i`. Tracks queued by hand stay queued. */
export function startList(
  q: PlayQueue,
  list: readonly Track[],
  i: number,
  rng: Rng = Math.random,
): PlayQueue {
  return reorder({ ...q, list, manual: null }, q.mode, i, rng);
}

export function setQueueMode(q: PlayQueue, mode: PlaybackMode, rng: Rng = Math.random): PlayQueue {
  if (mode === q.mode) return q;
  // Repeat modes change what happens at the end, not the order.
  if (mode !== 'shuffle' && q.mode !== 'shuffle') return { ...q, mode };
  return reorder(q, mode, q.order[q.pos] ?? -1, rng);
}

/**
 * Moves on to the next track, or returns `null` at the end. `auto` is a track
 * ending by itself, which repeat-one answers by playing it again; the Next
 * button moves on.
 */
export function advance(q: PlayQueue, auto: boolean, rng: Rng = Math.random): PlayQueue | null {
  if (auto && q.mode === 'repeat-one' && currentTrack(q)) return q;
  if (q.upNext.length > 0) return moveTo(q, { manual: q.upNext[0], upNext: q.upNext.slice(1) });
  if (q.pos + 1 < q.order.length) {
    return withLookahead(moveTo(q, { manual: null, pos: q.pos + 1 }), rng);
  }
  if (q.mode === 'repeat' && q.order.length > 0) return moveTo(q, { manual: null, pos: 0 });
  return null;
}

/** Moves on from a track that cannot be read; Previous will not return to it. */
export function skipUnreadable(q: PlayQueue, rng: Rng = Math.random): PlayQueue | null {
  const next = advance(q, false, rng);
  return next && { ...next, past: next.past.slice(0, -1) };
}

/**
 * Back to the track heard before this one, also if it was queued by hand. With
 * none, to the one before it in the list. `null` with nothing to play.
 */
export function retreat(q: PlayQueue): PlayQueue | null {
  const last = q.past[q.past.length - 1];
  if (last) return { ...q, ...last, past: q.past.slice(0, -1) };
  if (q.order.length === 0) return null;
  if (q.manual && q.pos >= 0) return { ...q, manual: null };
  if (q.pos > 0) return { ...q, manual: null, pos: q.pos - 1 };
  // Before the first track: a list wraps around, a shuffle starts over.
  return { ...q, manual: null, pos: q.mode === 'shuffle' ? 0 : q.order.length - 1 };
}

/**
 * The queue once `track` is heard, having been lined up to follow the current
 * one. Usually the same as `advance`, unless the queue was edited in the last
 * moment and the old next track had already begun.
 */
export function settle(q: PlayQueue, track: Track, rng: Rng = Math.random): PlayQueue {
  const next = advance(q, true, rng);
  if (next && currentTrack(next)?.path === track.path) return next;
  if (q.list[q.order[q.pos + 1]]?.path === track.path) {
    return withLookahead(moveTo(q, { manual: null, pos: q.pos + 1 }), rng);
  }
  return moveTo(q, { manual: track });
}

/** Queues tracks right after the current one, ahead of others queued by hand. */
export function playNext(q: PlayQueue, tracks: readonly Track[]): PlayQueue {
  return { ...q, upNext: [...tracks, ...q.upNext] };
}

/** Queues tracks after others queued by hand. */
export function addToQueue(q: PlayQueue, tracks: readonly Track[]): PlayQueue {
  return { ...q, upNext: [...q.upNext, ...tracks] };
}

export function removeQueued(q: PlayQueue, i: number): PlayQueue {
  return { ...q, upNext: q.upNext.filter((_, k) => k !== i) };
}

export function clearQueued(q: PlayQueue): PlayQueue {
  return { ...q, upNext: [] };
}

/** Plays the `i`-th hand-queued track now. */
export function jumpToQueued(q: PlayQueue, i: number): PlayQueue {
  return moveTo(removeQueued(q, i), { manual: q.upNext[i] });
}

/** Skips ahead to the `i`-th upcoming track of the list (see `upcoming`). */
export function jumpToUpcoming(q: PlayQueue, i: number, rng: Rng = Math.random): PlayQueue {
  return withLookahead(moveTo(q, { manual: null, pos: q.pos + 1 + i }), rng);
}

/** The next tracks of the list, after any queued by hand, and how many there are. */
export function upcoming(q: PlayQueue, limit: number): { tracks: Track[]; total: number } {
  const rest = q.order.slice(q.pos + 1, q.pos + 1 + limit);
  return { tracks: rest.map((i) => q.list[i]), total: q.order.length - q.pos - 1 };
}

/** A queue as it is saved between runs. */
export interface SavedQueue {
  paths: string[];
  order: number[];
  pos: number;
  manual: string | null;
  upNext: string[];
}

export function saveQueue(q: PlayQueue): SavedQueue {
  return {
    paths: q.list.map((t) => t.path),
    order: [...q.order],
    pos: q.pos,
    manual: q.manual?.path ?? null,
    upNext: q.upNext.map((t) => t.path),
  };
}

/**
 * Rebuilds a saved queue from the tracks that still exist, or `null` when the
 * track that was playing is gone or the data is malformed.
 */
export function restoreQueue(
  saved: Partial<SavedQueue> | null,
  tracks: ReadonlyMap<string, Track>,
  mode: PlaybackMode,
  rng: Rng = Math.random,
): PlayQueue | null {
  if (!saved || !Array.isArray(saved.paths) || !Array.isArray(saved.order)) return null;
  const list: Track[] = [];
  const moved = new Map<number, number>();
  saved.paths.forEach((path, i) => {
    const track = tracks.get(path);
    if (track) moved.set(i, list.push(track) - 1);
  });

  const order: number[] = [];
  let pos = -1;
  saved.order.forEach((old, i) => {
    const now = moved.get(old);
    if (now === undefined) return;
    order.push(now);
    // A vanished track leaves the place at the one before it.
    if (i <= (saved.pos ?? -1)) pos = order.length - 1;
  });

  const manual = (saved.manual && tracks.get(saved.manual)) || null;
  const wanted = saved.manual ?? saved.paths[saved.order[saved.pos ?? -1]];
  const upNext = (Array.isArray(saved.upNext) ? saved.upNext : [])
    .map((p) => tracks.get(p))
    .filter((t) => t !== undefined);
  const q = withLookahead({ mode, list, order, pos, manual, upNext, past: [] }, rng);
  return wanted !== undefined && currentTrack(q)?.path === wanted ? q : null;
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
