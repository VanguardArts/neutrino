import { useEffect, useRef } from 'react';
import type { PlayerState } from '../types';
import { COLLECTION } from '../lib/constants';
import { restoreQueue, saveQueue, type PlayQueue, type SavedQueue } from '../lib/queue';
import { isTauri, readTracks, storeGet, storeSet } from '../tauri';
import { useLatest } from './useLatest';

const QUEUE_KEY = 'session-queue';
const POSITION_KEY = 'session-position';
/** How much listening a crash can lose. */
const SAVE_EVERY_SECS = 5;

interface SavedPosition {
  path: string;
  secs: number;
}

const save = (key: string, value: unknown) =>
  storeSet(COLLECTION, key, JSON.stringify(value)).catch((e) =>
    console.warn('[neutrino] could not save the session:', e),
  );

/**
 * Remembers the queue and the position in the current track, and brings them
 * back, paused, on the next launch. Failures are only logged: this is a
 * convenience, and the player works the same without it.
 */
export function useSession(
  playback: {
    player: PlayerState;
    queue: PlayQueue;
    restore: (q: PlayQueue, startSecs: number) => Promise<void>;
  },
  settingsLoaded: boolean,
) {
  const { player, queue } = playback;
  const latest = useLatest(playback);
  const startedRef = useRef(false);
  // Nothing is saved before the previous session has been read.
  const readyRef = useRef(false);

  useEffect(() => {
    if (!isTauri || !settingsLoaded || startedRef.current) return;
    startedRef.current = true;
    (async () => {
      try {
        const [rawQueue, rawPosition] = await Promise.all([
          storeGet(COLLECTION, QUEUE_KEY),
          storeGet(COLLECTION, POSITION_KEY),
        ]);
        const saved = rawQueue ? (JSON.parse(rawQueue) as Partial<SavedQueue>) : null;
        const at = rawPosition ? (JSON.parse(rawPosition) as Partial<SavedPosition>) : null;
        if (saved && at?.path) {
          const paths = new Set([...(saved.paths ?? []), ...(saved.upNext ?? [])]);
          if (saved.manual) paths.add(saved.manual);
          const found = new Map((await readTracks([...paths])).map((t) => [t.path, t]));
          const q = restoreQueue(saved, found, latest.current.queue.mode);
          const secs = typeof at.secs === 'number' && at.secs > 0 ? at.secs : 0;
          if (q) await latest.current.restore(q, secs);
        }
      } catch (e) {
        console.warn('[neutrino] could not restore the last session:', e);
      } finally {
        readyRef.current = true;
        // Something was started in the meantime.
        const { player, queue } = latest.current;
        if (player.path) void save(QUEUE_KEY, saveQueue(queue));
      }
    })();
  }, [latest, settingsLoaded]);

  useEffect(() => {
    if (isTauri && readyRef.current) void save(QUEUE_KEY, saveQueue(queue));
  }, [queue]);

  // Every few seconds while playing, and at once when pausing or changing track.
  const { path, paused } = player;
  const step = Math.floor(player.positionSecs / SAVE_EVERY_SECS);
  useEffect(() => {
    if (!isTauri || !readyRef.current) return;
    const { path, positionSecs } = latest.current.player;
    void save(POSITION_KEY, path ? { path, secs: positionSecs } : null);
  }, [latest, path, paused, step]);
}
