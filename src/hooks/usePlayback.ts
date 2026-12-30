import { useCallback, useEffect, useRef, useState } from 'react';
import type { PlaybackMode, PlayerState, Track } from '../types';
import {
  EMPTY_QUEUE,
  addToQueue,
  advance,
  clearQueued,
  currentTrack,
  jumpToQueued,
  jumpToUpcoming,
  playNext,
  removeQueued,
  retreat,
  setQueueMode,
  settle,
  skipUnreadable,
  startList,
  type PlayQueue,
} from '../lib/queue';
import { samePlayerState } from '../lib/player';
import {
  enqueueNext,
  getState,
  isTauri,
  pause,
  play,
  resume,
  seek,
  setMode as syncMode,
  setVolume,
  stop,
  trackArtwork,
} from '../tauri';

export const initialPlayer: PlayerState = {
  path: null,
  positionSecs: 0,
  durationSecs: 0,
  paused: false,
  playing: false,
  volume: 0.9,
  sourceId: null,
};

export type ErrorReporter = (context: string, err: unknown) => void;

/** Unreadable tracks to skip in a row before giving up. */
const MAX_SKIPS = 10;

// Increases for as long as the backend runs, even across a page reload.
let lastRequest = 0;
const nextRequest = () => (lastRequest = Math.max(lastRequest + 1, Date.now()));

/** The track lined up in the backend to follow a source without a gap. */
interface Lookahead {
  after: number;
  track: Track | null;
}

/**
 * The playback engine as seen from the UI: the native player state (polled),
 * the play queue, artwork for the current track, and every transport action.
 *
 * Gapless playback works by keeping the next track lined up in the backend;
 * the poll loop notices when it has begun (the source id changes). Whenever
 * the queue changes, `lineUp` replaces it if something else should follow.
 */
