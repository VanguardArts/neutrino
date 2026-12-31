import type { PlaybackMode, ReplayGainMode } from '../types';
import { restoreBrowseMode, type BrowseMode } from './albums';
import { restoreSort, type TrackSort } from './tracks';
import { restorePanel, type PanelSettings } from './panes';
import { ACCENTS, EQ_BAND_COUNT, type Accent, type Theme } from './constants';

/** The persisted settings blob (`neutrino/library` in the native store). */
export interface SavedState {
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
  autoUpdateCheck: boolean;
  panel: PanelSettings;
  sort: TrackSort;
  browse: BrowseMode;
}

/** Settings restored from storage, with every field validated. */
export interface RestoredSettings {
  folders: string[];
  mode: PlaybackMode;
  theme: Theme;
  accent: Accent;
  seekStepSecs: number;
  volume: number;
  /** `null` when the saved EQ is missing or malformed (keep the current EQ). */
  eq: { gains: number[]; enabled: boolean } | null;
  replayGainMode: ReplayGainMode;
  replayGainPreamp: number;
  autoUpdateCheck: boolean;
  panel: PanelSettings;
  sort: TrackSort;
  browse: BrowseMode;
}

/**
 * Validates a parsed settings blob, falling back per field to the same
 * defaults the app has always used.
 */
export function restoreSettings(saved: Partial<SavedState>): RestoredSettings {
  const rgMode: ReplayGainMode =
    saved.replayGainMode === 'track' || saved.replayGainMode === 'album'
      ? saved.replayGainMode
      : 'off';
  return {
    folders: saved.folders ?? [],
    mode: saved.mode ?? 'normal',
    theme: saved.theme ?? 'dark',
    accent: saved.accent && saved.accent in ACCENTS ? saved.accent : 'violet',
    seekStepSecs:
      typeof saved.seekStepSecs === 'number' && saved.seekStepSecs > 0 ? saved.seekStepSecs : 5,
    volume: typeof saved.volume === 'number' ? saved.volume : 0.9,
    eq:
      Array.isArray(saved.eqGains) && saved.eqGains.length === EQ_BAND_COUNT
        ? { gains: saved.eqGains, enabled: saved.eqEnabled ?? false }
        : null,
    replayGainMode: rgMode,
    replayGainPreamp: typeof saved.replayGainPreamp === 'number' ? saved.replayGainPreamp : 0,
    autoUpdateCheck: saved.autoUpdateCheck !== false,
    panel: restorePanel(saved.panel),
    sort: restoreSort(saved.sort),
    browse: restoreBrowseMode(saved.browse),
  };
}

/** Clamp helpers shared by the EQ and ReplayGain controls. */
export const clampEqGain = (v: number) => Math.max(-12, Math.min(12, v));
export const clampPreamp = (v: number) => Math.max(-20, Math.min(20, v));
