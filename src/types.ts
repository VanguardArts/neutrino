export interface Track {
  path: string;
  fileName: string;
  title: string;
  artist?: string | null;
  album?: string | null;
  albumArtist?: string | null;
  genre?: string | null;
  year?: number | null;
  trackNumber?: number | null;
  discNumber?: number | null;
  durationSecs: number;
}

export interface PlayerState {
  path: string | null;
  positionSecs: number;
  durationSecs: number;
  paused: boolean;
  playing: boolean;
  volume: number;
  /** Identifies the audible source; changes even when the same file repeats. */
  sourceId: number | null;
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

export interface TagField {
  key: string;
  value: string;
  binary: boolean;
}

export interface EditableTags {
  title: string;
  artist: string;
  albumArtist: string;
  album: string;
  genre: string;
  year: string;
  track: string;
  disc: string;
  composer: string;
  comment: string;
}

export interface PlaylistInfo {
  id: string;
  name: string;
  trackCount: number;
}

export interface Playlist {
  id: string;
  name: string;
  tracks: Track[];
}

export interface EqSettings {
  gains: number[];
  enabled: boolean;
}

/** An OS media-key / media-widget control, forwarded from the backend. */
export type MediaControlAction =
  | { action: 'play' }
  | { action: 'pause' }
  | { action: 'playPause' }
  | { action: 'stop' }
  | { action: 'next' }
  | { action: 'previous' }
  | { action: 'seekTo'; secs: number }
  | { action: 'seekBy'; secs: number }
  | { action: 'setVolume'; volume: number }
  | { action: 'setShuffle'; shuffle: boolean }
  | { action: 'setRepeat'; repeat: string }
  | { action: 'raise' }
  | { action: 'quit' };

export type ReplayGainMode = 'off' | 'track' | 'album';

export interface ReplayGainSettings {
  mode: ReplayGainMode;
  preampDb: number;
}

export interface TrackMetadata {
  format: string;
  sampleRate: number | null;
  bitRate: number | null;
  bitDepth: number | null;
  channels: number | null;
  fileSizeBytes: number;
  fields: TagField[];
  editable: EditableTags;
}

export interface PersistedLibrary {
  version: number;
  folders: string[];
  mode: PlaybackMode;
  volume: number;
}
