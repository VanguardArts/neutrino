import { useCallback, useEffect, useRef, useState } from 'react';
import type { PlaybackMode, PlayerState, Track } from '../types';
import { nextIndex, prerollIndex, prevIndex } from '../lib/queue';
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
  queueDepth: 0,
};

export type ErrorReporter = (context: string, err: unknown) => void;

/**
 * The playback engine as seen from the UI: the native player state (polled),
 * the play queue and its index, the playback mode, artwork for the current
 * track, and every transport action.
 *
 * The queue is the list playback was last started from (library or a
 * playlist). Gapless playback works by keeping one track prerolled ahead in
 * the native sink; the poll loop notices when the audible path changes.
 */
export function usePlayback(reportError: ErrorReporter) {
  const [player, setPlayer] = useState<PlayerState>(initialPlayer);
  const [index, setIndex] = useState(-1);
  const [mode, setMode] = useState<PlaybackMode>('normal');
  const [artwork, setArtwork] = useState<string | null>(null);

  // Mirrored into refs so the poll loop and event handlers read fresh values.
  const queueRef = useRef<Track[]>([]);
  const prerollBusyRef = useRef(false);
  const indexRef = useRef(index);
  const modeRef = useRef(mode);
  const playerRef = useRef(player);
  const lastVolumeRef = useRef(0.9);
  const pollFailuresRef = useRef(0);

  useEffect(() => {
    indexRef.current = index;
  }, [index]);
  useEffect(() => {
    modeRef.current = mode;
  }, [mode]);
  useEffect(() => {
    playerRef.current = player;
  }, [player]);

  const fetchArtwork = useCallback(async (path: string) => {
    try {
      setArtwork(await trackArtwork(path));
    } catch (e) {
      // Artwork is cosmetic; a track without readable art just shows the
      // placeholder. Logged rather than toasted to avoid noise.
      console.warn('[neutrino] artwork unavailable:', e);
      setArtwork(null);
    }
  }, []);

  // Appends the next track (per the current mode) to the running sink so it
  // starts the instant the current track ends.
  const preroll = useCallback(
    (currentIndex: number) => {
      const list = queueRef.current;
      const next = prerollIndex(list.length, currentIndex, modeRef.current);
      if (next !== null && !prerollBusyRef.current) {
        prerollBusyRef.current = true;
        enqueueNext(list[next].path)
          .catch((e) => reportError('Could not queue the next track', e))
          .finally(() => {
            prerollBusyRef.current = false;
          });
      }
    },
    [reportError],
  );

  const playIndex = useCallback(
    async (i: number) => {
      const list = queueRef.current;
      if (i < 0 || i >= list.length) return;
      const track = list[i];
      setIndex(i);
      try {
        await play(track.path);
        setPlayer((p) => ({ ...p, path: track.path, paused: false, playing: true }));
      } catch (e) {
        reportError(`Could not play “${track.title}”`, e);
      }
      void fetchArtwork(track.path);
      preroll(i);
    },
    [fetchArtwork, preroll, reportError],
  );

  /** Makes `list` the queue and plays its `i`-th track. */
  const playFrom = useCallback(
    (list: Track[], i: number) => {
      queueRef.current = list;
      return playIndex(i);
    },
    [playIndex],
  );

  const next = useCallback(() => {
    const list = queueRef.current;
    const n = nextIndex(list.length, indexRef.current, modeRef.current);
    if (n !== null) void playIndex(n);
  }, [playIndex]);

  const prev = useCallback(() => {
    const n = prevIndex(queueRef.current.length, indexRef.current);
    if (n !== null) void playIndex(n);
  }, [playIndex]);

  // Poll native playback state. Instead of re-issuing `play` at end-of-track,
  // detect the gapless transition (the audible path changes) to refresh the
  // now-playing UI, and refill the one-track lookahead whenever it empties.
  useEffect(() => {
    if (!isTauri) return;
    const id = setInterval(async () => {
      try {
        const s = await getState();
        pollFailuresRef.current = 0;
        const prevPath = playerRef.current.path;
        // Keep the previous object when nothing changed, so an idle or paused
        // player doesn't re-render the whole tree twice a second.
        setPlayer((p) => (samePlayerState(p, s) ? p : s));

        let current = indexRef.current;
        if (s.path && s.path !== prevPath) {
          const i = queueRef.current.findIndex((t) => t.path === s.path);
          if (i >= 0) {
            current = i;
            setIndex(i);
            void fetchArtwork(s.path);
          }
        }

        if (s.queueDepth < 1 && s.playing && current >= 0) {
          preroll(current);
        }
      } catch (e) {
        // A single failed poll is transient; report a persistent failure once.
        pollFailuresRef.current += 1;
        if (pollFailuresRef.current === 10) {
          reportError('Lost contact with the audio engine', e);
        }
      }
    }, 500);
    return () => clearInterval(id);
  }, [preroll, fetchArtwork, reportError]);

  // Keep the backend aware of the playback mode so the OS widget can reflect
  // shuffle/repeat.
  useEffect(() => {
    if (!isTauri) return;
    syncMode(mode).catch((e) => reportError('Could not sync the playback mode', e));
  }, [mode, reportError]);

  /** Play/pause, or start `list` from the top when nothing is loaded. */
  const togglePlay = async (list: Track[]) => {
    if (player.playing) {
      setPlayer((p) => ({ ...p, paused: true, playing: false }));
      await pause().catch((e) => reportError('Could not pause', e));
    } else if (index >= 0 && player.paused) {
      setPlayer((p) => ({ ...p, paused: false, playing: true }));
      await resume().catch((e) => reportError('Could not resume', e));
    } else if (list.length) {
      await playFrom(list, 0);
    }
  };

  /** Media-key "play": resume if paused, otherwise start `list`. */
  const playOrResume = (list: Track[]) => {
    const p = playerRef.current;
    if (p.paused && indexRef.current >= 0) {
      setPlayer((s) => ({ ...s, paused: false, playing: true }));
      resume().catch((e) => reportError('Could not resume', e));
    } else if (!p.playing && list.length) {
      void playFrom(list, 0);
    }
  };

  /** Media-key "pause". */
  const pauseIfPlaying = () => {
    if (playerRef.current.playing) {
      setPlayer((s) => ({ ...s, paused: true, playing: false }));
      pause().catch((e) => reportError('Could not pause', e));
    }
  };

  // Fully stops playback and clears the now-playing state.
  const stopPlayback = async () => {
    await stop().catch((e) => reportError('Could not stop playback', e));
    setIndex(-1);
    setPlayer((p) => ({
      ...p,
      path: null,
      positionSecs: 0,
      durationSecs: 0,
      paused: false,
      playing: false,
    }));
    setArtwork(null);
  };

  const onSeek = (secs: number) => {
    setPlayer((p) => ({ ...p, positionSecs: secs }));
    seek(secs).catch((e) => reportError('Could not seek', e));
  };

  // Relative seek (arrow keys, OS widget). Reads the latest position from
  // `playerRef` (kept current synchronously) so held-key repeat works.
  const seekBy = useCallback(
    (delta: number) => {
      const p = playerRef.current;
      if (p.durationSecs <= 0) return;
      const target = Math.min(p.durationSecs, Math.max(0, p.positionSecs + delta));
      playerRef.current = { ...p, positionSecs: target };
      setPlayer((s) => ({ ...s, positionSecs: target }));
      seek(target).catch((e) => reportError('Could not seek', e));
    },
    [reportError],
  );

  const onVolume = async (vol: number) => {
    setPlayer((p) => ({ ...p, volume: vol }));
    lastVolumeRef.current = vol > 0 ? vol : lastVolumeRef.current;
    await setVolume(vol).catch((e) => reportError('Could not set the volume', e));
  };

  const toggleMute = async () => {
    const target = player.volume > 0 ? 0 : lastVolumeRef.current || 0.9;
    setPlayer((p) => ({ ...p, volume: target }));
    await setVolume(target).catch((e) => reportError('Could not set the volume', e));
  };

  /** Applies a volume restored from saved settings. */
  const restoreVolume = useCallback(async (vol: number) => {
    setPlayer((p) => ({ ...p, volume: vol }));
    lastVolumeRef.current = vol > 0 ? vol : 0.9;
    await setVolume(vol);
  }, []);

  return {
    player,
    index,
    mode,
    setMode,
    artwork,
    playFrom,
    next,
    prev,
    togglePlay,
    playOrResume,
    pauseIfPlaying,
    stopPlayback,
    onSeek,
    seekBy,
    onVolume,
    toggleMute,
    restoreVolume,
  };
}
