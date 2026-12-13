import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { MouseEvent as ReactMouseEvent } from 'react';
import { getVersion } from '@tauri-apps/api/app';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { open } from '@tauri-apps/plugin-dialog';
import { Button } from './ui/button';
import { Slider } from './ui/slider';
import { Empty } from './ui/empty';
import { cn } from './lib/utils';
import { formatTime } from './lib/format';
import type {
  MediaControlAction,
  PlayerState,
  PlaybackMode,
  Playlist,
  PlaylistInfo,
  ReplayGainMode,
  Track,
} from './types';
import { Visualizer, type VisualizerStyle } from './Visualizer';
import { MetadataEditor } from './MetadataEditor';
import { Equalizer } from './Equalizer';
import {
  createPlaylist,
  deletePlaylist,
  enqueueNext,
  getPlaylist,
  getState,
  isTauri,
  listPlaylists,
  pause,
  play,
  readTrack,
  resume,
  scanFolder,
  seek,
  setEq,
  setMode as syncMode,
  setPlaylistTracks,
  setReplayGain,
  setVolume,
  stop,
  storeGet,
  storeSet,
  takeOpenedFiles,
  trackArtwork,
} from './tauri';
import {
  FolderIcon,
  FolderPlusIcon,
  EqualizerIcon,
  ListMusicIcon,
  LogoIcon,
  MusicNoteIcon,
  PlusIcon,
  PauseIcon,
  PlayIcon,
  RepeatIcon,
  RepeatOneIcon,
  SearchIcon,
  SettingsIcon,
  ShuffleIcon,
  SkipBackIcon,
  SkipForwardIcon,
  TagIcon,
  VolumeIcon,
  VolumeMuteIcon,
  XIcon,
} from './icons';

const COLLECTION = 'neutrino';
const LIBRARY_KEY = 'library';

// Audio extensions used for the playlist file-picker filter (mirrors the Rust
// side's `AUDIO_EXTENSIONS`).
const AUDIO_EXTENSIONS = [
  'mp3',
  'flac',
  'ogg',
  'oga',
  'opus',
  'm4a',
  'mp4',
  'm4b',
  'aac',
  'wav',
  'aif',
  'aiff',
  'wv',
  'ape',
  'caf',
];

type Theme = 'system' | 'dark' | 'light';

// Accent palette. Each hue supplies a light-mode and dark-mode primary so the
// filled buttons/active states keep contrast in both themes.
const ACCENTS = {
  violet: { light: 'oklch(0.52 0.15 284)', dark: 'oklch(0.72 0.13 284)' },
  blue: { light: 'oklch(0.5 0.16 255)', dark: 'oklch(0.7 0.15 255)' },
  cyan: { light: 'oklch(0.52 0.13 200)', dark: 'oklch(0.72 0.13 200)' },
  emerald: { light: 'oklch(0.5 0.13 160)', dark: 'oklch(0.7 0.13 160)' },
  rose: { light: 'oklch(0.52 0.18 12)', dark: 'oklch(0.7 0.16 12)' },
} as const;

type Accent = keyof typeof ACCENTS;
const ACCENT_LIST: Accent[] = ['violet', 'blue', 'cyan', 'emerald', 'rose'];

// Ready-to-use seek steps (seconds) shown as quick-pick chips.
const SEEK_PRESET_SECS = [1, 2, 3, 4, 5, 10, 15, 30];

type FrameView = 'artwork' | 'visualizer';
const FRAME_VIEWS: { id: FrameView; label: string }[] = [
  { id: 'artwork', label: 'Artwork' },
  { id: 'visualizer', label: 'Visualizer' },
];
const VISUALIZER_STYLES: { id: VisualizerStyle; label: string }[] = [
  { id: 'halo', label: 'Halo' },
  { id: 'oscilloscope', label: 'Oscilloscope' },
  { id: 'spectrum', label: 'Spectrum' },
];

interface SavedState {
  version: number;
  folders: string[];
  mode: PlaybackMode;
  volume: number;
  theme: Theme;
  accent: Accent;
  seekStepSecs: number;
  eqGains: number[];
  eqEnabled: boolean;
  replayGainMode: ReplayGainMode;
  replayGainPreamp: number;
}

function sortTracks(list: Track[]): Track[] {
  return [...list].sort((a, b) => {
    const ak = (a.artist ?? '').toLowerCase();
    const bk = (b.artist ?? '').toLowerCase();
    if (ak !== bk) return ak.localeCompare(bk);
    const at = a.title.toLowerCase();
    const bt = b.title.toLowerCase();
    if (at !== bt) return at.localeCompare(bt);
    return a.path.localeCompare(b.path);
  });
}

function mergeTracks(existing: Track[], incoming: Track[]): Track[] {
  const map = new Map<string, Track>();
  for (const t of existing) map.set(t.path, t);
  for (const t of incoming) map.set(t.path, t);
  return sortTracks([...map.values()]);
}

// True when `trackPath` lives inside `folder` (handles both / and \ separators).
function isUnderFolder(trackPath: string, folder: string): boolean {
  const f = folder.replace(/[\\/]+$/, '');
  if (!trackPath.startsWith(f)) return false;
  const c = trackPath[f.length];
  return c === '/' || c === '\\';
}

// True when the user is typing in a text/select field (where global transport
// shortcuts must not fire). Range inputs are excluded so sliders stay usable.
function isTextEntry(el: HTMLElement | null): boolean {
  if (!el) return false;
  if (el.isContentEditable) return true;
  const tag = el.tagName.toUpperCase();
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (tag === 'INPUT') return (el as HTMLInputElement).type.toLowerCase() !== 'range';
  return false;
}

function formatSeekStep(secs: number): string {
  if (secs < 1) return `${Math.round(secs * 1000)} ms`;
  return `${secs}s`;
}

const initialPlayer: PlayerState = {
  path: null,
  positionSecs: 0,
  durationSecs: 0,
  paused: false,
  playing: false,
  volume: 0.9,
  queueDepth: 0,
};

