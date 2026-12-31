import { describe, expect, it } from 'vitest';
import type { PlaybackMode, Track } from '../types';
import {
  EMPTY_QUEUE,
  addToQueue,
  advance,
  currentTrack,
  cycleMode,
  jumpToQueued,
  jumpToUpcoming,
  modeFromRepeat,
  playNext,
  removeQueued,
  restoreQueue,
  retreat,
  saveQueue,
  setQueueMode,
  settle,
  skipUnreadable,
  startList,
  upcoming,
  type PlayQueue,
} from './queue';

const t = (path: string): Track => ({ path, fileName: path, title: path, durationSecs: 1 });
const tracks = (s: string) => [...s].map(t);
const names = (list: readonly Track[]) => list.map((x) => x.path).join('');
const now = (q: PlayQueue | null) => (q ? currentTrack(q)?.path : null);

/** A small deterministic RNG. */
const rng =
  (seed = 1) =>
  () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };

const start = (s: string, i: number, mode: PlaybackMode = 'normal') =>
  startList({ ...EMPTY_QUEUE, mode }, tracks(s), i, rng());

/** Plays on `n` times and returns what is heard. */
function listen(q: PlayQueue, n: number, auto = true, r = rng(7)): string {
  let heard = '';
  let at: PlayQueue | null = q;
  for (let i = 0; i < n && at; i++) {
    at = advance(at, auto, r);
    heard += now(at) ?? '.';
  }
  return heard;
}

describe('playing through a list', () => {
  it('plays in order and stops at the end', () => {
    expect(listen(start('abc', 0), 5)).toBe('bc.');
  });
  it('wraps with repeat', () => {
    expect(listen(start('abc', 1, 'repeat'), 4)).toBe('cabc');
  });
  it('repeats one track by itself, but Next moves on', () => {
    expect(listen(start('abc', 0, 'repeat-one'), 3)).toBe('aaa');
    expect(listen(start('abc', 0, 'repeat-one'), 3, false)).toBe('bc.');
  });
  it('goes back, and wraps from the first track to the last', () => {
    expect(now(retreat(start('abc', 2)))).toBe('b');
    expect(now(retreat(start('abc', 0)))).toBe('c');
    expect(retreat(EMPTY_QUEUE)).toBeNull();
  });
});

describe('shuffle', () => {
  it('plays every track once per round, never one twice in a row', () => {
    for (let seed = 1; seed < 40; seed++) {
      const q = startList({ ...EMPTY_QUEUE, mode: 'shuffle' }, tracks('abcde'), 2, rng(seed));
      const heard = 'c' + listen(q, 14, true, rng(seed + 100));
      for (const round of [heard.slice(0, 5), heard.slice(5, 10), heard.slice(10)]) {
        expect([...round].sort().join('')).toBe('abcde');
      }
      expect(heard).not.toMatch(/(.)\1/);
    }
  });
  it('goes back to what was just heard', () => {
    const q = start('abcdef', 0, 'shuffle');
    const one = advance(q, true)!;
    const two = advance(one, true)!;
    expect(now(retreat(two))).toBe(now(one));
    expect(now(retreat(retreat(two)!))).toBe('a');
    expect(now(retreat(q))).toBe('a');
  });
  it('keeps the current track when switched on and off', () => {
    const on = setQueueMode(start('abcde', 2), 'shuffle', rng());
    expect(now(on)).toBe('c');
    expect(names(upcoming(on, 9).tracks).length).toBe(4);
    const off = setQueueMode(advance(on, true)!, 'normal');
    expect(upcoming(off, 9).total).toBe('abcde'.length - 'abcde'.indexOf(now(off)!) - 1);
  });
  it('does not grow without bound', () => {
    let q = start('abc', 0, 'shuffle');
    for (let i = 0; i < 100; i++) q = advance(q, true)!;
    expect(q.order.length).toBeLessThanOrEqual(9);
  });
  it('ends after a single track, as other modes do', () => {
    expect(listen(start('a', 0, 'shuffle'), 2)).toBe('.');
  });
});