export function usePlayback(reportError: ErrorReporter) {
  const [player, setPlayer] = useState<PlayerState>(initialPlayer);
  const [queue, setQueue] = useState<PlayQueue>(EMPTY_QUEUE);
  const [artwork, setArtwork] = useState<string | null>(null);
  const [stopAfterCurrent, setStopAfterCurrentState] = useState(false);

  // Mirrored into refs so the poll loop and event handlers read fresh values.
  const playerRef = useRef(player);
  const queueRef = useRef(queue);
  const stopAfterRef = useRef(false);
  const lastVolumeRef = useRef(0.9);
  const pollFailuresRef = useRef(0);
  /** The backend source being heard, once it has been loaded. */
  const sourceRef = useRef<number | null>(null);
  const lookaheadRef = useRef<Lookahead | null>(null);
  /** The play request being loaded. The poll loop waits for it. */
  const loadingRef = useRef<number | null>(null);
  /** Changes when a load starts or ends, making older polls out of date. */
  const epochRef = useRef(0);
  /** Whether the user wants sound, for a pause while a track is loading. */
  const wantPlayingRef = useRef(false);

  const updatePlayer = useCallback((change: Partial<PlayerState>) => {
    const next = { ...playerRef.current, ...change };
    // Keep the previous object when nothing changed, so an idle or paused
    // player doesn't re-render the whole tree twice a second.
    if (samePlayerState(playerRef.current, next)) return;
    playerRef.current = next;
    setPlayer(next);
  }, []);

  const lineUp = useCallback(async () => {
    const after = sourceRef.current;
    if (after === null || loadingRef.current !== null) return;
    const q = stopAfterRef.current ? null : advance(queueRef.current, true);
    const track = q && currentTrack(q);
    const have = lookaheadRef.current?.after === after ? lookaheadRef.current : null;
    if ((have?.track?.path ?? null) === (track?.path ?? null)) return;
    lookaheadRef.current = { after, track };
    try {
      await enqueueNext(track?.path ?? null, after, nextRequest());
    } catch (e) {
      // Not retried: it is skipped, with a message, when its turn comes.
      console.warn('[neutrino] could not line up the next track:', e);
    }
  }, []);

  /** Changes the queue without interrupting the current track. */
  const editQueue = useCallback(
    (q: PlayQueue) => {
      queueRef.current = q;
      setQueue(q);
      void lineUp();
    },
    [lineUp],
  );

  /** Loads the queue's current track. */
  const load = useCallback(
    async (
      q: PlayQueue,
      { startSecs = 0, paused = false } = {},
    ): Promise<'ok' | 'failed' | 'superseded'> => {
      const track = currentTrack(q);
      if (!track) return 'failed';
      const request = nextRequest();
      loadingRef.current = request;
      epochRef.current += 1;
      wantPlayingRef.current = !paused;
      queueRef.current = q;
      setQueue(q);
      updatePlayer({
        path: track.path,
        positionSecs: startSecs,
        durationSecs: track.durationSecs,
        paused,
        playing: !paused,
      });
      let source: number | null = null;
      let failure: unknown;
      try {
        source = await play(track.path, request, startSecs, paused);
      } catch (e) {
        failure = e ?? 'unknown error';
      }
      if (loadingRef.current !== request) return 'superseded';
      loadingRef.current = null;
      epochRef.current += 1;
      if (failure !== undefined) {
        reportError(`Could not play “${track.title}”`, failure);
        return 'failed';
      }
      if (source === null) return 'superseded';
      sourceRef.current = source;
      lookaheadRef.current = null;
      // Paused or resumed while loading.
      if (wantPlayingRef.current === paused) {
        await (paused ? resume() : pause()).catch((e) => reportError('Could not pause', e));
      }
      void lineUp();
      return 'ok';
    },
    [lineUp, reportError, updatePlayer],
  );

  /** Plays what the user picked. If it cannot be read, nothing changes. */
  const loadChosen = useCallback(
    async (q: PlayQueue) => {
      const before = queueRef.current;
      const result = await load(q);
      if (result !== 'failed') return;
      queueRef.current = before;
      setQueue(before);
      // Whatever was playing still is; the next poll shows it again.
      if (sourceRef.current === null) updatePlayer({ path: null, playing: false, paused: false });
    },
    [load, updatePlayer],
  );

  /** Stops the backend and clears the now-playing state. */
  const halt = useCallback(async () => {
    loadingRef.current = null;
    epochRef.current += 1;
    sourceRef.current = null;
    lookaheadRef.current = null;
    wantPlayingRef.current = false;
    updatePlayer({ path: null, positionSecs: 0, durationSecs: 0, paused: false, playing: false });
    await stop(nextRequest()).catch((e) => reportError('Could not stop playback', e));
  }, [reportError, updatePlayer]);

  /** Loads `q`, skipping over tracks that cannot be read. */
  const loadOrSkip = useCallback(
    async (q: PlayQueue | null, options?: { paused?: boolean }) => {
      for (let skips = 0; q && skips < MAX_SKIPS; skips++) {
        if ((await load(q, options)) !== 'failed') return;
        // Not `auto`: repeat-one would try the same file again.
        q = skipUnreadable(q);
      }
      await halt();
    },
    [halt, load],
  );

  /** Makes `list` the queue and plays its `i`-th track. */
  const playFrom = useCallback(
    (list: readonly Track[], i: number) => loadChosen(startList(queueRef.current, list, i)),
    [loadChosen],
  );

  /** Starts `list` when nothing is loaded: at the top, or anywhere in shuffle. */
  const playList = useCallback(
    (list: readonly Track[]) => {
      const q = queueRef.current;
      if (q.upNext.length > 0) return loadOrSkip(advance({ ...q, manual: null }, false));
      if (list.length === 0) return Promise.resolve();
      const i = q.mode === 'shuffle' ? Math.floor(Math.random() * list.length) : 0;
      return loadOrSkip(startList(q, list, i));
    },
    [loadOrSkip],
  );

  const next = useCallback(() => {
    const q = advance(queueRef.current, false);
    if (q) void loadOrSkip(q);
  }, [loadOrSkip]);

  const prev = useCallback(() => {
    const q = retreat(queueRef.current);
    if (q) void loadChosen(q);
  }, [loadChosen]);

  const setStopAfterCurrent = useCallback(
    (on: boolean) => {
      stopAfterRef.current = on;
      setStopAfterCurrentState(on);
      void lineUp();
    },
    [lineUp],
  );

  // Poll native playback state, and follow gapless transitions.
  useEffect(() => {
    if (!isTauri) return;
    const id = setInterval(async () => {
      if (loadingRef.current !== null) return;
      const epoch = epochRef.current;
      try {
        const s = await getState();
        pollFailuresRef.current = 0;
        // Asked before a track was loaded or stopped: out of date.
        if (epoch !== epochRef.current) return;
        const source = sourceRef.current;

        if (s.sourceId === null && source !== null) {
          // The track ended with nothing lined up behind it.
          sourceRef.current = null;
          lookaheadRef.current = null;
          const paused = stopAfterRef.current;
          if (paused) setStopAfterCurrent(false);
          await loadOrSkip(advance(queueRef.current, true), { paused });
          return;
        }

        if (s.sourceId !== null && s.sourceId !== source) {
          const following = lookaheadRef.current;
          sourceRef.current = s.sourceId;
          lookaheadRef.current = null;
          if (following?.after === source && following.track) {
            editQueue(settle(queueRef.current, following.track));
          }
        }
        updatePlayer(s);
      } catch (e) {
        // A single failed poll is transient; report a persistent failure once.
        pollFailuresRef.current += 1;
        if (pollFailuresRef.current === 10) {
          reportError('Lost contact with the audio engine', e);
        }
      }
    }, 500);
    return () => clearInterval(id);
  }, [editQueue, loadOrSkip, reportError, setStopAfterCurrent, updatePlayer]);

  // Artwork of the current track.
  const { path } = player;
  useEffect(() => {
    if (!isTauri || !path) {
      setArtwork(null);
      return;
    }
    let cancelled = false;
    trackArtwork(path)
      .catch((e) => {
        // Artwork is cosmetic; a track without readable art just shows the
        // placeholder. Logged rather than toasted to avoid noise.
        console.warn('[neutrino] artwork unavailable:', e);
        return null;
      })
      .then((art) => {
        if (!cancelled) setArtwork(art);
      });
    return () => {
      cancelled = true;
    };
  }, [path]);

  const { mode } = queue;
  const setMode = useCallback(
    (m: PlaybackMode) => editQueue(setQueueMode(queueRef.current, m)),
    [editQueue],
  );

  // Keep the backend aware of the playback mode so the OS widget can reflect
  // shuffle/repeat.
  useEffect(() => {
    if (!isTauri) return;
    syncMode(mode).catch((e) => reportError('Could not sync the playback mode', e));
  }, [mode, reportError]);

  /** Shows a saved queue, paused where it was left. */
  const restore = useCallback(
    async (q: PlayQueue, startSecs: number) => {
      // The user, or a file opened from outside, was faster.
      if (loadingRef.current !== null || sourceRef.current !== null) return;
      if ((await load(q, { startSecs, paused: true })) === 'failed') await halt();
    },
    [halt, load],
  );

  const pausePlayback = useCallback(() => {
    if (!playerRef.current.playing) return;
    wantPlayingRef.current = false;
    updatePlayer({ paused: true, playing: false });
    // While loading, `load` pauses once the track is there.
    if (loadingRef.current === null) pause().catch((e) => reportError('Could not pause', e));
  }, [reportError, updatePlayer]);

  /** Resumes, or starts `list` when nothing is loaded. */
  const playOrResume = useCallback(
    (list: readonly Track[]) => {
      const p = playerRef.current;
      if (p.playing) return;
      if (!p.path) return void playList(list);
      wantPlayingRef.current = true;
      updatePlayer({ paused: false, playing: true });
      if (loadingRef.current === null) resume().catch((e) => reportError('Could not resume', e));
    },
    [playList, reportError, updatePlayer],
  );

  const togglePlay = (list: readonly Track[]) => {
    if (playerRef.current.playing) pausePlayback();
    else playOrResume(list);
  };

  const onSeek = useCallback(
    (secs: number) => {
      updatePlayer({ positionSecs: secs });
      seek(secs).catch((e) => reportError('Could not seek', e));
    },
    [reportError, updatePlayer],
  );

  // Relative seek (arrow keys, OS widget). `playerRef` is kept current
  // synchronously, so held-key repeat works.
  const seekBy = useCallback(
    (delta: number) => {
      const p = playerRef.current;
      if (p.durationSecs <= 0) return;
      onSeek(Math.min(p.durationSecs, Math.max(0, p.positionSecs + delta)));
    },
    [onSeek],
  );

  const onVolume = async (volume: number) => {
    updatePlayer({ volume });
    lastVolumeRef.current = volume > 0 ? volume : lastVolumeRef.current;
    await setVolume(volume).catch((e) => reportError('Could not set the volume', e));
  };

  const toggleMute = async () => {
    const volume = player.volume > 0 ? 0 : lastVolumeRef.current || 0.9;
    updatePlayer({ volume });
    await setVolume(volume).catch((e) => reportError('Could not set the volume', e));
  };

  /** Applies a volume restored from saved settings. */
  const restoreVolume = useCallback(
    async (volume: number) => {
      updatePlayer({ volume });
      lastVolumeRef.current = volume > 0 ? volume : 0.9;
      await setVolume(volume);
    },
    [updatePlayer],
  );

  return {
    player,
    queue,
    mode,
    setMode,
    artwork,
    playFrom,
    next,
    prev,
    playNext: (tracks: Track[]) => editQueue(playNext(queueRef.current, tracks)),
    addToQueue: (tracks: Track[]) => editQueue(addToQueue(queueRef.current, tracks)),
    removeQueued: (i: number) => editQueue(removeQueued(queueRef.current, i)),
    clearQueued: () => editQueue(clearQueued(queueRef.current)),
    jumpToQueued: (i: number) => void loadChosen(jumpToQueued(queueRef.current, i)),
    jumpToUpcoming: (i: number) => void loadChosen(jumpToUpcoming(queueRef.current, i)),
    stopAfterCurrent,
    setStopAfterCurrent,
    restore,
    togglePlay,
    playOrResume,
    pausePlayback,
    stopPlayback: halt,
    onSeek,
    seekBy,
    onVolume,
    toggleMute,
    restoreVolume,
  };
}