export default function App() {
  const [tracks, setTracks] = useState<Track[]>([]);
  const [openedTracks, setOpenedTracks] = useState<Track[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [folders, setFolders] = useState<string[]>([]);
  // The folder currently being browsed (null = show the whole library).
  const [activeFolder, setActiveFolder] = useState<string | null>(null);
  const [index, setIndex] = useState(-1);
  const [mode, setMode] = useState<PlaybackMode>('normal');
  const [player, setPlayer] = useState<PlayerState>(initialPlayer);
  const [search, setSearch] = useState('');
  const [artwork, setArtwork] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [theme, setTheme] = useState<Theme>('dark');
  const [accent, setAccent] = useState<Accent>('violet');
  const [seekStepSecs, setSeekStepSecs] = useState(5);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [appVersion, setAppVersion] = useState('');
  const [frameView, setFrameView] = useState<FrameView>('artwork');
  const [visualizerStyle, setVisualizerStyle] = useState<VisualizerStyle>('halo');
  const [editingTrack, setEditingTrack] = useState<Track | null>(null);
  const [playlists, setPlaylists] = useState<PlaylistInfo[]>([]);
  const [activePlaylistId, setActivePlaylistId] = useState<string | null>(null);
  const [activePlaylist, setActivePlaylist] = useState<Playlist | null>(null);
  const [creatingPlaylist, setCreatingPlaylist] = useState(false);
  const [newPlaylistName, setNewPlaylistName] = useState('');
  const [eqGains, setEqGains] = useState<number[]>(() => Array(10).fill(0));
  const [eqEnabled, setEqEnabled] = useState(false);
  const [eqOpen, setEqOpen] = useState(false);
  const [replayGainMode, setReplayGainMode] = useState<ReplayGainMode>('off');
  const [replayGainPreamp, setReplayGainPreamp] = useState(0);

  // Mirrored into refs so the poll loop always reads fresh values.
  const tracksRef = useRef(tracks);
  // The list currently driving playback (library or the active playlist). It is
  // set explicitly whenever playback is (re)started from a particular list.
  const queueRef = useRef<Track[]>([]);
  const prerollBusyRef = useRef(false);
  const openedTracksRef = useRef(openedTracks);
  const indexRef = useRef(index);
  const modeRef = useRef(mode);
  const playerRef = useRef(player);
  const seekStepRef = useRef(seekStepSecs);
  const seekByRef = useRef<((delta: number) => void) | null>(null);
  const anchorRef = useRef(-1);
  const loadedRef = useRef(false);
  const lastVolumeRef = useRef(0.9);
  const settingsRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    tracksRef.current = tracks;
  }, [tracks]);
  useEffect(() => {
    indexRef.current = index;
  }, [index]);
  useEffect(() => {
    modeRef.current = mode;
  }, [mode]);
  useEffect(() => {
    playerRef.current = player;
  }, [player]);
  useEffect(() => {
    seekStepRef.current = seekStepSecs;
  }, [seekStepSecs]);

  // Apply theme. When "system", follow the OS preference and update live.
  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'system') {
      const mql = window.matchMedia('(prefers-color-scheme: dark)');
      const apply = () => root.classList.toggle('dark', mql.matches);
      apply();
      mql.addEventListener('change', apply);
      return () => mql.removeEventListener('change', apply);
    }
    root.classList.toggle('dark', theme === 'dark');
  }, [theme]);

  // Apply the accent color as brand-primary CSS variables for both themes.
  useEffect(() => {
    const a = ACCENTS[accent];
    const root = document.documentElement;
    root.style.setProperty('--brand-primary-light', a.light);
    root.style.setProperty('--brand-primary-dark', a.dark);
  }, [accent]);

  const fetchArtwork = useCallback(async (path: string) => {
    try {
      const art = await trackArtwork(path);
      setArtwork(art);
    } catch {
      setArtwork(null);
    }
  }, []);

  // Re-read a track's tags after an edit and refresh the library + now playing.
  const handleTagsSaved = useCallback(async () => {
    if (!editingTrack) return;
    try {
      const updated = await readTrack(editingTrack.path);
      const list = sortTracks(
        tracksRef.current.map((t) => (t.path === editingTrack.path ? updated : t)),
      );
      tracksRef.current = list;
      setTracks(list);
    } catch (e) {
      setError(String(e));
    }
  }, [editingTrack]);

  // Push EQ changes to the backend and keep local state in sync (clamped).
  const applyEq = useCallback((gains: number[], enabled: boolean) => {
    const g = gains.map((v) => Math.max(-12, Math.min(12, v)));
    setEqGains(g);
    setEqEnabled(enabled);
    if (isTauri) void setEq(g, enabled).catch(() => {});
  }, []);

  // ReplayGain mode + pre-amp: clamp the pre-amp, mirror into state, and push
  // to the backend (applied when a track loads).
  const applyReplayGain = useCallback((mode: ReplayGainMode, preampDb: number) => {
    const p = Math.max(-20, Math.min(20, preampDb));
    setReplayGainMode(mode);
    setReplayGainPreamp(p);
    if (isTauri) void setReplayGain(mode, p).catch(() => {});
  }, []);

  // Computes the next track to preroll for gapless playback (respecting the
  // current mode) and appends it to the running sink so it starts the instant
  // the current track ends. Returns silently at the end of a non-repeating
  // queue.
  const preroll = useCallback((currentIndex: number) => {
    const list = queueRef.current;
    const m = modeRef.current;
    if (list.length === 0 || currentIndex < 0 || currentIndex >= list.length) return;

    let next: number | null = null;
    if (m === 'shuffle' && list.length > 1) {
      let r = currentIndex;
      while (r === currentIndex) r = Math.floor(Math.random() * list.length);
      next = r;
    } else if (m === 'repeat-one') {
      next = currentIndex;
    } else {
      next = currentIndex + 1;
      if (next >= list.length) {
        next = m === 'repeat' ? 0 : null;
      }
    }

    if (next !== null && next >= 0 && next < list.length && !prerollBusyRef.current) {
      prerollBusyRef.current = true;
      enqueueNext(list[next].path)
        .catch(() => {})
        .finally(() => {
          prerollBusyRef.current = false;
        });
    }
  }, []);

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
        setError(String(e));
      }
      void fetchArtwork(track.path);
      preroll(i);
    },
    [fetchArtwork, preroll],
  );

  // Handles audio files opened from outside the app (double-clicked in a file
  // manager, "Open With", or a second `neutrino <file>` invocation). Reads each
  // file's metadata, merges it into the library, and autoplays the first one.
  const applyOpenedPaths = useCallback(
    async (paths: string[]) => {
      const unique = Array.from(new Set(paths.filter((p) => p && p.trim() !== '')));
      if (unique.length === 0) return;

      const loaded: Track[] = [];
      for (const p of unique) {
        try {
          loaded.push(await readTrack(p));
        } catch (e) {
          setError(String(e));
        }
      }
      if (loaded.length === 0) return;

      // Remember opened files separately so a re-scan of library folders never
      // drops them.
      const kept = mergeTracks(openedTracksRef.current, loaded);
      openedTracksRef.current = kept;
      setOpenedTracks(kept);

      const list = mergeTracks(tracksRef.current, loaded);
      tracksRef.current = list;
      setTracks(list);
      // Files opened externally play from the library queue.
      queueRef.current = list;

      const first = loaded[0];
      const i = list.findIndex((t) => t.path === first.path);
      if (i >= 0) {
        setIndex(i);
        try {
          await play(first.path);
          setPlayer((p) => ({ ...p, path: first.path, paused: false, playing: true }));
        } catch (e) {
          setError(String(e));
        }
        void fetchArtwork(first.path);
        preroll(i);
      }
    },
    [fetchArtwork, preroll],
  );

  const next = useCallback(() => {
    const list = queueRef.current;
    if (list.length === 0) return;
    const cur = indexRef.current;
    const m = modeRef.current;

    if (cur < 0) {
      void playIndex(0);
      return;
    }
    if (m === 'shuffle' && list.length > 1) {
      let r = cur;
      while (r === cur) r = Math.floor(Math.random() * list.length);
      void playIndex(r);
      return;
    }
    let n = cur + 1;
    if (n >= list.length) {
      if (m === 'repeat') n = 0;
      else return; // end of queue
    }
    void playIndex(n);
  }, [playIndex]);

  const prev = useCallback(() => {
    const list = queueRef.current;
    if (list.length === 0) return;
    const cur = indexRef.current;
    const n = cur <= 0 ? list.length - 1 : cur - 1;
    void playIndex(n);
  }, [playIndex]);

  // Poll native playback state. The sink now advances gaplessly on its own (one
  // track is prerolled ahead), so instead of re-issuing `play` at end-of-track
  // we detect the transition (the audible path changes) to refresh the
  // now-playing UI, and refill the one-track lookahead whenever it empties.
  useEffect(() => {
    if (!isTauri) return;
    const id = setInterval(async () => {
      try {
        const s = await getState();
        const prevPath = playerRef.current.path;
        setPlayer(s);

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
      } catch {
        /* ignore transient errors */
      }
    }, 500);
    return () => clearInterval(id);
  }, [preroll, fetchArtwork]);

  // Intercept files opened from outside the app. On cold start the path(s) sit
  // in the `PendingFiles` buffer (queried once); on a running instance they
  // arrive via the `open-file` event emitted by the single-instance handler.
  useEffect(() => {
    if (!isTauri) return;
    let unlisten: (() => void) | undefined;
    let active = true;

    (async () => {
      try {
        const paths = await takeOpenedFiles();
        if (active && paths.length) await applyOpenedPaths(paths);
      } catch {
        /* first run / no pending files */
      }
    })();

    void listen<string[]>('open-file', (event) => {
      void applyOpenedPaths(event.payload);
    }).then((fn) => {
      if (active) unlisten = fn;
      else fn();
    });

    return () => {
      active = false;
      unlisten?.();
    };
  }, [applyOpenedPaths]);

  // Load persisted library, then rescan folders into `tracks`.
  useEffect(() => {
    if (!isTauri) return;
    (async () => {
      try {
        const raw = await storeGet(COLLECTION, LIBRARY_KEY);
        if (raw) {
          const saved = JSON.parse(raw) as Partial<SavedState>;
          setFolders(saved.folders ?? []);
          setMode(saved.mode ?? 'normal');
          setTheme(saved.theme ?? 'dark');
          setAccent(saved.accent ?? 'violet');
          setSeekStepSecs(
            typeof saved.seekStepSecs === 'number' && saved.seekStepSecs > 0
              ? saved.seekStepSecs
              : 5,
          );
          const vol = typeof saved.volume === 'number' ? saved.volume : 0.9;
          setPlayer((p) => ({ ...p, volume: vol }));
          lastVolumeRef.current = vol > 0 ? vol : 0.9;
          await setVolume(vol);

          if (Array.isArray(saved.eqGains) && saved.eqGains.length === 10) {
            applyEq(saved.eqGains, saved.eqEnabled ?? false);
          }

          const rgMode: ReplayGainMode =
            saved.replayGainMode === 'track' || saved.replayGainMode === 'album'
              ? saved.replayGainMode
              : 'off';
          const rgPreamp = typeof saved.replayGainPreamp === 'number' ? saved.replayGainPreamp : 0;
          applyReplayGain(rgMode, rgPreamp);
        }
      } catch {
        /* first run */
      } finally {
        loadedRef.current = true;
      }
    })();
  }, [applyEq, applyReplayGain]);
  useEffect(() => {
    if (!isTauri) return;
    getVersion()
      .then(setAppVersion)
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!isTauri || folders.length === 0) return;
    let cancelled = false;
    (async () => {
      setScanning(true);
      let merged: Track[] = [];
      for (const folder of folders) {
        try {
          merged = mergeTracks(merged, await scanFolder(folder));
        } catch (e) {
          setError(String(e));
        }
      }
      // Keep externally-opened files even when they live outside a library folder.
      merged = mergeTracks(merged, openedTracksRef.current);
      if (!cancelled) setTracks(merged);
      setScanning(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [folders]);

  // Persist library settings.
  useEffect(() => {
    if (!isTauri || !loadedRef.current) return;
    const body: SavedState = {
      version: 1,
      folders,
      mode,
      volume: player.volume,
      theme,
      accent,
      seekStepSecs,
      eqGains,
      eqEnabled,
      replayGainMode,
      replayGainPreamp,
    };
    void storeSet(COLLECTION, LIBRARY_KEY, JSON.stringify(body)).catch(() => {});
  }, [
    folders,
    mode,
    player.volume,
    theme,
    accent,
    seekStepSecs,
    eqGains,
    eqEnabled,
    replayGainMode,
    replayGainPreamp,
  ]);

  // Keep the backend aware of the playback mode so the OS widget can reflect
  // shuffle/repeat (and so OS media keys can set them).
  useEffect(() => {
    if (!isTauri) return;
    void syncMode(mode).catch(() => {});
  }, [mode]);

  const addFolder = async () => {
    if (!isTauri) return;
    try {
      const selected = await open({
        directory: true,
        multiple: false,
        title: 'Add a music folder',
      });
      if (typeof selected === 'string' && selected) {
        setFolders((prev) => (prev.includes(selected) ? prev : [...prev, selected]));
      }
    } catch (e) {
      setError(String(e));
    }
  };

  const removeFolder = (folder: string) => {
    setFolders((prev) => prev.filter((f) => f !== folder));
    setActiveFolder((cur) => (cur === folder ? null : cur));
  };

  const playTrack = (track: Track) => {
    const list = activePlaylist ? activePlaylist.tracks : tracks;
    const i = list.findIndex((t) => t.path === track.path);
    if (i >= 0) {
      queueRef.current = list;
      void playIndex(i);
    }
  };

  // Playlists — load once, then manage via create/delete/open.
  useEffect(() => {
    if (!isTauri) return;
    listPlaylists()
      .then(setPlaylists)
      .catch(() => {});
  }, []);

  const refreshPlaylists = useCallback(async () => {
    try {
      setPlaylists(await listPlaylists());
    } catch (e) {
      setError(String(e));
    }
  }, []);

  const openPlaylist = useCallback(async (id: string) => {
    try {
      const pl = await getPlaylist(id);
      setActivePlaylistId(id);
      setActivePlaylist(pl);
    } catch (e) {
      setError(String(e));
    }
  }, []);

  const closePlaylist = () => {
    setActivePlaylistId(null);
    setActivePlaylist(null);
  };

  const submitNewPlaylist = async () => {
    const name = newPlaylistName.trim();
    if (!name) return;
    try {
      const info = await createPlaylist(name);
      setNewPlaylistName('');
      setCreatingPlaylist(false);
      await refreshPlaylists();
      await openPlaylist(info.id);
    } catch (e) {
      setError(String(e));
    }
  };

  const removePlaylist = async (id: string) => {
    try {
      await deletePlaylist(id);
      if (activePlaylistId === id) closePlaylist();
      await refreshPlaylists();
    } catch (e) {
      setError(String(e));
    }
  };

  // Append track paths to the active playlist (deduped, order preserved).
  const appendToPlaylist = async (paths: string[]) => {
    if (!activePlaylist) return;
    const existing = new Set(activePlaylist.tracks.map((t) => t.path));
    const merged = activePlaylist.tracks.map((t) => t.path);
    for (const p of paths) if (!existing.has(p)) merged.push(p);
    try {
      await setPlaylistTracks(activePlaylist.id, merged);
      await openPlaylist(activePlaylist.id);
    } catch (e) {
      setError(String(e));
    }
  };

  const addFilesToPlaylist = async () => {
    if (!isTauri || !activePlaylist) return;
    try {
      const picked = await open({
        multiple: true,
        directory: false,
        title: 'Add tracks to playlist',
        filters: [{ name: 'Audio', extensions: AUDIO_EXTENSIONS }],
      });
      const paths = Array.isArray(picked) ? picked : picked ? [picked] : [];
      if (paths.length) await appendToPlaylist(paths);
    } catch (e) {
      setError(String(e));
    }
  };

  const addFolderToPlaylist = async () => {
    if (!isTauri || !activePlaylist) return;
    try {
      const picked = await open({
        directory: true,
        multiple: false,
        title: 'Add a folder to playlist',
      });
      if (typeof picked === 'string' && picked) {
        const tracks = await scanFolder(picked);
        await appendToPlaylist(tracks.map((t) => t.path));
      }
    } catch (e) {
      setError(String(e));
    }
  };

  // Single click selects (plain = one, ctrl/cmd = toggle, shift = range);
  // double click plays (handled separately on the row).
  const handleTrackClick = (
    track: Track,
    listIndex: number,
    e: ReactMouseEvent<HTMLButtonElement>,
  ) => {
    const anchor = anchorRef.current;
    if (e.shiftKey && anchor >= 0) {
      const lo = Math.min(anchor, listIndex);
      const hi = Math.max(anchor, listIndex);
      const next = new Set<string>();
      for (let i = lo; i <= hi; i++) {
        const t = displayed[i];
        if (t) next.add(t.path);
      }
      setSelected(next);
    } else if (e.ctrlKey || e.metaKey) {
      setSelected((prev) => {
        const next = new Set(prev);
        if (next.has(track.path)) next.delete(track.path);
        else next.add(track.path);
        return next;
      });
      anchorRef.current = listIndex;
    } else {
      setSelected(new Set([track.path]));
      anchorRef.current = listIndex;
    }
  };

  const togglePlay = async () => {
    if (player.playing) {
      setPlayer((p) => ({ ...p, paused: true, playing: false }));
      await pause().catch(() => {});
    } else if (index >= 0 && player.paused) {
      setPlayer((p) => ({ ...p, paused: false, playing: true }));
      await resume().catch(() => {});
    } else {
      const list = activePlaylist ? activePlaylist.tracks : tracks;
      if (list.length) {
        queueRef.current = list;
        await playIndex(0);
      }
    }
  };

  // Fully stops playback and clears the now-playing state (nothing current).
  const stopPlayback = async () => {
    await stop().catch(() => {});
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

  // Keep the latest handler identities for the global keyboard shortcuts so the
  // listener can subscribe once and always call the fresh closure.
  const togglePlayRef = useRef(togglePlay);
  const stopPlaybackRef = useRef(stopPlayback);
  useEffect(() => {
    togglePlayRef.current = togglePlay;
    stopPlaybackRef.current = stopPlayback;
  });

  // Global transport shortcuts: Space toggles play/pause, Ctrl/Cmd+Space stops,
  // Left/Right arrows seek by the configured step. Ignored while typing in text
  // fields; the volume slider keeps its native fine-grained arrow behavior.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;

      if (e.code === 'Space') {
        if (e.repeat) return;
        if (isTextEntry(el)) return;
        e.preventDefault();
        if (e.ctrlKey || e.metaKey) {
          void stopPlaybackRef.current();
        } else {
          void togglePlayRef.current();
        }
        return;
      }

      if (e.code === 'ArrowLeft' || e.code === 'ArrowRight') {
        if (isTextEntry(el)) return;
        if (
          el instanceof HTMLInputElement &&
          el.type === 'range' &&
          el.getAttribute('aria-label') === 'Volume'
        ) {
          return; // let the volume slider handle arrows natively
        }
        e.preventDefault();
        const delta = seekStepRef.current * (e.code === 'ArrowLeft' ? -1 : 1);
        seekByRef.current?.(delta);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Close the settings menu on outside click or Escape.
  useEffect(() => {
    if (!settingsOpen) return;
    const onDown = (e: MouseEvent) => {
      if (settingsRef.current && !settingsRef.current.contains(e.target as Node)) {
        setSettingsOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSettingsOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [settingsOpen]);

  const onSeek = (secs: number) => {
    setPlayer((p) => ({ ...p, positionSecs: secs }));
    void seek(secs).catch(() => {});
  };

  // Relative seek used by the Left/Right arrow keys. Reads the latest position
  // from `playerRef` (kept current synchronously) so held-key repeat works.
  const seekBy = useCallback((delta: number) => {
    const p = playerRef.current;
    if (p.durationSecs <= 0) return;
    const next = Math.min(p.durationSecs, Math.max(0, p.positionSecs + delta));
    playerRef.current = { ...p, positionSecs: next };
    setPlayer((s) => ({ ...s, positionSecs: next }));
    void seek(next).catch(() => {});
  }, []);

  useEffect(() => {
    seekByRef.current = seekBy;
  });

  const onVolume = async (vol: number) => {
    setPlayer((p) => ({ ...p, volume: vol }));
    lastVolumeRef.current = vol > 0 ? vol : lastVolumeRef.current;
    await setVolume(vol).catch(() => {});
  };

  const toggleMute = async () => {
    const target = player.volume > 0 ? 0 : lastVolumeRef.current || 0.9;
    setPlayer((p) => ({ ...p, volume: target }));
    await setVolume(target).catch(() => {});
  };

  const cycleMode = () => {
    const order: PlaybackMode[] = ['normal', 'shuffle', 'repeat', 'repeat-one'];
    setMode(order[(order.indexOf(mode) + 1) % order.length]);
  };

  // Dispatch an OS media-key / media-widget control to the existing handlers.
  // Defined as a plain closure (not `useCallback`) so it always captures fresh
  // state; it is handed to the event listener through a ref updated each render.
  const handleMediaControl = (msg: MediaControlAction) => {
    switch (msg.action) {
      case 'play': {
        const p = playerRef.current;
        if (p.paused && indexRef.current >= 0) {
          setPlayer((s) => ({ ...s, paused: false, playing: true }));
          void resume().catch(() => {});
        } else if (!p.playing) {
          const list = activePlaylist ? activePlaylist.tracks : tracks;
          if (list.length) {
            queueRef.current = list;
            void playIndex(0);
          }
        }
        break;
      }
      case 'pause':
        if (playerRef.current.playing) {
          setPlayer((s) => ({ ...s, paused: true, playing: false }));
          void pause().catch(() => {});
        }
        break;
      case 'playPause':
        togglePlayRef.current?.();
        break;
      case 'stop':
        stopPlaybackRef.current?.();
        break;
      case 'next':
        next();
        break;
      case 'previous':
        prev();
        break;
      case 'seekTo':
        onSeek(msg.secs);
        break;
      case 'seekBy':
        seekBy(msg.secs);
        break;
      case 'setVolume':
        void onVolume(msg.volume);
        break;
      case 'setShuffle':
        setMode(msg.shuffle ? 'shuffle' : 'normal');
        break;
      case 'setRepeat':
        setMode(msg.repeat === 'one' ? 'repeat-one' : msg.repeat === 'all' ? 'repeat' : 'normal');
        break;
      case 'raise':
        void getCurrentWindow()
          .setFocus()
          .catch(() => {});
        break;
      case 'quit':
        break;
    }
  };

  // Route OS media controls (from the Rust side) to the handler above.
  const mediaHandlerRef = useRef(handleMediaControl);
  useEffect(() => {
    mediaHandlerRef.current = handleMediaControl;
  });
  useEffect(() => {
    if (!isTauri) return;
    let unlisten: (() => void) | undefined;
    let active = true;
    listen<MediaControlAction>('media-control', (event) => {
      mediaHandlerRef.current(event.payload);
    })
      .then((fn) => {
        if (active) unlisten = fn;
        else fn();
      })
      .catch(() => {});
    return () => {
      active = false;
      unlisten?.();
    };
  }, []);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return tracks;
    return tracks.filter((t) =>
      [t.title, t.artist, t.album, t.fileName].some((s) => (s ?? '').toLowerCase().includes(q)),
    );
  }, [tracks, search]);

  // The list shown in the main pane: the active playlist, or the library
  // filtered by search and (optionally) the selected folder.
  const displayed = activePlaylist
    ? activePlaylist.tracks
    : activeFolder
      ? visible.filter((t) => isUnderFolder(t.path, activeFolder))
      : visible;

  // The currently-playing track, resolved from the backend's `player.path` so it
  // survives switching between library and playlist views.
  const currentTrack = useMemo(() => {
    if (!player.path) return null;
    const inPlaylist = activePlaylist?.tracks.find((t) => t.path === player.path);
    return inPlaylist ?? tracks.find((t) => t.path === player.path) ?? null;
  }, [player.path, activePlaylist, tracks]);

  const isPlaying = player.playing && currentTrack !== null;

  const modeIcon = (() => {
    if (mode === 'shuffle') return <ShuffleIcon size={16} />;
    if (mode === 'repeat') return <RepeatIcon size={16} />;
    if (mode === 'repeat-one') return <RepeatOneIcon size={16} />;
    return <ShuffleIcon size={16} className="opacity-35" />;
  })();

  const modeLabel: Record<PlaybackMode, string> = {
    normal: 'Off',
    shuffle: 'Shuffle on',
    repeat: 'Repeat all',
    'repeat-one': 'Repeat one',
  };

  return (
    <div className="flex h-screen flex-col bg-background text-foreground">
      {/* Header */}
      <header className="flex h-14 shrink-0 items-center gap-3 border-b px-4">
        <div className="flex items-center gap-2">
          <LogoIcon size={22} className="text-primary" />
          <span className="text-sm font-semibold tracking-tight">Neutrino</span>
        </div>

        <div className="relative ml-auto w-full max-w-sm">
          <SearchIcon
            size={16}
            className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground"
          />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search your library…"
            className="h-8 w-full rounded-md border border-input bg-card pl-8 pr-3 text-sm outline-none placeholder:text-muted-foreground focus:border-ring"
          />
        </div>

        <Button variant="outline" size="sm" onClick={addFolder}>
          <FolderPlusIcon size={15} />
          <span className="hidden sm:inline">Add folder</span>
        </Button>
        <div className="relative" ref={settingsRef}>
          <Button
            variant="ghost"
            size="icon"
            onClick={() => setSettingsOpen((v) => !v)}
            title="Settings"
            aria-label="Settings"
            aria-expanded={settingsOpen}
            aria-haspopup="menu"
          >
            <SettingsIcon size={18} />
          </Button>

          {settingsOpen && (
            <div className="absolute right-0 top-full z-50 mt-2 w-72 rounded-lg border bg-popover p-3 text-foreground shadow-lg">
              <div className="mb-3">
                <div className="caption mb-2">Theme</div>
                <div className="flex gap-1 rounded-md bg-secondary p-0.5">
                  {(['system', 'dark', 'light'] as const).map((t) => (
                    <button
                      key={t}
                      onClick={() => setTheme(t)}
                      className={cn(
                        'flex-1 rounded px-1 py-1 text-xs capitalize transition-colors',
                        theme === t
                          ? 'bg-primary text-primary-foreground'
                          : 'text-muted-foreground hover:text-foreground',
                      )}
                    >
                      {t}
                    </button>
                  ))}
                </div>
              </div>

              <div className="mb-3">
                <div className="caption mb-2">Accent</div>
                <div className="flex items-center gap-2.5">
                  {ACCENT_LIST.map((a) => {
                    const active = accent === a;
                    return (
                      <button
                        key={a}
                        onClick={() => setAccent(a)}
                        title={a}
                        aria-label={`${a} accent`}
                        className={cn(
                          'h-6 w-6 rounded-full transition-transform hover:scale-110',
                          active && 'ring-2 ring-ring ring-offset-2 ring-offset-background',
                        )}
                        style={{ backgroundColor: ACCENTS[a].light }}
                      />
                    );
                  })}
                </div>
              </div>

              <div className="mb-3">
                <div className="mb-2 flex items-center justify-between">
                  <span className="caption">Seek step</span>
                  <span className="text-xs tabular text-primary">
                    {formatSeekStep(seekStepSecs)}
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {SEEK_PRESET_SECS.map((v) => {
                    const active = seekStepSecs === v;
                    return (
                      <button
                        key={v}
                        onClick={() => setSeekStepSecs(v)}
                        className={cn(
                          'rounded px-2 py-0.5 text-xs tabular transition-colors',
                          active
                            ? 'bg-primary text-primary-foreground'
                            : 'bg-secondary text-muted-foreground hover:text-foreground',
                        )}
                      >
                        {v}s
                      </button>
                    );
                  })}
                </div>
                <CustomSeekInput onChange={setSeekStepSecs} />
              </div>

              <div className="mb-3 border-t pt-3">
                <div className="caption mb-2">Replay gain</div>
                <div className="mb-2 flex gap-1 rounded-md bg-secondary p-0.5">
                  {(['off', 'track', 'album'] as ReplayGainMode[]).map((m) => (
                    <button
                      key={m}
                      onClick={() => applyReplayGain(m, replayGainPreamp)}
                      className={cn(
                        'flex-1 rounded px-1 py-1 text-xs capitalize transition-colors',
                        replayGainMode === m
                          ? 'bg-primary text-primary-foreground'
                          : 'text-muted-foreground hover:text-foreground',
                      )}
                    >
                      {m}
                    </button>
                  ))}
                </div>
                <div className="mb-1 flex items-center justify-between">
                  <span className="text-xs text-muted-foreground">Pre-amp</span>
                  <span className="text-xs tabular text-primary">
                    {replayGainPreamp > 0 ? '+' : ''}
                    {replayGainPreamp.toFixed(1)} dB
                  </span>
                </div>
                <Slider
                  min={-20}
                  max={20}
                  step={0.5}
                  value={replayGainPreamp}
                  onValueChange={(v) => applyReplayGain(replayGainMode, v)}
                  aria-label="Replay gain pre-amp"
                />
                <p className="mt-2 text-[0.65rem] leading-snug text-muted-foreground">
                  Normalizes loudness from embedded ReplayGain tags. Applied when a track loads.
                </p>
              </div>

              <div className="border-t pt-3">
                <div className="caption mb-1">About</div>
                <div className="text-xs leading-relaxed text-muted-foreground">
                  Neutrino{appVersion ? ` ${appVersion}` : ''} — a local-first music player. Your
                  library never leaves this device.
                </div>
              </div>
            </div>
          )}
        </div>
      </header>

      {/* Body */}
      <div className="flex min-h-0 flex-1">
        {/* Library sidebar */}
        <aside className="hidden w-60 shrink-0 flex-col border-r md:flex">
          <div className="flex items-center justify-between px-4 py-3">
            <button
              onClick={() => {
                closePlaylist();
                setActiveFolder(null);
              }}
              className={cn(
                'caption',
                activePlaylistId === null && activeFolder === null
                  ? 'text-primary'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              Library
            </button>
            {scanning && <div className="caption text-primary">Scanning…</div>}
          </div>
          <div className="flex flex-col gap-1 px-3 pb-3">
            {folders.map((f) => (
              <div
                key={f}
                onClick={() => {
                  closePlaylist();
                  setActiveFolder(f);
                }}
                className={cn(
                  'group flex cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-secondary',
                  activePlaylistId === null && activeFolder === f && 'bg-secondary text-foreground',
                )}
                title={f}
              >
                <FolderIcon size={13} className="shrink-0" />
                <span className="truncate">{f.split(/[\\/]/).pop() || f}</span>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    removeFolder(f);
                  }}
                  className="ml-auto shrink-0 opacity-0 transition-opacity group-hover:opacity-100"
                  aria-label={`Remove ${f}`}
                  title="Remove folder"
                >
                  <XIcon size={13} />
                </button>
              </div>
            ))}
            {folders.length === 0 && (
              <div className="px-2 py-1 text-xs text-muted-foreground">No folders yet.</div>
            )}
          </div>

          {/* Playlists */}
          <div className="flex flex-col gap-1 border-t px-3 py-2">
            <div className="flex items-center justify-between px-2 pb-1">
              <div className="caption">Playlists</div>
              <button
                onClick={() => setCreatingPlaylist(true)}
                className="text-muted-foreground hover:text-foreground"
                aria-label="New playlist"
                title="New playlist"
              >
                <PlusIcon size={14} />
              </button>
            </div>
            {creatingPlaylist && (
              <div className="flex items-center gap-1 px-2 pb-1">
                <input
                  autoFocus
                  value={newPlaylistName}
                  onChange={(e) => setNewPlaylistName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void submitNewPlaylist();
                    if (e.key === 'Escape') {
                      setCreatingPlaylist(false);
                      setNewPlaylistName('');
                    }
                  }}
                  placeholder="Playlist name…"
                  className="h-7 w-full rounded-md border border-input bg-card px-2 text-xs outline-none placeholder:text-muted-foreground focus:border-ring"
                />
                <Button size="sm" onClick={submitNewPlaylist}>
                  Create
                </Button>
              </div>
            )}
            {playlists.map((pl) => (
              <div
                key={pl.id}
                onClick={() => void openPlaylist(pl.id)}
                className={cn(
                  'group flex cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-secondary',
                  activePlaylistId === pl.id && 'bg-secondary text-foreground',
                )}
              >
                <ListMusicIcon size={13} className="shrink-0" />
                <span className="truncate">{pl.name}</span>
                <span className="ml-auto shrink-0 text-[0.6rem] tabular text-muted-foreground">
                  {pl.trackCount}
                </span>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    void removePlaylist(pl.id);
                  }}
                  className="shrink-0 opacity-0 transition-opacity group-hover:opacity-100"
                  aria-label={`Delete ${pl.name}`}
                  title="Delete playlist"
                >
                  <XIcon size={13} />
                </button>
              </div>
            ))}
            {playlists.length === 0 && !creatingPlaylist && (
              <div className="px-2 py-1 text-xs text-muted-foreground">No playlists yet.</div>
            )}
          </div>

          <div className="mt-auto border-t px-4 py-3">
            <div className="caption">
              {activePlaylist
                ? `${activePlaylist.tracks.length} in playlist`
                : `${tracks.length} tracks`}
            </div>
          </div>
        </aside>

        {/* Track list */}
        <main className="flex min-w-0 flex-1 flex-col">
          {activePlaylist && (
            <div className="flex items-center gap-2 border-b px-4 py-2">
              <ListMusicIcon size={15} className="text-primary" />
              <span className="truncate text-sm font-medium">{activePlaylist.name}</span>
              <span className="text-xs tabular text-muted-foreground">
                {activePlaylist.tracks.length}
              </span>
              <div className="ml-auto flex items-center gap-2">
                <Button size="sm" variant="secondary" onClick={addFilesToPlaylist}>
                  <PlusIcon size={14} /> Add files
                </Button>
                <Button size="sm" variant="secondary" onClick={addFolderToPlaylist}>
                  <FolderPlusIcon size={14} /> Add folder
                </Button>
                <Button size="sm" variant="ghost" onClick={closePlaylist}>
                  Back to library
                </Button>
              </div>
            </div>
          )}
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            <div className="overflow-y-auto">
              {displayed.length === 0 ? (
                <Empty
                  className="h-[60vh]"
                  icon={<MusicNoteIcon size={40} />}
                  title={
                    activePlaylist
                      ? 'Playlist is empty'
                      : activeFolder
                        ? 'No tracks in this folder'
                        : tracks.length === 0
                          ? 'Your library is empty'
                          : 'No matches'
                  }
                  description={
                    activePlaylist
                      ? 'Use "Add files" or "Add folder" above to add music.'
                      : activeFolder
                        ? 'Go back to Library, or add a different folder.'
                        : tracks.length === 0
                          ? 'Add a folder of music to get started. Everything stays on this device.'
                          : 'Try a different search.'
                  }
                  action={
                    tracks.length === 0 && !activePlaylist ? (
                      <Button onClick={addFolder}>
                        <FolderPlusIcon size={15} />
                        Add a music folder
                      </Button>
                    ) : undefined
                  }
                />
              ) : (
                displayed.map((track) => {
                  const active = track.path === currentTrack?.path;
                  const isSelected = selected.has(track.path);
                  const listIndex = displayed.findIndex((t) => t.path === track.path);
                  return (
                    <button
                      key={track.path}
                      onClick={(e) => handleTrackClick(track, listIndex, e)}
                      onDoubleClick={() => playTrack(track)}
                      className={cn(
                        'flex w-full items-center gap-3 border-b border-border/60 px-4 py-2 text-left transition-colors hover:bg-secondary',
                        active && 'bg-secondary',
                        isSelected && !active && 'track-selected',
                      )}
                    >
                      <span
                        className={cn(
                          'w-8 shrink-0 text-right text-xs tabular text-muted-foreground',
                          active && 'text-primary',
                        )}
                      >
                        {track.trackNumber ?? ''}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className={cn('block truncate text-sm', active && 'text-primary')}>
                          {track.title}
                        </span>
                        <span className="block truncate text-xs text-muted-foreground">
                          {track.artist ?? 'Unknown artist'}
                        </span>
                      </span>
                      <span className="hidden w-40 truncate text-xs text-muted-foreground sm:block">
                        {track.album ?? ''}
                      </span>
                      <span className="w-12 shrink-0 text-right text-xs tabular text-muted-foreground">
                        {formatTime(track.durationSecs)}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </main>

        {/* Now playing */}
        <aside className="hidden w-72 shrink-0 flex-col items-center justify-center border-l p-6 lg:flex">
          {currentTrack ? (
            <>
              <div className="w-full">
                <div className="mb-3 grid grid-cols-2 rounded-md bg-secondary p-0.5">
                  {FRAME_VIEWS.map((v) => (
                    <button
                      key={v.id}
                      onClick={() => setFrameView(v.id)}
                      className={cn(
                        'rounded px-1 py-1 text-xs capitalize transition-colors',
                        frameView === v.id
                          ? 'bg-primary text-primary-foreground'
                          : 'text-muted-foreground hover:text-foreground',
                      )}
                    >
                      {v.label}
                    </button>
                  ))}
                </div>

                <div className="relative aspect-square w-full overflow-hidden rounded-md border bg-card">
                  {frameView === 'artwork' ? (
                    artwork ? (
                      <img
                        src={artwork}
                        alt={currentTrack.title}
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center bg-secondary">
                        <MusicNoteIcon size={64} className="text-muted-foreground" />
                      </div>
                    )
                  ) : (
                    <>
                      <Visualizer style={visualizerStyle} live={isPlaying} artwork={artwork} />
                      <div className="pointer-events-none absolute inset-x-0 top-0 flex justify-center p-2">
                        <div className="pointer-events-auto flex overflow-hidden rounded-md border bg-background/70 backdrop-blur-sm">
                          {VISUALIZER_STYLES.map((s) => (
                            <button
                              key={s.id}
                              onClick={() => setVisualizerStyle(s.id)}
                              className={cn(
                                'px-2 py-1 text-[0.6rem] uppercase tracking-wide transition-colors',
                                visualizerStyle === s.id
                                  ? 'bg-primary/20 text-primary'
                                  : 'text-muted-foreground hover:text-foreground',
                              )}
                            >
                              {s.label}
                            </button>
                          ))}
                        </div>
                      </div>
                    </>
                  )}
                </div>
              </div>

              <div className="mt-5 w-full text-center">
                <div className="truncate text-base font-medium">{currentTrack.title}</div>
                <div className="mt-0.5 truncate text-sm text-muted-foreground">
                  {currentTrack.artist ?? 'Unknown artist'}
                </div>
                {currentTrack.album && (
                  <div className="mt-0.5 truncate text-xs text-muted-foreground">
                    {currentTrack.album}
                  </div>
                )}
              </div>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setEditingTrack(currentTrack)}
                className="mt-3"
              >
                <TagIcon size={14} />
                Edit tags
              </Button>
            </>
          ) : (
            <Empty
              icon={<ListMusicIcon size={32} />}
              title="Nothing playing"
              description="Pick a track to start listening."
            />
          )}
        </aside>
      </div>

      {/* Transport */}
      <footer className="flex h-24 shrink-0 flex-col gap-2 border-t px-6 pb-3 pt-2">
        <div className="flex items-center gap-2">
          <span className="w-12 text-right text-xs tabular text-muted-foreground">
            {formatTime(player.positionSecs)}
          </span>
          <Slider
            className="flex-1"
            min={0}
            max={Math.max(currentTrack?.durationSecs ?? 0, 1)}
            step={0.1}
            value={Math.min(player.positionSecs, currentTrack?.durationSecs ?? 0)}
            onValueChange={onSeek}
            disabled={!currentTrack}
            aria-label="Seek"
          />
          <span className="w-12 text-xs tabular text-muted-foreground">
            {formatTime(currentTrack?.durationSecs ?? 0)}
          </span>
        </div>

        <div className="flex items-center justify-between">
          {/* mode + volume */}
          <div className="flex w-40 items-center gap-2">
            <Button
              variant={mode !== 'normal' ? 'secondary' : 'ghost'}
              size="icon"
              onClick={cycleMode}
              title={modeLabel[mode]}
              aria-label={modeLabel[mode]}
            >
              {modeIcon}
            </Button>
            <Button
              variant={eqEnabled ? 'secondary' : 'ghost'}
              size="icon"
              onClick={() => setEqOpen(true)}
              title="Equalizer"
              aria-label="Equalizer"
            >
              <EqualizerIcon size={17} />
            </Button>
          </div>

          {/* transport */}
          <div className="flex flex-1 items-center justify-center gap-1">
            <Button
              variant="ghost"
              size="icon"
              onClick={prev}
              title="Previous"
              aria-label="Previous"
            >
              <SkipBackIcon size={20} />
            </Button>
            <Button
              variant="default"
              size="icon"
              onClick={togglePlay}
              className="h-11 w-11 rounded-full"
              title={isPlaying ? 'Pause' : 'Play'}
              aria-label={isPlaying ? 'Pause' : 'Play'}
            >
              {isPlaying ? <PauseIcon size={22} /> : <PlayIcon size={22} />}
            </Button>
            <Button variant="ghost" size="icon" onClick={next} title="Next" aria-label="Next">
              <SkipForwardIcon size={20} />
            </Button>
          </div>

          {/* volume */}
          <div className="flex w-40 items-center justify-end gap-2">
            <button
              onClick={toggleMute}
              className="text-muted-foreground hover:text-foreground"
              title="Mute"
              aria-label="Mute"
            >
              {player.volume > 0 ? <VolumeIcon size={17} /> : <VolumeMuteIcon size={17} />}
            </button>
            <Slider
              className="!w-24"
              min={0}
              max={1}
              step={0.01}
              value={player.volume}
              onValueChange={onVolume}
              aria-label="Volume"
            />
          </div>
        </div>
      </footer>

      {editingTrack && (
        <MetadataEditor
          track={editingTrack}
          onClose={() => setEditingTrack(null)}
          onSaved={handleTagsSaved}
        />
      )}

      {eqOpen && (
        <Equalizer
          gains={eqGains}
          enabled={eqEnabled}
          onChange={applyEq}
          onClose={() => setEqOpen(false)}
        />
      )}

      {error && (
        <div className="fixed bottom-24 left-1/2 -translate-x-1/2 rounded-md border border-destructive bg-card px-4 py-2 text-xs text-destructive-foreground shadow-lg">
          {error}
          <button onClick={() => setError(null)} className="ml-3" aria-label="Dismiss error">
            <XIcon size={12} />
          </button>
        </div>
      )}
    </div>
  );
}

/** Custom seek step entry: a number plus a seconds/milliseconds unit. */
function CustomSeekInput({ onChange }: { onChange: (seconds: number) => void }) {
  const [unit, setUnit] = useState<'s' | 'ms'>('s');
  const [raw, setRaw] = useState('');

  const submit = () => {
    const n = Number(raw);
    if (!raw.trim() || !Number.isFinite(n) || n <= 0) return;
    onChange(unit === 's' ? n : n / 1000);
    setRaw('');
  };

  return (
    <div className="mt-2 flex items-center gap-1.5">
      <input
        type="number"
        min={1}
        value={raw}
        onChange={(e) => setRaw(e.target.value)}
        onBlur={submit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') submit();
        }}
        placeholder="Custom…"
        aria-label="Custom seek step"
        className="h-7 w-20 rounded-md border border-input bg-card px-2 text-xs tabular outline-none placeholder:text-muted-foreground focus:border-ring"
      />
      <select
        value={unit}
        onChange={(e) => setUnit(e.target.value as 's' | 'ms')}
        aria-label="Seek step unit"
        className="h-7 rounded-md border border-input bg-card px-1 py-0 text-xs outline-none focus:border-ring"
      >
        <option value="s">seconds</option>
        <option value="ms">milliseconds</option>
      </select>
    </div>
  );
}