describe('tracks queued by hand', () => {
  it('come first, then the list carries on', () => {
    let q = start('abc', 0);
    q = addToQueue(q, tracks('xy'));
    q = playNext(q, tracks('n'));
    expect(listen(q, 6)).toBe('nxybc.');
  });
  it('are heard even after the list has ended', () => {
    expect(listen(addToQueue(start('ab', 1), tracks('x')), 2)).toBe('x.');
    expect(listen(addToQueue(EMPTY_QUEUE, tracks('x')), 2)).toBe('x.');
  });
  it('Previous returns to the list', () => {
    const q = advance(playNext(start('abc', 1), tracks('x')), false)!;
    expect(now(q)).toBe('x');
    expect(now(retreat(q))).toBe('b');
  });
  it('Previous retraces hand-queued tracks and jumps', () => {
    let q = advance(addToQueue(start('abcdef', 0), tracks('xy')), true)!; // x
    q = advance(advance(q, true)!, true)!; // y, b
    q = jumpToUpcoming(q, 2); // e
    let heard = now(q)!;
    for (let i = 0; i < 4; i++) {
      q = retreat(q)!;
      heard += now(q);
    }
    expect(heard).toBe('ebyxa');
    // Going on from there continues with the list.
    expect(now(advance(q, false))).toBe('b');
  });
  it('Previous does not return to a track that could not be read', () => {
    const q = skipUnreadable(advance(start('abc', 0), false)!)!;
    expect(now(q)).toBe('c');
    expect(now(retreat(q))).toBe('a');
  });
  it('survive starting another list', () => {
    const q = startList(addToQueue(start('abc', 0), tracks('x')), tracks('de'), 0);
    expect(listen(q, 3)).toBe('xe.');
  });
  it('can be removed and jumped to', () => {
    const q = addToQueue(start('ab', 0), tracks('xyz'));
    expect(names(removeQueued(q, 1).upNext)).toBe('xz');
    const jumped = jumpToQueued(q, 1);
    expect(now(jumped)).toBe('y');
    expect(names(jumped.upNext)).toBe('xz');
  });
  it('stay queued when skipping ahead in the list', () => {
    const q = jumpToUpcoming(addToQueue(start('abcd', 0), tracks('x')), 1);
    expect(now(q)).toBe('c');
    expect(listen(q, 3)).toBe('xd.');
  });
});

describe('settle', () => {
  it('is the ordinary next track', () => {
    expect(settle(start('abc', 0), t('b'))).toEqual(advance(start('abc', 0), true));
  });
  it('keeps a queue that was edited too late to be heard next', () => {
    const q = settle(playNext(start('abc', 0), tracks('x')), t('b'));
    expect(now(q)).toBe('b');
    expect(listen(q, 2)).toBe('xc');
  });
});

describe('saving and restoring', () => {
  const map = (s: string) => new Map(tracks(s).map((x) => [x.path, x]));

  it('round-trips', () => {
    const q = addToQueue(advance(start('abcd', 1, 'shuffle'), true)!, tracks('x'));
    expect(restoreQueue(saveQueue(q), map('abcdx'), 'shuffle')).toEqual({ ...q, past: [] });
  });
  it('leaves out files that are gone', () => {
    const q = restoreQueue(saveQueue(start('abcd', 2)), map('acd'), 'normal')!;
    expect(now(q)).toBe('c');
    expect(names(q.list)).toBe('acd');
    expect(listen(q, 2)).toBe('d.');
  });
  it('restores a track that was queued by hand', () => {
    const q = advance(playNext(start('ab', 0), tracks('x')), true)!;
    expect(listen(restoreQueue(saveQueue(q), map('abx'), 'normal')!, 1)).toBe('b');
  });
  it('gives up when the playing track is gone or the data is bad', () => {
    expect(restoreQueue(saveQueue(start('ab', 0)), map('b'), 'normal')).toBeNull();
    expect(restoreQueue(null, map('a'), 'normal')).toBeNull();
    expect(restoreQueue({ paths: ['a'] }, map('a'), 'normal')).toBeNull();
    expect(restoreQueue({ paths: ['a'], order: [9], pos: 0 }, map('a'), 'normal')).toBeNull();
  });
});

describe('mode helpers', () => {
  it('cycles normal → shuffle → repeat → repeat-one → normal', () => {
    expect(cycleMode('normal')).toBe('shuffle');
    expect(cycleMode('shuffle')).toBe('repeat');
    expect(cycleMode('repeat')).toBe('repeat-one');
    expect(cycleMode('repeat-one')).toBe('normal');
  });
  it('maps OS repeat values', () => {
    expect(modeFromRepeat('one')).toBe('repeat-one');
    expect(modeFromRepeat('all')).toBe('repeat');
    expect(modeFromRepeat('off')).toBe('normal');
  });
});
