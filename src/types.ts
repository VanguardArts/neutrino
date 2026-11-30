export interface Track {
  path: string;
  fileName: string;
  title: string;
  artist?: string | null;
  album?: string | null;
  genre?: string | null;
  year?: number | null;
  trackNumber?: number | null;
  durationSecs: number;
}

export interface PlayerState {
  path: string | null;
  positionSecs: number;
  durationSecs: number;
  paused: boolean;
  playing: boolean;
  volume: number;
}

export type PlaybackMode = 'normal' | 'shuffle' | 'repeat' | 'repeat-one';

/** A single visualizer frame produced by the native spectrum pipeline. */
export interface SpectrumFrame {
  /** 64 log-spaced band magnitudes, 0.0–1.0. */
  bands: number[];
  /** 512 time-domain samples, -1.0–1.0. */
  wave: number[];
  /** Low-frequency energy, 0.0–1.0. */
  bass: number;
  /** Sample rate of the current track (0 when nothing is loaded). */
  sampleRate: number;
}

export interface PersistedLibrary {
  version: number;
  folders: string[];
  mode: PlaybackMode;
  volume: number;
}
