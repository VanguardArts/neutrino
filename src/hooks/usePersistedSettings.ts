import { useCallback, useEffect, useRef, useState } from 'react';
import type { PlaybackMode, ReplayGainMode } from '../types';
import { COLLECTION, LIBRARY_KEY, type Accent, type Theme } from '../lib/constants';
import { clampEqGain, clampPreamp, restoreSettings, type SavedState } from '../lib/settings';
import type { BrowseMode } from '../lib/albums';
import { DEFAULT_SORT, type TrackSort } from '../lib/tracks';
import { DEFAULT_PANEL, type PanelSettings } from '../lib/panes';
import { isTauri, setEq, setReplayGain, storeGet, storeSet } from '../tauri';
import type { ErrorReporter } from './usePlayback';

interface Owned {
  folders: string[];
  setFolders: (f: string[]) => void;
  mode: PlaybackMode;
  setMode: (m: PlaybackMode) => void;
  volume: number;
  restoreVolume: (v: number) => Promise<void>;
}

/**
 * Appearance, seek step, EQ, and ReplayGain settings, plus loading and saving
 * the whole settings blob (which also carries the folders, mode, and volume
 * owned by the library and playback hooks).
 */
export function usePersistedSettings(reportError: ErrorReporter, owned: Owned) {
  const [theme, setTheme] = useState<Theme>('dark');
  const [accent, setAccent] = useState<Accent>('violet');
  const [seekStepSecs, setSeekStepSecs] = useState(5);
  const [eqGains, setEqGains] = useState<number[]>(() => Array(10).fill(0));
  const [eqEnabled, setEqEnabled] = useState(false);
  const [replayGainMode, setReplayGainMode] = useState<ReplayGainMode>('off');
  const [replayGainPreamp, setReplayGainPreamp] = useState(0);
  const [autoUpdateCheck, setAutoUpdateCheck] = useState(true);
  const [panel, setPanel] = useState<PanelSettings>(DEFAULT_PANEL);
  const [sort, setSort] = useState<TrackSort>(DEFAULT_SORT);
  const [browse, setBrowse] = useState<BrowseMode>('tracks');
  // Becomes true once saved settings are applied, so the background update
  // check never runs before an opt-out has been read.
  const [loaded, setLoaded] = useState(false);
  const loadedRef = useRef(false);

  // Push EQ changes to the backend and keep local state in sync (clamped).
  const applyEq = useCallback(
    (gains: number[], enabled: boolean) => {
      const g = gains.map(clampEqGain);
      setEqGains(g);
      setEqEnabled(enabled);
      if (isTauri) setEq(g, enabled).catch((e) => reportError('Could not apply the EQ', e));
    },
    [reportError],
  );

  // ReplayGain mode + pre-amp (applied by the backend when a track loads).
  const applyReplayGain = useCallback(
    (mode: ReplayGainMode, preampDb: number) => {
      const p = clampPreamp(preampDb);
      setReplayGainMode(mode);
      setReplayGainPreamp(p);
      if (isTauri) {
        setReplayGain(mode, p).catch((e) => reportError('Could not apply ReplayGain', e));
      }
    },
    [reportError],
  );

  const { setFolders, setMode, restoreVolume } = owned;

  // Load the persisted settings once. Persistence is only enabled after a
  // successful load: if the stored blob can't be read or parsed, saving
  // defaults over it would silently wipe the user's folders and settings.
  useEffect(() => {
    if (!isTauri) return;
    (async () => {
      let raw: string | null;
      let parsed: Partial<SavedState> | null = null;
      try {
        raw = await storeGet(COLLECTION, LIBRARY_KEY);
        if (raw) parsed = JSON.parse(raw) as Partial<SavedState>;
      } catch (e) {
        reportError('Could not load your settings (changes will not be saved this session)', e);
        return;
      }
      if (parsed && typeof parsed === 'object') {
        const saved = restoreSettings(parsed);
        setFolders(saved.folders);
        setMode(saved.mode);
        setTheme(saved.theme);
        setAccent(saved.accent);
        setSeekStepSecs(saved.seekStepSecs);
        setAutoUpdateCheck(saved.autoUpdateCheck);
        setPanel(saved.panel);
        setSort(saved.sort);
        setBrowse(saved.browse);
        try {
          await restoreVolume(saved.volume);
        } catch (e) {
          reportError('Could not restore the volume', e);
        }
        if (saved.eq) applyEq(saved.eq.gains, saved.eq.enabled);
        applyReplayGain(saved.replayGainMode, saved.replayGainPreamp);
      }
      loadedRef.current = true;
      setLoaded(true);
    })();
  }, [applyEq, applyReplayGain, restoreVolume, setFolders, setMode, reportError]);

  const { folders, mode, volume } = owned;

  // Persist on every change (after the initial load).
  useEffect(() => {
    if (!isTauri || !loadedRef.current) return;
    const body: SavedState = {
      version: 1,
      folders,
      mode,
      volume,
      theme,
      accent,
      seekStepSecs,
      eqGains,
      eqEnabled,
      replayGainMode,
      replayGainPreamp,
      autoUpdateCheck,
      panel,
      sort,
      browse,
    };
    storeSet(COLLECTION, LIBRARY_KEY, JSON.stringify(body)).catch((e) =>
      reportError('Could not save settings', e),
    );
  }, [
    folders,
    mode,
    volume,
    theme,
    accent,
    seekStepSecs,
    eqGains,
    eqEnabled,
    replayGainMode,
    replayGainPreamp,
    autoUpdateCheck,
    panel,
    sort,
    browse,
    reportError,
  ]);

  return {
    theme,
    setTheme,
    accent,
    setAccent,
    seekStepSecs,
    setSeekStepSecs,
    eqGains,
    eqEnabled,
    applyEq,
    replayGainMode,
    replayGainPreamp,
    applyReplayGain,
    autoUpdateCheck,
    setAutoUpdateCheck,
    panel,
    setPanel,
    sort,
    setSort,
    browse,
    setBrowse,
    loaded,
  };
}
